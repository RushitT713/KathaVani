# Kathavani (કથાવાણી) — Studio Dashboard PRD

**Version:** 1.0 · **Date:** 2026-11-21 · **Owner:** Rushit · **Builder:** Claude Code (VS Code, Windows)
**Hard deadline:** 2026-11-28 (review). Minimum bar: one new video produced *through the dashboard*. Stretch: the dashboard runs a story end-to-end live.

---

## 1. Product summary

Kathavani turns Gujarati stories (typed, pasted or scanned from old books/scriptures) into upload-ready **2–4 minute, 16:9, Gujarati YouTube videos** in one consistent visual identity: an **Ornamental Indian Folk Storybook** style (Pattachitra–Kalamkari fusion).

The Studio is a local, single-user dashboard that runs an **automated pipeline with human approval gates**. AI does the heavy lifting; a human approves at five checkpoints, and every AI output can be regenerated or replaced by a manual upload.

### 1.1 Why this is not "AI slop"
A previous test video was rejected for feeling robotic. These are the failure modes and how this product fixes each one:

| Slop symptom | Cause | Kathavani fix |
|---|---|---|
| Robotic voice | Generic TTS, no acting | Gemini TTS with a per-character **voice bible** (voice + acting direction) and per-line emotion |
| Characters change between shots | Whole-scene generation every shot | **Cut-out pipeline**: one approved character sheet → pose pack → reused cut-outs composited onto reused plates |
| Subject bleeding (features merge, reference scene copied) | Full paintings used as references; 2 characters in one generation | Character-free **style plate** as style ref; one character per generation; full-scene generation only for true interactions |
| Dead, slideshow motion | Only zoom on a flat image | Layered **parallax**, per-layer camera moves, character idle/speak motion, transitions on beats |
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
| Images | **Cloudflare Workers AI — FLUX.2 Klein 4B** (default), Klein 9B for hero character sheets when budget allows. **Manual fallback** on every image slot: "Copy prompt" + "Upload" (ChatGPT/Gemini app/any tool). |
| Cut-outs | `rembg` in the Python worker (local, GPU optional) |
| Render | Python (numpy + Pillow) composes frames → piped to FFmpeg. Subtitles burned via ASS (libass) with Noto Sans Gujarati + `.srt` sidecar |
| Subtitles | Gujarati, bottom, burned in. English later. |
| Output | 1920×1080, 24 fps, H.264 + AAC, loudness −14 LUFS integrated, −1 dBTP |
| Approval gates | 5 gates (§5) |
| Script mode | "Katha Adaptation" (§6.2) |
| Old code | **Nothing is ported.** `miscellaneous/` is reference material only. |

---

## 4. Visual identity system

