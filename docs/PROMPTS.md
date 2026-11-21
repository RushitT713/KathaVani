# Kathavani — Prompt & Model Contract Spec

These prompts are **product requirements**. Implement them as template files in `server/src/prompts/` (one `.md`/`.txt` per prompt with `{{placeholders}}`), never as strings scattered through code. Every LLM call that returns data must use **structured output** (Gemini `responseMimeType: "application/json"` + `responseSchema`) and be validated with **zod** on receipt. On validation failure: retry once with the validation error appended; then fail the job with a readable error.

Model IDs are env-configurable. Claude Code must check the current Gemini API docs for exact model IDs, free-tier availability and request shapes before implementing a provider. `miscellaneous/first-review/gemini-tts-audition.py` is a known-working reference for the **TTS request shape only**.

---

## 1. Style preset — "Ornamental Folk" (seed into `StylePreset`)

```
STYLE_BLOCK:
Indian folk art illustration in the style of animated Pattachitra-Kalamkari fusion. Bold black outlines on all characters and objects. Flat color fills with no gradients on characters. Warm earthy palette: terracotta red, ochre gold, indigo blue, forest green, cream white. Exaggerated expressive faces with large almond eyes and prominent noses. Ornamental jewelry and textile patterns on clothing (dots, concentric circles, scallops). Decorative stylized trees and foliage with layered flat depth. Hand-painted Indian folk art aesthetic with subtle canvas/parchment texture.

AVOID (appended as plain instructions; Klein has no negative prompt):
No border, no frame, no decorative edge, no text, no letters, no watermark, no signature. No photorealism, no 3D render, no gradients on characters, no anime style.
```

The style reference image (`style-plate.png`) is always passed with the instruction: *"Use image N only as a reference for painting style, line work, palette and texture. Do not copy its objects, layout or composition."*

---

## 2. Image prompt templates (Cloudflare FLUX.2 Klein)

Reference images are passed in a fixed order, and the prompt names them explicitly.

### 2.1 Style plate (one-time, Settings)
```
{{STYLE_BLOCK}}
A decorative landscape panel: a riverbank with a banyan tree, stylized clouds and a sun, distant village huts. No people, no animals, no characters. {{AVOID}}
```

### 2.2 Character sheet (refs: [style-plate])
```
{{STYLE_BLOCK}}
Character reference painting of {{character.visualDescription}}.
Exactly one character. Full body, standing, three-quarter view facing right, centered, occupying 80% of the image height.
Plain flat cream background (#F4E8CD), no scenery, no ground, no shadow, no other figures or animals.
Image 1 is a reference for painting style only; do not copy its objects or composition.
{{AVOID}}
```
Size: 1024×1024 (4B) or the 9B default when "hero quality" is selected.

### 2.3 Pose (refs: [character sheet, style-plate])
```
{{STYLE_BLOCK}}
The same character as in image 1: identical face, species, costume, colors, patterns and jewelry ({{character.costumeTokens | join}}).
Pose: {{pose.description}}. Expression: {{pose.expression}}.
Facing right. Exactly one character, full body, centered, plain flat cream background (#F4E8CD), no scenery, no shadow, no other figures.
Image 2 is a reference for painting style only.
{{AVOID}}
```
Standard pose vocabulary (the shot planner may only use these, plus `action:<short phrase>`):
`neutral` · `talk` (mouth open, one hand gesturing) · `listen` · `happy` · `laugh` · `sad` · `scared` · `angry` · `thinking` · `walk` · `run` · `sit` · `swim` (aquatic) · `action:<x>`.

### 2.4 Location plate (refs: [style-plate])
```
{{STYLE_BLOCK}}
Wide cinematic background painting: {{location.description}}, {{variant.timeOfDay}}.
No people, no animals, no characters. Layered depth: decorative foreground foliage at the edges, a clear open midground in the lower third (where characters will stand), detailed background.
Image 1 is a reference for painting style only; do not copy its objects or composition.
{{AVOID}}
```
Size: 16:9, generated ~15% larger than the 1920×902 content area (e.g. 1536×864, then upscaled).

### 2.5 Interaction keyframe (refs: [sheet A, sheet B, plate])
```
{{STYLE_BLOCK}}
Image 1 is {{A.name}}: {{A.visualDescription}}. Image 2 is {{B.name}}: {{B.visualDescription}}. Image 3 is the location.
Paint one scene in the location from image 3: {{interaction.description}}.
Keep each character exactly as in their reference: same costume, colors and jewelry. Do not mix their features. Exactly these two characters, no others.
{{AVOID}}
```

