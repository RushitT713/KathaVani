# Kathavani (કથાવાણી) — Studio Dashboard PRD

**Version:** 1.1 (Warli) · **Date:** 2026-11-22 · **Owner:** Rushit · **Builder:** Claude Code (VS Code, Windows)
**Hard deadline:** 2026-11-28 (review). Minimum bar: one new video produced *through the dashboard*. Stretch: the dashboard runs a story end-to-end live.

---

## 1. Product summary

Kathavani turns Gujarati stories (typed, pasted or scanned from old books/scriptures) into upload-ready **2–4 minute, 16:9, Gujarati YouTube videos** in one consistent visual identity: **Warli** wall painting (white geometric figures on a mud wall whose colour carries the mood), chosen in spikes S1d/S1e.

The Studio is a local, single-user dashboard that runs an **automated pipeline with human approval gates**. AI does the heavy lifting; a human approves at five checkpoints, and every AI output can be regenerated or replaced by a manual upload.

### 1.1 Why this is not "AI slop"
A previous test video was rejected for feeling robotic. These are the failure modes and how this product fixes each one:

| Slop symptom | Cause | Kathavani fix |
|---|---|---|
| Robotic voice | Generic TTS, no acting | Gemini TTS with a per-character **voice bible** (voice + acting direction) and per-line emotion |
| Characters change between shots | Whole-scene generation every shot | **Cut-out pipeline**: one approved character sheet → pose **pairs** (each `_b` frame is an edit of its `_a`) + singles → reused cut-outs, props and plates composited by a height table |
| Subject bleeding (features merge, reference scene copied) | Full paintings used as references; 2 characters in one generation | No style reference image (the Warli STYLE_CORE text carries the style); one character or prop per generation; plates hold only ground, band and grass |
| Dead, slideshow motion | Only zoom on a flat image | **Warli motion system** (FR-27): stepped pose swaps at 6–8 fps, behaviour presets, voice-driven speaker bob + sound arc, procedural ambients, mood wall-colour shifts, draw-on reveals |
| Muddy pacing | Script written for reading, not watching | **Katha Adaptation** script mode: cold-open hook, one-sentence lines, narrator reflection ending, AI critique + revision |
| Low-res frames | Cropping grids out of one image | Every plate/pose generated at full resolution (+ optional upscale) |

### 1.2 Non-goals (v1)
- Multi-user accounts, auth, cloud hosting.
- Automatic YouTube upload (v1 exports a package for manual upload).
- 8–12 min videos, Shorts (9:16), English subtitles — planned for later (§12).
- Frame-by-frame generative video (image-to-video models).

---

## 2. Users and environment
- **Users:** Rushit (and teammate) on one Windows laptop: Dell G15 5520, RTX 3050 4 GB, 16 GB RAM.
- **Runs locally:** MongoDB (local), Node API, Python media worker, Vite client.
- **Budget:** ₹0. Only free tiers and local compute.

---

## 3. Locked decisions

| Area | Decision |
|---|---|
| Stack | **MERN + Python media worker.** React 19 + Vite (existing `client/`), Express + Mongoose (`server/`), Python 3.11 worker (`worker/`) |
| Job system | MongoDB `jobs` collection as the queue. Node runner claims `runner:"node"` jobs (AI calls); Python worker claims `runner:"py"` jobs (media). No Redis. |
| Text LLM (analysis, script, shot plan, OCR, judge) | Gemini API free tier via `@google/genai`. Model IDs in env (default `gemini-3.5-flash-lite`). Sarvam LLM optional fallback. |
| OCR | Gemini vision (same key). **Not** Google Cloud Vision (needs billing). |
| Voices | **Gemini TTS** (default model `gemini-3.8-flash-tts`, env-configurable). Optional fallback: Sarvam Bulbul v3 (`gu-IN`). Edge TTS is **not used** (rejected as robotic). |
| Images | **Cloudflare Workers AI — FLUX.2 Klein 4B** only (9B disabled since S1b). **Manual fallback** on every image slot: "Copy prompt" + "Upload" (ChatGPT/Gemini app/any tool). |
| Visual style | **Warli** (S1d/S1e). Ornamental Folk is retired: available only via manual upload. Tholu Bommalata kept as a future option. |
| Cut-outs | Brightness alpha + 3 px dark outline + soft shadow in the Python worker (no AI, ~0.08 s). `rembg` only for manual uploads that are not white-on-wall. |
| Render | Python (numpy + Pillow) composes frames → piped to FFmpeg. Subtitles burned via ASS (libass) with Noto Sans Gujarati + `.srt` sidecar |
| Subtitles | Gujarati, bottom, burned in. English later. |
| Output | 1920×1080, 24 fps, H.264 + AAC, loudness −14 LUFS integrated, −1 dBTP |
| Approval gates | 5 gates (§5) |
| Script mode | "Katha Adaptation" (§6.2) |
| Old code | **Nothing is ported.** `miscellaneous/` is reference material only. |

