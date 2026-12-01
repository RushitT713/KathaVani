# Storybook scene plan (`kathavani-storybook/1`)

The **storybook** motion style renders a video the way `bhasmasur_v3.mp4` was made: per scene, an **empty set**
image plus **cut-out figures** (a full image diffed against the same empty set), popped up like a pop-up book, breathing
and swaying, crossfading between poses, under a keyframed camera, with rain/glow/birds/leaves/ash, Gujarati
subtitles, music, ambience and sfx. Everything comes from one JSON plan. Code: `worker/kv_worker/render/storybook/`.
Example: `worker/fixtures/bhasmasur/plan.json` (Bhasmasura, the data equivalent of `reference/bhasmasur/scenes.py`).

## Top level
| key | default | meaning |
|---|---|---|
| `version` | `"kathavani-storybook/1"` | |
| `title` | `""` | |
| `fps` | `30` | |
| `xfade` | `0.7` | seconds of crossfade between scenes |
| `paint` | `[240,228,212]` | colour every figure, bird, leaf and raindrop is repainted with |
| `voice` | `{maxGap: 0.45, lufs: -16, tempo: {"*": 1.0}, prepare: true}` | voice prep per line: pauses longer than maxGap are shortened, `atempo` by speaker (`"*"` = everyone else), loudnorm |
| `lines` | required | `{L01: {speaker, text, audio, subtitle: true}}`. `audio` is a path (see Paths) |
| `music` | none | `{file, gainDb: -21, fade: 2.5}`, looped under the whole video |
| `scenes` | required | list, in order |

## Scene
| key | default | meaning |
|---|---|---|
| `id` | required | |
| `location` | required | the EMPTY set image (any size; Bhasmasura uses 1536×1024) |
| `lines` | `[]` | line ids, in order. Timing: `t = lead`; per line `t += extra[id]`, line = `[t, t+dur]`, `t = end + gap`; scene length = last end + `tail` |
| `lead`, `gap`, `tail` | `1.4`, `0.45`, `1.2` | seconds |
| `extra` | `{}` | `{lineId: extra pause before it}` |
| `cast` | `{}` | `{name: Actor}`, drawn in this order (later = in front) |
| `swaps` | `[]` | `[{character, image, at, x?, y?, xfade?}]` pose changes (crossfade) |
| `effects` | `[]` | see Effects; drawn in list order, before the actors unless `over: true` |
| `camera` | wide | see Camera |
| `titles` | `[]` | `[{text, size, y, from: 0, to: "end", fadeIn: 1.0, fadeOut: 0.7}]` big centred text (size in px @1080, y = top) |
| `ambience` | `[]` | `[{name | file, from: 0, to: "end", gainDb: -17, fade: 1.0}]` looped |
| `sfx` | `[]` | `[{name | file, at, gainDb: -8}]` |

`name` = a file in `assets/audio/ambience/` or `assets/audio/sfx/` without `.mp3` (`rain`, `wind`, `birds-day-2`, `whoosh-2`, `thud`, `cloth`…).

