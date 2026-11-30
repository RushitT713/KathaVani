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
- [x] **Style shootout ⚠** — the Ornamental Folk style is retired for automation (DECISIONS "M0 accepted"). *Decided 2026-11-22 (Rushit): **Warli**.*
  - [x] **S1d run** — `scripts/spikes/s1d/` (Tholu Bommalata vs Warli, 4B only, cap 2,200): 18 images, 1,959.92 n; cut-outs, one composited 1080p test frame per style with an ASS Gujarati subtitle, contact sheets. Outputs: `storage/spikes/s1d/`.
  - [x] **S1e Warli refinement + motion test** — `scripts/spikes/s1e/` (11 images, 1,235.89 n): pose pairs by editing `_a`, brightness cut-out + outline + shadow, plate paint/texture split, procedural border, height table, 10 s motion test. Outputs: `storage/spikes/s1e/`, `assets/style/warli-border.png`, `assets/style/warli-heights.json`. Docs updated for Warli (PRD v1.1, PROMPTS §1–§6).
- [x] **S2 Gemini TTS** — narrator + 2 characters, 1 line each, using the env model ID. Note the free-tier limits hit (RPM/RPD) in `DECISIONS.md`.
- [x] **S3 Gujarati render test ⚠** — FFmpeg ASS burn-in of the test line `ક્ષમા, જ્ઞાન, શ્રદ્ધા, બુદ્ધિ, કાર્ય — શિયાળભાઈ!` with Noto Sans Gujarati over a plate; check the conjuncts visually. Also `rembg` on one pose (check outlines and jewellery survive).

**Accept M0:** `npm run dev` starts all three processes; `/api/health` is green; a dummy job round-trips through both runners; S1–S3 outputs exist and `DECISIONS.md` is written.
**✅ M0 accepted 2026-11-21 (Rushit).** Checked that day: smoke passed (health + node/py dummy jobs), server tests 30/30, worker tests 13/13. Open follow-up: the style shootout above.

---

## M1 — Projects, Source, Screenplay · Sun 22 Nov
- [x] P0 Models: Project (incl. `style.accent`), Asset, Settings, StylePreset (seed the **Warli** preset from PROMPTS §1: STYLE_CORE, CHARACTER_FRAME, PAIR_NOTE, AVOID, AVOID_PLATE, palette, border + heights paths)
- [x] P0 Gemini text provider: structured output + zod + retry-once-on-invalid + 429 backoff + usage counter
- [x] P0 Prompt templates in `server/src/prompts/` (PROMPTS §3.1–3.7; §3.3 analyse asks for Warli `signatureFeatures`, `heightKey`/`relHeight`, prop list, location band, `suggestedAccent`)
- [x] P0 Projects list page + create dialog (routes per PRD §9)
- [x] P0 Workspace shell: stage rail (gate states), jobs/usage drawer, react-query polling
- [x] P0 Stage 1 Source: paste editor; page upload → OCR job → page review → cleanup diff → metadata form → **G1**
- [x] P0 Stage 2 Screenplay: analyse → 2 treatment cards → select → draft+critique+revise job → editor (word count, runtime, 90-char warnings) → critique panel → **G2**
- [x] P0 Stale propagation library + unit tests (`node --test`) for the PRD §5.2 table rows that touch M1

**Accept M1:** Paste the Jackal & Crocodile Gujarati source → reach an approved screenplay of ~~350–550~~ **260–420** words (changed in review 2026-11-22) with hook, reflection ending and no line > 90 chars; reload the page and everything persists; editing the source after G1 marks the screenplay stale.
**✅ M1 acceptance passed 2026-11-22** (`node scripts/m1-accept.mjs`, project `6b02c9a9dc69f902481a73b7`): 379 words, est. 2:32, longest line 69 chars, hook ~4.4 s, 1-line narrator reflection; G2 approved; reload persists; source edit → screenplay stale + G1 revoked. Server tests 59/59, worker 13/13, smoke passed, client build + lint clean. OCR + cleanup also run live once (S3 test card, read exactly). Awaiting Rushit's review of the UI.
**Review fixes 2026-11-22:** "New project" did nothing (dialog closed itself under StrictMode) → fixed, and every button on the projects list, Source and Screenplay stages was click-tested in headless Chrome. Screenplay rules tightened (260–420 words, hook question/tension, no moral, logic + repetition + word-list checks, `GEMINI_SCRIPT_MODEL`, no length-fixing passes). Fresh draft v3 (project `6b02d72ccc318c01bff12ebf`, `docs/review/jackal-screenplay-v3.md`): 297 words, 30 lines, est. 3:18, 0 checker errors. **The 350–550 run above is superseded; M1 re-acceptance = Rushit approving v3 (or an edit of it) at G2.**