---

## 4. Visual identity system

### 4.1 Style preset "Warli" (stored in DB, editable in Settings)
Full prompt texts in `docs/PROMPTS.md §1` (the S1e STYLE_CORE). Key traits: solid white pigment figures on a flat mud wall; circle head, two triangles joined at the tips for the torso, stick limbs; large animals with crosshatch/dot/zigzag bodies inside a white outline; slightly uneven brush texture; flat, no perspective, no shading; side profile facing right.
**Ornamental Folk** (the original Pattachitra–Kalamkari style) is retired: available only via manual upload.

**Palette and mood.** Every image is generated on the day wall; the wall colour is applied at **render time** from the shot's `mood`:

| Mood | Wall |
|---|---|
| day | red `#9D1100` (the ChatGPT plates' own wall) |
| drama | dark red `#56150D` (day red, 0.55 × value, 0.85 × saturation) |
| night | indigo `#1F3557` |

Paint is always `#F3EDE2`. Each story has **ONE accent** (ochre `#D9A441` or saffron `#E07A2E`, `Project.style.accent`), used only by procedural elements (fire, lamp, sound arc), never in images, props or sprites (everything painted is white-only).

### 4.2 Style assets (`assets/style/`)
| File | Purpose | Source |
|---|---|---|
| `warli-border.png` | Border: 1920×1080 RGBA, 64 px top/bottom bands (triangles with dots, thin rules), transparent centre | Procedural (S1e `border.py`) |
| `warli-heights.json` | Height table: sizes relative to a human (jackal 0.7, crocodile length 1.1, hut 1.3, tree 2.2) and `groundLine` 0.70 | S1e; extended per story at G3 |
| `fonts/NotoSansGujarati-*.ttf`, `NotoSerifGujarati-*.ttf` | Subtitles and titles | Google Fonts (OFL), downloaded manually |
| `style-swatch.png`, `jackal-identity.png`, `refs/` | Ornamental Folk material (S1b); not used by the Warli pipeline | kept for reference |

Borders, text and mood colours are **never generated inside images**. The border is overlaid at render time, so it is identical on every frame.

### 4.3 Consistency architecture (cut-out animation)
1. **Character sheet:** one per character. One figure, full body, side profile facing right, on the plain day wall. Locked `visualDescription` + `signatureFeatures` (e.g. turban, ears, tail) stored with it.
2. **Pose frames** (from the approved sheet, which is image 1), always facing right:
   - **Pairs** `talk_a/b`, `walk_a/b`, `swim_a/b`, `run_a/b`: the `_a` comes from the sheet; the `_b` is made by **editing the `_a`** ("change only the jaw / the legs"), so the two swap without jitter. Both frames share one crop box.
   - **Singles** `scared`, `happy`, `sad`, `angry`, `sit`.
   The frames needed are derived from the shot plan's behaviours and poses.
3. **Props** (hut, tree, well, cart, melon patch…): separate cut-outs, one object per generation, placed by `anchor` and sized by the height table.
4. **Cut-out:** brightness alpha → paint set to `#F3EDE2` × brush texture (enforces white-only) → 3 px dark outline + soft shadow, so white figures separate from the white-stroked plate. The user approves on a wall-coloured preview.
5. **Location plate:** one per location, 2048×768. **Only** a ground line, a river/field band and minimal grass: no huts, trees, figures, symbols, letters or pattern band. The worker detects the ground line and splits the plate into paint alpha + wall texture, so any mood colour can be applied at render.
6. **Interaction** (only when `shot.interaction.needed`): two figures generated together on the plain wall, then cut out like a character.
7. **Compositor:** wall (texture × mood colour) → plate paint (scaled so its ground line sits at the shot's ground row) → props → cast (anchor, height table × shot size, horizontal flip for facing, z-order, outline + shadow) → procedural ambients → border.
8. **Judge:** Gemini vision Warli checklist (PROMPTS §6: white-only paint, geometric construction, no letters/glyphs, no extra figures, pair match). Fail → auto-retry (max 2) → keep the best → human gate.

---

## 5. Pipeline, stages and gates

```
[1 Source] ─G1─▶ [2 Screenplay] ─G2─▶ [3 Shot plan + Cast & World] ─G3─▶ [4 Storyboard] ─G4─▶ [5 Final] ─G5─▶ Export
```

| # | Stage | Automated steps | Gate (human) |
|---|---|---|---|
| 1 | **Source** | Paste text, or upload page photos → Gemini OCR → AI cleanup (fix OCR errors only, flagged) | **G1** approve source text (editable) |
| 2 | **Screenplay** | Analyse → 2 treatments → user picks → draft → AI critique → 1 revision | **G2** edit lines/speakers/directions, approve |
| 3 | **Shot plan + Cast & World** | LLM shot plan → derive asset manifest → generate character sheets, pose pairs + singles, props, plates, interactions → cut-outs → judge → voice bible + audition line per character | **G3** approve each character (sheet, frames, voice), each prop, each location plate and the height table; edit shot plan |
| 4 | **Storyboard** | Generate every line's voice (Gemini TTS) → trim/normalise → shot durations from audio → composite each shot's key frame | **G4** per shot: approve, re-pose, nudge placement, regenerate voice line, upload replacement |
| 5 | **Final** | 720p preview render → user check → 1080p render → export package | **G5** approve final, export |

### 5.1 Every AI slot has three actions
`Regenerate` (optionally with a note, e.g. "make him look more scared") · `Upload my own` · `Copy prompt` (exact prompt + which reference images to attach, for ChatGPT/Gemini app).

### 5.2 Staleness propagation
Editing anything upstream marks dependants `stale: true` (yellow badge). Nothing is deleted automatically. The user clicks "Refresh stale".

| Edited | Marks stale |
|---|---|
| Source text (after G1) | analysis, treatments, screenplay, everything downstream |
| Screenplay line text | that line's audio, its shot's duration, final render |
| Screenplay structure (add/remove/reorder lines, speakers) | shot plan, storyboard, final |
| Character visual description | sheet → pose frames (`_a` → its `_b`) → cut-outs → shot frames using them |
| A pair's `_a` frame (regenerated/uploaded) | its `_b` frame → shot frames using them |
| Prop description | prop → cut-out → shot frames using it |
| Height table, story accent | shot frames, final render (render-time only: no regeneration) |
| Character voice bible | all that character's line audio |
| Location description / band | plate → shot frames using it |
| Shot (cast/behaviour/props/size/mood/placement/camera) | that shot's frame, final render (+ the manifest if new frames are needed) |
| Style preset | all images (warn first; very expensive) |

---

## 6. Functional requirements

### 6.1 Projects (P0)
- FR-1 Create a project with title (Gujarati + optional English) and source type (text / photos).
- FR-2 Projects list: thumbnail, title, current stage, last updated, status chip; open/duplicate/archive.
- FR-3 A project persists everything (DB + files under `storage/projects/<id>/`); reload resumes exactly.
- FR-4 "Export project bundle" (.zip of JSON + assets) — P1.

### 6.2 Source & Screenplay (P0) — "Katha Adaptation" mode
- FR-5 Paste Gujarati text or upload 1–20 page images (jpg/png). OCR per page with a page-by-page review (image left, text right).
- FR-6 OCR cleanup pass: fix obvious OCR errors only; every change is shown as a diff and is revertible.
- FR-7 Source metadata: title, origin (book/scripture/original), author/translator, public-domain note, URL. Used in the YouTube description credit.
- FR-8 **Analyse:** events, characters (with proposed visual descriptions), locations, props, themes, tone, sensitive-content flags (deities/scripture → reverent depiction rules).
- FR-9 **Treatments:** exactly 2 (e.g. "Faithful & warm" vs "Cold-open & dramatic"), each with logline, hook (first 10 s), pacing, estimated runtime, and what is invented vs preserved.
- FR-10 **Draft screenplay** with these constraints:
  - 2–4 min → 260–420 Gujarati words total (TTS pace ≈ 1.6 words/s; est. = words ÷ 1.6 + 0.4 s/line). Never padded.
  - Cold-open hook within the first 10 s (peak-tension moment or a question), then flashback.
  - Each line is one sentence, ≤ ~90 Gujarati characters (≤ 2 subtitle lines).
  - Dialogue-led; the narrator bridges, never retells what we see.
  - Ending: 1–2 narrator lines of reflection, not "the moral of the story is…".
  - Natural spoken Gujarati; no Hindi-isms; no modern slang; names in Gujarati script.
  - Every line carries `speakerId`, `text` (gu), `emotion` (enum), `direction` (English, for TTS acting).
- FR-11 **Critique** (rubric: fidelity to source, hook strength, pacing, Gujarati naturalness / Hindi-isms, subtitle length, repetition, kid-safety, reverence) → prioritised notes → **one** automatic revision → show notes + revised script.
- FR-12 Screenplay editor: inline edit line text/speaker/emotion/direction; add/delete/reorder lines and beats; word count + estimated runtime live; approve (G2).

### 6.3 Shot plan + Cast & World (P0)
- FR-13 **Shot plan** (LLM, PROMPTS §3.8) from the approved screenplay: 1 shot ≈ 1–2 lines; ~12–30 shots. Each shot has `purpose` (establishing | dialogue | travel | transition), `locationKey`, `shotSize` (wide | medium | close: the tallest cast member ≈ 20 % / 35 % / 50 % of the frame height; the rest scale by the height table), `mood` (day | drama | night), `props[]` (`propKey`, `anchor`, `z`), `cast[]` (`characterKey`, `behavior` idle | talk | walk_in | walk_out | hop | tremble | sink | jab | swim, optional `pose`, `anchor` left|center-left|center|center-right|right, `facing` left|right, `z`), `camera` (hold | push-in | pull-out | pan-left | pan-right, intensity 1–3), `transition` (cut | dissolve | dip-black), `ambienceTag`, `ambients[]`, `sfx[]`, `interaction` (`needed`, `description`).
  **Camera rule:** the camera holds during dialogue; it pans/pushes only on establishing, travel and transition shots (validated in code).
- FR-14 **Asset manifest** derived automatically: per character the sheet + the pairs/singles its behaviours and poses need (`talk` → talk pair, `walk_*` → walk pair, `swim`/`sink` → swim pair, `tremble` → scared; `talk_a` is the idle frame); unique props; one plate per location; interactions. Shows the neuron cost estimate before generating.
- FR-15 Character card: names, locked `visualDescription`, signature features, height (`heightKey`, relative to a human); sheet image; pose grid (pairs side by side, with an A/B flip preview) with cut-out previews; voice bible (provider, voice name, style prompt, pace); "Audition" plays a sample line.
- FR-16 Narrator voice is **global** (Settings), identical across all videos.
- FR-17 Location card: description, band (river | field | path), one plate, detected ground line, preview in each mood colour.
- FR-17b Prop card: description, height (`heightKey`), image + cut-out. Props are shared across the project's locations.
- FR-18 Generation order per character: sheet → (approve) → `_a` frames and singles → (approve) → `_b` frames → cut-outs. Frames are never generated from an unapproved sheet, and a `_b` never from an unapproved `_a`.
- FR-19 Judge result shown on each image (score + issues); the user can override.
- FR-20 G3 is complete when every manifest item is approved (generated or uploaded).

### 6.4 Storyboard (P0)
- FR-21 Generate voice for every line using the speaker's voice bible + line emotion/direction. Cache key = hash(model, voice, style, text). Unchanged lines are never regenerated.
- FR-22 Audio post: trim silence, normalise per line, store duration.
- FR-23 Shot duration = max(planned seconds, sum(line durations) + 0.6 s padding + 0.35 s lead-in).
- FR-24 Composite a key frame per shot (static preview of the first frame).
- FR-25 Storyboard grid: frame, subtitle text, speaker, duration, play line audio, status; open a shot to edit placement (anchor/scale/flip/z via controls), swap behaviour/pose, change shot size/mood/props/camera/transition, regenerate a voice line with a note.
- FR-26 "Animatic" preview in the browser: frames + audio in sequence (no motion) for a quick check.

### 6.5 Render & Export (P0)
- FR-27 **Warli motion system** (per shot, from the shot plan; no generative video):
  - **Stepped pose swaps at 6–8 fps** (a frame holds for 3–4 render frames at 24 fps; long animals may step slower, e.g. swim at 4 fps). Never tweened, so it reads as painted animation.
  - **Behaviour presets:** `idle` (still `talk_a` or the chosen single) · `talk` (talk_a/talk_b alternate at 8 fps while the line's RMS is above 0.35 × its p95; closed when silent) · `walk_in` / `walk_out` (walk pair at 6 fps + step bob, entering from / leaving to the frame edge) · `hop` (stepped jump arc) · `tremble` (`scared` + small stepped shake) · `sink` (slides below the ground/band line, masked) · `jab` (quick forward lunge and back) · `swim` (swim pair along the river band + gentle bob).
  - **Speaker:** bobs with the voice RMS envelope and shows a **pulsing dotted sound arc** (accent colour) beside the mouth. **Non-speakers stay still** (no idle breathing).
  - **Procedural ambients** (`shot.ambients[]`): river flow (sine-shifted wavy lines), V-shaped birds crossing, sun rotation (accent colour), tree sway (±1°, tree props only), fire flicker in the accent colour.
  - **Mood wall colour transitions:** when `mood` changes between shots, the wall colour crossfades over ~1 s across the boundary (paint, props and cast unchanged).
  - **Scene-start reveals:** on the first shot of a location, the plate paint and props **draw on** (left-to-right wipe along the ground, ~0.8 s) and the cast **pops in** (stepped 0 → 105 % → 100 % scale).
  - **Camera:** holds during dialogue; pans/pushes (eased) only on establishing, travel and transition shots. Plate, props and cast move together in world space (no gliding over the grass, the S1e finding); only the sky ambients (sun, birds) move at ~0.5× for depth.
  - P1: **formations** — repeat one cut-out in circles or lines (dancers, a crowd, a herd), with per-copy phase offsets on the stepped swaps.
- FR-28 Transitions per shot. Fade in from black at start; fade out at end.
- FR-29 Overlays: border (`warli-border.png`) → subtitles (ASS, Noto Sans Gujarati, bottom-centre inside the border, 2 lines max, semi-opaque dark box: ASS BorderStyle 3, ≈ 62 % opaque near-black).
- FR-30 Audio mix: voice lines at offsets; ambience bed per `ambienceTag` (−24 dB under voice, ducked); SFX at cues; optional music bed; loudness −14 LUFS, −1 dBTP.
- FR-31 Title card (2.5 s) using the project title in Noto Serif Gujarati over the opening plate (wall in the opening mood). End card (3 s) with the channel name "કથાવાણી".
- FR-32 Preview render 1280×720 (fast). Final render 1920×1080, H.264 CRF 18, `-preset veryfast` (NVENC optional if available).
- FR-33 Export package in `storage/projects/<id>/export/`: `video.mp4`, `subtitles.gu.srt`, `thumbnail.jpg` (1280×720: hero frame + Gujarati title drawn with ASS/FFmpeg — Pillow has no RAQM and breaks Gujarati shaping), `youtube.txt` (title, description with source credit, tags, chapters from beats).
- FR-34 Render progress (percentage, ETA) streamed to the UI via the job.

### 6.6 Settings & Ops (P0 unless noted)
- FR-35 Provider status: which keys are present (never send keys to the client), test-connection buttons.
- FR-36 **Usage meters:** Cloudflare neurons used today (UTC day; resets 05:30 IST) vs 10,000; Gemini TTS/text requests today; Sarvam credits (manual entry). Warn before a batch exceeds the remaining budget.
- FR-37 Style preset editor (STYLE_CORE and frame texts, palette/mood colours, border file, height table).
- FR-38 Narrator voice settings + audition.
- FR-39 Global audio library: `assets/audio/{ambience,sfx,music}/` scanned into tags (filename-based). The shot planner may only use available tags.
- FR-40 Jobs drawer: live list (queued/running/failed), logs, retry, cancel.

---

## 7. Non-functional requirements
- **NFR-1 Resilience:** every provider call has retry with exponential backoff, honours `retry-after`/`retryDelay` on 429, and is idempotent via cache keys. A failed job never corrupts project state.
- **NFR-2 Quotas:** throttle per provider (configurable RPM). Batch jobs pause on quota exhaustion and resume later instead of failing the whole batch.
- **NFR-3 Performance:** 3-min 1080p render ≤ 10 min on the G15. UI polling ≤ 2 s.
- **NFR-4 Secrets:** keys only in `server/.env` / `worker/.env`; `.env*` and `storage/` gitignored.
- **NFR-5 Gujarati correctness:** conjuncts (ક્ષ, જ્ઞ, શ્ર, દ્ધ, ર્ય) render correctly in UI, subtitles and thumbnail (verified by a test card in M0).
- **NFR-6 Windows-first:** pathlib/`path.join` only, no shell-specific scripts, FFmpeg from PATH.
- **NFR-7 Provenance:** every asset stores provider, model, prompt, refs, seed, judge result, timestamp (useful for the report/PPT).
- **NFR-8 Design:** Studio reuses the landing page identity (tokens in `client/src/styles/dashboard.css`; light default + dark toggle; Fraunces + Noto Serif Gujarati). Calm, archival, handcrafted; no generic SaaS look.

---

## 8. Architecture

```
kathavani-fyp/
├─ client/            React 19 + Vite 8 + react-router 7 (existing). Adds @tanstack/react-query.
├─ server/            Express 5 + Mongoose 8, ESM JS. AI providers + Node job runner.
│  ├─ src/routes/     REST endpoints
│  ├─ src/models/     Mongoose schemas
│  ├─ src/providers/  gemini.js (text, vision, tts), cloudflare.js (images), sarvam.js (optional)
│  ├─ src/pipeline/   stage logic: source, screenplay, shotplan, cast, voices, storyboard
│  ├─ src/jobs/       queue (claim/complete), runner, handlers
│  └─ src/lib/        zod schemas, stale propagation, cost estimator, file store
├─ worker/            Python 3.11 venv: pymongo, numpy, pillow, rembg, python-dotenv
│  ├─ kv_worker/      main loop (claims runner:"py" jobs)
│  ├─ kv_worker/tasks/ cutout.py, plate.py (ground line + paint/texture split), composite.py, motion.py, render.py, audio.py, thumbnail.py
│  └─ tests/
├─ assets/            style/, fonts/, audio/{ambience,sfx,music}/  (committed except large audio)
├─ storage/           projects/<id>/{source,cast,plates,frames,audio,render,export}  (gitignored)
├─ docs/              PRD.md, TASKS.md, PROMPTS.md, KICKOFF.md
└─ package.json       root scripts: dev (concurrently client+server+worker), smoke
```

### 8.1 Job flow
1. The client calls e.g. `POST /api/projects/:id/cast/generate`.
2. The server writes `Job{type:"image.pose", runner:"node", status:"queued", payload}` and returns `jobId`.
3. The node runner atomically claims it (`findOneAndUpdate status queued→running`), calls the provider, saves the file + `Asset`, updates the domain doc, sets `done`. On a cut-out need it enqueues `Job{type:"media.cutout", runner:"py"}`.
4. The Python worker claims `runner:"py"` jobs the same way.
5. The client polls `GET /api/projects/:id/jobs?active=1` (react-query, 1.5 s) and refetches affected resources on completion.
6. Jobs record `progress` (0–100), `log[]`, `attempts`, `error`. Stale `running` jobs (heartbeat > 2 min) are re-queued on startup.

### 8.2 Data model (Mongoose)
- **Project** `{ title:{gu,en}, status, stage(1–5), style:{presetId, accent:ochre|saffron}, gates:{g1..g5:{approved,at}}, source:{text, pages[{assetId, ocrText, cleanText}], meta:{origin,author,translator,url,license}}, analysis, treatments[], selectedTreatment, screenplay:{beats[{id,summary,lines[{id,speakerId,text,emotion,direction}]}], wordCount, estSeconds}, critique, revision, stale:{...}, export:{...}, timestamps }`
- **Character** `{ projectId, key, name:{gu,en}, kind, visualDescription, signatureFeatures[], heightKey, relHeight, voice:{provider,voiceName,style,pace}, sheetAssetId, poses[{name, kind:pair|single, frame:a|b|null, assetId, cutoutAssetId, cropBox, approved}], approved, stale }`
- **Location** `{ projectId, key, name, description, band:river|field|path, plateAssetId, paintAssetId, textureAssetId, groundLine, approved, stale }`
- **Prop** `{ projectId, key, description, heightKey, relHeight, size:tall|wide, assetId, cutoutAssetId, approved, stale }`
- **Shot** `{ projectId, order, beatId, lineIds[], purpose, locationKey, shotSize, mood, props[{propKey,anchor,z,offset:{x,y}}], cast[{characterKey,behavior,pose,anchor,facing,z,offset:{x,y}}], camera:{move,intensity}, transition, ambienceTag, ambients[], sfx[{tag,at}], plannedSeconds, durationSec, interaction:{needed,description,assetId}, frameAssetId, approved, stale }`
- **LineAudio** `{ projectId, lineId, speakerId, assetId, hash, durationSec, rms[] (per 24 fps frame), approved, stale }`
- **Asset** `{ projectId, kind:image|audio|video|text, role, path, mime, width, height, durationSec, provider, model, prompt, refs[], seed, judge:{score,issues[],verdict}, origin:generated|uploaded, hash, createdAt }`
- **Job** `{ projectId, type, runner:node|py, status, priority, payload, result, progress, log[], attempts, maxAttempts, error, heartbeatAt, createdAt, startedAt, finishedAt }`
- **Settings** (singleton) `{ narratorVoice, stylePresetId, providerPrefs, throttles, usage:{ day, cfNeurons, geminiTextReq, geminiTtsReq } }`
- **StylePreset** `{ name, styleCore, characterFrame, pairNote, avoid, avoidPlate, palette:{day,drama,night,paint,accents}, borderPath, heightsPath }`

### 8.3 REST API (prefix `/api`)
```
GET/POST           /projects                    list / create
GET/PATCH/DELETE   /projects/:id
POST /projects/:id/source/pages                 upload page images (multer)
POST /projects/:id/source/ocr                   job
POST /projects/:id/gates/:gate/approve          g1..g5 (validates prerequisites)
POST /projects/:id/screenplay/analyse           job
POST /projects/:id/screenplay/treatments        job
POST /projects/:id/screenplay/select            {index}
POST /projects/:id/screenplay/draft             job (draft → critique → revise)
PATCH /projects/:id/screenplay                  edits → stale propagation
POST /projects/:id/shotplan                     job
GET  /projects/:id/manifest                     derived assets + cost estimate
GET/PATCH /projects/:id/characters[/:key]
POST /projects/:id/characters/:key/sheet        job (provider: auto|manual)
POST /projects/:id/characters/:key/poses        job
POST /projects/:id/characters/:key/audition     job
GET/PATCH /projects/:id/locations[/:key]
POST /projects/:id/locations/:key/plate         job
GET/PATCH /projects/:id/props[/:key]
POST /projects/:id/props/:key/image             job
POST /projects/:id/assets/upload                manual upload into a slot {slot}
GET  /projects/:id/assets/:assetId/prompt       "Copy prompt" text + ref list
GET/PATCH /projects/:id/shots[/:shotId]
POST /projects/:id/voices/generate              job (all stale/missing lines)
POST /projects/:id/lines/:lineId/voice          job (single, optional note)
POST /projects/:id/storyboard/frames            job (py composite)
POST /projects/:id/render                       {quality: preview|final}  job (py)
POST /projects/:id/export                       job
GET  /projects/:id/jobs?active=1
POST /jobs/:id/retry | /jobs/:id/cancel
GET/PATCH /settings     GET /settings/usage     POST /settings/test/:provider
GET  /files/*           static, path-guarded to storage/ and assets/
```

---

## 9. UI / UX

**Routes:** `/` landing (unchanged) · `/dashboard` projects list · `/dashboard/p/:id/:stage` workspace · `/dashboard/settings`.

**Workspace layout:**
- Header (existing).
- Left **stage rail**: 5 stages with gate status (locked / in progress / approved / stale).
- Centre: stage content.
- Right collapsible **Jobs & usage drawer** (live jobs, today's neuron/TTS meters).

**Stage screens:**
1. **Source:** paste editor (Gujarati font, large) or page carousel with OCR text side-by-side; diff view for cleanup; metadata form; `Approve source`.
2. **Screenplay:** analysis summary → two treatment cards (pick one) → script editor (beats as sections, lines as rows: speaker chip, Gujarati text, emotion select, direction text, char count warning) → critique notes panel (resolved/unresolved) → word count / runtime meter → `Approve screenplay`.
3. **Cast & World:** tabs *Shot plan* (table) / *Characters* / *Locations*. Asset cards show image, judge badge, and actions `Regenerate (note)` · `Upload` · `Copy prompt` · `Approve`. A cost banner shows "This batch ≈ 1,850 neurons (6,200 left today)".
4. **Storyboard:** grid of shot cards in order (frame, subtitle, speaker, duration, ▶ audio); shot drawer for placement/pose/camera/voice; `Play animatic`; `Approve storyboard`.
5. **Final:** preview player, render progress, `Render final`, export file list with open-folder buttons, YouTube text copy buttons.

**Empty, loading and error states** are required on every screen. Errors say what failed, why (provider message), and the next action (retry / upload manually).

---

## 10. Success criteria (for 2026-11-28)
1. **Video #1 — "The Jackal and the Crocodile"**, 2–4 min, produced through the dashboard, all 5 gates passed, exported package present.
2. Character identity holds across all shots (signature features and proportions stay the same; pairs swap without jitter at 1080p).
3. All voices via Gemini TTS; narrator + ≥ 2 distinct character voices; no robotic lines left unapproved.
4. Gujarati subtitles render correctly (conjuncts) and sync within ±150 ms.
5. Stretch: **Video #2** (a new story) runs live from paste to export during or before the review.
6. Demo safety: a screen recording of a full run, and video #1 exported, before the review.

---

## 11. Risks & mitigations
| Risk | Mitigation |
|---|---|
| Klein 4B misses the style/quality bar | Solved by switching to Warli (S1d/S1e); manual path on every slot; Warli checklist judge |
| Klein ignores "no figures" on plates (S1e: 1 of 2) or adds colour marks | Plates hold only ground/band/grass; judge `extraFigures` → retry; the brightness cut-out strips colour marks |
| White figures vanish into a white-stroked plate | 3 px dark outline + soft shadow on every cut-out; sparse plates |
| Cloudflare 10k neurons/day | One video ≈ 5,300–6,800 n with retries (PROMPTS §5), fits one UTC day; mood colours cost 0 n; cost estimator; manual fallback |
| Gemini TTS preview rate limits / model changes | Model ID in env, per-line cache, throttle + resume, Sarvam fallback |
| Gemini Gujarati slips into Hindi-isms | Critic rubric item + human G2 |
| Brightness cut-out picks up wall texture or misses thin limbs | Plain wall backgrounds, speck removal, manual PNG upload (rembg for non-wall uploads) |
| Windows FFmpeg lacks libass/harfbuzz | Use the gyan.dev "full" build; M0 subtitle test card |
| One-week deadline | Strict milestone order + cut list (TASKS.md) |

---

## 12. Roadmap (post-review)
P1: formations (FR-27), more ambients (rain, dust, fireflies), Real-ESRGAN upscaling, project bundle export, reusable character library across projects.
P2: English subtitles, YouTube Data API upload (note: unverified API projects upload as private until audit), Shorts 9:16 recomposition, 8–12 min format, batch OCR of whole books.
