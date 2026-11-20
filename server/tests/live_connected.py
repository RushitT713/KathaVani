"""Live smoke test using configured providers through the HTTP API and local worker.

Run with the API and worker running: python -m tests.live_connected
Outputs the resulting story IDs into server/.local/live-stories.json.
"""

import asyncio
import json
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]


async def main():
    async with httpx.AsyncClient(base_url='http://127.0.0.1:8000/api/v1', timeout=180) as client:
        async def api(method, url, **values):
            response = await client.request(method, url, **values)
            response.raise_for_status()
            return response.json()

        async def wait_job(story_id, job):
            if job['status'] == 'completed':
                return
            for _ in range(600):
                state = await api('GET', f'/stories/{story_id}/studio')
                current = next(item for item in state['jobs'] if item['id'] == job['id'])
                if current['status'] == 'completed':
                    return
                if current['status'] == 'failed':
                    raise RuntimeError(f"{current['kind']} {current['target']}: {current['error']}")
                await asyncio.sleep(2)
            raise TimeoutError('The worker did not finish the job.')

        ids_path = ROOT / 'server/.local/live-stories.json'
        ids = json.loads(ids_path.read_text()) if ids_path.exists() else {}
        names = [name for name in sys.argv[1:] if name in ('jackal', 'quiet')] or ['jackal', 'quiet']
        for name in names:
            if name == 'jackal':
                original = json.loads((ROOT / 'miscellaneous/first-review/jackal-and-crocodile/production.json').read_text(encoding='utf-8'))
                source = original['source']
            else:
                source = (ROOT / 'miscellaneous/first-review/quiet-story-gu.txt').read_text(encoding='utf-8')
            story_id = ids.get(name)
            if not story_id:
                story = await api('POST', '/stories/from-text', json={'raw_text': source})
                story_id = story['id']
                await api('PATCH', f'/stories/{story_id}/studio', json={'revision': 0, 'source': source, 'title': name + ' live verification', 'target_seconds': 60})
                ids[name] = story_id
                ids_path.write_text(json.dumps(ids, indent=2))
            url = f'/stories/{story_id}'
            state = await api('GET', url + '/studio')
            if state['production']['title'].endswith('live verification'):
                await api('PATCH', url + '/studio', json={'revision': state['production']['revision'],
                    'title': 'શિયાળ અને મગર' if name == 'jackal' else 'પાણીની થાળી'})

            async def work(kind, target, **values):
                state = await api('GET', url + '/studio')
                job = await api('POST', url + '/jobs', json={'kind': kind, 'target': target, 'revision': state['production']['revision'], **values})
                await wait_job(story_id, job)
                print(f'{name}: {kind} {target} OK', flush=True)

            for action, field in [('analyze', 'analysis'), ('treatments', 'treatments'), ('draft', 'draft'), ('critique', 'critique'), ('revise', 'revised'), ('approve', 'approved_script'), ('direct', 'shots')]:
                state = await api('GET', url + '/studio')
                p = state['production']
                if not p.get(field):
                    values = {'selected': 0} if action == 'draft' else {'script': p['draft']} if action == 'approve' else {}
                    await work('screenplay', action, action=action, **values)
            state = await api('GET', url + '/studio')
            p = state['production']
            for speaker in p['approved_script']['speakers']:
                if speaker['visible']:
                    await work('character', speaker['id'])
                    state = await api('GET', url + '/studio')
                    asset = next(a for a in state['assets'] if a['kind'] == 'character' and a['target'] == speaker['id'] and not a['stale'])
                    await api('POST', url + '/assets/' + asset['id'] + '/approve')
            for location in dict.fromkeys(shot['location'] for shot in p['shots']):
                await work('location', location)
            for shot in p['shots']:
                await work('shot', shot['id'])
            for beat in p['approved_script']['beats']:
                for line in beat['lines']:
                    await work('line', line['id'])
            state = await api('GET', url + '/studio')
            p = state['production']
            if any(shot['sound'] and not shot['omit_sound'] for shot in p['shots']):
                # Sound is explicitly omitted in this automated render check; the UI tests add an uploaded cue.
                await api('PATCH', url + '/studio', json={'revision': p['revision'], 'shots': [{**shot, 'omit_sound': True} for shot in p['shots']]})
            await work('preview', 'preview')
            state = await api('GET', url + '/studio')
            preview = next(a for a in state['assets'] if a['kind'] == 'preview' and not a['stale'])
            await api('POST', url + '/assets/' + preview['id'] + '/approve')
            await work('export', 'export')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    asyncio.run(main())