---

## M2 — Shot plan, Cast & World · Mon 23 Nov
- [ ] P0 Models: Character (pairs/singles, `cropBox`, height), Location (band, plate paint/texture, `groundLine`), **Prop**, Shot (PRD §8.2)
- [ ] P0 Warli image templates in `server/src/prompts/` (PROMPTS §1–§2: sheet, `_a`/single, `_b` pair edit, prop, plate); retire the Ornamental Folk templates from the pipeline (keep the files for manual-upload reference)
- [ ] P0 Shot plan job (PROMPTS §3.8: `purpose`, `shotSize`, `mood`, `props[]`, per-cast `behavior`) + zod checks (dialogue shots → `camera.move = hold`; poses/behaviours/props only from the lists) + shot plan table (editable)
- [ ] P0 Manifest derivation (behaviour → pairs/singles, props, one plate per location) + neuron cost estimator (PROMPTS §5 measured costs) + "budget left today" banner
- [ ] P0 Cloudflare provider: multipart refs, seed, size (2048×768 plates, 1024×512 long animals), neuron accounting, 429/limit handling → pause batch
- [ ] P0 Warli checklist judge (PROMPTS §6: white-only paint, geometric construction, no letters/glyphs, no extra figures, pair match, plate empty) with auto-retry ≤ 2, keep best
- [ ] P0 Worker `cutout.py`: brightness alpha + paint #F3EDE2 × brush texture + 3 px dark outline + soft shadow; shared crop box per pair; prop ground-stroke crop; rembg only for non-wall uploads
- [ ] P0 Worker `plate.py`: frame detector with the wall-margin rule, ground-line detection, paint alpha + wall texture split
- [ ] P0 Character cards: sheet (2 seeds) → approve → `_a` frames + singles → approve → `_b` frames → cut-outs → wall-coloured preview with A/B flip → approve
- [ ] P0 Prop cards and location cards (one plate each, mood-colour preview) → approve; height table editable at G3
- [ ] P0 Every slot: Regenerate (+note) · Upload · Copy prompt (PROMPTS §2.8) · Approve
- [ ] P0 Voice bible on character cards + global narrator in Settings; Audition job (Gemini TTS)
- [ ] P1 Interactions (PROMPTS §2.6: two figures on the plain wall, cut out)
- [ ] P0 **G3** validation (all manifest items approved: sheets, frames, props, plates)

**Accept M2:** For Jackal & Crocodile, every character's sheet, pairs and singles, every prop and every plate is approved (generated or uploaded); each pair flips A/B without visible jitter; the cost banner matches the actual neurons (±15%); a failed generation can be retried or replaced by upload without breaking state.

