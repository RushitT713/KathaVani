# Kathavani (કથાવાણી): HANDOFF / pick-up-from-here

Last updated: 1 Dec 2026 (Phase 3 review decisions implemented on `feature/phase3`, not merged). Read this first in any new chat or Claude Code session.
Companion docs: `docs/ROADMAP-v2.md` (plan + dates), `docs/DECISIONS.md`, `docs/PRD.md`, `CLAUDE.md`, `docs/LORA.md`, `docs/STORYBOOK.md` (storybook plan format + camera rules), `docs/DIRECTOR.md` (director plan + compiler), `docs/PHASE3-REPORT.md` (Phase 3 results; read it next).

---

## 1. Project in one paragraph
Kathavani turns any Gujarati story (typed or a photo of a book page) into a 2–4 min voiced, subtitled,
upload-ready animated video in **Warli** folk art (white paint on a terracotta-red wall). MERN dashboard +
Python worker. Free tools only (Gemini free tier, Kaggle T4). Humans only approve at 5 gates
(G1 Source, G2 Screenplay, G3 Cast & World, G4 Storyboard, G5 Final).

- Team: Rushit Trambadia (lead, works with Claude for planning and Claude Code for building) + Kishan Vachhani.
- B.Tech CE, Marwadi University, Sem 8 Major Project-II (01CE0807).
- **Review 1 (28 Nov 2026): 45/50.** Reviewers and guide loved the hand-assembled **ભસ્માસુર** video.
- **Review 2: first week of Feb 2027.** Expectation: fully working, automated pipeline.

## 2. The target (what "done" looks like)
Every new story should come out like **bhasmasur_v3.mp4** (2:58, 1080p30, −14 LUFS), produced by the
dashboard with approvals only. Requirements set by Rushit after Review 1:
1. Bhasmasura-style videos for any story, through the project (same process).
2. Fully automated dashboard; human work = approvals (plus optional uploads).
3. Formats: YouTube Shorts/Reels 9:16, 8–12 min episodes, English subtitles.
4. Better LoRA: scene images with characters in our exact art style.
5. Every image slot keeps **Upload** so ChatGPT/external images can be used.
Optional/parked: rigged Warli limbs; AI image-to-video (LTX/Wan) for hero shots.

## 3. The Bhasmasura method (the process to automate)
1. Screenplay → ~6–9 scenes (each one fixed location), ~22 lines, narrator + 3–5 speakers.
2. Per scene: **FULL** image (characters painted in the set) + the **same image EMPTY**.
   Pose changes = more FULL images against the same EMPTY.
3. **Cut-outs** = |FULL − EMPTY| ∧ white paint → masks → RGBA figures at their painted x, y and scale.
   Code: `reference/bhasmasur/cutout.py` (threshold d>110, luminance>150, closing 6, min area 4000).
4. **Voices**: one TTS request per speaker with all their lines (free tier = 10 TTS requests/day),
   then Gemini text model returns per-line timestamps (`align_voices.py`), cut at real pauses.
   Watch for: TTS reading a line twice (L17 was), wrong splits (first narrator split was off by a line).
   Prep: squeeze pauses to 0.45 s, atempo 1.12 narrator / 1.06 others, loudnorm.
5. **Render** (empty set + figure layers): pop-up hinge reveal with overshoot, breathing + sway,
   0.3 s pose crossfades, camera pans/push-ins on the speaker (now: full figures always in frame, nobody half in frame, camera still during pop-ups),
   rain / sun glow / birds / leaves / stars / glow / flash / ash particles / shake, Gujarati subtitles
   on a dark gradient band, music bed (sitar-tanpura, −21 dB) + ambience + sfx, 0.7 s xfades, −14 LUFS.
   Code: `reference/bhasmasur/engine.py, fx.py, movie.py, scenes.py, assemble.py, prep_audio.py`.
