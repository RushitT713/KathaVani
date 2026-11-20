"""Local FFmpeg timeline assembly using measured speech and reusable sound files."""

import asyncio
import json
import math
import shutil
import subprocess
import tempfile
import textwrap
import wave
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

from app.core import database
from app.core.config import settings
from app.services.studio import ROOT, digest, local_path, production_of, ready_asset, specification, web_path


def command(*args):
    result = subprocess.run([settings.ffmpeg_path, '-hide_banner', '-loglevel', 'error', '-y', *map(str, args)],
                            capture_output=True, timeout=600)
    if result.returncode:
        raise ValueError('FFmpeg failed: ' + result.stderr.decode(errors='replace')[-700:])
    return result.stdout


def probe(path):
    result = subprocess.run([settings.ffprobe_path, '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)],
                            capture_output=True, timeout=30, check=True)
    data = json.loads(result.stdout)
    return {'duration': float(data.get('format', {}).get('duration', 0)), 'streams': data.get('streams', [])}


def decode(path):
    return np.frombuffer(command('-i', path, '-vn', '-ac', 2, '-ar', 48000, '-f', 'f32le', '-'), dtype='<f4').reshape(-1, 2).copy()


def stamp(seconds):
    ms = round(seconds * 1000)
    return f'{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}'


async def render_package(story, destination):
    p = production_of(story)
    images, voices, library, used_assets = {}, {}, {}, []
    for shot in p.shots:
        for kind, target in [('shot', shot.id), *[('line', line) for line in shot.line_ids]]:
            spec = await specification(story, kind, target)
            asset = await ready_asset(story.id, kind, target, digest(spec))
            if not asset:
                raise ValueError(f'Missing {kind} {target}.')
            (images if kind == 'shot' else voices)[target] = local_path(asset['url'])
            used_assets.append({key: value for key, value in asset.items() if key != '_id'})
    for placement in p.sound_placements:
        library[placement.library_id] = await database.db.library.find_one({'id': placement.library_id})
    thumb = await database.db.assets.find_one({'story_id': str(story.id), 'kind': 'thumbnail', 'status': 'ready'}, sort=[('created_at', -1)])
    return await asyncio.to_thread(assemble, p, images, voices, library, destination, thumb, used_assets)


async def export_package(story, destination):
    """Package exactly the approved cut without another encode."""
    fingerprint = digest(await specification(story, 'preview', 'preview'))
    preview = await ready_asset(story.id, 'preview', 'preview', fingerprint)
    if not preview or not preview['approved']:
        raise ValueError('Approve the current preview before exporting.')
    await asyncio.to_thread(shutil.copyfile, local_path(preview['url']), destination)
    files = {}
    for name, url in preview['files'].items():
        source = local_path(url)
        target = destination.with_suffix(source.suffix)
        await asyncio.to_thread(shutil.copyfile, source, target)
        files[name] = web_path(target)
    return {'duration': preview['duration'], 'files': files}


def assemble(p, images, voices, library, destination, thumbnail=None, used_assets=None):
    font = ROOT / 'server/resources/NotoSerifGujarati.ttf'
    if not font.exists():
        raise ValueError('Install server/resources/NotoSerifGujarati.ttf before rendering Gujarati titles.')
    destination.parent.mkdir(parents=True, exist_ok=True)
    lines = {line.id: line for beat in p.approved_script.beats for line in beat.lines}
    voice_data = {key: decode(path) for key, path in voices.items()}
    timing, captions, cursor = [], [], 0.0
    for shot in p.shots:
        at = cursor + shot.pause_before
        for line_id in shot.line_ids:
            samples = voice_data[line_id]
            duration = len(samples) / 48000
            chunks = textwrap.wrap(lines[line_id].text, width=44) or [lines[line_id].text]
            total = sum(len(chunk) for chunk in chunks)
            subtitle_at = at
            for chunk in chunks:
                length = duration * len(chunk) / total
                captions.append((subtitle_at, subtitle_at + length, chunk))
                subtitle_at += length
            timing.append({'type': 'line', 'id': line_id, 'start': at, 'duration': duration})
            at += duration + 0.15
        duration = max(shot.hold_seconds, at - cursor + shot.pause_after)
        duration = math.ceil(duration * 24) / 24
        timing.append({'type': 'shot', 'id': shot.id, 'start': cursor, 'duration': duration})
        cursor += duration
    if not p.shots or cursor > 900:
        raise ValueError('The assembled timeline must be between 1 and 900 seconds.')
    size = round(cursor * 48000)
    speech = np.zeros((size, 2), dtype=np.float32)
    sounds = np.zeros_like(speech)
    for item in timing:
        if item['type'] == 'line':
            data = voice_data[item['id']]
            rms = float(np.sqrt(np.mean(data * data)))
            data = data * (0.10 / max(rms, 0.001))
            start = round(item['start'] * 48000)
            speech[start:start + len(data)] += data
    for placement in p.sound_placements:
        shot_time = next(item for item in timing if item['type'] == 'shot' and item['id'] == placement.shot_id)
        data = decode(local_path(library[placement.library_id]['url']))
        available = round(shot_time['duration'] * 48000)
        offset = placement.offset if placement.anchor == 'offset' else max(0, shot_time['duration'] - len(data) / 48000) if placement.anchor == 'end' else 0
        offset = round(offset * 48000)
        available -= offset
        if available <= 0:
            raise ValueError('A sound offset falls outside its shot.')
        if placement.loop:
            data = np.tile(data, (math.ceil(available / len(data)), 1))
        data = data[:available] * (10 ** (placement.gain_db / 20))
        for seconds, reverse in ((placement.fade_in, False), (placement.fade_out, True)):
            count = min(len(data), round(seconds * 48000))
            if count:
                ramp = np.linspace(0, 1, count)[:, None]
                if reverse:
                    data[-count:] *= ramp[::-1]
                else:
                    data[:count] *= ramp
        start = round(shot_time['start'] * 48000) + offset
        sounds[start:start + len(data)] += data
    # Smooth the speech envelope over 100ms to duck the background without abrupt clicks.
    envelope = np.max(np.abs(speech), axis=1)
    blocks = np.pad(envelope, (0, (-len(envelope)) % 4800)).reshape(-1, 4800).max(axis=1)
    duck = np.interp(np.arange(size), np.arange(len(blocks)) * 4800, (blocks > 0.015).astype(float))
    mixed = speech + sounds * (1 - 0.72 * duck[:, None])
    peak = float(np.max(np.abs(mixed)))
    if peak > 0.95:
        mixed *= 0.95 / peak
    with tempfile.TemporaryDirectory(prefix='render-', dir=destination.parent) as folder:
        work = Path(folder)
        with Image.open(ROOT / 'miscellaneous/Art Style/The Jackal and Crocodile’s Riverside Tale.png') as reference:
            border = Image.new('RGBA', (1920, 1080))
            for y, box in ((0, (0, 0, reference.width, 81)), (991, (0, 856, reference.width, reference.height))):
                border.paste(reference.crop(box).resize((1920, 89)), (0, y))
            border.save(work / 'border.png')
        clips = []
        for index, shot in enumerate(p.shots):
            shot_time = next(item for item in timing if item['type'] == 'shot' and item['id'] == shot.id)
            count = round(shot_time['duration'] * 24)
            zoom = {'hold': '1.04', 'pan': '1.12', 'push-in': f'1.02+0.08*on/{count}', 'pullback': f'1.10-0.08*on/{count}'}[shot.camera]
            x = f'(iw-iw/zoom)*on/{count}' if shot.camera == 'pan' else '(iw-iw/zoom)/2'
            filters = (f"[0:v]scale=2560:1204:force_original_aspect_ratio=increase,crop=2560:1204,"
                       f"zoompan=z='{zoom}':x='{x}':y='(ih-ih/zoom)/2':d={count}:s=1920x902:fps=24,"
                       'pad=1920:1080:0:89[v];[v][1:v]overlay,format=yuv420p')
            output = work / f'clip-{index}.mp4'
            command('-i', images[shot.id], '-i', work / 'border.png', '-filter_complex', filters,
                    '-frames:v', count, '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', 20, output)
            clips.append(f"file '{output.name}'")
        (work / 'cut.txt').write_text('\n'.join(clips), encoding='ascii')
        with wave.open(str(work / 'mix.wav'), 'wb') as audio:
            audio.setparams((2, 2, 48000, 0, 'NONE', 'not compressed'))
            audio.writeframes((np.clip(mixed, -1, 1) * 32767).astype('<i2').tobytes())
        command('-f', 'concat', '-safe', 0, '-i', work / 'cut.txt', '-i', work / 'mix.wav', '-c:v', 'copy',
                '-af', 'loudnorm=I=-16:TP=-2:LRA=9,alimiter=limit=0.80:level=false', '-ar', 48000,
                '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', destination)
        command('-xerror', '-i', destination, '-f', 'null', '-')
        subtitle = destination.with_suffix('.srt')
        subtitle.write_text('\n\n'.join(f'{i+1}\n{stamp(start)} --> {stamp(end)}\n{text}' for i, (start, end, text) in enumerate(captions)) + '\n', encoding='utf-8')
        thumb_path = destination.with_suffix('.jpg')
        if thumbnail:
            command('-i', local_path(thumbnail['url']), '-vf', 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720', '-frames:v', 1, thumb_path)
        else:
            title = work / 'title.txt'
            title.write_text('\n'.join(textwrap.wrap(p.title or p.approved_script.title, 30)), encoding='utf-8')
            # Copy to a relative path to avoid Windows drive-colon escaping in filter arguments.
            shutil.copyfile(font, work / 'font.ttf')
            result = subprocess.run([settings.ffmpeg_path, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(images[p.shots[0].id]),
                '-vf', "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,drawbox=x=0:y=500:w=iw:h=220:color=black@0.65:t=fill,drawtext=fontfile=font.ttf:textfile=title.txt:expansion=none:fontsize=52:fontcolor=white:x=45:y=535:text_shaping=1",
                '-frames:v', '1', str(thumb_path)], cwd=work, capture_output=True, timeout=60)
            if result.returncode:
                raise ValueError('Gujarati thumbnail rendering failed. Check FFmpeg drawtext support.')
    measured = probe(destination)
    attribution = '\n'.join(dict.fromkeys(item.get('attribution', '') for item in library.values() if item.get('attribution')))
    description = p.source + '\n\n' + attribution
    upload = destination.with_suffix('.txt')
    upload.write_text((p.title or p.approved_script.title) + '\n\n' + description, encoding='utf-8')
    manifest = destination.with_suffix('.json')
    manifest.write_text(json.dumps({'production': p.model_dump(), 'timeline': timing, 'duration': measured['duration'],
                                   'target_seconds': p.target_seconds, 'attribution': attribution,
                                   'assets': used_assets or [], 'sounds': list(library.values())}, ensure_ascii=False, indent=2, default=str), encoding='utf-8')
    archive = destination.with_suffix('.zip')
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as package:
        for path, name in ((destination, 'video.mp4'), (subtitle, 'captions.gu.srt'), (thumb_path, 'thumbnail.jpg'),
                           (upload, 'upload.txt'), (manifest, 'project.json')):
            package.write(path, name)
    return {'duration': measured['duration'], 'files': {'captions': web_path(subtitle), 'thumbnail': web_path(thumb_path),
             'upload': web_path(upload), 'manifest': web_path(manifest), 'package': web_path(archive)}}