**M2 acceptance run 2026-11-22 — NOT accepted yet** (`node scripts/m2-accept.mjs plan | batch <scope> | report`, project `6b02c9a9dc69f902481a73b7`; ledger `storage/projects/<id>/review/m2-ledger.json`). Boxes stay unticked until Rushit's review.
- ✅ Every manifest item approved (Claude, after visual review): 2 sheets, 10 frames (jackal talk/walk pairs + scared; crocodile talk/swim pairs + sad), 2 props, 3 plates — 17/17; **G3 dry run: no blockers** (the G3 click is Rushit's). Contact sheet `storage/projects/<id>/review/m2-contact-sheet.png`, A/B flips `review/flips/*.gif`.
- ✅ Pairs share one crop box (same sprite size): centroid shift jackal talk 1.2 px, walk 1.0 px, crocodile talk 2.5 px, swim 11 px (legs move, body fixed). Visual flip check by Rushit pending.
- ✅ Retry/replace without breaking state: live upload into `prop:banyan_tree` (cut-out + ground-stroke crop, approval reset); regenerate-with-note on 2 slots; provider 500 → slot untouched → retry covered by `server/test/cast.api.test.js`.
- ❌ **Cost banner ±15 %: banner 2,258 n vs spent 3,499 n (+55 %).** Every first attempt costs exactly its estimate; the excess is judge retries + re-rolls. Needs a measured retry factor in the banner (here ×1.55; PROMPTS §5 assumes ×1.5) — decision for Rushit.
- Voices auditioned (jackal Puck 2.2 s, crocodile Algenib 3.8 s, narrator Sulafat 3.9 s); listening + approval pending (Rushit).

> Neuron budget: one video ≈ 5,300–6,800 n with retries (PROMPTS §5), inside one day's 10k. Use the manual fallback rather than waiting.

---

## M3 — Voices & Storyboard · Tue 24 Nov
- [ ] P0 Voice batch job: all missing/stale lines, throttled, cached by hash, resumable on quota
- [ ] P0 Audio post (py): trim silence, normalise, duration, per-frame RMS envelope (24 fps) → LineAudio
- [ ] P0 Shot durations from audio (PRD FR-23)
- [ ] P0 Compositor (py `composite.py`): wall texture × mood colour → plate paint scaled to its ground line → props → cast (anchor, height table × `shotSize`, flip, z, offset, outline + shadow) → border → key frame PNG
- [ ] P0 Storyboard grid + shot drawer (behaviour/pose swap, shot size, mood, props, placement controls, camera/transition, voice regenerate with note, upload replacement)
- [ ] P0 Animatic player in the browser (frames + line audio in sequence)
- [ ] P0 **G4**

**Accept M3:** The full storyboard of video #1 plays as an animatic with correct voices; changing one line's text regenerates only that line's audio and updates its shot's duration; changing a shot's mood recolours its frame without any image generation.

**M3 run 2026-11-22 — in progress, NOT accepted yet** (`node scripts/m3-accept.mjs quota | stage | frames | voices | status | accept | report`; ledger `storage/projects/<id>/review/m3-ledger.json`). Boxes stay unticked until `accept` passes.
- ✅ Built: voice batch (`voice.line`, cached by hash, pauses on the daily 429 and resumes at 00:00 PT without spending requests), audio post (`audio.post`: −48 dBFS trim, two-pass loudnorm −16 LUFS, 24 fps RMS), FR-23 durations, compositor (`media.keyframe`), Storyboard grid + shot drawer + animatic, G4 dry run. Tests: server 106/106, worker 46/46, client build + lint clean, smoke passed.
- ✅ 30/30 key frames composited (0 neurons), caught/ride/eat staging applied; sheet `review/m3-storyboard.png`.
- ✅ 2026-11-23 ChatGPT image set: cast, props and plates replaced by Rushit's images (`scripts/ingest_chatgpt.py`), red wall palette, white-only (accent exception dropped), plate ground line + band stored, sky sprites in `assets/sky/`, hero images in `assets/hero/`; all slots UNAPPROVED (G3 revoked): approve in Cast & World, then re-run G4 prerequisites. 30/30 key frames recomposited, new sheet.
- ✅ 2026-11-23 staging review B: shot size = camera crop on the ground line, 50 % cap, dialogue 35/65 + single 40–60 %, crocodile in the river band, props inside the border, s30 banyan + crocodile on the root, biter always in front. 30/30 frames recomposited (0 neurons), new sheet. Worker 60/60.
- ⏳ Voices 9/33 (TTS free tier 10 RPD, confirmed by Google's 429; run 1 was one request per line). Grouped TTS added: the remaining 24 lines plan to 6 requests → run `node scripts/m3-accept.mjs voices` after 23 Nov 13:30 IST, then `accept` (1 more request) and `report`.

---

## M4 — Renderer & Export · Wed 25 Nov
- [x] P0 `motion.py` + `render.py` (PRD FR-27): per-frame composition (numpy/Pillow) → FFmpeg stdin (rawvideo rgb24) → H.264. Stepped pose swaps at 6–8 fps; behaviour presets (idle, talk, walk_in, walk_out, hop, tremble, sink, jab, swim); speaker RMS bob + pulsing dotted sound arc (accent), non-speakers still; camera hold in dialogue _(done per the M4 brief instead: everyone breathes, no sound arc, very slow drift in dialogue — DECISIONS 2026-11-23)_, eased pan/push on establishing/travel/transition shots in world space
- [x] P0 Procedural ambients: river flow, V-birds, sun rotation, tree sway, fire flicker (accent colour) _(done per the brief: river shimmer, birds, drifting clouds, fish, grazing deer, sun glow pulse; no tree sway/fire — painted sets)_
- [x] P0 Mood wall-colour crossfades (~1 s) and scene-start reveals (draw-on plate/props, pop-in cast) _(crossfade 0.5 s done; reveals cut per cut-list item 3)_
- [x] P0 Transitions (cut, dissolve 12f, dip-black 16f); global fade in/out
- [x] P0 Title card + end card (Noto Serif Gujarati)
- [x] P0 Subtitles: generate ASS from line timings (2-line wrap, split at sentence punctuation snapped to the quietest frame, bottom inside the border) → burn in; write `.srt`
- [x] P0 Audio mix (`audio.py`): voices at offsets, ambience beds by tag with ducking, SFX cues, loudness −14 LUFS / −1 dBTP (ffmpeg `loudnorm` two-pass)
- [x] P0 Preview (720p) and final (1080p) modes; progress + ETA in the job
- [x] P0 Export: video.mp4, subtitles.gu.srt, thumbnail.jpg (hero frame + Gujarati title **rendered via ASS/FFmpeg — never Pillow text, no RAQM**), youtube.txt (PROMPTS §7)
- [x] P0 Stage 5 UI + **G5**
- [ ] P1 Formations (repeat a cut-out in circles/lines)

**Accept M4 (passed 2026-11-23: 1080p 2:53 in 4:45; subs 0 ms; −14.1 LUFS / −3.8 dBTP):** A 3-min 1080p render finishes in ≤ 10 min on the G15 (S1e: 10 s at 720p in 22.5 s); subtitles are in sync (±150 ms) and conjuncts are correct; the audio has no clipping and measures about −14 LUFS; pairs swap without jitter and only the speaker moves during dialogue.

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
2. Interactions → stage the moment with two cut-outs close together
3. Ambients beyond river + sun, draw-on reveals → pop-in only
4. Behaviour presets → idle, talk, walk_in/out only (talk keeps the RMS swap; the sound arc can go)
5. OCR → paste only (keep the button with "coming soon")
6. Judge auto-retry → judge result display only
7. Dissolve transitions → cuts + fades only
**Never cut:** approval gates, manual upload fallback, character sheet → pose pair consistency flow, cut-out outline/shadow, subtitles, export package.

## v2 Phase 2 — Storybook renderer (ROADMAP-v2) · 30 Nov
- [x] Scene-plan schema + validation (`docs/STORYBOOK.md`, `storybook/plan.py`) — tests: `test_storybook_plan.py`
- [x] Timeline, camera keyframes, cutout.diff, frame smoke — tests: `test_storybook_{timeline,camera,cutout,frame}.py`
- [x] Bhasmasura from data: `worker/scripts/render_bhasmasur.py` → `renders/bhasmasur_storybook.mp4` (177.79 s, −14.1 LUFS, 312 s wall)
- [x] Motion style "Storybook" on the Final stage + plan bundle import (`storybook.import`, `cutout.diff` jobs)
- [ ] Rushit: watch `renders/bhasmasur_storybook.mp4` next to v3 and approve the look

## v2 Phase 3 — Scene Director + voices v2 + image jobs v2 (branch `feature/phase3`, not merged) · 30 Nov
- [x] Director plan schema + code checks + prompts, `director.generate` / `director.revise` (`docs/DIRECTOR.md`) — tests: `server/test/director.test.js`
- [x] Plan compiler (director plan + images + voices → storybook plan), Bhasmasura director fixture → `renders/bhasmasur_compiled_720p.mp4` — tests: `worker/tests/test_storybook_compile.py`
- [x] Voices v2: one TTS request per speaker, Gemini alignment, snap to pauses, checks, one retry, TTS daily budget guard — tests: `test_phase3_tasks.py`, `director.test.js`
- [x] Image jobs v2: design / set / beat / remove export, `notebooks/kathavani_images_v2.ipynb`, import (fake zips + notebook simulated with a stub generator)
- [x] Storybook-flow gates (G3 plan + images, G4 compiled plan + voices + 720p preview) and the dashboard panels
- [x] Dry run on the Video #2 story (`renders/phase3_dryrun/`, 4 TTS requests)
- [ ] Rushit: run `kathavani_images_v2.ipynb` on Kaggle for the dry-run project (designs + sets, then beats), approve, compile, watch the animatic
- [ ] Rushit: listen to the dry-run voices (`renders/phase3_dryrun/voices/`, l4 / l6 / l21 flagged "check the cut") and review the director plan
- [ ] Merge `feature/phase3` into main after that review
