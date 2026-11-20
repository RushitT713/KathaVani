from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
import pytest

from app.api.routes import production as routes
from app.models.production import Production, Screenplay, Shot
from app.models.story import StoryBlueprint


@pytest.mark.asyncio
async def test_quiet_story_review_and_retry(monkeypatch):
    source = (Path(__file__).parents[2] / 'miscellaneous/first-review/quiet-story-gu.txt').read_text(encoding='utf-8').strip()
    corrected = source.replace('તૂટેલી', 'જૂની')
    story = SimpleNamespace(id='quiet-story', blueprint=None, status='pending', source_type='image')

    async def get_story(_):
        return story

    async def update_one(query, update):
        if story.blueprint:
            assert query['blueprint.production.revision'] == story.blueprint.production.revision
        fields = update['$set']
        if 'blueprint' in fields:
            story.blueprint = StoryBlueprint.model_validate(fields['blueprint'])
        else:
            story.blueprint.production = Production.model_validate(fields['blueprint.production'])
        if 'extracted_text' in fields:
            story.extracted_text = fields['extracted_text']
        return SimpleNamespace(matched_count=1)

    monkeypatch.setattr(routes.Story, 'get', get_story)
    monkeypatch.setattr(routes.Story, 'get_motor_collection', lambda: SimpleNamespace(update_one=update_one))
    speaker = {'id': 'narrator', 'name': 'કથાકાર', 'direction': 'Warm', 'visible': False}
    line = {'id': 'l1', 'speaker_id': 'narrator', 'text': 'થાળીમાં પાણી હતું.', 'direction': 'Soft'}
    script = {'title': 'પાણીની થાળી', 'speakers': [speaker], 'beats': [{'id': 'b1', 'action': 'A bird drinks', 'lines': [line]}], 'inventions': []}
    treatment = {'title': 'Quiet morning', 'opening': 'An empty bowl', 'pacing': 'Gentle', 'approach': 'Follow the bird'}
    shot = {'id': 's1', 'beat_id': 'b1', 'purpose': 'Reveal the water', 'framing': 'Wide', 'action': 'The bird lands',
            'location': 'Courtyard', 'character_ids': [], 'line_ids': ['l1'], 'sound': 'Wings'}
    script = Screenplay.model_validate(script).model_dump()
    line = script['beats'][0]['lines'][0]
    shot = Shot.model_validate(shot).model_dump()
    responses = {
        'SourceAnalysis': {'events': ['A girl leaves water for a bird'], 'character_goals': [], 'causes_of_ending': [], 'ambiguities': [], 'preserve': ['The bird drinks']},
        'Treatments': {'options': [treatment, {**treatment, 'title': 'Curious footprints'}]},
        'Screenplay': script, 'Critique': {'notes': []}, 'VisualPlan': {'shots': [shot], 'cast_designs': []},
    }
    fail_direct = False

    async def generate(schema, brief, **context):
        if schema.__name__ == 'VisualPlan' and fail_direct:
            raise RuntimeError('Provider unavailable')
        return schema.model_validate(responses[schema.__name__])

    monkeypatch.setattr(routes, 'generate', generate)
    app = FastAPI()
    app.include_router(routes.router)
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        revision = 0

        async def act(action, **payload):
            nonlocal revision
            result = await client.post('/stories/quiet-story/production', json={'action': action, 'revision': revision, **payload})
            assert result.status_code == 200, result.text
            state = result.json()
            revision = state['revision']
            return state

        await act('analyze', source=corrected)
        assert story.extracted_text == corrected
        await act('treatments')
        await act('draft', selected=1)
        await act('critique')
        await act('revise')
        await act('approve', script=script)
        assert (await act('direct'))['shots'] == [shot]

        line['text'] = 'ચકલીએ થાળીમાંથી પાણી પીધું.'
        assert not (await act('approve', script=script))['shots_stale']
        fail_direct = True
        failed = await act('direct')
        assert failed['failed_pass'] == 'direct'
        assert failed['approved_script'] == script
        assert failed['shots'] == [shot]
        fail_direct = False
        assert not (await act('direct'))['shots_stale']

        stale = await client.post('/stories/quiet-story/production', json={'action': 'analyze', 'revision': 1, 'source': source})
        assert stale.status_code == 409
        changed = await act('analyze', source=source)
        assert changed['approval_stale'] and changed['shots_stale']
        assert changed['approved_script'] == script
        assert not changed['treatments']
