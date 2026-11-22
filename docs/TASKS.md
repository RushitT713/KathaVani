# Kathavani — Build Plan (2026-11-21 → 2026-11-28)

Work top to bottom. **Do not start a milestone until the previous one's acceptance checks pass.** Tick boxes as you go. Commit at the end of every milestone: `git commit -m "M<n>: <summary>"`.

Legend: **P0** = needed for the deadline · P1 = do if ahead · ⚠ = known risk

---

## M0 — Foundations & spikes · Sat 21 Nov
Goal: everything boots, and the three biggest unknowns are answered before the real build.

### Scaffolding
- [x] Root `package.json` with `dev` script (concurrently: client, server, worker) and `smoke`
- [x] `server/`: Express 5, Mongoose 8, dotenv, zod, multer, `@google/genai`, cors; ESM; `GET /api/health` (Mongo + keys present + ffmpeg found via the worker heartbeat)
- [x] `worker/`: Python 3.11 venv, `requirements.txt` (pymongo, numpy, pillow, rembg, onnxruntime, python-dotenv), job loop with heartbeat, `python -m kv_worker`
- [x] Mongo job queue: `Job` model, atomic claim, heartbeat, retry, cancel, re-queue stale `running` jobs on boot (both runners)
- [x] File store helper: `storage/projects/<id>/...`, safe static route `/api/files/*`
- [x] `.gitignore`: `.env*`, `storage/`, `worker/.venv/`, `assets/audio/**/*.wav|mp3` (if large)
- [x] `server/.env.example`, `worker/.env.example` (see repo root `.env.example`)

### Spikes (write small scripts in `scripts/spikes/`; keep their outputs in `storage/spikes/`)
- [x] **S1 Klein style + consistency ⚠** — via `server/src/providers/cloudflare.js`:
  1. Generate `style-plate` (no characters).
  2. Jackal character sheet (4B and 9B) with the style plate as ref.
  3. 3 poses from the sheet (talk, scared, run).
  4. 1 river plate.
  Record neurons used, time and judge scores. Save a side-by-side contact sheet.
  **Decision:** Klein 4B / 9B / manual for sheets; same for poses and plates. Write the decision into `docs/DECISIONS.md`.
- [x] **S1b Style fidelity retest ⚠** — `scripts/spikes/s1b/`, 4B only, ≤ 3,000 neurons: style swatch from the refs; STYLE_CORE / STYLE_CHARACTER split; jackal identity ref + sheet + talk/scared/run with full costume tokens; 2 full-bleed river plates + frame detector; checklist judge (re-judge S1: should fail most); S1 vs S1b contact sheet; DECISIONS + PROMPTS updated. Subtitle box style. *Done (1,243 n): plates fixed; sheet copies the identity crop. Reviewed by Rushit 2026-11-21.*
- [ ] **Style shootout ⚠ (blocks M2 image generation; M1 can proceed)** — the Ornamental Folk style is retired for automation (DECISIONS "M0 accepted"). Pick a new house style before M2.
  - [x] **S1d run** — `scripts/spikes/s1d/` (Tholu Bommalata vs Warli, 4B only, cap 2,200): 18 images, 1,959.92 n; cut-outs, one composited 1080p test frame per style with an ASS Gujarati subtitle, contact sheets. *Outputs ready: `storage/spikes/s1d/`. Awaiting Rushit's style decision (DECISIONS "S1d").*
- [x] **S2 Gemini TTS** — narrator + 2 characters, 1 line each, using the env model ID. Note the free-tier limits hit (RPM/RPD) in `DECISIONS.md`.
- [x] **S3 Gujarati render test ⚠** — FFmpeg ASS burn-in of the test line `ક્ષમા, જ્ઞાન, શ્રદ્ધા, બુદ્ધિ, કાર્ય — શિયાળભાઈ!` with Noto Sans Gujarati over a plate; check the conjuncts visually. Also `rembg` on one pose (check outlines and jewellery survive).

**Accept M0:** `npm run dev` starts all three processes; `/api/health` is green; a dummy job round-trips through both runners; S1–S3 outputs exist and `DECISIONS.md` is written.
**✅ M0 accepted 2026-11-21 (Rushit).** Checked that day: smoke passed (health + node/py dummy jobs), server tests 30/30, worker tests 13/13. Open follow-up: the style shootout above.

---

## M1 — Projects, Source, Screenplay · Sun 22 Nov
- [ ] P0 Models: Project, Asset, Settings, StylePreset (seed the Ornamental Folk preset from PROMPTS §1)
- [ ] P0 Gemini text provider: structured output + zod + retry-once-on-invalid + 429 backoff + usage counter
- [ ] P0 Prompt templates in `server/src/prompts/` (PROMPTS §3.1–3.7)
- [ ] P0 Projects list page + create dialog (routes per PRD §9)
- [ ] P0 Workspace shell: stage rail (gate states), jobs/usage drawer, react-query polling
- [ ] P0 Stage 1 Source: paste editor; page upload → OCR job → page review → cleanup diff → metadata form → **G1**
- [ ] P0 Stage 2 Screenplay: analyse → 2 treatment cards → select → draft+critique+revise job → editor (word count, runtime, 90-char warnings) → critique panel → **G2**
- [ ] P0 Stale propagation library + unit tests (`node --test`) for the PRD §5.2 table rows that touch M1

