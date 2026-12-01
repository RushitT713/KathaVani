# Director plan (`kathavani-director/1`) — Phase 3 Scene Director

The director plan says, for every screenplay line, **which set we see, who is on screen, in which pose and where,
which effects play and what the camera does**. Gemini writes it after G2 (job `director.generate`: draft → code
checks + AI critique → one revision; `director.revise` = one more revision from a user note). It is stored on the
project as `project.director = {format, version, plan, checks, critique, model, at, approved, approvedAt, note}` and
shown read-only in Cast & World (storybook flow). The compiler (`worker/kv_worker/render/storybook/compile.py`)
turns it, plus the approved images and the voiced lines, into the storybook plan (`docs/STORYBOOK.md`).

Code: schema `server/src/lib/schemas/director.js`, checks `server/src/lib/directorChecks.js`, pipeline
`server/src/pipeline/director.js`, prompts `server/src/prompts/text-director*.md`. Example:
`worker/fixtures/bhasmasur/director.json` (Bhasmasura, written by hand to test the compiler).

## Shape
```
{ title_gu, opening_title_gu, moral_gu,
  characters: [{ id, name_gu, name_en, gender: male|female|other, kind: human|deity|animal|other,
                 design_prompt (< 40 words), voice (Gemini TTS voice name) }],
  locations:  [{ id, name_en, set_prompt }],
  scenes: [{ id, location, title_en, enter?: popup|none,
             beats: [{ id (unique in the plan), lines: [lineId…],
                       characters: [{ id, pose, position: left|centre-left|centre|centre-right|right, facing: left|right }] (≤ 3),
                       image_prompt, effects: [{ type, target }], camera: wide | two-shot | push:<id>,
                       offscreen?: [id…], transform?: { from, to, at } }] }] }
```

## Rules (errors block approval; warnings are shown)
| Rule | Level |
|---|---|
| Every screenplay line in exactly one beat, beats in screenplay order | error |
| ≤ 3 characters per beat, each at a different position, each a known character | error |
| Each scene at one known location; ids lowercase ascii; beat ids unique | error |
| Effects only from `rain sun birds leaves stars glow flash shake ash`; glow / flash / ash target a character in the beat | error |
| Camera `wide`, `two-shot` or `push:<character in the beat>` | error |
| Design prompt < 40 words; voice from the Gemini voice list; every speaking character has a design | error |
| A new beat at every speaker change and every emotion change (one speaker + one emotion per beat) | error |
| A scene with 3+ lines has 2+ beats | error |
| A character a **narrator** line names as acting (subject: bare, `-ે/-એ`, `-જી`) or acted on (object: `-ને`, `-થી`) is in the beat (or its `transform.to`), unless listed in `offscreen` (only remembered / talked about). A genitive (`-ની/-નો/-ના/-નું`, "Shiva's help") is not an action. Matched on the longest word of `name_gu`. | error |
| The same for a **dialogue** line naming someone as subject | warning |
| `transform`: `from` in the beat, `to` a known character not in the beat, `at` = a line of the beat (`L13`, `L13.end`, `L13@0.5`, optional `±s`) | error |
| 6–9 scenes; design prompt says "nothing in his/her hands"; set prompt says "no people"; a speaker is on screen; a two-shot has 2 characters; every location used | warning |

The critique (`text-director-critique.md`) also judges story logic, needless pose changes, impossible effects,
reverence for sacred figures and that the opening and ending scenes establish the place. Voices: an approved Cast &
World voice bible always wins over the model's choice; otherwise the plan's voice is used (approved with the plan).

**Models (review 2026-12-01: quality over speed).** Every pass (draft, critique, revision, repair, note) uses the
patient chain `generateTextPatient`: the strong models (`GEMINI_SCRIPT_MODEL`, 3.8-flash then 3.6-flash) are retried
round after round on 503/504/timeouts/rate limits with backoff 30 s, 60 s, 120 s… for up to ~10 min; only then (or at
once when all of them are out of daily quota) flash-lite answers. `director.models` records the model of every pass;
the dashboard shows it and marks a flash-lite pass.

## Images (storybook flow, `PlanImage` slots)
| Slot | Made by | Size |
|---|---|---|
| `design:<character>` | text → one figure (reference only) | 768×1024 |
| `set:<location>` | text → empty set, or **remove** (method B) from an uploaded FULL beat image | 1024×688 |
| `beat:<beat>` | **method A**: set + design refs + `image_prompt` + figure list → the set with the figures painted in | 1024×688 |
| `beat:<beat>_to` | a **transform**: an edit of the beat image (refs: `beat:<beat>` + `design:<to>`), `from` replaced by `to` at the same place | 1024×688 |
| `pose:<beat>-<character>` | only when the beat **needs a pose image** (below): the design → that one figure alone, plain red, 75 % of the height | 768×1024 |

