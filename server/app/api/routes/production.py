"""Dashboard screenplay workflow, independent of the legacy media job."""

import logging
import httpx
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.models.production import Critique, Production, Screenplay, ShotList, SourceAnalysis, Treatments, VisualPlan
from app.models.story import Story, StoryBlueprint
from app.services.screenplay import generate, prepare_script, validate_script, validate_shots
from app.services.studio import VOICES

router = APIRouter(prefix='/stories', tags=['Screenplay'])
logger = logging.getLogger(__name__)


class ProductionAction(BaseModel):
    action: Literal['analyze', 'treatments', 'draft', 'critique', 'revise', 'approve', 'direct', 'visuals']
    revision: int = Field(ge=0)
    source: str | None = Field(default=None, max_length=60000)
    selected: int | None = None
    script: Screenplay | None = None


@router.post('/{story_id}/production', response_model=Production)
async def update_production(story_id: str, request: ProductionAction):
    story = await Story.get(story_id)
    if story is None:
        raise HTTPException(404, 'Story not found.')
    previous = story.blueprint.production if story.blueprint else None
    if (previous.revision if previous else 0) != request.revision or story.status == 'processing':
        raise HTTPException(409, 'This story changed or is rendering. Reload it before continuing.')

    action = request.action
    source = (request.source or '').strip() if action == 'analyze' else previous.source if previous else ''
    if not source:
        raise HTTPException(422, 'Add the story text before starting analysis.')

    state = previous.model_copy(deep=True) if previous else Production(source=source, artwork_version=5)
    if source != state.source:
        state = Production(
            source=source,
            artwork_version=state.artwork_version,
            title=state.title,
            target_seconds=state.target_seconds,
            approved_script=state.approved_script,
            approval_stale=bool(state.approved_script),
            shots=state.shots,
            shots_stale=bool(state.shots),
        )

    if action == 'approve':
        if not state.revised or request.script is None:
            raise HTTPException(422, 'Complete the revision pass before approving the screenplay.')
        try:
            validate_script(request.script)
            for speaker in request.script.speakers:
                if speaker.voice not in ['', 'Sulafat', *VOICES]:
                    speaker.voice = ''
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        def planning_structure(script):
            if script is None:
                return None
            return {'beats': [{'id': b.id, 'action': b.action,
                     'lines': [(line.id, line.speaker_id) for line in b.lines]} for b in script.beats],
                    'visible': [(s.id, s.visible) for s in script.speakers]}
        if planning_structure(request.script) != planning_structure(state.approved_script):
            state.shots_stale = bool(state.shots)
        state.approved_script = request.script
        state.approval_stale = False
        state.failed_pass = None
        state.pass_error = None
        state.retry_seconds = None
    else:
        await run_pass(action, state, request.selected)

    state.revision = request.revision + 1
    snapshot = state.model_dump(mode='json')
    filter_ = {'_id': story.id, 'status': {'$ne': 'processing'}}
    if previous:
        filter_['blueprint.production.revision'] = request.revision
    else:
        filter_['blueprint.production'] = None
    fields = {'blueprint.production': snapshot}
    if story.blueprint is None:
        fields = {'blueprint': StoryBlueprint(production=state).model_dump(mode='json')}
    if action == 'analyze':
        fields['extracted_text'] = source
        if story.source_type == 'text':
            fields['raw_text'] = source
    result = await Story.get_motor_collection().update_one(filter_, {'$set': fields})
    if not result.matched_count:
        raise HTTPException(409, 'This story changed in another request. Reload it before continuing.')
    return state


