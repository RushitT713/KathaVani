"""Regressions for dependency selection and the real persistent queue."""

import os
import json
import tempfile
import wave
import zipfile
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient

from app.models.production import Beat, Line, Production, Screenplay, Shot, Speaker
from app.services import studio


def production():
    script = Screenplay(title='પાણીની થાળી', speakers=[Speaker(id='narrator', name='કથાકાર', direction='warm', visible=False),
        Speaker(id='bird', name='ચકલી', direction='gentle', appearance='Small brown sparrow')],
        beats=[Beat(id='b1', action='A bird finds water', lines=[Line(id='l1', speaker_id='narrator', text='ચકલીએ પાણી પીધું.', direction='calm')])], inventions=[])
    shot = Shot(id='s1', beat_id='b1', purpose='Reveal', framing='wide', action='A bird drinks', location='Courtyard',
                character_ids=['bird'], line_ids=['l1'], sound='')
    return Production(source='ચકલીએ પાણી પીધું.', approved_script=script, draft=script, revised=True, shots=[shot])


def test_style_selection_uses_scene_instead_of_palette_words():
    assert 'Shiva' in studio.style_reference(studio.STYLE + ' Shiva in a mountain temple').name
    assert 'Stepwell' in studio.style_reference(studio.STYLE + ' A night scene in a stepwell').name


@pytest.mark.asyncio
async def test_voice_change_preserves_character_fingerprint():
    p = production()
    story = SimpleNamespace(id='dependency-test', blueprint=SimpleNamespace(production=p))
    image = studio.digest(await studio.specification(story, 'character', 'bird'))
    audio = studio.digest(await studio.specification(story, 'line', 'l1'))
    p.approved_script.speakers[0].voice = 'Kore'
    assert studio.digest(await studio.specification(story, 'character', 'bird')) == image
    assert studio.digest(await studio.specification(story, 'line', 'l1')) != audio


def test_render_package_has_timed_captions_and_playable_video():
    import numpy as np
    from app.services.rendering import assemble, probe
    from app.core.config import settings

    folder = Path(settings.media_dir).resolve()
    folder.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=folder) as temporary:
        work = Path(temporary)
        voice = work / 'voice.wav'
        with wave.open(str(voice), 'wb') as stream:
            stream.setparams((1, 2, 24000, 0, 'NONE', 'not compressed'))
            samples = np.sin(np.arange(24000) * 2 * np.pi * 330 / 24000) * 2500
            stream.writeframes(samples.astype('<i2').tobytes())
        p = production()
        p.title = '100% કથાવાણી'
        image = studio.ROOT / 'miscellaneous/first-review/jackal-and-crocodile/art/river-reference.png'
        output = work / 'film.mp4'
        result = assemble(p, {'s1': image}, {'l1': voice}, {}, output)
        details = probe(output)
        video = next(s for s in details['streams'] if s['codec_type'] == 'video')
        audio = next(s for s in details['streams'] if s['codec_type'] == 'audio')
        assert (video['width'], video['height'], video['codec_name']) == (1920, 1080, 'h264')
        assert audio['codec_name'] == 'aac' and audio['channels'] == 2
        assert result['duration'] >= 3
        caption = output.with_suffix('.srt').read_text(encoding='utf-8')
        assert 'ચકલીએ પાણી પીધું.' in caption and '00:00:00,350 --> 00:00:01,350' in caption
        manifest = json.loads(output.with_suffix('.json').read_text(encoding='utf-8'))
        assert manifest['target_seconds'] == 90 and manifest['timeline'][0]['id'] == 'l1'
        with zipfile.ZipFile(output.with_suffix('.zip')) as archive:
            assert archive.testzip() is None
            assert set(archive.namelist()) == {'video.mp4', 'captions.gu.srt', 'thumbnail.jpg', 'upload.txt', 'project.json'}


