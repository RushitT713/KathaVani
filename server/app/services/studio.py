"""Production dependencies, immutable asset versions, and optimistic edits."""

import hashlib
import json
import re
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

from app.core import database
from app.core.config import settings
from app.models.production import Production
from app.models.story import Story

ROOT = Path(__file__).resolve().parents[3]
STYLE_VERSION = 'pattachitra-kalamkari-v3'
STYLE = (
    'Indian folk art in animated Pattachitra-Kalamkari fusion. Bold black outlines on all '
    'characters and objects. Flat character colour fills, no gradients. Terracotta red, ochre '
    'gold, indigo blue, forest green, cream white. Expressive profile faces, large almond eyes '
    'and prominent noses. Ornamental jewellery and textile dots, circles, scallops. Decorative '
    'flat backgrounds, stylised trees and layered depth. Hand-painted subtle parchment texture. '
    'Use this story’s setting. Border-free artwork with generous composition margins.'
)
ART_DIRECTION = ('Ornamental Indian folk storybook illustration, Pattachitra–Kalamkari drawing technique. Thick hand-drawn black ink contours, flat terracotta, saffron, ochre, forest green, indigo and cream pigments, fine patterned surfaces and subtle parchment grain. Expressive almond eyes on human faces. Border-free composition.')
VOICES = ['Puck', 'Algenib', 'Kore', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Orus']
DEPENDENCIES = ContextVar('production_dependencies', default=None)


@contextmanager
def dependency_snapshot():
    token = DEPENDENCIES.set({})
    try:
        yield
    finally:
        DEPENDENCIES.reset(token)


def now():
    return datetime.now(timezone.utc)


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()


def public(document):
    return {key: value for key, value in document.items() if key not in ('_id', 'dedupe', 'lease_until', 'owner')}


def media_file(story_id, suffix):
    folder = Path(settings.media_dir).resolve() / str(story_id)
    folder.mkdir(parents=True, exist_ok=True)
    return folder / (uuid4().hex + suffix)


def web_path(path):
    return '/media/' + Path(path).resolve().relative_to(Path(settings.media_dir).resolve()).as_posix()


def local_path(url):
    if not url.startswith('/media/'):
        raise ValueError('Invalid local media URL.')
    root = Path(settings.media_dir).resolve()
    path = (root / url.removeprefix('/media/')).resolve()
    if not path.is_relative_to(root):
        raise ValueError('Invalid media path.')
    return path


async def get_story(story_id):
    try:
        story = await Story.get(story_id)
    except (ValueError, TypeError):
        story = None
    if not story:
        raise HTTPException(404, 'Story not found.')
    return story


def production_of(story):
    if not story.blueprint or not story.blueprint.production:
        raise HTTPException(422, 'Save this story as a production draft first.')
    return story.blueprint.production


def script_of(p):
    if not p.approved_script or p.approval_stale or p.shots_stale:
        raise ValueError('Approve the current screenplay and generate its shot plan first.')
    return p.approved_script


def speakers(p):
    script = script_of(p)
    result = {}
    character_index = 0
    for speaker in script.speakers:
        narrator = not speaker.visible or 'narr' in speaker.id.lower() or 'કથાકાર' in speaker.name
        default_voice = 'Sulafat' if narrator else VOICES[character_index % len(VOICES)]
        voice = speaker.voice if speaker.voice in ['Sulafat', *VOICES] else default_voice
        result[speaker.id] = {**speaker.model_dump(), 'visible': not narrator, 'voice': voice}
        if not narrator:
            character_index += 1
    return result


async def ready_asset(story_id, kind, target, fingerprint):
    cache = DEPENDENCIES.get()
    key = ('asset', str(story_id), kind, target, fingerprint)
    if cache is not None and key in cache:
        return cache[key]
    result = await database.db.assets.find_one(
        {'story_id': str(story_id), 'kind': kind, 'target': target, 'fingerprint': fingerprint, 'status': 'ready'},
        sort=[('created_at', -1)],
    )
    if cache is not None:
        cache[key] = result
    return result


def style_reference(prompt):
    folder = ROOT / 'miscellaneous' / 'Art Style'
    names = list(folder.glob('*.png'))
    if not names:
        raise ValueError('Art Style reference images are missing.')
    # Palette words such as "forest green" must not determine the scene reference.
    hint = prompt.removeprefix(STYLE).lower()
    terms = [(['battlefield', 'battle', 'warrior'], 'Barbarika'), (['shiva', 'parvati', 'mountain'], 'Shiva'),
             (['night', 'cave', 'stepwell'], 'Stepwell'),
             (['river', 'forest', 'animal', 'village', 'jackal', 'fox', 'crocodile', 'sparrow'], 'Jackal')]
    selected = 'Mystical'
    for words, name in terms:
        if any(word in hint for word in words):
            selected = name
            break
    return next((path for path in names if selected in path.name), names[0])


async def specification(story, kind, target):
    cache = DEPENDENCIES.get()
    key = ('specification', str(story.id), kind, target)
    if cache is not None and key in cache:
        return cache[key]
    result = await _specification(story, kind, target)
    if cache is not None:
        cache[key] = result
    return result


async def _specification(story, kind, target):
    p = production_of(story)
    script = script_of(p)
    cast = speakers(p)
    modern = p.artwork_version >= 4
    if kind == 'character':
        speaker = cast.get(target)
        if not speaker or not speaker['visible']:
            raise ValueError('Choose a visible character.')
        if modern:
            identity = speaker['appearance'].strip()
            if not identity or not any(c.isascii() and c.isalpha() for c in identity):
                raise ValueError('Add an English visual identity with species or character type in Cast.')
            if p.artwork_version == 5:
                return {'style': 'folk-storybook-v5', 'model': settings.cloudflare_image_model, 'character': identity,
                        'prompt': f"Character design for a Gujarati picture book. {identity}. One single full-length three-quarter portrait, head to toe, large enough to read the facial features. Relaxed natural stance against plain cream paper. Preserve species anatomy, age and costume. Confident brush contours, simplified shapes, opaque flat pigments and restrained hand-painted detail. {ART_DIRECTION}"}
            return {'style': 'folk-storybook-v4', 'model': settings.cloudflare_image_model, 'character': identity,
                    'prompt': f'{identity}. One subject, three consistent full-body views: front, side and three-quarter. Preserve natural species anatomy, proportions and markings in every view. Plain cream studio background. No text. {ART_DIRECTION}'}
        return {'style': STYLE_VERSION, 'model': settings.cloudflare_image_model, 'character': speaker['appearance'] or speaker['name'],
                'prompt': f"{STYLE} A production character model sheet of ONLY ONE character: {speaker['name']}. {speaker['appearance']}. Three full-body drawings of this SAME character side by side: front, profile, three-quarter. Plain empty cream background. No landscape, no trees, no other characters, no decorative border, no labels or lettering. Use reference 0 for paint texture, ink contours and palette ONLY; ignore its subjects and scene composition."}
    if kind == 'location':
        shot = next((s for s in p.shots if s.location == target), None)
        if not shot:
            raise ValueError('Unknown location.')
        if p.artwork_version == 5:
            descriptions = list(dict.fromkeys(s.location_description.strip() for s in p.shots
                                              if s.location == target and s.location_description.strip()))
            return {'style': 'folk-storybook-v5', 'model': settings.cloudflare_image_model,
                    'prompt': f"One full-bleed hand-painted storybook illustration of an unoccupied setting, {target}. The entire scene is painted. Setting details: {'; '.join(descriptions)}. "
                              "An empty, usable space. Establish a coherent floor plan, believable working surfaces, "
                              "human-scale fixtures and clear entrances. No people, panels, inset pictures, photographs or wall paintings. "
                              "Use heavy ink outlines on architecture, opaque flat earth pigments and patterned surfaces on aged paper."}
        if modern:
            return {'style': 'folk-storybook-v4', 'model': settings.cloudflare_image_model,
                    'prompt': f'Empty location: {shot.location_description or shot.location}. Depict only this setting and its specified fixtures. Convey time and weather through light and shadow. No figures or lettering. {ART_DIRECTION}'}
        return {'style': STYLE_VERSION, 'model': settings.cloudflare_image_model,
                'prompt': f'{STYLE} Empty establishing background: {shot.location}. {shot.location_description}. No people, no animals, no faces. Reference 0 supplies only paint texture, linework and palette; follow the requested location.'}
    if kind == 'shot':
        shot = next((s for s in p.shots if s.id == target), None)
        if not shot:
            raise ValueError('Unknown shot.')
        refs = []
        approved_cast = {}
        for character, member in cast.items():
            if member['visible']:
                desc = await specification(story, 'character', character)
                asset = await ready_asset(story.id, 'character', character, digest(desc))
                if not asset or not asset['approved']:
                    raise ValueError('Approve every visible character before generating shots.')
                approved_cast[character] = asset
        for character in shot.character_ids:
            asset = approved_cast.get(character)
            if not asset:
                raise ValueError('Approve every character sheet used in this shot first.')
            refs.append(asset['url'])
        if len(refs) > 2:
            raise ValueError('Split this shot into shots with at most two visible characters.')
        loc = await specification(story, 'location', shot.location)
        asset = await ready_asset(story.id, 'location', shot.location, digest(loc))
        if not asset:
            raise ValueError('Generate the location reference first.')
        if modern and not asset['approved']:
            raise ValueError('Approve the location before generating this shot.')
        if p.artwork_version == 5:
            framing = shot.framing.lower().replace('-', ' ')
            close = any(word in framing for word in ('close up', 'closeup', 'portrait', 'નજીક'))
            detail = any(word in framing for word in ('insert', 'extreme', 'detail'))
            composition = ('Fill the frame with the specified detail. Crop away everything outside it.' if detail else
                           'Tight head-and-shoulders crop. Face fills most of the frame; lower body is outside the picture.' if close else
                           'Compose to the specified shot size and angle.')
            portrait_inputs = []
            if close and not detail:
                for index, c in enumerate(shot.character_ids):
                    identity = cast[c]['appearance'].lower()
                    human = re.search(r'\b(human|woman|man|girl|boy|child|grandmother|grandfather)\b', identity)
                    if human and approved_cast[c]['provider'] == 'cloudflare':
                        portrait_inputs.append(index)
            staging = [f"Person or animal in reference {index + 1}: {cast[c]['appearance']}"
                       for index, c in enumerate(shot.character_ids)]
            if not refs:
                refs.append(asset['url'])
                staging.append("Reference 1 identifies the setting. Recompose it for the requested viewpoint.")
            return {'style': 'folk-storybook-v5', 'model': settings.cloudflare_image_model,
                    'refs': refs, 'portrait_inputs': portrait_inputs, 'location_asset': asset['id'],
                    'prompt': f"{shot.framing}. {composition} {shot.action} Setting: {shot.location_description or shot.location}. "
                              f"Objects and scale: {shot.props}. Spatial continuity: {shot.continuity}. "
                              + " ".join(staging) + " Draw the specified instant as a single new illustration. "
                              "Preserve each depicted subject's exact face, apparent age, species, silhouette and clothing colours. "
                              "Frame the gesture and its target clearly. " + ART_DIRECTION}
        refs.append(asset['url'])
        visual = shot.model_dump(include={'action', 'framing', 'location', 'location_description', 'props', 'continuity'})
        if modern:
            labels = [f"input_image_{i}: {cast[c]['name']} — {cast[c]['appearance']}" for i, c in enumerate(shot.character_ids)]
            labels.append(f"input_image_{len(refs)-1}: empty setting for {shot.location}.")
            return {'style': 'folk-storybook-v4', 'model': settings.cloudflare_image_model, 'refs': refs,
                    'prompt': f"One cinematic moment. {json.dumps(visual, ensure_ascii=False)}. {' '.join(labels)} Match the subject designs and setting. Show only the listed cast in action, with no lettering. {ART_DIRECTION}"}
        return {'style': STYLE_VERSION, 'model': settings.cloudflare_image_model, 'refs': refs,
                'prompt': f'{STYLE} One cinematic frame. Reference 0 is a style swatch ONLY. The next references are the character sheets; the last reference is the empty location. Include ONLY these named characters: {", ".join(cast[c]["name"] for c in shot.character_ids) or "none"}. Match their exact faces, species and costumes. {json.dumps(visual, ensure_ascii=False)}. No additional people or animals. No text.'}
    if kind in ('line', 'audition'):
        lines = [line for beat in script.beats for line in beat.lines]
        line = next((line for line in lines if (line.speaker_id if kind == 'audition' else line.id) == target), None)
        if not line:
            raise ValueError('This speaker has no spoken lines.')
        speaker = cast[line.speaker_id]
        return {'model': settings.tts_model, 'voice': speaker['voice'], 'text': line.text,
                'direction': f"Speak natural Gujarati. {speaker['direction']} {line.direction}"}
    if kind in ('preview', 'export'):
        assets = []
        for shot in p.shots:
            for asset_kind, asset_id in [('shot', shot.id), *[('line', line) for line in shot.line_ids]]:
                spec = await specification(story, asset_kind, asset_id)
                asset = await ready_asset(story.id, asset_kind, asset_id, digest(spec))
                if not asset:
                    raise ValueError(f'Missing current {asset_kind}: {asset_id}.')
                if asset_kind == 'shot' and asset.get('art_review', {}).get('status') in ('needs_review', 'unavailable') and not asset['approved']:
                    raise ValueError(f'Check and approve or regenerate {asset_id} in Frames before rendering.')
                assets.append(asset['id'])
        library = []
        for placement in p.sound_placements:
            item = await database.db.library.find_one({'id': placement.library_id})
            if not item:
                raise ValueError('A selected sound is missing from the library.')
            library.append(item['id'])
        thumbnail = await database.db.assets.find_one({'story_id': str(story.id), 'kind': 'thumbnail', 'status': 'ready'}, sort=[('created_at', -1)])
        snapshot = p.model_dump(exclude={'revision', 'failed_pass', 'pass_error', 'retry_seconds'})
        if not modern:
            snapshot.pop('artwork_version', None)
        return {'production': snapshot, 'assets': assets,
                'library': library, 'thumbnail': thumbnail['id'] if thumbnail else None, 'renderer': 'ffmpeg-v1'}
    if kind == 'thumbnail':
        return {'title': p.title or script.title}
    raise ValueError('Unknown asset kind.')


async def save_production(story, p, revision):
    p.revision = revision + 1
    existing = story.blueprint.production if story.blueprint else None
    query = {'_id': story.id, 'status': {'$ne': 'processing'}}
    query['blueprint.production.revision' if existing else 'blueprint.production'] = revision if existing else None
    if existing and existing.revision != revision:
        raise HTTPException(409, 'Project changed. Reload before saving.')
    data = {'blueprint.production': p.model_dump(mode='json'), 'extracted_text': p.source}
    if story.blueprint is None:
        from app.models.story import StoryBlueprint
        data = {'blueprint': StoryBlueprint(production=p).model_dump(mode='json'), 'extracted_text': p.source}
    result = await Story.get_motor_collection().update_one(query, {'$set': data})
    if not result.matched_count:
        raise HTTPException(409, 'Project changed. Reload before saving.')
    return p