**Recommended route (Phase 1b, 2026-12-01):** designs and sets via **Copy prompt → ChatGPT → Upload** (the copied
text is ChatGPT-ready: our prompt + the Warli style rules, no LoRA trigger; set prompts say "flat Warli, no
perspective, no platforms"). LoRA generation (Kaggle) stays available for every kind; beats and poses use it.

**Figure height:** plan field `figure_height` (fraction of the wide frame height = set width × 9/16; default 0.5,
editable in the dashboard). `plan.cutout` marks a beat's `needsPose` with each character whose cut-out is shorter than
60 % of that target in pixels; the server then adds a `pose:` slot for it (an orphan again when no longer needed).

Kaggle candidates: designs and sets (and remove) **2** each, beats and poses **1**; **28 steps** for all kinds (Phase 1b: 28 ≈ 50) (regenerate only the ones a human rejects).

A beat is exported only when its set and designs are approved. A beat image's worker step is `plan.cutout`
(cutout.diff against its set → layers). A new design/set image makes the beats that use it stale; a new plan version
makes slots whose prompt/refs changed stale and slots that left the plan orphans (kept, never deleted). Every slot:
Regenerate (= queue for the next Kaggle export) / Upload / Copy prompt / Approve. Kaggle exchange:
`kathavani-image-jobs/2` (manifest items with `kind: design|set|beat|pose|remove`) → `notebooks/kathavani_images_v2.ipynb`
→ results in the unchanged `kathavani-image-results/1` zip → `image.import`.

## Compiler (director plan → storybook plan)
- One storybook scene per director scene; its `location` = the `set:<location>` image; lines in beat order.
- A beat's figures = the cut-outs of its beat image against the set, matched to the beat's characters by position
  (same count: left→right order; more figures than characters: nearest to the position's x).
- Every figure is scaled about its feet (actor/swap `scale`) to `figure_height` × the frame height. With an approved
  `pose:<beat>-<character>` image the figure is cut from it (against a plain #9D1100 wall) instead and stands where the
  beat's figure stood (same feet point), at the same target height. G3 blocks while a needed pose image is missing.
- First appearance in a scene → pop-up (first beat: 0.6 s after the scene starts, staggered 0.45 s; later beats:
  0.3 s into the beat's first line). A later beat with a different image → pose swap at its first line. A character
  absent from every later beat of the scene → exit (0.6 s fade) when that beat starts.
- Scene `enter`: `popup` or `none` (the first beat's figures are already there, no whoosh). Default: `none` for a
  scene that returns to an earlier location, else `popup`. Later arrivals in the scene always pop up.
- `transform {from, to, at}`: at `at` the `from` actor swaps (0.6 s crossfade) to the `to` figure cut from
  `beat:<beat>_to` (matched at `from`'s position), a flash peaks 0.3 s later on it, plus a whoosh. One actor: from then
  on `to` answers to that actor in the scene (later beats, effects, `push:<to>`), so there is no exit/pop.
- Camera: scene start = wide (scene 1 = the top of the set, for the title); `wide` → wide; `two-shot` → the middle
  of the beat's figures at 1.15×; `push:<id>` → that character at 1.3× until the beat's last line ends (drift 0.02).
  The camera framing/timing rules (`docs/STORYBOOK.md` § Camera) apply on top. The last scene ends with a 2.5 s
  pull-out to the top of the set, then the moral title.
- Effects from tags with default parameters (rain over the beat, glow just after the target's pop-up or 0.8 s into
  the beat, flash mid-line, shake / ash 0.25 s into the beat with a thud).
- Titles: `opening_title_gu` + "કથાવાણી" over scene 1's sky; `moral_gu` + "— કથાવાણી —" after the last line (that
  line's own subtitle is dropped when it repeats the moral).
- Audio: music bed `indian-music-with-sitar-tanpura-and-sarangi` at −21 dB; ambience `birds-day-2` (or `rain` when
  the scene has rain); whoosh on pop-ups. Voice prep: tempo 1.12 narrator / 1.06 others, pauses squeezed to 0.45 s.
- The result is validated by `parse_plan`; the render report's framing check must show 0 clips and 0 titles over
  characters (Bhasmasura: both 0).