### Actor
`{image, x?, y?, enter: "popup" | "none", at: 0, pop: 0.75, phase: 0, xfade: 0.3, exit?: {at, dur}, ash?: {at, dur: 2.4}}`
- `image`: `{"cut": "<full image>", "index": n, "empty"?: "<empty>"}` = figure n (left → right) of cutout.diff(full,
  empty = the scene's location), at its painted x, y. A plain RGBA layer file needs `x`, `y` (top-left, set pixels).
- `scale` (actor and swap, default 1): resize the figure about its bottom-centre (the feet stay put; `x`, `y` stay the
  unscaled top-left). The compiler uses it to bring every figure to the plan's figure height.
- `enter: "popup"` at `at`: the hinge reveal (scaleY with overshoot, top widening 0.55 → 1). Default: `popup` if
  `at` is given, else on stage from the start.
- `phase` offsets the breathing (±1.2 %, 3.5 s) and sway (±0.4°, 5 s), so figures don't move in sync.
- `xfade`: crossfade time of this actor's pose swaps. `ash`: dissolve top-down into rising particles (no shadow).

### Time refs (`at`, `from`, `to`, `until`)
Seconds from the scene start, or `"L04"` (line start), `"L04+0.5"`, `"L04-0.1"`, `"L04.end"`, `"L04.end-0.6"`,
`"L11@0.55"` (55 % into the line), `"L01@0.45+0.4"`, `"end"`, `"end-2.5"` (scene end). The line must be in the scene.

### Effects
| type | params (defaults) |
|---|---|
| `rain` | `from 0, to "end", fade 1.5` (fade-out before `to`), `strength 1, seed 3, over true` |
| `sun` | warm glow `x (centre), y 120, r 260, strength .35, from 0, rise 2` (fade-in s), `wobble 0, speed .8, to?` |
| `birds` | `from 0, to "end", flock [[x0, y0, vx, phase]…]` or `dir "ltr"/"rtl", count 3, y 140, speed 68`; `h 34` |
| `leaves` | `count 14, region [x0,y0,x1,y1] (top band), wind 0, seed 1, from, to` |
| `stars` | twinkling glows `count 22, region, r 14, strength .6, seed 3` |
| `glow` | `target` (actor; `offset [dx,dy]` px from its top-left, default upper-middle) or `x, y`; `r 300, strength .8, color`. Pulse: `at, width 1.2` (peak at `at`, linear ±width). Steady: `from, to?, wobble, speed` |
| `flash` | white pulse: like glow, `r 700, strength 1, width .7, over true` |
| `ash` | `target, at, dur 2.4` (same as the actor's `ash`) |
| `shake` | camera shake `at, dur .6, amp [6,5], freq [41,37]` |

A target's position is taken from the pose it has at the effect's time (`at`, else `from`).

### Camera
`[{at, target: "wide" | actor | {x, y}, zoom: 1.0, offset?, travel: 1.5, until?, drift: 0.02}]`, keys in set pixels.
Each key is a **move** that arrives at `at` after `travel` seconds (cosine ease; it never starts before the previous
hold ends), then a **hold** until the next move starts. `until` makes the hold drift to `zoom + drift` by that time (a
slow push; negative = pull). Use a long `travel` for a slow establishing glide. `wide` = the full width,
bottom-aligned, zoom 1. An actor target aims at its pose's top-left + `offset` (default the upper-middle).

Framing rules (applied to every key, over its whole hold; bboxes come from the cut-out layers' alpha):
1. The target's **full figure** (raised hands, horns, crown … to the feet) is inside the frame with a 4 % margin at
   the top and sides. The zoom is min(requested, the largest zoom that fits it).
2. **Feet may sit behind the subtitle band** (as in v3), but stay inside the frame.
3. **Nobody is left partly in frame.** Another character more than 15 % inside is included (a two-shot: the frame
   shifts or zooms out); a smaller sliver is pushed fully out by shifting, or included when no shift can.
4. **Close-ups zoom at most 1.3**, more only for a small figure (up to the zoom where it fills half the frame
   height); point targets are capped at 1.3; `wide` is 1.0.

Timing rules:
- **Still during pop-ups:** no move or drift overlaps a pop-up (+ 0.1 s settle). A move finishes just before the
  pop-ups or starts right after them, whichever keeps its arrival nearer the planned time.
- **No waiting on an empty spot:** a move to a character that pops up before the next key starts after its pop-up.
- A framing almost identical to the previous hold keeps holding (no tiny move). The **same push twice** on a
  character (same point and zoom as its last push) is varied: +0.06 zoom, drift reversed.

Every retimed move, widened shot and varied push is a warning in the render report. **Framing check:** the render
samples every hold every 0.1 s and lists each character whose bbox the frame cuts (`framing` in the report:
character, scene, from–to, edges), and every character that a title's ink box (measured with libass) touches while
the title shows (`titleOverlaps`). The Bhasmasura fixture has neither (`tests/test_storybook_framing.py`). Put titles
in the sky and start them after the camera's last move.

## Paths
Plan paths are `<root>/<file>`: `images/…` and `voices/…` are the bundle folders (dashboard import) or the folders
given to the fixture script; `assets/…` is the repo `assets/`; anything else is relative to the plan file.

## Output
1920×1080 (preview 1280×720) at `fps`; subtitles burned by libass (Noto Serif Gujarati SemiBold, v3 size), from
line start − 0.15 s to end + 0.35 s with a dark gradient band; scenes joined by `xfade`; audio −14 LUFS / −1.5 dBTP.
Frames render in parallel (`STORYBOOK_PROCS`, default min(CPUs − 2, 10)).

## Dashboard
Final stage → Motion style **Storybook** → *Import plan bundle*: a `.zip` with `plan.json`, `images/` and
optionally `voices/` (a line without `audio` uses the project's voiced line of the same id).
