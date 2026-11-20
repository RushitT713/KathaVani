"""Connected production editing, media jobs, approvals and reusable sound library."""

import asyncio
import io
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, Field

from app.core import database
from app.models.production import Production, Screenplay, Shot, SoundPlacement
from app.services.jobs import enqueue
from app.services.rendering import probe
from app.services.screenplay import validate_script, validate_shots
from app.services.studio import digest, get_story, media_file, now, production_of, public, ready_asset, save_production, speakers, specification, web_path
from app.services.studio import dependency_snapshot, local_path

router = APIRouter(tags=['Studio'])


class Edit(BaseModel):
    upgrade_artwork: bool = False
    revision: int = Field(ge=0)
    source: str | None = Field(default=None, min_length=1, max_length=60000)
    title: str | None = Field(default=None, max_length=300)
    target_seconds: Literal[60, 90, 180] | None = None
    shots: list[Shot] | None = None
    sound_placements: list[SoundPlacement] | None = None


class Work(BaseModel):
    kind: Literal['screenplay', 'character', 'location', 'shot', 'line', 'audition', 'preview', 'export']
    target: str = ''
    revision: int
    action: Literal['analyze', 'treatments', 'draft', 'critique', 'revise', 'approve', 'direct', 'visuals'] | None = None
    selected: int | None = None
    script: Screenplay | None = None
    force: bool = False


@router.patch('/stories/{story_id}/studio')
async def edit(story_id: str, body: Edit):
    story = await get_story(story_id)
    existing = story.blueprint.production if story.blueprint else None
    p = existing.model_copy(deep=True) if existing else Production(artwork_version=5, source=story.extracted_text or story.raw_text)
    if body.source is not None and body.source.strip() != p.source:
        p = Production(artwork_version=p.artwork_version, source=body.source.strip(), title=p.title, target_seconds=p.target_seconds,
                       approved_script=p.approved_script, approval_stale=bool(p.approved_script), shots=p.shots, shots_stale=bool(p.shots))
    if body.upgrade_artwork:
        p.artwork_version = 5
    if not p.source.strip():
        raise HTTPException(422, 'Add story text before saving.')
    if body.title is not None:
        p.title = body.title
    if body.target_seconds is not None:
        if body.target_seconds != p.target_seconds and p.approved_script:
            p.approval_stale = True
            p.shots_stale = bool(p.shots)
            p.draft = None
            p.critique = None
            p.revised = False
            p.treatments = []
            p.selected = None
        p.target_seconds = body.target_seconds
    try:
        if body.shots is not None:
            if not p.approved_script or p.approval_stale:
                raise ValueError('Approve the current screenplay first.')
            validate_shots(body.shots, p.approved_script)
            p.shots_stale = False
            cast = speakers(p)
            if any(len(s.character_ids) > 2 or any(not cast[c]['visible'] for c in s.character_ids) for s in body.shots):
                raise ValueError('Each shot can show up to two visible characters.')
            p.shots = body.shots
            p.sound_placements = [item for item in p.sound_placements if item.shot_id in {shot.id for shot in p.shots}]
        if body.sound_placements is not None:
            ids = [item.id for item in body.sound_placements]
            if len(ids) != len(set(ids)) or any(item.shot_id not in {shot.id for shot in p.shots} for item in body.sound_placements):
                raise ValueError('Sound placements need unique IDs and known shots.')
            for item in body.sound_placements:
                if not await database.db.library.find_one({'id': item.library_id}):
                    raise ValueError('Select an existing library sound.')
            p.sound_placements = body.sound_placements
        return await save_production(story, p, body.revision)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get('/stories/{story_id}/studio')
