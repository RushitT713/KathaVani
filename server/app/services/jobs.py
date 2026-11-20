"""Persistent single-provider queue. Leases allow recovery after worker interruption."""

import asyncio
from datetime import timedelta
from shutil import copyfile
from uuid import uuid4

import httpx
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core import database
from app.services.studio import digest, get_story, media_file, now, production_of, specification, web_path


async def enqueue(story, kind, target, payload=None, force=False):
    from app.services.studio import ready_asset
    payload = payload or {}
    if kind == 'screenplay':
        p = production_of(story)
        spec = {'revision': p.revision, 'payload': payload}
        pending = await database.db.jobs.find_one({'story_id': str(story.id), 'kind': kind, 'target': target,
            'spec.revision': p.revision, 'spec.payload': payload, 'status': {'$in': ['queued', 'running', 'waiting']}})
        if pending:
            return pending
    else:
        spec = await specification(story, kind, target)
    fingerprint = digest(spec)
    if not force and kind != 'screenplay':
        asset = await ready_asset(story.id, kind, target, fingerprint)
        if asset:
            return {'status': 'completed', 'asset_id': asset['id']}
    key = digest([str(story.id), kind, target, fingerprint])
    existing = await database.db.jobs.find_one({'dedupe': key})
    if existing:
        return existing
    job = {'id': uuid4().hex, 'story_id': str(story.id), 'kind': kind, 'target': target,
           'fingerprint': fingerprint, 'spec': spec, 'status': 'queued', 'attempts': 0,
           'created_at': now(), 'available_at': now(), 'error': None, 'dedupe': key}
    try:
        await database.db.jobs.insert_one(job)
    except DuplicateKeyError:
        return await database.db.jobs.find_one({'dedupe': key})
    return job


async def claim(owner):
    # A database-wide lease keeps requests sequential even with multiple local workers.
    await database.db.worker_lock.update_one({'_id': 'provider'}, {'$setOnInsert': {'until': now()}}, upsert=True)
    lock = await database.db.worker_lock.find_one_and_update(
        {'_id': 'provider', '$or': [{'until': {'$lte': now()}}, {'owner': owner}]},
        {'$set': {'owner': owner, 'until': now() + timedelta(seconds=90)}}, return_document=ReturnDocument.AFTER)
    if not lock:
        return None
    blocked_models = await database.db.tts_cooldowns.distinct('model', {'until': {'$gt': now()}})
    return await database.db.jobs.find_one_and_update(
        {'$nor': [{'kind': {'$in': ['audition', 'line']}, 'spec.model': {'$in': blocked_models}}], '$or': [{'status': {'$in': ['queued', 'waiting']}, 'available_at': {'$lte': now()}},
                 {'status': 'running', 'lease_until': {'$lt': now()}}]},
        {'$set': {'status': 'running', 'owner': owner, 'lease_until': now() + timedelta(seconds=90)}, '$inc': {'attempts': 1}},
        sort=[('created_at', 1)], return_document=ReturnDocument.AFTER)


async def heartbeat(job, owner):
    while True:
        await asyncio.sleep(20)
        await database.db.jobs.update_one({'id': job['id'], 'owner': owner, 'status': 'running'},
            {'$set': {'lease_until': now() + timedelta(seconds=90)}})
        await database.db.worker_lock.update_one({'_id': 'provider', 'owner': owner},
            {'$set': {'until': now() + timedelta(seconds=90)}})


