# Kathavani — Prompt & Model Contract Spec

These prompts are **product requirements**. Implement them as template files in `server/src/prompts/` (one `.md`/`.txt` per prompt with `{{placeholders}}`), never as strings scattered through code. Every LLM call that returns data must use **structured output** (Gemini `responseMimeType: "application/json"` + `responseSchema`) and be validated with **zod** on receipt. On validation failure: retry once with the validation error appended; then fail the job with a readable error.

Model IDs are env-configurable. Claude Code must check the current Gemini API docs for exact model IDs, free-tier availability and request shapes before implementing a provider. `miscellaneous/first-review/gemini-tts-audition.py` is a known-working reference for the **TTS request shape only**.

---

## 1. Style preset — "Warli" (seed into `StylePreset`)

Chosen in S1d, refined in S1e (DECISIONS). The prompt texts below are the S1e texts (`scripts/spikes/s1e/input.json`), proven on Klein 4B.
**Ornamental Folk is retired: available only via manual upload.** Its templates (`style-character.md`, `swatch-note.md`, `identity-note.md`, `image-style-plate.md`) and `assets/style/style-swatch.png` are not used by the Warli pipeline. **Warli uses no style reference image:** STYLE_CORE alone carries the style. Any future style reference must contain no characters or animals.

Templates: `style-core.md`, `character-frame.md`, `pair-note.md`, `avoid.md`, `avoid-plate.md`.
```
STYLE_CORE (every generated image):
Warli tribal painting: solid white pigment figures on a flat mud wall. Figures built from geometric shapes: circle head, two solid white triangles joined at the tips for the torso, thin stick limbs. Large animals have patterned bodies (crosshatch, dots, zigzag lines inside a white outline). Only white paint, slightly uneven hand-painted brush texture, flat, no perspective, no shading, no gradients, no text, no border, no frame. Animals may have a simple profile eye and mouth.

CHARACTER_FRAME (sheets, pose frames):
Plain flat red mud wall background (#9D1100) with nothing else on it. Exactly one figure, full body, centred, side profile facing right.

PAIR_NOTE (every _b frame; image 1 = its _a frame):
Image 1 is this exact figure. Keep the same figure, same size, same position, same proportions, same pattern and same brush texture; change only {{pair.change}}

AVOID (characters, props; Klein has no negative prompt):
No border, no frame, no text, no letters, no symbols, no watermark, no shadow, no other figures.

AVOID_PLATE (plates; never says "panel"):
No frame, no margins, no huts, no trees, no people, no human figures, no stick figures, no animals, no birds, no symbols, no letters, no pattern band.
```

### 1.1 Palette (render-time, never in prompts except the generation wall #9D1100)
| Token | Hex | Use |
|---|---|---|
| `wall.day` | `#9D1100` red | default mood; also the wall every image is made on. Sampled 2026-11-23 as the median wall of the three ChatGPT plates (terracotta `#8B4A2B` is retired); a plate's own wall is the day wall as is |
| `wall.drama` | `#56150D` dark red | danger, betrayal, climax: the day red at 0.55 × value and 0.85 × saturation (HSV) |
| `wall.night` | `#1F3557` indigo | night, sleep, secrecy |
| `paint` | `#F3EDE2` | every figure, prop and plate stroke (set by the cut-out, not trusted from the image) |
| `accent` | ochre `#D9A441` or saffron `#E07A2E` | **ONE per story** (`Project.style.accent`): fire, lamp, sound arc. Only procedural elements use it; every image, prop and sprite is white-only (no coloured-prop exception since 2026-11-23). |

### 1.2 Scale table — `assets/style/warli-heights.json`
Heights relative to a human (`human: 1.0` = `basePx` 300 at `frameH` 1080): `jackal 0.7`, `crocodileLength 1.1` (a width), `hut 1.3`, `tree 2.2`. `groundLine 0.70` = the frame row (fraction of height) where every base stands in a wide shot. New characters/props add a key here (the analyse step proposes `heightKey` + value; the user confirms at G3).

### 1.3 Border — `assets/style/warli-border.png`
Procedural (S1e `border.py`): 1920×1080 RGBA, 64 px top and bottom bands, dark-wall fill, alternating triangles with dots, thin rules, centre alpha 0. Overlaid at render time; never generated.

---

## 2. Image prompt templates (Cloudflare FLUX.2 Klein 4B)