6. Story used: 9 scenes merged into 6 render scenes (kailash_open, tapovan, chase, vaikuntha, forest,
   kailash_end). Chase = static set + pop-ups only (movement looked bad; Rushit's call).

## 4. Where things are
| What | Where |
|---|---|
| Repo | `D:\kathavani-fyp` → GitHub `RushitT713/KathaVani` (main default; branches feature/living-tableau, landing-polish (merged?), feature/storybook (Phase 2, merged into main 30 Nov), **feature/phase3 (Phase 3, NOT merged: review first)**; a stray `master` branch to check before deleting) |
| Bhasmasura source images (16) | `D:\bhasmasur\bg\` (s1–s9 full/empty/variants, 1536×1024) |
| Bhasmasura voices (CORRECT) | `D:\bhasmasur\audio_v3\` (22 per-line WAVs) |
| ⚠ Old WRONG voice split | `D:\bhasmasur\audio\L*.wav` (do not use; `audio\lines.json` and `_raw_*.wav` are fine) |
| Final videos | `D:\bhasmasur\bhasmasur_v1/v2/v3.mp4` (v3 = the reviewed one) |
| Bhasmasura scripts | `D:\bhasmasur\make_voices.py`, `align_voices.py`; full engine in `reference\bhasmasur\` |
| LoRA | `D:\kathavani-fyp\models\kthwarli-v1\` (final = `kthwarli-v1.safetensors`, step 1500; backup `_000001000`), Kaggle dataset `kathavani-lora-v1` |
| Kaggle notebooks | `notebooks\kathavani_images_kaggle.ipynb` (slot generation), `kathavani_phase1_scene_pairs.ipynb`, `kathavani_phase1b_new_story.ipynb`, LoRA training notebook |
| Phase 1 results | `D:\results\phase1_results\` (+ report.json); Phase 1b → `D:\results\phase1b\` |
| Dataset | `E:\warli-refs-folder` (master), `datasets\warli-v1` (61 imgs, captions with trigger `kthwarli`) |
| Fonts / audio library | `assets\fonts\NotoSerifGujarati-*.ttf`, `assets\audio\{music,ambience,sfx}`, `assets\sky\` (bird_a/b, cloud, sun) |
| Review PPT | `docs\documents\*.pptx` (untracked, 53 MB) |

## 5. Stack + key settings
- client: React 19 + Vite 8 + react-router 7; server: Express 5 + Mongoose; MongoDB local (also the job queue);
  worker: Python 3.11 (.venv), numpy/Pillow/rembg/scipy/opencv-headless; FFmpeg full (libass).
- Gemini: text fallback chain (3.8-flash → 3.6-flash → 3.5-flash-lite; 503 "high demand" is common),
  TTS `gemini-3.8-flash-tts` via **Interactions API** (`/v1beta/interactions`, speech_config ARRAY for one voice,
  speech_metadata annotation for style). TTS free: 10 RPD, resets ~13:30 IST. Keys only in `server\.env`.
- Voices used: narrator **Sulafat**; Video #1 jackal Puck, crocodile Algenib; Bhasmasura asura Algenib,
  Shiva Charon, Mohini Kore, Vishnu Schedar; Video #2 plan: Yudhishthira Charon, Bhima Orus, poor man Enceladus.
- Images: FLUX.2 Klein + LoRA `kthwarli` (trigger word). **Use klein-base-4B, 28 steps (Phase 1b: ≈ 50), guidance 4.0**
  (distilled 4-step gave missing/extra arms). T4: **fp16 + `set_attention_backend("_native_efficient")`**,
  ≤ ~0.7 MP output (1024×688), refs 512 px; bf16 + refs → 20 GB attention → OOM.
  Training was bf16 (fp16 training → NaN/black). Times: ~3 min text-only image, ~6.5 min removal (B), ~10 min with refs (A).
- Prompts that work: short (<40 words), gender stated, "nothing in his hands", portrait 768×1024 for characters,
  style suffix "flat 2D Warli wall painting, white paint only on a terracotta red wall, no shading, no 3D".
- Composition: art is 3:2, video 16:9 → keep important content in the central band (top/bottom ~8% cropped).

## 6. Phase status (see ROADMAP-v2.md for dates)
| Phase | Status |
|---|---|
| 1 Proof: LoRA scene pairs | ✅ PASSED (30 Nov). Method B (remove figures) 5–7% bg change ≈ ChatGPT (3–5%). Method A (empty set + character refs → full) gives clean figures in our designs; bg drifts 7–13% but irrelevant because the EMPTY set is the master and only figures are taken from A. Text-only set (C) looks great but too orange → colour-correct to #9D1100. Characters came out small → ask for "~50% of image height". |
| 1b New story from text only | ✅ **DONE (1 Dec)** → `D:\results\phase1b\`. Text-only LoRA designs correct but plain; LoRA sets sparse + perspective (not Warli); method A keeps its references' detail; figures ~20 % of frame height; 28 ≈ 50 steps. **Decisions (built on `feature/phase3`, DECISIONS 2026-12-01):** STEPS 28; designs + sets recommended via Copy prompt → ChatGPT → Upload (sets: "flat Warli, no perspective, no platforms"); the compiler scales figures to `figure_height` (default 50 % of the frame, dashboard override); a cut-out < 60 % of the target → beat "needs pose image" → new slot kind `pose:<beat>-<char>` (design → one figure, 768×1024), placed at the beat figure's feet. |
| 2 Storybook renderer | ✅ **DONE (30 Nov), merged into main.** Motion style `storybook` renders a scene-plan JSON (`kathavani-storybook/1`, `docs/STORYBOOK.md`); code `worker/kv_worker/render/storybook/` (plan validation with path errors, timeline refs, cut-outs by diff, pop-up/breathing/sway actors, effects, libass subtitles + titles, audio mix −14 LUFS, chunked parallel render, xfade). **Framing rules:** target's full figure always in frame (4 % margin), feet may sit behind the subtitle band, other characters fully in (two-shot) or fully out, close-ups ≤ 1.3×, no camera move during pop-ups, no waiting on an empty spot; the render reports clipped characters and titles over characters (Bhasmasura: 0 / 0). **Dashboard:** Final stage → Storybook → import a plan bundle zip (job `storybook.import`; `cutout.diff` job too); storybook renders don't need G4. **Fixture:** `worker/fixtures/bhasmasur/plan.json` + `worker/scripts/render_bhasmasur.py` → `renders/bhasmasur_storybook.mp4` (177.8 s, −14.1 LUFS, ~5 min on 10 processes, frame grid every 2 s). |
| 3 Scene Director + voices | ✅ **BUILT (30 Nov) on `feature/phase3`, not merged.** Storybook flow (`project.flow`): Gemini **director plan** (`docs/DIRECTOR.md`: designs, sets, scenes → beats with poses/positions/effects/camera; checks + critique + revision) → image slots design/set/beat + Kaggle jobs v2 (`notebooks/kathavani_images_v2.ipynb`, not run yet) → **voices v2** (one TTS request per speaker, Gemini alignment, snap to pauses, checks, one retry, `GEMINI_TTS_DAILY_BUDGET`) → **compiler** (director plan + images + voices → storybook plan) → 720p animatic (G4). Bhasmasura compiled from a hand-written director plan: `renders/bhasmasur_compiled_720p.mp4`. Dry run on Video #2: project `6b0da481…`, outputs in `renders/phase3_dryrun/`. **Review decisions (1 Dec), done:** director retries the strong models ~10 min before flash-lite and records each pass's model; a beat per speaker/emotion change, 2+ beats for 3+ lines, characters named as acting must be on screen (`offscreen` for the only-remembered); beat `transform {from,to,at}` (+ `beat:<id>_to` image) for Mohini/Vishnu; scene `enter: none` (default when returning to a location); Kaggle candidates 2 for designs/sets, 1 for beats. Bhasmasura re-compiled with the transforms (0 clips). Left: Rushit watches the new preview, run the notebook for real, merge. |
| 4 LoRA v2 + scene generation | ☐ scene-level dataset (characters inside sets), retrain, identity via refs |
| 5 Full automation | ☐ Kaggle API "Generate" button; approvals only; Upload kept everywhere |
| 6 Formats | ☐ English SRT, 9:16 reframe, long episodes |

**Image flow v2 (decided):** character design (text) → approve → empty set per location (text, colour-corrected)
→ approve → each beat = method A (set + design refs + pose prompt) → cut-outs → approve.
External upload of a FULL image → method B makes the EMPTY automatically.

## 7. Open items / next actions
1. **Phase 1b follow-up:** make the Video #2 designs + sets in ChatGPT ("Copy prompt for ChatGPT" → Upload), approve; export beats (28 steps) → import → see which beats say "needs pose image" → export again for the pose images → compile + animatic. Not yet seen on real images: scaled / pose figures in a rendered animatic.
2. **Phase 3 review** (`docs/PHASE3-REPORT.md` § After the review): watch the re-compiled `renders/bhasmasur_compiled_720p.mp4` (transforms at ~1:44 and ~2:25; `renders/bhasmasur_compiled_transforms.jpg`); regenerate the Video #2 director plan (new rules); listen to `renders/phase3_dryrun/voices/` (l4/l6/l21 "check the cut"); revise the Video #2 director plan with notes; run `kathavani_images_v2.ipynb` with the exported zip (designs + sets, then beats); compile + animatic; then merge `feature/phase3`.
3. GitHub: check the `master` branch contents before deleting. (feature/storybook is merged; feature/phase3 is local only: not pushed, not merged.)
4. Landing page: Chapter 6 videos get YouTube IDs later; Chapter 7 "GUIDE DETAILS GO HERE" still TODO.
5. Video #2 (ભીમે યુધિષ્ઠિરને પાઠ ભણાવ્યો) is parked at G3/G4 in the old pipeline; redo it later with the v2 flow.
6. LoRA v2 dataset cleanup list (from earlier review): delete set-12 v1, set-15 v1, scene-14 v1, scene-16 v1 & v2,
   animal-19-owl v1, human-21 v1, human-24 v1, one archer; rename animal-20-swan → animal-25-duck;
   regenerate fish (in water) and mouse (more geometric).

## 8. Lessons learned (don't repeat)
- Verify files actually reached the laptop (a stale copy was once committed instead of the fix).
- Long single TTS takes can repeat lines or split wrongly → always align + check durations vs text length.
- Gemini 503s are frequent → keep the model fallback chain everywhere.
- Kaggle: a crashed session keeps GPU memory full → stop the session before re-running.
- Notebook with several LoRA files picks the alphabetically last one unless LORA_PICK is set.
- Classic renderer must keep working; new modes behind a flag; nothing risky right before a review.
- Honesty with reviewers: label hand-assembled work as "target prototype".

## 9. How to resume in a new chat
Paste: "Read docs/HANDOFF.md and docs/ROADMAP-v2.md in D:\kathavani-fyp, then tell me where we are."
(If the chat can reach the laptop, it can read these files directly.)
