"""S1e motion test — 10 s, 1280x720, 24 fps Warli scene rendered with Pillow/numpy and piped to FFmpeg.

Run (after compose.py and border.py): worker\\.venv\\Scripts\\python scripts/spikes/s1e/motion.py
Output: storage/spikes/s1e/motion-test.mp4 (+ subs.ass, motion.json)

Layers, back to front: wall (colour x plate texture, terracotta->maroon over the last 2 s) · plate paint (pans) ·
banyan (pans, sways +-1 deg) · sun (ochre accent, rotates) · birds · river lines (sine flow) · crocodile (swim_a/b @4 fps) ·
jackal (walk_a/b @6 fps + step bob, then talk_a/b on audio RMS + RMS bob + dotted sound arc) · border (FFmpeg overlay) · ASS subtitle.
The plate and banyan live in world space (they pan); characters, sky and river lines are screen space.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import time
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "storage" / "spikes" / "s1e"
CUT = OUT / "cutouts"
PLAIN = OUT / "cutouts-plain"
WAV = ROOT / "storage" / "spikes" / "s2" / "jackal.wav"
S2 = ROOT / "storage" / "spikes" / "s2" / "report.json"
BORDER = ROOT / "assets" / "style" / "warli-border.png"
HEIGHTS = json.loads((ROOT / "assets" / "style" / "warli-heights.json").read_text(encoding="utf-8"))
FONTS = ROOT / "assets" / "fonts"

W, H, FPS, DUR = 1280, 720, 24, 10.0
N = int(FPS * DUR)
PAD = 16  # outline/shadow padding baked into cutouts/ (compose.py)
TERRACOTTA, MAROON = np.array([139, 74, 43], np.float32), np.array([91, 26, 18], np.float32)
PAINT = (243, 237, 226)
OCHRE = (217, 164, 65)
TALK_START = 4.0
WALK_END = 4.0
STAGE_LEFT, STAGE_RIGHT = 0.30 * W, 0.75 * W

ASS = """[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Noto Sans Gujarati,43,&H00FFFFFF,&H00FFFFFF,&H60101010,&H60101010,-1,0,0,0,100,100,0,0,3,9,0,2,107,107,66,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""


def px(rel: float) -> float:
    return rel * HEIGHTS["basePx"] * H / HEIGHTS["frameH"]


def ts(t: float) -> str:
    cs = int(round(t * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def smoothstep(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


# ---------- assets
def load_sprite(role: str, *, height: float | None = None, width: float | None = None, scale: float | None = None):
    """Outlined sprite scaled so the *figure* (not the padding) has the requested size. Returns (img, f, figure_wh)."""
    plain = Image.open(PLAIN / f"{role}.png")
    if scale is None:
        scale = height / plain.height if height else width / plain.width
    full = Image.open(CUT / f"{role}.png")
    img = full.resize((max(1, round(full.width * scale)), max(1, round(full.height * scale))), Image.LANCZOS)
    return img, scale, (plain.width * scale, plain.height * scale)


def put(frame: Image.Image, spr: Image.Image, f: float, cx: float, base: float) -> tuple[float, float, float, float]:
    """Paste so the figure's bottom-centre sits at (cx, base). Returns the figure box (x0, y0, x1, y1)."""
    fig_w, fig_h = spr.width - 2 * PAD * f, spr.height - 2 * PAD * f
    x0, y0 = cx - spr.width / 2, base - (PAD * f + fig_h)
    frame.alpha_composite(spr, (round(x0), round(y0)))
    return (x0 + PAD * f, y0 + PAD * f, x0 + PAD * f + fig_w, base)


def audio_rms() -> tuple[np.ndarray, float, float]:
    with wave.open(str(WAV)) as w:
        sr, n = w.getframerate(), w.getnframes()
        x = np.frombuffer(w.readframes(n), np.int16).astype(np.float32) / 32768
    hop = sr // FPS
    frames = len(x) // hop
    rms = np.sqrt(np.mean(x[: frames * hop].reshape(frames, hop) ** 2, axis=1))
    rms = np.convolve(rms, np.ones(2) / 2, mode="same")  # 2-frame smoothing
    return rms, n / sr, float(np.percentile(rms, 95))


# ---------- procedural layers
def draw_sun(d: ImageDraw.ImageDraw, cx: float, cy: float, t: float) -> None:
    rot = math.radians(6 * t)
    r_disc, r0, r1, n = 24, 31, 50, 12
    for k in range(n):
        a = rot + k * 2 * math.pi / n
        half = math.pi / n * 0.45
        tip = (cx + r1 * math.cos(a), cy + r1 * math.sin(a))
        b1 = (cx + r0 * math.cos(a - half), cy + r0 * math.sin(a - half))
        b2 = (cx + r0 * math.cos(a + half), cy + r0 * math.sin(a + half))
        d.polygon([b1, tip, b2], fill=OCHRE + (255,))
    d.ellipse([cx - r_disc, cy - r_disc, cx + r_disc, cy + r_disc], fill=OCHRE + (255,))
    d.ellipse([cx - 9, cy - 9, cx + 9, cy + 9], fill=PAINT + (255,))


BIRDS = [  # (start time, duration, y, size, flap phase)
    (0.0, 8.5, 150, 24, 0.0),
    (1.2, 7.5, 190, 20, 1.7),
    (2.6, 7.0, 128, 17, 3.1),
]


def draw_birds(d: ImageDraw.ImageDraw, t: float) -> None:
    for t0, dur, y, s, ph in BIRDS:
        u = (t - t0) / dur
        if not 0 <= u <= 1:
            continue
        x = -40 + u * (W + 80)
        yy = y + 6 * math.sin(2 * math.pi * 0.4 * t + ph)
        flap = 0.25 + 0.55 * math.sin(2 * math.pi * 3 * t + ph)  # wing tip height
        d.line([(x - s, yy - s * flap), (x, yy), (x + s, yy - s * flap)], fill=PAINT + (255,), width=3, joint="curve")


def draw_river(d: ImageDraw.ImageDraw, t: float, ground: float) -> None:
    x_start = 560
    for i in range(5):
        y0 = ground + 52 + i * 26
        amp, k, w, ph = 4 + i % 2 * 2, 2 * math.pi / (150 + 25 * i), 2.2 + 0.3 * i, i * 1.3
        pts = [(x, y0 + amp * math.sin(k * x - w * t + ph)) for x in range(x_start + i * 30, W + 10, 8)]
        # dashed: draw segments with gaps so the flow reads
        for j in range(0, len(pts) - 1, 4):
            seg = pts[j:j + 3]
            if len(seg) > 1:
                fade = min(1.0, (seg[0][0] - x_start) / 160)
                d.line(seg, fill=PAINT + (int(220 * fade),), width=3)


def draw_sound_arc(d: ImageDraw.ImageDraw, fig_box, level: float) -> None:
    if level <= 0:
        return
    x0, y0, x1, y1 = fig_box
    cx, cy = x1 + 4, y0 + 0.2 * (y1 - y0)
    for i in range(3):
        r = 14 + 11 * i + 5 * level
        alpha = int(255 * min(1.0, level * 1.4) * (1 - 0.25 * i))
        for deg in range(-40, 41, 13):
            a = math.radians(deg)
            px_, py_ = cx + r * math.cos(a), cy + r * math.sin(a)
            rr = 2.4 - 0.3 * i
            d.ellipse([px_ - rr, py_ - rr, px_ + rr, py_ + rr], fill=PAINT + (alpha,))


# ---------- main
def main() -> None:
    t_start = time.time()
    ground = HEIGHTS["groundLine"] * H
    comp = json.loads((OUT / "compose.json").read_text(encoding="utf-8"))
    gl_src = comp["plate"]["groundLine"]["y"]
    paint_img = Image.open(OUT / "plate-paint.png")
    s = ground / gl_src  # scale the plate so its ground line lands on HEIGHTS.groundLine
    pw = round(paint_img.width * s)
    ph = round(paint_img.height * s)
    paint_img = paint_img.resize((pw, ph), Image.LANCZOS).crop((0, 0, pw, H))
    tex = Image.open(OUT / "plate-texture.png").resize((pw, ph), Image.BILINEAR).crop((0, 0, pw, H))
    paint = np.asarray(paint_img, np.float32)
    p_rgb, p_a = paint[..., :3], paint[..., 3:] / 255
    tex = np.asarray(tex, np.float32)[..., None] / 128
    pan = pw - W

    # sprites
    jh = px(HEIGHTS["jackal"])
    f_j = jh / Image.open(PLAIN / "jackal-talk_a.png").height  # one factor for all jackal frames
    jack = {r: load_sprite(r, scale=f_j)[0] for r in ["jackal-walk_a", "jackal-walk_b", "jackal-talk_a", "jackal-talk_b"]}
    croc_w = px(HEIGHTS["crocodileLength"])
    f_c = croc_w / Image.open(PLAIN / "crocodile-swim_a.png").width
    croc = {r: ImageOps.mirror(load_sprite(r, scale=f_c)[0]) for r in ["crocodile-swim_a", "crocodile-swim_b"]}
    tree, f_t, _ = load_sprite("banyan", height=px(HEIGHTS["tree"]))
    tpad = 40
    tree_p = Image.new("RGBA", (tree.width + 2 * tpad, tree.height + 2 * tpad), (0, 0, 0, 0))
    tree_p.paste(tree, (tpad, tpad))
    tree_pivot = (tree_p.width / 2, tpad + tree.height - PAD * f_t)
    TREE_WORLD_X = 640

    # audio
    rms, audio_len, p95 = audio_rms()
    thr = 0.35 * p95
    talk_end = TALK_START + audio_len

    # subtitles: split the jackal line at the first "!", timed by character share, snapped to the quietest frame nearby
    line = next(i for i in json.loads(S2.read_text(encoding="utf-8"))["items"] if i["name"] == "jackal")["text"]
    cut = line.index("!") + 1
    a_txt, b_txt = line[:cut].strip(), line[cut:].strip()
    guess = audio_len * len(a_txt) / (len(a_txt) + len(b_txt))
    lo, hi = int((guess - 0.5) * FPS), int((guess + 0.5) * FPS)
    split = (lo + int(np.argmin(rms[lo:hi]))) / FPS
    ass = ASS + f"Dialogue: 0,{ts(TALK_START)},{ts(TALK_START + split)},Sub,,0,0,0,,{a_txt}\n"
    ass += f"Dialogue: 0,{ts(TALK_START + split)},{ts(talk_end)},Sub,,0,0,0,,{b_txt}\n"
    (OUT / "subs.ass").write_text(ass, encoding="utf-8")

    rel = lambda p: os.path.relpath(p, OUT).replace("\\", "/")  # noqa: E731  (relative paths dodge the Windows drive colon in filters)
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
           "-loop", "1", "-i", rel(BORDER), "-i", rel(WAV),
           "-filter_complex",
           f"[1:v]scale={W}:{H},format=rgba[b];[0:v][b]overlay=0:0:shortest=1,ass=subs.ass:fontsdir={rel(FONTS)}[v];"
           f"[2:a]adelay={int(TALK_START * 1000)}:all=1,apad[a]",
           "-map", "[v]", "-map", "[a]", "-t", f"{DUR}", "-r", str(FPS),
           "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "motion-test.mp4"]
    proc = subprocess.Popen(cmd, cwd=OUT, stdin=subprocess.PIPE)

    log = {"mouthOpenFrames": 0, "voicedFrames": 0}
    hold, mouth_phase = 0, 0
    for n in range(N):
        t = n / FPS
        # world: wall + plate paint
        cam = pan * smoothstep(t / DUR)
        xi = int(round(cam))
        mix = smoothstep((t - 8.0) / 2.0)
        wall = (TERRACOTTA * (1 - mix) + MAROON * mix)[None, None] * tex[:, xi:xi + W]
        a = p_a[:, xi:xi + W]
        rgb = wall * (1 - a) + p_rgb[:, xi:xi + W] * a
        frame = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").convert("RGBA")

        # banyan: world space, sways +-1 deg about its base
        ang = 1.0 * math.sin(2 * math.pi * 0.25 * t)
        tr = tree_p.rotate(ang, resample=Image.BICUBIC, center=tree_pivot)
        frame.alpha_composite(tr, (round(TREE_WORLD_X - cam - tree_pivot[0]), round(ground - tree_pivot[1])))

        sky = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(sky)
        draw_sun(d, 1150, 150, t)
        draw_birds(d, t)
        draw_river(d, t, ground)
        frame.alpha_composite(sky)

        # crocodile: stage-right in the river, facing the jackal
        cr = croc["crocodile-swim_a" if (n // 6) % 2 == 0 else "crocodile-swim_b"]
        put(frame, cr, f_c, STAGE_RIGHT + 6 * math.sin(2 * math.pi * 0.3 * t), ground + 95 + 3 * math.sin(2 * math.pi * 0.5 * t))

        # jackal
        fx = ImageDraw.Draw(frame)
        if t < WALK_END:
            u = t / WALK_END
            cx = -100 + (STAGE_LEFT + 100) * u
            spr = jack["jackal-walk_a" if (n // 4) % 2 == 0 else "jackal-walk_b"]
            bob = 5 * abs(math.sin(math.pi * n / 4))
            put(frame, spr, f_j, cx, ground - bob)
        else:
            k = int((t - TALK_START) * FPS)
            level = 0.0
            if 0 <= k < len(rms):
                r = rms[k]
                if r > thr:
                    hold = 2
                    level = min(1.0, r / p95)
                elif hold > 0:
                    hold -= 1
                    level = min(1.0, r / p95)
            voiced = level > 0
            if voiced:
                log["voicedFrames"] += 1
                mouth_phase += 1
                open_ = (mouth_phase // 3) % 2 == 0  # alternate every 3 frames (8 fps) while voiced
            else:
                mouth_phase, open_ = 0, False
            log["mouthOpenFrames"] += int(open_)
            spr = jack["jackal-talk_b" if open_ else "jackal-talk_a"]
            box = put(frame, spr, f_j, STAGE_LEFT, ground - 6 * level)
            draw_sound_arc(fx, box, level)

        proc.stdin.write(frame.convert("RGB").tobytes())
    proc.stdin.close()
    rc = proc.wait()

    log.update({
        "ok": rc == 0, "renderSeconds": round(time.time() - t_start, 1), "frames": N, "size": [W, H], "fps": FPS,
        "plateScale": round(s, 4), "panPx": pan, "groundY": ground,
        "px": {"jackal": round(jh, 1), "crocodileLength": round(croc_w, 1), "tree": round(px(HEIGHTS["tree"]), 1)},
        "audioSeconds": round(audio_len, 3), "talk": [TALK_START, round(talk_end, 3)],
        "rmsP95": round(p95, 4), "rmsThreshold": round(thr, 4), "subtitleSplit": round(TALK_START + split, 2),
        "subtitle": [a_txt, b_txt],
    })
    (OUT / "motion.json").write_text(json.dumps(log, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(log, ensure_ascii=True, indent=1))


if __name__ == "__main__":
    main()