Reference images are passed in a fixed order and the prompt names them. Every generated image is a **cut-out source** (white paint on the #9D1100 wall), except plates. Nothing is generated in any mood colour other than day.

### 2.1 Character sheet (refs: none) — 1024×1024 (long animals 1024×512)
```
{{STYLE_CORE}}
{{CHARACTER_FRAME}}
Subject: {{character.visualDescription}}.
Pose: standing, neutral, mouth closed.
{{AVOID}}
```
2 seeds per character; the user picks one at G3. The sheet is the identity ref for every `_a` frame and single.

### 2.2 Pose `_a` frame or single (refs: [approved sheet])
```
{{STYLE_CORE}}
Image 1 shows this exact figure: keep the same character, {{signatureFeatures}} and style; change only the pose.
Pose: {{pose.description}}.
{{CHARACTER_FRAME}}
Subject: {{character.visualDescription}}.
{{AVOID}}
```

### 2.3 Pose `_b` frame (refs: [approved `_a` frame]) — same size and seed as `_a`
```
{{STYLE_CORE}}
{{PAIR_NOTE}}          ({{pair.change}} from the vocabulary below)
{{CHARACTER_FRAME}}
Subject: {{character.visualDescription}}.
{{AVOID}}
```
The `_b` is an **edit** of the `_a` (S1e: Klein changes only the named part), so the two frames swap without jitter. The cut-out crops both frames of a pair with **one shared box**. A `_b` is never generated from an unapproved `_a`.

**Pose vocabulary** (the shot planner and manifest may only use these):
| Kind | Name | `_a` description | `_b` change |
|---|---|---|---|
| pair | `talk` | standing upright, one front paw/hand raised in a talking gesture, mouth closed | the jaw: the mouth is now wide open, the lower jaw dropped as if speaking. Everything else is identical. |
| pair | `walk` | walking to the right, left leg forward, right leg back, arms swinging | the legs and arms: now the right leg steps forward and the left leg is back, arms swung the opposite way. Head, torso and tail are identical. |
| pair | `swim` | swimming: legs swept back along the body, tail straight | the legs only: the same legs now point forward as if paddling. No fins, no flippers, no shadow. Head, jaw, body, tail and pattern are identical. |
| pair | `run` | running to the right, legs stretched front and back | the legs: now gathered under the body mid-stride. Everything else is identical. |
| single | `scared` | crouching low, knees bent, both front paws/hands raised in front of the face, tail tucked | — |
| single | `happy` | standing, arms raised high in joy | — |
| single | `sad` | standing, head bowed, shoulders and arms hanging | — |
| single | `angry` | leaning forward, one arm thrust out, legs braced | — |
| single | `sit` | sitting on the ground, legs folded | — |

`talk_a` doubles as the idle/neutral frame. Use `swim` only for aquatic characters.

### 2.4 Prop (refs: none) — 768×1024 tall props (tree, well), 1024×768 wide props (cart, melon patch, hut row)
```
{{STYLE_CORE}}
Plain flat red mud wall background (#9D1100) with nothing else on it. Exactly one object, centred, whole object visible, no ground line under it.
Subject: {{prop.description}}. No people, no animals, no birds, no creatures.
{{AVOID}}
```
Examples: hut, banyan tree, well, cart, melon patch, boat. The cut-out crops any ground stroke the prop still paints (S1e banyan) so it doesn't double the plate's ground line. Props are placed by `anchor` and sized by the height table × shot size.

### 2.5 Location plate (refs: none) — 2048×768 (fallbacks 1920×768, 1536×640)
```
{{STYLE_CORE}}
A wide horizontal Warli wall painting on a flat red mud wall (#9D1100). A clear straight horizontal white ground line runs across the whole width. Below the ground line, {{location.band}}. A few small white grass tufts stand on the ground line. Everything above the ground line is empty plain wall.
Full-bleed, edge-to-edge painting.
{{AVOID_PLATE}}
```
`location.band` = `a band of wavy white river lines` (river) · `rows of short white field strokes` (field) · `a few scattered white dots of earth` (path, courtyard). **A plate holds only the ground line, the band and minimal grass: no huts, trees, figures, symbols, letters or pattern band.** Huts and trees are props (§2.4), so the height table controls their scale.
After generation: the frame detector (wall-margin rule: a margin within 25 of the wall key is wall, not a frame) → **ground-line detection** (the prompt can't place it; S1e got 55 % for a requested 80 %) → paint/texture split (§2.7). Klein sometimes ignores "no figures" (S1e: 1 of 2): the judge's `extraFigures` check → retry.
One plate per location. **No time-of-day variants:** mood is a render-time wall colour.

### 2.6 Interaction keyframe (refs: [sheet A, sheet B]) — rare
```
{{STYLE_CORE}}
Image 1 is {{A.name}}: {{A.visualDescription}}. Image 2 is {{B.name}}: {{B.visualDescription}}.
Paint exactly these two figures together on a plain flat red mud wall (#9D1100): {{interaction.description}}. Keep each figure exactly as in its reference. Do not mix their features. No ground line, no scenery.
{{AVOID}}
```
It is cut out like a character and composited onto the plate, never generated as a full scene with background. Default: stage the moment with two cut-outs (TASKS cut list).

### 2.7 Cut-out and plate processing (worker, no AI)
- **Cut-out** (every character frame, prop, interaction): brightness alpha (luma above the wall key, smoothstep, speck removal by opening) → RGB set to `paint` × brush texture (this enforces white-only: a red mouth or black nose dot drops out) → **3 px dark outline** (the current wall colour, darkened) + **soft shadow**, so white figures separate from a white-stroked plate. ~0.08 s per image.
- **Plate split:** paint alpha + a wall-luminance texture (cracks, mottling) normalised to its own median (the plates' median is the day wall #9D1100). At render the wall = `texture × mood colour`, paint on top. **The plate split also stores the ground line and the band** (rows of the river waves / field strokes / path dots under the ground stroke: `Location.plate.band`), so the compositor can seat an aquatic character in the river. Changing mood never regenerates.
- **Manual uploads** that are not white-on-wall (e.g. Ornamental Folk art) fall back to rembg (`isnet-general-use`).

### 2.8 Manual "Copy prompt" format (ChatGPT / Gemini app)
```
Attach these images in this order: 1) <file> (<role>), 2) <file> (<role>) ...
Then paste:
<the same prompt text as above>
Output: one image, {{aspect}}, white paint on a plain red wall, no border.
```

---

## 3. Text prompts (Gemini, structured output)

All system prompts begin with:
```
You are the story editor of Kathavani, a Gujarati YouTube channel of illustrated folk stories for families. You write natural, spoken Gujarati as a skilled Gujarati storyteller would speak it: no Hindi vocabulary or Hindi grammar, no English words unless they are common in spoken Gujarati, no modern slang. Respect religious and scriptural material: traditional iconography, no mockery of deities or saints.
```

### 3.1 OCR (vision)
Input: page image. Output `{ text, confidence: low|medium|high, unreadable: [ {approxLocation, note} ] }`.
Instruction: transcribe exactly in Gujarati script; preserve paragraphs; do not modernise spelling; mark unreadable spans as `[?]`.

### 3.2 OCR cleanup
Output `{ cleanText, changes:[{before, after, reason}] }`. Fix only clear OCR errors (broken matras, split conjuncts, stray symbols). Never rewrite style or wording.

### 3.3 Analyse
Output:
```
{ summary_gu, summary_en,
  events:[{id, text}],
  characters:[{key, name_gu, name_en, kind, role, traits[], visualDescription_en, signatureFeatures[], heightKey, relHeight}],
  locations:[{key, name, description_en, band: river|field|path}],
  props:[{key, description_en, heightKey, relHeight, size: tall|wide}],
  themes[], tone, audienceNotes, suggestedAccent: ochre|saffron,
  sensitivity:{ involvesDeities:boolean, notes } }
```
`visualDescription_en` must be paintable as a **white Warli silhouette**: species/build, posture (upright like a person or on all fours), and 2–3 `signatureFeatures` readable in white outline (turban, pointed ears, bushy tail, crown, water pot). No colours, no facial detail beyond a profile eye. `relHeight` is relative to a human (1.0), matching `warli-heights.json`.

### 3.4 Treatments (exactly 2)
Output `[{ title_gu, logline_gu, hook_gu, approach_en, pacing, estSeconds, preserved[], invented[] }]`.
Treatment A: faithful and warm, linear. Treatment B: cold open on the peak-tension moment, then flashback. Both must target {{targetSeconds}} s (default 150–210).

### 3.5 Screenplay draft
Input: source, analysis, chosen treatment, characters, target runtime.
Output:
```
{ title_gu,
  speakers:[{id, characterKey | "narrator"}],
  beats:[{id, summary_en, lines:[{id, speakerId, text_gu, emotion, direction_en}]}],
  inventions:[{what, why}] }
```
`emotion` enum: `neutral|warm|happy|excited|curious|sly|scared|sad|angry|surprised|solemn|tender`.
Hard rules:
1. Total 260–420 words (measured TTS pace ≈ 1.6 words/s; runtime estimate = words ÷ 1.6 + 0.4 s per line until M3 calibrates it). Never pad to reach a length.
2. The first beat is the hook: ≤ 10 s of speech; its last line ends on a question or open tension (`?`, `!` or `…`, checked in code).
3. One sentence per line, ≤ 90 Gujarati characters.
4. Dialogue carries the story. The narrator bridges time/place and never describes what the picture already shows.
5. Final beat: 1–2 narrator lines of reflection on these characters (an image or a quiet question); it never states a moral or general lesson (no બોધ / શીખ / શિખામણ, no હંમેશાં / ક્યારેય / દરેક maxims; checked in code).
8. Logic: every action follows from the last; cause and effect intact; the story's trick works exactly as in the source.
9. No 3+ consecutive lines by one speaker (code); no two lines saying the same thing (code warning + critique).
10. No Hindi/English words: the list in `server/src/lib/foreignWords.js` (ઝૂઠ, દુલ્હન, બહુત, લેકિન, બાય બાય, ઓકે…) is a hard error in code; the critique checks the rest.
Draft, critique and revision use `GEMINI_SCRIPT_MODEL` (ordered list, default `gemini-3.8-flash,gemini-3.6-flash`) with `GEMINI_TEXT_MODEL` (flash-lite) as the last fallback.
6. Character names in Gujarati script; consistent forms of address (e.g. મગરભાઈ).
7. `direction_en` is acting direction for a voice actor (pace, intention, subtext), ≤ 20 words.

### 3.6 Critique
Output `{ scores:{fidelity, logic, hook, pacing, naturalness, subtitleFit, safety, reverence} (1–5), notes:[{priority:high|medium|low, category:logic|repetition|language|length|hook|ending|narration|other, lineId?, issue, suggestion}] }`.
Must specifically flag: **logic/continuity** (does each action follow from the last, is cause and effect intact, is the trick explained correctly), **repetition** (3+ consecutive lines by one speaker, two lines saying the same thing, repeated information), Hindi/English words (quote the word and give the Gujarati alternative; always the code word list), lines over 90 characters, narrator describing visuals, a hook that doesn't end on a question/tension, an ending that states a moral. Never suggest filler to reach a length.
Code-checked failures are added as `high` notes (`source: checker`) before the **one** revision (§3.7); there are no extra fix passes. What still fails is shown in the editor and blocks G2.

### 3.7 Revision
Input: draft + critique. Output: same schema as 3.5. Apply all high- and medium-priority notes; keep line IDs stable where a line survives.

### 3.8 Shot plan
Input: approved screenplay, characters (keys, kinds, available poses), props, locations, audio library tags, pose vocabulary, behaviour list.
Output:
```
{ shots:[{ id, beatId, lineIds[], purpose: establishing|dialogue|travel|transition,
           locationKey, shotSize: wide|medium|close, mood: day|drama|night,
           props:[{propKey, anchor, z}],
           cast:[{characterKey, behavior, pose?, anchor, facing, z}],
           camera:{move, intensity}, transition, ambienceTag, ambients[], sfx:[{tag, atLineId?}],
           plannedSeconds, interaction:{needed:boolean, description_en} }] }
```
- `shotSize`: the tallest cast member stands ≈ **20 % (wide) / 35 % (medium) / 50 % (close)** of the frame height; everyone and every prop scales from it by the height table.
- `mood`: wall colour (§1.1). Change mood only on a story turn; consecutive shots usually share it.
- `anchor`: `left | center-left | center | center-right | right` (cast and props). `facing`: `left | right`.
- `behavior`: `idle | talk | walk_in | walk_out | hop | tremble | sink | jab | swim` (PRD FR-27). `pose` is needed only for `idle`/`jab`/`hop` when a single (`happy`, `angry`, `sad`, `sit`) should replace `talk_a`. Behaviour → frames: `talk` → talk pair; `walk_in`/`walk_out` → walk pair; `swim`/`sink` (aquatic) → swim pair; `tremble` → `scared`; `idle` → `pose` or `talk_a`.
- `camera.move`: `hold | push-in | pull-out | pan-left | pan-right`, intensity 1–3. **The camera holds during dialogue** (`purpose: dialogue`, i.e. any line spoken by a cast member, must be `hold`, validated in code); it pans/pushes only on `establishing`, `travel` and `transition` shots.
- `ambients[]`: `river | birds | sun | tree_sway | fire` (only those the location/props support).

Rules: 1 shot per 1–2 lines; characters in a dialogue face each other; a speaking character must have `behavior: talk`, non-speakers `idle` (or `tremble` etc. when the line's emotion calls for it); open each new location with a wide `establishing` shot; use `interaction.needed=true` only for physical contact or object handover (max 3 per video); use only tags from the provided library list; never invent poses, behaviours or props outside the lists given.

---

## 4. Voice (Gemini TTS)

Per line request:
- `voice`: the speaker's `voiceName`.
- `style`: `"{{voice.style}} Emotion for this line: {{line.emotion}}. {{line.direction_en}} Speak natural Gujarati."`
- `text`: `line.text_gu`

Default voice bible (editable; auditioned and approved by the user):
| Role | Voice | Style |
|---|---|---|
| Narrator (global) | Sulafat | Warm, intimate family storyteller. Measured pace, clear pronunciation, a hint of suspense. Never an advertising delivery. |
| Clever/trickster | Puck | Quick-witted and lively, conversational, playful confidence, never shrill. |
| Large/slow/gruff | Algenib | Deep, grounded, deliberate pacing, intelligible, no shouting. |

Output handling: PCM/WAV → trim leading/trailing silence (−48 dB) → per-line loudness normalise → store WAV + duration + an RMS envelope (per frame at 24 fps, for talk swaps, the bob and the sound arc). Cache key: `sha1(model|voice|style|text)`.

---

## 5. Cost model (Cloudflare neurons, Klein 4B; measured in S1d/S1e)
Pricing: ~26.05 neurons per 512×512 output tile + ~5.37 per input tile (refs are downsized to ≤ 512², ≈ 1 tile each). Free: 10,000 neurons/day, reset 00:00 UTC (05:30 IST). Klein 9B stays disabled.

| Image | Size | Measured |
|---|---|---|
| Character sheet, pose `_a`/`_b`, single (1 ref) | 1024×1024 | **109.6 n** |
| Long animal frame (crocodile) | 1024×512 | **52–57 n** |
| Prop | 768×1024 | **104 n** |
| Plate | 2048×768 | **208.4 n** |
S1e total: 11 images, 1,235.89 n, 104.6 s.

Typical video (3 characters, 2 locations): sheets 3 × 2 seeds ≈ 660 · frames ≈ 6–8 per character (2 pairs + 2–4 singles) ≈ 2,000–2,600 · props 4–6 ≈ 420–620 · plates 2–3 ≈ 420–630. **≈ 3,500–4,500 n, ×1.5 retries ≈ 5,300–6,800 n → one video's images fit in one UTC day.** Mood changes and the border cost 0 n (render time).

---

## 6. Image judge (Gemini vision) — Warli checklist
Template `judge-checklist.md`, schema `JudgeChecklistSchema` (`server/src/lib/schemas/judge.js`), temperature 0. Both are rewritten for Warli in M2 (the S1b fields `dotStippling`, `thickBlackOutlines`, `flatPigment`, `notWesternCartoon` and `costume[]` are dropped).
Images, in order: 1) candidate, 2) the approved sheet (`_a`/singles) or the approved `_a` frame (`_b` frames). Plates and props: the candidate only.
Output — each check is `{ evidence, value }`, evidence first:
```
{ whiteOnlyPaint, geometricConstruction,                                 // style: must be true
  lettersOrGlyphs, extraFigures, borderOrMargins,                        // faults: must be false
  facingRight | null, plainWall | null, sameCharacter | null,            // characters only
  poseMatchesIntent | null,                                              // pose frames
  pairMatch | null,                                                      // _b frames: only the named part changed
  plateEmpty | null,                                                     // plates: only ground line, band, grass
  signatureFeatures: [{ item, evidence, present }],                      // characters: one per feature
  reason }
```
- `whiteOnlyPaint`: every mark is white/cream; no coloured or black fills (S1e: red mouth, black nose).
- `geometricConstruction`: circle head, triangle torso, stick limbs; patterned animal bodies inside a white outline.
- `lettersOrGlyphs`: any text, letters, numerals or letter-like symbols.
- `extraFigures`: any figure, animal, bird or creature beyond the one subject (plates: any at all).
- `pairMatch`: the `_b` keeps size, position, proportions and pattern of image 2 and changes only the requested part.

Pass is computed in code (`checklistFailures`), never taken from the model: style checks true, faults false, no `false` among the non-null checks, every signature feature present. `checklistScore` ranks seeds. Max 2 automatic retries (new seed); keep the highest-scoring attempt. The brightness cut-out already strips small colour faults, so `whiteOnlyPaint` failing on a tiny mark is a soft failure (shown, no retry). Human approval at G3 stays regardless.

---

## 7. YouTube package (`youtube.txt`)
Title: `{{title_gu}} | કથાવાણી` (≤ 70 chars). Description: 2-line Gujarati hook + 1-line summary + chapters from beats (`00:00 …`) + source credit (`{{meta.author}}ની '{{meta.title}}' પરથી રૂપાંતર` + URL) + 5–8 Gujarati/English hashtags. Tags: comma list.