@pytest.mark.asyncio
async def test_real_queue_and_asset_revisions(monkeypatch):
    uri = os.environ.get('KATHAVANI_TEST_MONGODB')
    if not uri:
        pytest.skip('Set KATHAVANI_TEST_MONGODB for persistent queue integration checks.')
    from app.core import database
    from app.core.config import settings
    from app.main import app
    from app.models.story import Story, StoryBlueprint
    from app.services.jobs import claim, enqueue, execute
    from app.services import providers
    from PIL import Image

    monkeypatch.setattr(settings, 'mongodb_uri', uri)
    monkeypatch.setattr(settings, 'mongodb_db_name', 'kathavani_queue_test')
    async with app.router.lifespan_context(app):
        await database.db.jobs.delete_many({})
        await database.db.worker_lock.delete_many({})
        story = Story(raw_text='A bird drinks', blueprint=StoryBlueprint(production=production()))
        await story.insert()
        calls = []

        async def image(spec, destination):
            calls.append(spec)
            Image.new('RGB', (256, 256), 'orange').save(destination, format='PNG')

        monkeypatch.setattr(providers, 'generate_image', image)
        one = await enqueue(story, 'character', 'bird')
        two = await enqueue(story, 'character', 'bird')
        assert one['id'] == two['id']
        job = await claim('first-worker')
        assert job['id'] == one['id']
        assert await claim('other-worker') is None
        await database.db.jobs.update_one({'id': job['id']}, {'$set': {'lease_until': studio.now() - timedelta(seconds=1)}})
        await database.db.worker_lock.update_one({'_id': 'provider'}, {'$set': {'until': studio.now() - timedelta(seconds=1)}})
        recovered = await claim('recovered-worker')
        assert recovered['id'] == one['id']
        await execute(recovered, 'recovered-worker')
        assert len(calls) == 1
        assert (await enqueue(story, 'character', 'bird'))['status'] == 'completed'

        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            url = f'/api/v1/stories/{story.id}'
            state = (await client.get(url + '/studio')).json()
            asset = state['assets'][0]
            assert (await client.post(url + '/assets/' + asset['id'] + '/approve')).status_code == 200
            queued = await enqueue(story, 'character', 'bird', force=True)
            old = await claim('recovered-worker')
            assert old['id'] == queued['id']
            edited = production()
            edited.approved_script.speakers[1].appearance = 'A blue bird'
            await studio.save_production(story, edited, 0)
            await execute(old, 'recovered-worker')
            assert (await database.db.jobs.find_one({'id': old['id']}))['status'] == 'failed'
            assert len(calls) == 1
            state = (await client.get(url + '/studio')).json()
            assert state['assets'][0]['stale']
            assert (await client.post(url + '/assets/' + asset['id'] + '/approve')).status_code == 409
            bad = await client.patch(url + '/studio', json={'revision': 0, 'title': 'Changed'})
            assert bad.status_code == 409
            work = await client.post(url + '/jobs', json={'revision': 1, 'kind': 'preview', 'target': 'preview'})
            assert work.status_code == 422

        from app.api.routes import production as screenplay_routes
        from app.models.production import SourceAnalysis
        class TemporaryFailure(Exception):
            code = 503

        calls_to_analyst = 0

        async def analyst(schema, brief, **context):
            nonlocal calls_to_analyst
            calls_to_analyst += 1
            if calls_to_analyst == 1:
                raise TemporaryFailure('Busy')
            return SourceAnalysis(events=['A bird drinks'], character_goals=[], causes_of_ending=[], ambiguities=[], preserve=[])

        monkeypatch.setattr(screenplay_routes, 'generate', analyst)
        current = await studio.get_story(str(story.id))
        pending = await enqueue(current, 'screenplay', 'analyze', {'action': 'analyze', 'source': current.blueprint.production.source})
        await execute(await claim('recovered-worker'), 'recovered-worker')
        waiting = await database.db.jobs.find_one({'id': pending['id']})
        assert waiting['status'] == 'waiting'
        assert waiting['spec']['revision'] == 2
        await database.db.jobs.update_one({'id': pending['id']}, {'$set': {'available_at': studio.now()}})
        await execute(await claim('recovered-worker'), 'recovered-worker')
        assert (await database.db.jobs.find_one({'id': pending['id']}))['status'] == 'completed'
        assert (await studio.get_story(str(story.id))).blueprint.production.analysis.events == ['A bird drinks']

        from app.services.providers import ProviderError

        async def exhausted(spec, destination):
            raise ProviderError('Daily image quota reached.', retry_seconds=3600)

        monkeypatch.setattr(providers, 'generate_image', exhausted)
        current = await studio.get_story(str(story.id))
        limited = await enqueue(current, 'character', 'bird')
        await execute(await claim('recovered-worker'), 'recovered-worker')
        waiting = await database.db.jobs.find_one({'id': limited['id']})
        assert waiting['status'] == 'waiting' and waiting['available_at'] > studio.now() + timedelta(minutes=59)
        monkeypatch.setattr(providers, 'generate_image', image)
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            assert (await client.post(f'/api/v1/stories/{story.id}/jobs/{limited["id"]}/retry')).status_code == 200
        await execute(await claim('recovered-worker'), 'recovered-worker')
        assert (await database.db.jobs.find_one({'id': limited['id']}))['status'] == 'completed'