### 4.1 Style preset "Ornamental Folk" (stored in DB, editable in Settings)
Base text block (from the user's proven prompt, adapted for the cut-out pipeline). The full text is in `docs/PROMPTS.md §1`.
Key traits: bold black outlines; flat colour fills, no gradients on characters; palette terracotta red, ochre gold, indigo blue, forest green, cream white; expressive profile faces with large almond eyes; ornamental jewellery and textile patterns (dots, concentric circles, scallops); stylised trees and foliage; subtle canvas/parchment texture.

**Rule:** new images must match the *artistic treatment* of the reference paintings, never their compositions or objects.

### 4.2 Style assets (`assets/style/`)
| File | Purpose | Source |
|---|---|---|
| `style-plate.png` | Character-free style reference image fed to every generation | Generated once (Klein or ChatGPT), approved by the user |
| `border.png` | Lotus block-print border, 1920×1080 RGBA, transparent centre | Built once from the user's art-style images (top/bottom bands), or made manually |
| `paper.png` | Parchment grain overlay (multiply, ~12–18% opacity) | Generated or procedural |
| `fonts/NotoSansGujarati-*.ttf`, `NotoSerifGujarati-*.ttf` | Subtitles and titles | Google Fonts (OFL), downloaded manually |

Borders are **never generated inside images**. The prompt says "no border, no frame, no text", and the border is added at render time, so it is identical on every frame.

### 4.3 Consistency architecture (cut-out animation)
1. **Character sheet:** one per character. Single character, full body, facing right, plain cream background. Locked `visualDescription` text tokens are stored with it.
2. **Pose pack:** generated from the sheet (sheet + style plate as references), one character per image, always facing right. The poses needed are derived from the shot plan (e.g. `neutral`, `talk`, `listen`, `happy`, `scared`, `angry`, `walk`, `action:<x>`).
3. **Cut-out:** rembg → RGBA. The user approves on a checkerboard preview.
4. **Location plate:** one per location × time-of-day variant. No characters or animals. Open space in the lower third for characters. Generated ~15% larger than the frame for camera moves.
5. **Interaction keyframe** (only when `shot.interaction.needed`): full-scene generation with labelled references ("image 1 = jackal sheet, image 2 = crocodile sheet, image 3 = plate").
6. **Compositor:** plate + cut-outs (anchor, scale, horizontal flip for facing, z-order) + paper grain + border.
7. **Judge:** Gemini vision scores each generated image (rubric in PROMPTS §6). Below threshold → auto-retry (max 2) → keep the best → human gate.

---

## 5. Pipeline, stages and gates

```
[1 Source] ─G1─▶ [2 Screenplay] ─G2─▶ [3 Shot plan + Cast & World] ─G3─▶ [4 Storyboard] ─G4─▶ [5 Final] ─G5─▶ Export
```

| # | Stage | Automated steps | Gate (human) |
|---|---|---|---|
| 1 | **Source** | Paste text, or upload page photos → Gemini OCR → AI cleanup (fix OCR errors only, flagged) | **G1** approve source text (editable) |
| 2 | **Screenplay** | Analyse → 2 treatments → user picks → draft → AI critique → 1 revision | **G2** edit lines/speakers/directions, approve |
| 3 | **Shot plan + Cast & World** | LLM shot plan → derive asset manifest → generate character sheets, pose packs, cut-outs, plates, interaction keyframes → judge → voice bible + audition line per character | **G3** approve each character (sheet, poses, voice) and each location plate; edit shot plan |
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
| Character visual description | sheet → poses → cut-outs → frames using them |
| Character voice bible | all that character's line audio |
| Location description | plate → frames using it |
| Shot (cast/pose/placement/camera) | that shot's frame, final render |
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
  - 2–4 min → ~350–550 Gujarati words total.
  - Cold-open hook within the first 10 s (peak-tension moment or a question), then flashback.
  - Each line is one sentence, ≤ ~90 Gujarati characters (≤ 2 subtitle lines).
  - Dialogue-led; the narrator bridges, never retells what we see.
  - Ending: 1–2 narrator lines of reflection, not "the moral of the story is…".
  - Natural spoken Gujarati; no Hindi-isms; no modern slang; names in Gujarati script.
  - Every line carries `speakerId`, `text` (gu), `emotion` (enum), `direction` (English, for TTS acting).
- FR-11 **Critique** (rubric: fidelity to source, hook strength, pacing, Gujarati naturalness / Hindi-isms, subtitle length, repetition, kid-safety, reverence) → prioritised notes → **one** automatic revision → show notes + revised script.
- FR-12 Screenplay editor: inline edit line text/speaker/emotion/direction; add/delete/reorder lines and beats; word count + estimated runtime live; approve (G2).

### 6.3 Shot plan + Cast & World (P0)
- FR-13 **Shot plan** (LLM) from the approved screenplay: 1 shot ≈ 1–2 lines; ~12–30 shots. Each shot has `locationKey`, `variant` (time of day), `cast[]` (`characterKey`, `pose`, `anchor` left|center-left|center|center-right|right, `scale` S|M|L, `facing` left|right, `z`), `camera` (push-in | pull-out | pan-left | pan-right | hold | tilt-up, intensity 1–3), `transition` (cut | dissolve | dip-black), `ambienceTag`, `sfx[]`, `interaction` (`needed`, `description`).
- FR-14 **Asset manifest** derived automatically: unique (character × pose), (location × variant), interaction keyframes. Shows the neuron cost estimate before generating.
- FR-15 Character card: names, locked `visualDescription`, costume tokens, palette; sheet image; pose grid with cut-out previews; voice bible (provider, voice name, style prompt, pace); "Audition" plays a sample line.
- FR-16 Narrator voice is **global** (Settings), identical across all videos.
- FR-17 Location card: description, variants, plate image(s).
- FR-18 Generation order per character: sheet → (approve) → poses → cut-outs. Poses are never generated from an unapproved sheet.
- FR-19 Judge result shown on each image (score + issues); the user can override.
- FR-20 G3 is complete when every manifest item is approved (generated or uploaded).

### 6.4 Storyboard (P0)
- FR-21 Generate voice for every line using the speaker's voice bible + line emotion/direction. Cache key = hash(model, voice, style, text). Unchanged lines are never regenerated.
- FR-22 Audio post: trim silence, normalise per line, store duration.
- FR-23 Shot duration = max(planned seconds, sum(line durations) + 0.6 s padding + 0.35 s lead-in).
- FR-24 Composite a key frame per shot (static preview of the first frame).
- FR-25 Storyboard grid: frame, subtitle text, speaker, duration, play line audio, status; open a shot to edit placement (anchor/scale/flip/z via controls), swap pose, change camera/transition, regenerate a voice line with a note.
- FR-26 "Animatic" preview in the browser: frames + audio in sequence (no motion) for a quick check.

### 6.5 Render & Export (P0)
- FR-27 Motion per shot:
  - Camera move on the whole composite.
  - **Parallax**: plate layer moves ~60% of the camera move, characters 100%.
  - Character idle "breath" (±0.5% scale, 3–4 s period).
  - Speaking character "speak-bob" driven by the voice RMS envelope (±1–1.5% vertical squash/stretch + 0.5° tilt on peaks).
- FR-28 Transitions per shot. Fade in from black at start; fade out at end.
- FR-29 Overlays: paper grain → border → subtitles (ASS, Noto Sans Gujarati, bottom-centre inside the border, 2 lines max, semi-opaque dark box: ASS BorderStyle 3, ≈ 62 % opaque near-black).
- FR-30 Audio mix: voice lines at offsets; ambience bed per `ambienceTag` (−24 dB under voice, ducked); SFX at cues; optional music bed; loudness −14 LUFS, −1 dBTP.
- FR-31 Title card (2.5 s) using the project title in Noto Serif Gujarati over the opening plate. End card (3 s) with the channel name "કથાવાણી".
- FR-32 Preview render 1280×720 (fast). Final render 1920×1080, H.264 CRF 18, `-preset veryfast` (NVENC optional if available).
- FR-33 Export package in `storage/projects/<id>/export/`: `video.mp4`, `subtitles.gu.srt`, `thumbnail.jpg` (1280×720: hero frame + Gujarati title drawn with ASS/FFmpeg — Pillow has no RAQM and breaks Gujarati shaping), `youtube.txt` (title, description with source credit, tags, chapters from beats).
- FR-34 Render progress (percentage, ETA) streamed to the UI via the job.

### 6.6 Settings & Ops (P0 unless noted)
- FR-35 Provider status: which keys are present (never send keys to the client), test-connection buttons.
- FR-36 **Usage meters:** Cloudflare neurons used today (UTC day; resets 05:30 IST) vs 10,000; Gemini TTS/text requests today; Sarvam credits (manual entry). Warn before a batch exceeds the remaining budget.
- FR-37 Style preset editor (text block, style plate upload, border/paper files).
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
│  ├─ kv_worker/tasks/ cutout.py, composite.py, render.py, audio.py, thumbnail.py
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
- **Project** `{ title:{gu,en}, status, stage(1–5), gates:{g1..g5:{approved,at}}, source:{text, pages[{assetId, ocrText, cleanText}], meta:{origin,author,translator,url,license}}, analysis, treatments[], selectedTreatment, screenplay:{beats[{id,summary,lines[{id,speakerId,text,emotion,direction}]}], wordCount, estSeconds}, critique, revision, stale:{...}, export:{...}, timestamps }`
- **Character** `{ projectId, key, name:{gu,en}, kind, visualDescription, costumeTokens[], palette[], voice:{provider,voiceName,style,pace}, sheetAssetId, poses[{name, assetId, cutoutAssetId, approved}], approved, stale }`
- **Location** `{ projectId, key, name, description, variants[{key, timeOfDay, plateAssetId, approved}], stale }`
- **Shot** `{ projectId, order, beatId, lineIds[], locationKey, variant, cast[{characterKey,pose,anchor,scale,facing,z,offset:{x,y}}], camera:{move,intensity}, transition, ambienceTag, sfx[{tag,at}], plannedSeconds, durationSec, interaction:{needed,description,assetId}, frameAssetId, approved, stale }`
- **LineAudio** `{ projectId, lineId, speakerId, assetId, hash, durationSec, approved, stale }`
- **Asset** `{ projectId, kind:image|audio|video|text, role, path, mime, width, height, durationSec, provider, model, prompt, refs[], seed, judge:{score,issues[],verdict}, origin:generated|uploaded, hash, createdAt }`
- **Job** `{ projectId, type, runner:node|py, status, priority, payload, result, progress, log[], attempts, maxAttempts, error, heartbeatAt, createdAt, startedAt, finishedAt }`
- **Settings** (singleton) `{ narratorVoice, stylePresetId, providerPrefs, throttles, usage:{ day, cfNeurons, geminiTextReq, geminiTtsReq } }`
- **StylePreset** `{ name, promptBlock, avoid, stylePlateAssetId, borderPath, paperPath }`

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
POST /projects/:id/locations/:key/plates        job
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
2. Character identity holds across all shots (no costume/colour drift visible at 1080p).
3. All voices via Gemini TTS; narrator + ≥ 2 distinct character voices; no robotic lines left unapproved.
4. Gujarati subtitles render correctly (conjuncts) and sync within ±150 ms.
5. Stretch: **Video #2** (a new story) runs live from paste to export during or before the review.
6. Demo safety: a screen recording of a full run, and video #1 exported, before the review.

---

## 11. Risks & mitigations
| Risk | Mitigation |
|---|---|
| Klein 4B misses the style/quality bar | Day-1 spike; 9B for sheets; manual ChatGPT path on every slot; style plate + judge |
| Cloudflare 10k neurons/day ≈ 1 video's assets | Cost estimator, asset reuse, spread generation across two UTC days (reset 05:30 IST), manual fallback |
| Gemini TTS preview rate limits / model changes | Model ID in env, per-line cache, throttle + resume, Sarvam fallback |
| Gemini Gujarati slips into Hindi-isms | Critic rubric item + human G2 |
| rembg damages thin outlines/jewellery | Plain cream backgrounds, alpha matting option, manual PNG upload |
| Windows FFmpeg lacks libass/harfbuzz | Use the gyan.dev "full" build; M0 subtitle test card |
| One-week deadline | Strict milestone order + cut list (TASKS.md) |

---

## 12. Roadmap (post-review)
P1: lip-flap (mouth open/closed pose pairs), procedural particles (rain, dust, fireflies, water shimmer), Real-ESRGAN upscaling, project bundle export, reusable character library across projects.
P2: English subtitles, YouTube Data API upload (note: unverified API projects upload as private until audit), Shorts 9:16 recomposition, 8–12 min format, batch OCR of whole books.