async def state(story_id: str):
    story = await get_story(story_id)
    p = production_of(story)
    assets = await database.db.assets.find({'story_id': str(story.id)}).sort('created_at', -1).to_list(None)
    with dependency_snapshot():
        for asset in assets:
            try:
                asset['stale'] = digest(await specification(story, asset['kind'], asset['target'])) != asset['fingerprint']
            except ValueError:
                asset['stale'] = True
    active = ['queued', 'running', 'waiting']
    jobs = await database.db.jobs.find({'story_id': str(story.id), 'status': {'$in': active}}).to_list(None)
    jobs += await database.db.jobs.find({'story_id': str(story.id), 'status': {'$nin': active}}).sort('created_at', -1).limit(80).to_list(None)
    jobs.sort(key=lambda job: job['created_at'], reverse=True)
    cooldowns = {item['model']: item for item in await database.db.tts_cooldowns.find({'until': {'$gt': now()}}).to_list(None)}
    for job in jobs:
        cooldown = cooldowns.get(job.get('spec', {}).get('model'))
        if job['kind'] in ('line', 'audition') and job['status'] in ('queued', 'waiting') and cooldown:
            job['status'] = 'waiting'
            job['quota_blocked'] = True
            job['available_at'] = max(job['available_at'], cooldown['until'])
            job['error'] = 'Gemini voice quota reached. Voice generation will resume automatically after the cooldown.'
    worker = await database.db.worker_lock.find_one({'_id': 'provider'})
    return {'production': p, 'assets': [{key: value for key, value in public(a).items() if key != 'settings'} for a in assets],
            'jobs': [{key: value for key, value in public(j).items() if key != 'spec'} for j in jobs],
            'worker_online': bool(worker and worker.get('until') and worker['until'] > now())}


@router.post('/stories/{story_id}/jobs', status_code=202)
async def start(story_id: str, body: Work):
    story = await get_story(story_id)
    p = production_of(story)
    if body.revision != p.revision:
        raise HTTPException(409, 'Project changed. Reload before generating.')
    try:
        payload = {}
        if body.kind == 'screenplay':
            if not body.action:
                raise ValueError('Choose a screenplay step.')
            payload = {'action': body.action, 'selected': body.selected,
                       'script': body.script.model_dump() if body.script else None,
                       'source': p.source if body.action == 'analyze' else None}
            if body.script:
                validate_script(body.script)
        if body.kind == 'export':
            fingerprint = digest(await specification(story, 'preview', 'preview'))
            preview = await ready_asset(story.id, 'preview', 'preview', fingerprint)
            if not preview or not preview['approved']:
                raise ValueError('Render and approve the current preview first.')
        return public(await enqueue(story, body.kind, body.target, payload, body.force))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post('/stories/{story_id}/jobs/{job_id}/retry')
async def retry(story_id: str, job_id: str):
    await get_story(story_id)
    job = await database.db.jobs.find_one({'id': job_id, 'story_id': story_id})
    if not job:
        raise HTTPException(404, 'Job not found.')
    if job['status'] not in ('failed', 'waiting'):
        raise HTTPException(409, 'Only failed or waiting jobs can be retried.')
    # A screenplay failure can persist a new revision; create a fresh pass against that revision.
    if job['kind'] == 'screenplay':
        await database.db.jobs.update_one({'id': job_id}, {'$unset': {'dedupe': ''}})
        return public(await enqueue(await get_story(story_id), 'screenplay', job['target'], job['spec']['payload']))
    await database.db.jobs.update_one({'id': job_id}, {'$set': {'status': 'queued', 'attempts': 0, 'available_at': now(), 'error': None}})
    return {'status': 'queued'}


@router.post('/stories/{story_id}/assets/{asset_id}/approve')
async def approve(story_id: str, asset_id: str):
    story = await get_story(story_id)
    asset = await database.db.assets.find_one({'id': asset_id, 'story_id': story_id, 'status': 'ready'})
    if not asset:
        raise HTTPException(404, 'Asset not found.')
    try:
        if digest(await specification(story, asset['kind'], asset['target'])) != asset['fingerprint']:
            raise ValueError('This asset is outdated. Generate its current version first.')
        latest = await ready_asset(story_id, asset['kind'], asset['target'], asset['fingerprint'])
        if latest['id'] != asset['id']:
            raise ValueError('Approve the latest version of this asset.')
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    await database.db.assets.update_one({'id': asset_id}, {'$set': {'approved': True}})
    return {'approved': True}