**Accept M1:** Paste the Jackal & Crocodile Gujarati source → reach an approved screenplay of 350–550 words with hook, reflection ending and no line > 90 chars; reload the page and everything persists; editing the source after G1 marks the screenplay stale.

---

## M2 — Shot plan, Cast & World · Mon 23 Nov
- [ ] P0 Models: Character, Location, Shot
- [ ] P0 Shot plan job (PROMPTS §3.8) + shot plan table (editable)
- [ ] P0 Manifest derivation + neuron cost estimator + "budget left today" banner
- [ ] P0 Cloudflare provider: multipart refs, seed, size, neuron accounting, 429/limit handling → pause batch
- [ ] P0 Judge (PROMPTS §6) with auto-retry ≤ 2, keep best
- [ ] P0 Character cards: sheet → approve → poses (from manifest) → cut-out job (py rembg) → checkerboard preview → approve
- [ ] P0 Location cards: plate generation per variant → approve
- [ ] P0 Every slot: Regenerate (+note) · Upload · Copy prompt (PROMPTS §2.6) · Approve
- [ ] P0 Voice bible on character cards + global narrator in Settings; Audition job (Gemini TTS)
- [ ] P1 Interaction keyframes (PROMPTS §2.5)
- [ ] P0 **G3** validation (all manifest items approved)

**Accept M2:** For Jackal & Crocodile, all characters/poses/plates are approved (generated or uploaded); the cost banner matches the actual neurons (±15%); a failed generation can be retried or replaced by upload without breaking state.

> ⚠ Neuron budget: start sheet/plate generation in the morning; continue poses after the 05:30 IST reset if needed. Use the manual fallback rather than waiting.

---

## M3 — Voices & Storyboard · Tue 24 Nov
- [ ] P0 Voice batch job: all missing/stale lines, throttled, cached by hash, resumable on quota
- [ ] P0 Audio post (py): trim silence, normalise, duration → LineAudio
- [ ] P0 Shot durations from audio (PRD FR-23)
- [ ] P0 Compositor (py `composite.py`): plate (cover-fit to 1920×902 content area + overscan) + cut-outs (anchor/scale/flip/z/offset) + paper grain + border → key frame PNG
- [ ] P0 Storyboard grid + shot drawer (pose swap, placement controls, camera/transition, voice regenerate with note, upload replacement)
- [ ] P0 Animatic player in the browser (frames + line audio in sequence)
- [ ] P0 **G4**

**Accept M3:** The full storyboard of video #1 plays as an animatic with correct voices; changing one line's text regenerates only that line's audio and updates its shot's duration.

---

## M4 — Renderer & Export · Wed 25 Nov
- [ ] P0 `render.py`: per-frame composition (numpy/Pillow) → FFmpeg stdin (rawvideo rgb24) → H.264. Camera moves with easing; parallax (plate 0.6×, characters 1.0×); idle breath; speak-bob from the RMS envelope (PRD FR-27)
- [ ] P0 Transitions (cut, dissolve 12f, dip-black 16f); global fade in/out
- [ ] P0 Title card + end card (Noto Serif Gujarati)
- [ ] P0 Subtitles: generate ASS from line timings (2-line wrap, bottom inside the border) → burn in; write `.srt`
- [ ] P0 Audio mix (`audio.py`): voices at offsets, ambience beds by tag with ducking, SFX cues, loudness −14 LUFS / −1 dBTP (ffmpeg `loudnorm` two-pass)
- [ ] P0 Preview (720p) and final (1080p) modes; progress + ETA in the job
- [ ] P0 Export: video.mp4, subtitles.gu.srt, thumbnail.jpg (hero frame + Gujarati title **rendered via ASS/FFmpeg — never Pillow text, no RAQM**), youtube.txt (PROMPTS §7)
- [ ] P0 Stage 5 UI + **G5**
- [ ] P1 Procedural particles per ambience tag (rain, dust, fireflies, water shimmer)

**Accept M4:** A 3-min 1080p render finishes in ≤ 10 min on the G15; subtitles are in sync (±150 ms) and conjuncts are correct; the audio has no clipping and measures about −14 LUFS.

---

## M5 — Produce Video #1 · Thu 26 Nov
- [ ] Run Jackal & Crocodile through all 5 gates **using only the dashboard**
- [ ] Watch at 1080p full-screen; log every issue in `docs/ISSUES.md` (shot, timestamp, problem)
- [ ] Fix P0 issues (identity drift, voice errors, sync, ugly cut-outs), re-render
- [ ] Export the final package; keep a copy in `deliverables/`

---

## M6 — Video #2, demo safety, polish · Fri 27 Nov
- [ ] Stretch: Video #2 (new story) end-to-end live; time it
- [ ] Screen-record a full run (backup for the review)
- [ ] UI polish: empty/error states, Gujarati typography, dark mode check
- [ ] `README.md`: setup (Mongo, Node, Python venv, FFmpeg full build, fonts, keys), run, architecture diagram
- [ ] PPT material: pipeline diagram, before/after (rejected test vs new), provenance stats (assets, neurons, retries, time per stage)

---

## Cut list (if behind, drop in this order)
1. Video #2 live run → show the recorded run instead
2. Interaction keyframes → stage the moment with two cut-outs close together
3. Speak-bob → idle breath only
4. OCR → paste only (keep the button with "coming soon")
5. Judge auto-retry → judge score display only
6. Dissolve transitions → cuts + fades only
**Never cut:** approval gates, manual upload fallback, character sheet → pose consistency flow, subtitles, export package.
