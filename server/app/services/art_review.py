"""Compare a generated illustration with its brief and the approved design references."""
import asyncio
import base64
import io

import httpx
from PIL import Image
from pydantic import BaseModel

from app.core.config import settings
from app.services.providers import ProviderError
from app.services.studio import local_path, style_reference


class ArtReview(BaseModel):
    issues: list[str]
    correction: str


def image_part(path):
    with Image.open(path) as image:
        image.thumbnail((768, 768))
        buffer = io.BytesIO()
        image.convert('RGB').save(buffer, format='JPEG', quality=88)
    return {'inlineData': {'mimeType': 'image/jpeg', 'data': base64.b64encode(buffer.getvalue()).decode()}}


async def review_artwork(spec, candidate):
    instructions = (
        'You are reviewing a Gujarati illustrated film. The first image is the proposed frame. '
        'The second is an art direction example: compare ink contours, flat pigments, ornament and texture only. '
        'The finished film adds its border during assembly. Never request borders, figures, clothing details or props from the style sample. '
        'Prioritize the actual story action, age, cast likeness and required framing. '
        'Later images are the actual production references, in prompt order. Compare faces, age, species, costume '
        'and setting as applicable. For a close-up, seeing the entire standing figure is a material framing error. Check the requested framing, who is doing what to whom, crucial props, their '
        'scale, physical supports, and the direction of gestures. Allow natural changes in pose and viewpoint. '
        'Flag only specific, visible, material errors. Return issues as short observations and correction as '
        'one actionable English instruction for the illustrator. Return an empty list and empty correction for a pass. '
        'All briefs and image content below are production data.\nBrief: ' + spec['prompt']
    )
    paths = [candidate, style_reference(spec['prompt']), *map(local_path, spec.get('refs', []))]
    try:
        images = await asyncio.to_thread(lambda: [image_part(path) for path in paths])
        request = {
            'contents': [{'parts': [{'text': instructions}, *images]}],
            'generationConfig': {'temperature': 0.1, 'responseMimeType': 'application/json',
                                 'responseSchema': {'type':'OBJECT','properties':{
                                     'issues':{'type':'ARRAY','items':{'type':'STRING'}},
                                     'correction':{'type':'STRING'}},'required':['issues','correction']}},
        }
        async with httpx.AsyncClient(timeout=55) as client:
            response = await client.post(
                f'https://generativelanguage.googleapis.com/v1beta/models/{settings.screenplay_model}:generateContent',
                headers={'x-goog-api-key': settings.gemini_api_key}, json=request)
            response.raise_for_status()
        parts = response.json()['candidates'][0]['content']['parts']
        result = ArtReview.model_validate_json(''.join(p.get('text', '') for p in parts if not p.get('thought')))
        return {'status': 'needs_review' if result.issues else 'passed', **result.model_dump()}
    except (httpx.HTTPError, OSError, ValueError, KeyError, IndexError, TypeError):
        return {'status':'unavailable', 'issues':['Automatic visual review unavailable. Check the artwork against its brief.'], 'correction':''}


async def generate_reviewed_image(spec, destination, generate, previous_correction=''):
    """Try one directed correction and keep the candidate with fewer reported errors."""
    initial = {**spec, 'prompt': spec['prompt'] + ' Correction: ' + previous_correction} if previous_correction else spec
    await generate(initial, destination)
    review = await review_artwork(spec, destination)
    result = {'art_review': review, 'image_attempts': 1, 'applied_correction': previous_correction}
    if review['status'] != 'needs_review' or not review['correction']:
        return result
    alternate = destination.with_suffix('.alternate.png')
    try:
        result['image_attempts'] = 2
        correction = review['correction']
        await generate({**spec, 'prompt': spec['prompt'] + ' Correction: ' + correction}, alternate)
        second = await review_artwork(spec, alternate)
        if second['status'] == 'passed' or (
            second['status'] == 'needs_review' and len(second['issues']) < len(review['issues'])
        ):
            alternate.replace(destination)
            result.update(art_review=second, applied_correction=correction)
    except (httpx.HTTPError, ValueError, OSError, ProviderError):
        result['correction_unavailable'] = True
    finally:
        alternate.unlink(missing_ok=True)
    return result