@pytest.mark.asyncio
@pytest.mark.parametrize("artwork_version", [4, 5])
async def test_voice_only_production_and_cooldown(monkeypatch, artwork_version):
    """Exercise current jobs from artwork approval to export with a simulated provider reset."""
    uri = os.environ.get('KATHAVANI_TEST_MONGODB')
    if not uri:
        pytest.skip('Requires disposable local MongoDB')
    from app.core import database
    from app.core.config import settings
    from app.main import app
    from app.models.story import Story, StoryBlueprint
    from app.services import providers
    from app.services.jobs import claim, enqueue, execute
    from PIL import Image

    monkeypatch.setattr(settings, 'mongodb_uri', uri)
    monkeypatch.setattr(settings, 'mongodb_db_name', 'kathavani_queue_test')
    async with app.router.lifespan_context(app):
        for collection in (database.db.jobs, database.db.worker_lock, database.db.tts_cooldowns):
            await collection.delete_many({})
        p = production()
        p.artwork_version = artwork_version
        p.shots[0].sound = 'water'
        story = Story(raw_text=p.source, blueprint=StoryBlueprint(production=p))
        await story.insert()

        story = await studio.get_story(str(story.id))

        async def picture(spec, destination):
            Image.new('RGB', (256, 256), 'tan').save(destination)

        from app.services import art_review
        async def review(spec, candidate):
            return {'status':'passed', 'issues':[], 'correction':''}
        monkeypatch.setattr(art_review, 'review_artwork', review)
        calls = []
        async def speech(spec, destination):
            calls.append(spec)
            if len(calls) == 1:
                error = providers.ProviderError('quota', 60)
                error.quota = True
                raise error
            with wave.open(str(destination), 'wb') as output:
                output.setparams((1, 2, 24000, 0, 'NONE', ''))
                output.writeframes(bytes(48000))

        monkeypatch.setattr(providers, 'generate_image', picture)
        monkeypatch.setattr(providers, 'generate_voice', speech)
        async def do_next():
            job = await claim('pilot-test')
            assert job
            await execute(job, 'pilot-test')
            return await database.db.jobs.find_one({'id': job['id']})

        await enqueue(story, 'audition', 'narrator')
        assert (await do_next())['status'] == 'waiting'
        await enqueue(story, 'line', 'l1')
        assert await claim('pilot-test') is None
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            state = (await client.get(f'/api/v1/stories/{story.id}/studio')).json()
            queued_line = next(job for job in state['jobs'] if job['kind'] == 'line')
            assert queued_line['status'] == 'waiting' and queued_line['quota_blocked']
            assert 'resume automatically' in queued_line['error']
        for kind, target in [('character','bird'), ('location','Courtyard')]:
            await enqueue(story, kind, target)
            job = await do_next()
            assert job['status'] == 'completed'
            if kind == 'location':
                with pytest.raises(ValueError, match='Approve the location'):
                    await studio.specification(story, 'shot', 's1')
            await database.db.assets.update_one({'id': job['id']}, {'$set': {'approved': True}})

        spec = await studio.specification(story, 'shot', 's1')
        if artwork_version == 4:
            assert len(spec['refs']) == 2 and 'input_image_1' in spec['prompt']
        else:
            assert len(spec['refs']) == 1 and spec['location_asset']
            assert p.shots[0].action in spec['prompt'] and 'Small brown sparrow' in spec['prompt']
        await database.db.tts_cooldowns.update_many({}, {'$set': {'until': studio.now()}})
        await database.db.jobs.update_many({'status':'waiting'}, {'$set': {'available_at':studio.now()}})
        assert (await do_next())['status'] == 'completed'
        assert (await do_next())['status'] == 'completed'
        assert len(calls) == 2
        for kind, target in [('shot','s1'), ('preview','preview'), ('export','export')]:
            await enqueue(story, kind, target)
            job = await do_next()
            assert job['status'] == 'completed', job['error']
            if kind == 'preview':
                await database.db.assets.update_one({'id':job['id']}, {'$set':{'approved':True}})
        await enqueue(story, 'location', 'Courtyard', force=True)
        replacement = await do_next()
        await database.db.assets.update_one({'id':replacement['id']}, {'$set':{'approved':True}})
        assert spec != await studio.specification(story, 'shot', 's1')
        assert (await enqueue(story,'line','l1'))['status'] == 'completed'


@pytest.mark.asyncio
@pytest.mark.parametrize('corrected_status', ['passed', 'unavailable'])
async def test_art_correction_preserves_best_candidate(tmp_path, monkeypatch, corrected_status):
    from app.services import art_review
    spec = {'prompt': 'A child repairs a kite'}
    path = tmp_path / 'frame.png'
    prompts = []
    async def draw(candidate, destination):
        prompts.append(candidate['prompt'])
        destination.write_bytes(str(len(prompts)).encode())
    async def inspect(original, candidate):
        assert original == spec
        if candidate.read_bytes() == b'1':
            return {'status': 'needs_review', 'issues': ['Missing kite'], 'correction': 'Show the torn kite under her hands.'}
        return {'status': corrected_status, 'issues': [], 'correction': ''}
    monkeypatch.setattr(art_review, 'review_artwork', inspect)
    result = await art_review.generate_reviewed_image(spec, path, draw)
    assert result['image_attempts'] == 2 and 'torn kite' in prompts[1]
    assert path.read_bytes() == (b'2' if corrected_status == 'passed' else b'1')
    assert not path.with_suffix('.alternate.png').exists()