async def run_pass(action: str, state: Production, selected: int | None):
    if action == 'analyze' and state.analysis:
        return
    if action == 'treatments' and (not state.analysis or state.treatments):
        raise HTTPException(422, 'Generate source analysis before writing treatments.')
    if action == 'draft' and (selected is None or not 0 <= selected < len(state.treatments) or (state.approved_script and not state.approval_stale)):
        raise HTTPException(422, 'Choose one of the generated treatments.')
    if action == 'critique' and (not state.draft or state.critique):
        raise HTTPException(422, 'Generate a draft before running the critique.')
    if action == 'revise' and (not state.critique or state.revised):
        raise HTTPException(422, 'Complete the critique before revising once.')
    if action == 'visuals' and (state.artwork_version < 5 or not state.shots or state.shots_stale):
        raise HTTPException(422, 'Generate a current shot plan before revising visual briefs.')
    if action in ('direct', 'visuals') and (not state.approved_script or state.approval_stale):
        raise HTTPException(422, 'Approve the screenplay before planning shots.')

    context = {'source': state.source, 'target_seconds': state.target_seconds,
               'analysis': state.analysis.model_dump() if state.analysis else None}
    if action in ('critique', 'revise'):
        context['treatment'] = state.treatments[state.selected].model_dump()
        context['draft'] = state.draft.model_dump()

    try:
        if action == 'analyze':
            state.analysis = await generate(SourceAnalysis, 'Map only source-supported events and goals. Identify ambiguities, causal links and what must be preserved.', **context)
        elif action == 'treatments':
            result = await generate(Treatments, 'Propose exactly two distinctly paced treatments with different hooks. Preserve the central conflict, ending, and source interpretation. Mark creative departures.', **context)
            if len(result.options) != 2:
                raise ValueError('Expected two treatments.')
            state.treatments = result.options
        elif action == 'draft':
            draft = await generate(Screenplay, 'Write a Gujarati screenplay for the supplied target_seconds. Use approximately 5–7 beats per 90 seconds. Give speakers, beats and lines unique IDs. Include every visible character, including silent animals, in speakers with visible=true. Include an offscreen narrator and some spoken narration, even when the source contains no dialogue. Set visible=false for that narrator. Write each visible speaker’s appearance in English beginning with species or human character type, then anatomy, silhouette, distinguishing marks, colours and only story-specific clothing. Give precise stable garment colours and face markings. When the same person appears at markedly different ages, create distinct visual cast IDs for those ages and describe shared family features. Use Gujarati display names. Keep voice blank for later casting. Use action or silence when stronger than words. List inventions. Preserve conflict and outcome. Quote scripture verbatim when presented as authentic.', treatment=state.treatments[selected].model_dump(), **context)
            prepare_script(draft)
            state.selected = selected
            state.draft = draft
            state.critique = None
            state.revised = False
        elif action == 'critique':
            state.critique = await generate(Critique, 'Review source fidelity, hook, pacing, natural Gujarati, payoff and production feasibility. Prioritize actionable fixes; allow a strong script to pass with no notes.', **context)
        elif action == 'revise':
            draft = await generate(Screenplay, 'Revise once against the critique. Retain explicit English appearance descriptions for all visible cast, including age variants. Preserve IDs for existing speakers, lines and beats, use new IDs only for additions, and update the list of inventions.', critique=state.critique.model_dump(), **context)
            prepare_script(draft)
            state.draft = draft
            state.revised = True
        elif action in ('direct', 'visuals'):
            schema = VisualPlan if state.artwork_version >= 5 else ShotList
            if schema is VisualPlan:
                context['design_task'] = (
                    'Return an English cast_design for every visible speaker_id. Read the source and approved '
                    'screenplay together. Preserve supplied features, resolve vague designs with a small set of '
                    'visually distinctive traits. Specify silhouette, proportions, two or three exact colours, '
                    'recognizable head shape or markings and story-appropriate clothing. Keep transient emotions '
                    'and poses in shot action. Identify the visible story evidence for each shot in its purpose.'
                )
            if action == 'visuals':
                context['existing_shots'] = [shot.model_dump() for shot in state.shots]
                context['revision_task'] = 'Retain every existing shot ID, beat ID, line assignment and order. Improve the visual staging.'
            result = await generate(schema, 'Plan about 10–14 shots per 90 seconds. Write visual briefs in English and location names and narrative purpose in Gujarati. For every beat choose a single drawable instant that explains its cause or consequence. Specify subject, gesture, gaze target, relative positions, scale, camera angle and what is in frame. Distinguish interiors from what is visible through openings. Vary compositions across a sequence: use inserts for important objects and tighter framing for reactions. Carry plot-critical animals and props into the frame where needed. Identify cast by the correct life stage. Use consistent architecture and location names, with props and continuity notes. Only visible characters in character_ids. Maximum two visible characters per shot; split crowded action across consecutive shots. Cover every beat in order. Assign each line ID exactly once in its beat in spoken order. Empty line_ids means silence. Give a camera move, realistic pauses and hold_seconds. Set sound to an empty string.', script=state.approved_script.model_dump(), **context)
            validate_shots(result.shots, state.approved_script)
            visible = {s.id for s in state.approved_script.speakers if s.visible}
            if any(len(s.character_ids) > 2 or not set(s.character_ids) <= visible for s in result.shots):
                raise ValueError('Split shots to show at most two visible characters and keep narrators offscreen.')
            if action == 'visuals':
                def assignments(shots):
                    return [(shot.id, shot.beat_id, shot.line_ids) for shot in shots]
                if assignments(state.shots) != assignments(result.shots):
                    raise ValueError('Visual revision changed the approved shot assignments. Retry the visual pass.')
                for old, new in zip(state.shots, result.shots):
                    for key in ('pause_before', 'pause_after', 'hold_seconds', 'camera', 'sound', 'omit_sound'):
                        setattr(new, key, getattr(old, key))
            if isinstance(result, VisualPlan):
                designs = {d.speaker_id: d.appearance.strip() for d in result.cast_designs}
                if (set(designs) != visible or len(designs) != len(result.cast_designs)
                        or any(not any(c.isascii() and c.isalpha() for c in text) for text in designs.values())):
                    raise ValueError('Expected one English design for each visible character. Retry the visual pass.')
                for speaker in state.approved_script.speakers:
                    if speaker.visible:
                        speaker.appearance = designs[speaker.id]
            state.shots = result.shots
            state.shots_stale = False
        state.failed_pass = None
        state.pass_error = None
        state.retry_seconds = None
    except Exception as exc:
        logger.exception('Screenplay pass failed: %s', action)
        state.failed_pass = action
        state.pass_error = str(exc)[:200] if isinstance(exc, ValueError) else f'{action} could not complete. Retry this pass.'
        state.retry_seconds = 30 if getattr(exc, 'code', 0) in (429, 500, 502, 503, 504) or isinstance(exc, httpx.RequestError) else None