async def execute(job, owner):
    from app.api.routes.production import ProductionAction, update_production
    from app.services.providers import ProviderError, generate_image, generate_voice
    from app.services.rendering import export_package, render_package, probe
    query = {'id': job['id'], 'owner': owner, 'status': 'running'}
    beat = asyncio.create_task(heartbeat(job, owner))
    try:
        story = await get_story(job['story_id'])
        if job['kind'] == 'screenplay':
            p = await update_production(job['story_id'], ProductionAction(**job['spec']['payload'], revision=job['spec']['revision']))
            if p.failed_pass:
                job['spec']['revision'] = p.revision
                await database.db.jobs.update_one(query, {'$set': {'spec.revision': p.revision}})
                raise ProviderError(p.pass_error or f'{p.failed_pass} failed. Retry the screenplay step.', p.retry_seconds)
        else:
            current = await specification(story, job['kind'], job['target'])
            if digest(current) != job['fingerprint']:
                raise ValueError('Inputs changed. Generate a new version from the current project.')
            suffix = '.mp4' if job['kind'] in ('preview', 'export') else '.wav' if job['kind'] in ('line', 'audition') else '.png'
            final = media_file(story.id, suffix)
            temporary = final.with_name(final.stem + '.part' + suffix)
            extra = {}
            if job['kind'] == 'export':
                extra = await export_package(story, temporary)
            elif job['kind'] == 'preview':
                extra = await render_package(story, temporary)
            elif job['kind'] in ('line', 'audition'):
                audition = None
                if job['kind'] == 'line':
                    audition = await database.db.assets.find_one({'story_id': job['story_id'], 'kind': 'audition',
                        'fingerprint': job['fingerprint'], 'status': 'ready'}, sort=[('created_at', -1)])
                if audition:
                    from app.services.studio import local_path
                    await asyncio.to_thread(copyfile, local_path(audition['url']), temporary)
                    extra['audition_id'] = audition['id']
                else:
                    await generate_voice(current, temporary)
                extra['duration'] = (await asyncio.to_thread(probe, temporary))['duration']
            else:
                if current.get('style') == 'folk-storybook-v5':
                    from app.services.studio import ready_asset
                    from app.services.art_review import generate_reviewed_image
                    previous = await ready_asset(story.id, job['kind'], job['target'], job['fingerprint'])
                    correction = (previous or {}).get('art_review', {}).get('correction', '')
                    extra = await generate_reviewed_image(current, temporary, generate_image, correction)
                else:
                    await generate_image(current, temporary)
            latest = await get_story(job['story_id'])
            if digest(await specification(latest, job['kind'], job['target'])) != job['fingerprint']:
                raise ValueError('Inputs changed during generation. The new result was not selected.')
            if not await database.db.jobs.find_one(query):
                return
            temporary.replace(final)
            await database.db.assets.update_one({'id': job['id']}, {'$setOnInsert': {
                'id': job['id'], 'story_id': job['story_id'], 'kind': job['kind'], 'target': job['target'],
                'fingerprint': job['fingerprint'], 'input_revision': production_of(story).revision,
                'settings': current, 'provider': 'ffmpeg' if job['kind'] in ('preview', 'export') else 'gemini' if job['kind'] in ('line', 'audition') else 'cloudflare',
                'status': 'ready', 'approved': False, 'url': web_path(final), 'created_at': now(), **extra,
            }}, upsert=True)
        await database.db.jobs.update_one(query, {'$set': {'status': 'completed', 'error': None}, '$unset': {'dedupe': ''}})
    except Exception as exc:
        retry = getattr(exc, 'retry_seconds', None)
        if isinstance(exc, httpx.RequestError):
            retry = 15
        if getattr(exc, 'quota', False) and job['kind'] in ('line', 'audition'):
            until = now() + timedelta(seconds=retry or 3600)
            await database.db.tts_cooldowns.update_one({'_id': job['spec']['model']},
                {'$max': {'until': until}, '$set': {'model': job['spec']['model']}}, upsert=True)
        status = 'waiting' if retry and job['attempts'] < 4 else 'failed'
        delay = retry if retry and retry >= 3600 else (retry or 0) * min(job['attempts'], 4)
        # Keep exception detail local without ever including authorization headers or request URLs.
        message = str(exc.detail) if hasattr(exc, 'detail') else str(exc) if not isinstance(exc, httpx.RequestError) else 'Provider connection failed.'
        await database.db.jobs.update_one(query, {'$set': {'status': status, 'error': message[:500],
                                                          'available_at': now() + timedelta(seconds=delay)}})
    finally:
        beat.cancel()
        await asyncio.gather(beat, return_exceptions=True)
        await database.db.worker_lock.update_one({'_id': 'provider', 'owner': owner}, {'$set': {'until': now()}})
