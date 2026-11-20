"""Cloudflare reference generation and directed Gujarati speech over REST."""

import base64
import io
import wave
from datetime import datetime, timedelta, timezone

import httpx
from PIL import Image

from app.core.config import settings
from app.services.studio import local_path, style_reference


def style_swatch(image, name):
    """Sample the approved paintings without exposing their example cast to the model."""
    regions = {
        'Jackal': (.72, .12, .99, .45),
        'Mystical': (.62, .10, .99, .29),
        'Shiva': (.78, .10, .99, .30),
        'Stepwell': (.03, .12, .25, .49),
        'Barbarika': (.66, .12, .99, .24),
    }
    region = next((box for keyword, box in regions.items() if keyword in name), regions['Jackal'])
    w, h = image.size
    background = image.crop(tuple(round(value * (w if index % 2 == 0 else h)) for index, value in enumerate(region)))
    board = Image.new('RGB', (512, 512), (244, 232, 205))
    board.paste(background.resize((512, 400)), (0, 0))
    board.paste(image.crop((0, 0, w, round(h * .08))).resize((512, 112)), (0, 400))
    return board


class ProviderError(Exception):
    def __init__(self, message, retry_seconds=None):
        super().__init__(message)
        self.retry_seconds = retry_seconds


def check(response, provider):
    if response.is_success:
        return
    delay = None
    if response.status_code == 429:
        try:
            delay = max(30, int(response.headers.get('retry-after', '3600')))
        except ValueError:
            delay = 3600
        if provider == 'Cloudflare':
            try:
                if any(item.get('code') == 3036 for item in response.json().get('errors', [])):
                    current = datetime.now(timezone.utc)
                    delay = int(((current + timedelta(days=1)).replace(hour=0, minute=0, second=0) - current).total_seconds()) + 5
            except (ValueError, AttributeError):
                pass
    elif response.status_code >= 500:
        delay = 15
    try:
        body = response.json()
        detail = body.get('error', {}).get('message', '')
        if not detail and body.get('errors'):
            detail = body['errors'][0].get('message', '')
    except (ValueError, AttributeError):
        detail = ''
    for secret in (settings.gemini_api_key, settings.cloudflare_api_token):
        if secret:
            detail = detail.replace(secret, '[redacted]')
    message = detail[:300] or 'Check credentials, model access or usage limits.'
    error = ProviderError(f'{provider} returned HTTP {response.status_code}. {message}', delay)
    error.quota = response.status_code == 429
    raise error


async def generate_image(spec, destination):
    if not settings.cloudflare_account_id or not settings.cloudflare_api_token:
        raise ProviderError('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in server/.env.')
    if spec.get('style') not in ('folk-storybook-v4', 'folk-storybook-v5'):
        raise ProviderError('Choose Upgrade artwork before generating new images for this project.')
    references = [local_path(ref) for ref in spec.get('refs', [])]
    files = {key: (None, value) for key, value in {
        'prompt': spec['prompt'], 'width': '1024', 'height': '1024' if 'character' in spec else '576',
    }.items()}
    for index, path in enumerate(references):
        with Image.open(path) as image:
            image = image.convert('RGB')
            if index in spec.get('portrait_inputs', []):
                # New generated cast portraits have one centered, standing subject on plain paper.
                w, h = image.size
                image = image.crop((w // 5, 0, w * 4 // 5, h * 3 // 5))
            image.thumbnail((512, 512))
            buffer = io.BytesIO()
            image.save(buffer, format='PNG')
            files[f'input_image_{index}'] = ('reference.png', buffer.getvalue(), 'image/png')
    async with httpx.AsyncClient(timeout=150) as client:
        response = await client.post(
            f'https://api.cloudflare.com/client/v4/accounts/{settings.cloudflare_account_id}/ai/run/{settings.cloudflare_image_model}',
            headers={'Authorization': f'Bearer {settings.cloudflare_api_token}'},
            files=files,
        )
    check(response, 'Cloudflare')
    if response.headers.get('content-type', '').startswith('image/'):
        data = response.content
    else:
        body = response.json()
        result = body.get('result') or body
        if not result.get('image'):
            raise ProviderError('Cloudflare returned no image.')
        data = base64.b64decode(result['image'], validate=True)
    with Image.open(io.BytesIO(data)) as image:
        image.convert('RGB').save(destination, format='PNG')


async def generate_voice(spec, destination):
    if not settings.gemini_api_key:
        raise ProviderError('Set GEMINI_API_KEY in server/.env.')
    payload = {
        'model': spec['model'],
        'input': [{'type': 'user_input', 'content': [{'type': 'text', 'text': spec['text'],
            'annotations': [{'type': 'speech_metadata', 'style': spec['direction']}]}]}],
        'response_format': {'type': 'audio'},
        'generation_config': {'speech_config': [{'voice': spec['voice']}]},
    }
    async with httpx.AsyncClient(timeout=150) as client:
        response = await client.post('https://generativelanguage.googleapis.com/v1beta/interactions',
                                     headers={'x-goog-api-key': settings.gemini_api_key}, json=payload)
    check(response, 'Gemini TTS')
    blocks = [item for step in response.json().get('steps', []) if step.get('type') == 'model_output'
              for item in step.get('content', []) if item.get('type') == 'audio']
    if not blocks:
        raise ProviderError('Gemini returned no speech audio.')
    data = base64.b64decode(blocks[-1]['data'], validate=True)
    if data.startswith(b'RIFF'):
        destination.write_bytes(data)
    else:
        with wave.open(str(destination), 'wb') as output:
            output.setparams((1, 2, 24000, 0, 'NONE', 'not compressed'))
            output.writeframes(data)