### 2.6 Manual "Copy prompt" format (ChatGPT / Gemini app)
```
Attach these images in this order: 1) <file> (<role>), 2) <file> (<role>) ...
Then paste:
<the same prompt text as above>
Output: one image, {{aspect}}, no border.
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
  characters:[{key, name_gu, name_en, kind, role, traits[], visualDescription_en, costumeTokens[]}],
  locations:[{key, name, description_en, timesOfDay[]}],
  props:[{key, description_en}],
  themes[], tone, audienceNotes,
  sensitivity:{ involvesDeities:boolean, notes } }
```
`visualDescription_en` must be concrete and paintable: species/age/build, costume pieces with colors and patterns, headwear, jewelry, one signature detail. Fit it to the Ornamental Folk palette.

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
1. Total 350–550 words (scaled to the target runtime).
2. The first beat is the hook: ≤ 10 s of speech, ends on tension or a question.
3. One sentence per line, ≤ 90 Gujarati characters.
4. Dialogue carries the story. The narrator bridges time/place and never describes what the picture already shows.
5. Final beat: 1–2 narrator lines of reflection, no "આ વાર્તાનો બોધ…" phrasing.
6. Character names in Gujarati script; consistent forms of address (e.g. મગરભાઈ).
7. `direction_en` is acting direction for a voice actor (pace, intention, subtext), ≤ 20 words.

### 3.6 Critique
Output `{ scores:{fidelity, hook, pacing, naturalness, subtitleFit, safety, reverence} (1–5), notes:[{priority:high|medium|low, lineId?, issue, suggestion}] }`.
Must specifically flag: Hindi-isms (quote the word and give the Gujarati alternative), lines over 90 characters, repeated information, narrator describing visuals, an unclear hook.

### 3.7 Revision
Input: draft + critique. Output: same schema as 3.5. Apply all high- and medium-priority notes; keep line IDs stable where a line survives.

### 3.8 Shot plan
Input: approved screenplay, characters (keys + kinds), locations, audio library tags, pose vocabulary.
Output:
```
{ shots:[{ id, beatId, lineIds[], locationKey, variant,
           cast:[{characterKey, pose, anchor, scale, facing, z}],
           camera:{move, intensity}, transition, ambienceTag, sfx:[{tag, atLineId?}],
           plannedSeconds, interaction:{needed:boolean, description_en} }] }
```
Rules: 1 shot per 1–2 lines; vary the camera (no two identical consecutive moves); characters in a dialogue face each other; use `interaction.needed=true` only for physical contact or object handover (max 3 per video); use only tags from the provided library list; keep pose variety without inventing poses outside the vocabulary.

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

Output handling: PCM/WAV → trim leading/trailing silence (−48 dB) → per-line loudness normalise → store WAV + duration. Cache key: `sha1(model|voice|style|text)`.

---

## 5. Cost model (Cloudflare neurons; verify on the pricing page)
- Klein 4B: ~26.05 neurons per 512×512 **output** tile + ~5.37 per 512×512 **input** tile. 1536×864 output (6 tiles) + 2 refs at 1024² (8 tiles) ≈ **200 neurons**.
- Klein 9B: ~1,364 neurons for the first output MP + ~182 per extra MP + ~182 per input MP ≈ **1,700 per sheet**.
- Free: 10,000 neurons/day, reset 00:00 UTC (05:30 IST).
- Typical video: 2–3 sheets, 10–14 poses, 3–4 plates, 0–3 interactions, ×1.5 retries ≈ 6,000–11,000. **Plan generation across two UTC days.**

---

## 6. Image judge (Gemini vision)
Input: the generated image + reference(s) + the intent text. Output:
```
{ characterMatch: 0-5 | null, extraneousSubjects: boolean, styleMatch: 0-5,
  borderOrText: boolean, anatomyIssues: string[], backgroundClean: boolean | null,
  verdict: "pass" | "retry", reason }
```
Pass rule: `styleMatch ≥ 4 && !extraneousSubjects && !borderOrText && (characterMatch ?? 5) ≥ 4 && (backgroundClean ?? true)`. Max 2 automatic retries (new seed); keep the highest-scoring attempt.

---

## 7. YouTube package (`youtube.txt`)
Title: `{{title_gu}} | કથાવાણી` (≤ 70 chars). Description: 2-line Gujarati hook + 1-line summary + chapters from beats (`00:00 …`) + source credit (`{{meta.author}}ની '{{meta.title}}' પરથી રૂપાંતર` + URL) + 5–8 Gujarati/English hashtags. Tags: comma list.
