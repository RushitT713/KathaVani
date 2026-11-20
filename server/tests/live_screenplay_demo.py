"""Generate the second-story demo against the configured MongoDB and Gemini.

Run from server with `python -m tests.live_screenplay_demo`.
"""

import asyncio
import json
import os
from pathlib import Path

from httpx import ASGITransport, AsyncClient

from app.main import app


async def main():
    review = Path(__file__).parents[2] / 'miscellaneous/first-review'
    source = (review / 'quiet-story-gu.txt').read_text(encoding='utf-8').strip()
    async with app.router.lifespan_context(app), AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        story_id = os.environ.get('KATHAVANI_DEMO_STORY_ID')
        if not story_id:
            created = await client.post('/api/v1/stories/from-text', json={'raw_text': source})
            created.raise_for_status()
            story_id = created.json()['id']
        story_url = '/api/v1/stories/' + story_id
        print(f'Demo story: {story_id}', flush=True)
        response = await client.get(story_url)
        response.raise_for_status()
        state = (response.json()['blueprint'] or {}).get('production') or {}
        revision = state.get('revision', 0)

        async def run(action, **values):
            nonlocal revision
            for delay in (0, 3, 9):
                if delay:
                    await asyncio.sleep(delay)
                response = await client.post(story_url + '/production', json={'action': action, 'revision': revision, **values})
                response.raise_for_status()
                state = response.json()
                revision = state['revision']
                if not state['failed_pass']:
                    print(f'{action}: OK', flush=True)
                    return state
            raise RuntimeError(f"Gemini failed during {action}; see server logs.")

        corrected = source.replace('તૂટેલી', 'જૂની')
        if not state.get('analysis'):
            state = await run('analyze', source=corrected)
        if not state.get('treatments'):
            state = await run('treatments')
        if not state.get('draft'):
            state = await run('draft', selected=0)
        if not state.get('critique'):
            state = await run('critique')
        if not state.get('revised'):
            state = await run('revise')
        if not state.get('approved_script'):
            state = await run('approve', script=state['draft'])
        if not state.get('shots'):
            state = await run('direct')
        script = state['approved_script']
        script['beats'][0]['action'] += ' Hold briefly on the empty bowl.'
        assert (await run('approve', script=script))['shots_stale']
        final = await run('direct')
        reloaded = await client.get(story_url)
        reloaded.raise_for_status()
        assert reloaded.json()['extracted_text'] == corrected
        assert reloaded.json()['blueprint']['production'] == final
        (review / 'quiet-story-demo.json').write_text(json.dumps(final, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    asyncio.run(main())