@router.get('/stories/{story_id}/downloads/{asset_id}/{name}')
async def download(story_id: str, asset_id: str, name: str):
    await get_story(story_id)
    asset = await database.db.assets.find_one({'id': asset_id, 'story_id': story_id, 'kind': 'export', 'status': 'ready'})
    if not asset:
        raise HTTPException(404, 'Export not found.')
    url = asset['url'] if name == 'video' else asset.get('files', {}).get(name)
    if not url:
        raise HTTPException(404, 'Export file not found.')
    path = local_path(url)
    if not path.is_file():
        raise HTTPException(404, 'Export file is missing.')
    return FileResponse(path, filename='kathavani-' + name + path.suffix)


async def store_upload(file, story_id, audio=False):
    limit = 120 if audio else 30
    data = await file.read(limit * 1024 * 1024 + 1)
    if not data or len(data) > limit * 1024 * 1024:
        raise HTTPException(422, f'Upload a file between 1 byte and {limit} MB.')
    suffix = '.wav' if audio else '.png'
    path = media_file(story_id, suffix)
    temp = path.with_suffix('.upload')
    converted = path.with_name(path.stem + '.converted.wav')
    try:
        if audio:
            temp.write_bytes(data)
            info = await asyncio.to_thread(probe, temp)
            if not any(stream['codec_type'] == 'audio' for stream in info['streams']) or not 0 < info['duration'] <= 900:
                raise ValueError('Upload audio lasting at most 15 minutes.')
            from app.services.rendering import command
            await asyncio.to_thread(command, '-i', temp, '-vn', '-ac', 2, '-ar', 48000, converted)
            await asyncio.to_thread(probe, converted)
            converted.replace(path)
        else:
            with Image.open(io.BytesIO(data)) as image:
                if image.width < 128 or image.height < 128 or image.width * image.height > 40_000_000:
                    raise ValueError('Image dimensions must be at least 128px and at most 40 megapixels.')
                image.convert('RGB').save(temp, format='PNG')
            temp.replace(path)
            info = {}
        return path, info
    except Exception as exc:
        path.unlink(missing_ok=True)
        raise HTTPException(422, 'Could not read this media file. ' + str(exc)[:180]) from exc
    finally:
        temp.unlink(missing_ok=True)
        converted.unlink(missing_ok=True)


@router.post('/stories/{story_id}/assets/upload')
async def upload(story_id: str, kind: Literal['character', 'location', 'shot', 'line', 'thumbnail'] = Form(...),
                 target: str = Form(...), revision: int = Form(...), file: UploadFile = File(...)):
    story = await get_story(story_id)
    if production_of(story).revision != revision:
        raise HTTPException(409, 'Project changed. Reload before uploading.')
    try:
        spec = await specification(story, kind, target)
        path, info = await store_upload(file, story_id, kind == 'line')
        if digest(await specification(await get_story(story_id), kind, target)) != digest(spec):
            raise HTTPException(409, 'Project changed during upload. Try again.')
        asset = {'id': uuid4().hex, 'story_id': story_id, 'kind': kind, 'target': target, 'fingerprint': digest(spec),
                 'input_revision': revision, 'provider': 'upload', 'settings': spec, 'status': 'ready', 'approved': False,
                 'created_at': now(), 'url': web_path(path), 'duration': info.get('duration')}
        await database.db.assets.insert_one(asset)
        return public(asset)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get('/audio-library')
async def list_library():
    return [public(item) for item in await database.db.library.find().sort('created_at', -1).to_list(None)]


@router.post('/audio-library')
async def upload_sound(file: UploadFile = File(...), title: str = Form(...), tags: str = Form(''),
                       category: Literal['music', 'ambience', 'effect'] = Form('effect'),
                       licence: str = Form(...), attribution: str = Form('')):
    if not title.strip() or not licence.strip():
        raise HTTPException(422, 'Provide a sound title and licence.')
    path, info = await store_upload(file, 'library', True)
    item = {'id': uuid4().hex, 'title': title, 'tags': tags, 'category': category, 'licence': licence,
            'attribution': attribution, 'duration': info['duration'], 'url': web_path(path), 'created_at': now()}
    await database.db.library.insert_one(item)
    return public(item)
