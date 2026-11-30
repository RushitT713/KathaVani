# Phase 3 report — Scene Director, plan compiler, voices v2, image jobs v2

Branch `feature/phase3` (from `main` @ 50cb695, **not merged**). Work done unattended on 30 Nov 2026; plan in
`docs/PHASE3-PLAN.md`, every judgement call in `docs/PHASE3-QUESTIONS.md`.

**Bottom line:** a new story now goes Screenplay (G2) → Scene Director plan → voices (one request per speaker,
auto-aligned and checked) → image jobs zip for Kaggle → (images) → compiled storybook plan → 720p animatic → final,
with no hand-written plan. Everything up to the image generation itself ran for real on the Video #2 story. The
compiler was proven on Bhasmasura's real images and voices. The only parts not run for real are the Kaggle notebook
(the brief said not to run it) and the steps after images (compile + render for a NEW story), which need those images.

## What works (and how it was checked)
| Part | Status | Evidence |
|---|---|---|
| **A. Scene Director** | Works with real Gemini text calls | Video #2 dry run: draft → critique → revision, 0 errors, 6 scenes; 13 server tests |
| Director checks | Coverage (every line once, in order), ≤ 3 per beat, positions, effect vocabulary + targets, camera intents, voices, design-prompt length, speakers have designs | `director.test.js` |
| Dashboard | Cast & World (storybook flow): read-only scenes → beats, checks, critique notes, Regenerate / Revise with note / Approve; image slots with Regenerate / Upload / Copy prompt / Approve / Make empty set | client build + lint |
| **B. Compiler** | Works | Bhasmasura director plan (`worker/fixtures/bhasmasur/director.json`) + existing images + audio_v3 → `renders/bhasmasur_compiled_720p.mp4` |
| **C. Voices v2** | Works with real TTS (4 requests) | Video #2: 15 lines from 4 requests, all aligned, 0 missing/repeated; worker + server tests on synthetic audio |
| TTS budget guard | Works | `GEMINI_TTS_DAILY_BUDGET` checked before every attempt (test: a request is refused before it is sent) |
| **D. Image jobs v2** | Export works; notebook written, **not run** | Real export of the dry-run project; the notebook's own code run on that zip with a stub generator → `results.zip` accepted by the importer; import tested with fake zips |
| **E. Gates** | G3 / G4 for the storybook flow; classic unchanged | tests; classic project endpoints and G3 dry run still OK |
| Smoke | `npm run smoke` passed (server + worker running) | |

## Tests
- Worker: **147 passed** (new: `test_storybook_compile.py` incl. the real Bhasmasura compile, `test_phase3_tasks.py`
  for alignment snapping/checks/fallback, the align task, plan.cutout and storybook.compile).
- Server: **154 passed** (new: `director.test.js`, 13 tests: schema + checks, director job with a fake model,
  slots sync/stale/orphans, beat cut-out job, export v2 kinds incl. remove, import of a fake results zip, G3/G4,
  TTS budget, voice.speaker/align/retry with fakes).
- Client: `npm run build` + `npm run lint` clean. `npm run smoke`: passed.

## What is mocked / not run
- **Kaggle notebook** `notebooks/kathavani_images_v2.ipynb`: not run (as asked). Its manifest reading, reference
  handling, file naming and `results.json` were exercised locally with a stub generator in place of the model
  (`renders/phase3_dryrun/notebook_sim/results.zip`, accepted by the server importer). The model code (klein-base-4B,
  LoRA by name, fp16 + `_native_efficient`, OOM retry) is the Phase 1b code, unchanged.
- **Image import** was tested with fake result zips (server test), not with real generated images.
- **Compile + 720p render for a new story**: tested on Bhasmasura (real images) and on a tiny synthetic project; the
  dry-run project has no images yet, so its compile/animatic are the next human step.
- **Director / critique / revision quality** was judged on one story only (Video #2). All three passes were answered by
  `gemini-3.5-flash-lite` (3.8-flash and 3.6-flash returned 503 "high demand").

## The 720p Bhasmasura preview (compiler test)
- `renders/bhasmasur_compiled_720p.mp4` (+ `_grid_1..3.jpg`, a frame every 2 s); compiled plan
  `renders/bhasmasur_compiled.json`. Script: `worker\.venv\Scripts\python worker\scripts\compile_bhasmasur.py`.
- 173.5 s (hand-made v3: 177.8 s), −14.2 LUFS / −1.3 dBTP, 109 s to render at 720p; framing: **0 clipped characters,
  0 titles over characters**.
- Same 6 scenes and 22 lines as the hand-written plan. Differences:
  - Fewer timing extras (`extra` gaps), so it is 4 s shorter.
  - Vaikuntha shows Vishnu only: the Mohini transformation inside L13 can't be expressed with one image per beat.
  - In the forest Mohini fades out as Vishnu pops up at L19.
  - Shiva and Parvati pop up again in the closing scene (the hand plan had them already there).
  - More pose swaps in tapovan (an image change per beat).
  - Fewer camera keys: one per beat intent.

## Dry run: Video #2 (ભીમે યુધિષ્ઠિરને પાઠ ભણાવ્યો)
Fresh project **`6b0da4818be9545a47c9e9ab`** ("Phase 3 dry run (storybook flow)"), cloned from the classic Video #2
project (source, analysis, approved screenplay, voice bibles). The classic project was not touched. Outputs:
`renders/phase3_dryrun/`.

**1. Director plan** (`director_v1.json`, `director_v2.json`).
- v1: the revision repeated line l1 to make an "establishing" beat, which the checker caught. A design prompt also
  said "dhol drum, drumsticks, nothing in his hands".
- Fixes (questions 10 and 11): prompts now say the establishing view is automatic and designs show the figure alone,
  plus one automatic repair pass when the revision breaks a rule.
- v2: **0 errors, 0 warnings**, 6 scenes, 6 beats, 2 locations (palace courtyard, village square), 3 designs.
- I approved v2 as a human would, so the dry run could continue.

**2. Image jobs:** `kathavani-image-jobs-v2-20261130-1633.zip`, 5 jobs (3 designs, 2 sets). The 6 beats correctly
wait for their set and designs to be approved.

**3. Voices:** the one real TTS test used **4 requests** (narrator Sulafat, Bhima Orus, poor man Enceladus,
Yudhishthira Puck); budget left today: 1.
- Gemini aligned all 15 lines; all 30 boundaries snapped to real pauses.
- Durations 2.3–4.5 s; speaker-relative ratios 0.77–1.52.
- **0 lines flagged** short, long, repeated or missing, so no retry was spent.
- A cross-check against the reference silence split found one real issue: nearest-pause snapping dropped a 0.2 s word
  between poor_man l6 and l21. Fixed by snapping each boundary to ONE inter-line pause, so every sound belongs to a line.
- After re-cutting the same takes (no new requests), l4 / l6 / l21 carry the review flag **"check the cut"**.
- Takes for listening: `renders/phase3_dryrun/voices/` (per line and per speaker), table `voices.json`.

**4. Gates now:** G3 is blocked by 11 images (no image yet). G4 is blocked only by "not compiled" and "no preview";
the voices are complete.

**What a human still has to do for Video #2:**
1. **Review the director plan** and fix it with "Revise with note". Weak points I saw:
   - Only one beat per scene, so no pose changes in a 6-scene story.
   - l16 ("Yudhishthira embraced Bhima") has Bhima off screen; the critique missed it.
   - The poor man is "slouched" even when grateful.
   - Only 2 locations.
2. **Listen to l4, l6, l21** ("check the cut"); upload or retry a line if a word is clipped.
3. **Kaggle round 1:** upload the jobs zip and run `kathavani_images_v2.ipynb` (~3 min per image, 10 candidates ≈ 30 min).
   Import `results.zip`, pick and approve the designs and sets (or upload ChatGPT images).
4. **Kaggle round 2:** export again for the 6 beats (method A, ~10 min each × 2 candidates ≈ 2 h). Import, check each
   beat's cut-out figure count, then approve → G3.
5. **Compile, render the 720p animatic, watch it**, then G4 → final 1080p → export → G5.

## After the review (1 Dec 2026)
The six decisions on the open questions below are implemented (choices in PHASE3-QUESTIONS.md 15–21):
1. **Director models:** every pass retries 3.8-flash / 3.6-flash on 503 with backoff for up to ~10 min before
   flash-lite; `director.models` records each pass's model and the dashboard shows it (flash-lite marked).
2. **Granularity + presence checks** (prompt + code): one speaker and one emotion per beat; 3+ lines → 2+ beats;
   a character a narrator line names as acting or acted on must be in the beat (or `offscreen` when only remembered).
   Video #2's l16 ("Yudhishthira embraced Bhima") is now an error unless Bhima is in the beat.
3. **`transform {from, to, at}`** on a beat + a `beat:<id>_to` image slot; compiled as a flash + crossfade on one actor.
4. **Kaggle candidates:** designs and sets 2, beats 1.
5. Boundary flag kept at 0.4 s.
6. **Scene `enter: none`**, the default for a scene that returns to an earlier location.

**Re-compiled Bhasmasura** (`renders/bhasmasur_compiled_720p.mp4`, grids `_grid_1..3.jpg`, transform frames
`renders/bhasmasur_compiled_transforms.jpg`): 173.5 s, −14.2 LUFS / −1.3 dBTP, 0 clipped characters, 0 titles over
characters, 103 s to render. Now the same cast per scene as the hand plan:
- Vaikuntha: Vishnu flashes and turns into Mohini at L13.end−1.2 (`s6_mohini.png`).
- Forest L19: Shiva pops up beside Mohini, then Mohini flashes and turns into Vishnu at L19+0.6 (`s9_full.png`).
  The "before" image (Shiva + Mohini) is composed from the existing cut-outs (no new painting).
- Kailash at the end: Shiva and Parvati are already there (`enter: none` by default).
- Fixture changes forced by the new checks: L06 / L07 split (speaker change), Bhasmasura on screen from L11, Shiva
  `offscreen` in L14 ("forgot Shiva").

Tests after the changes: worker **150 passed**, server **156 passed**, client lint + build clean. No TTS used.
The Video #2 dry-run director plan was written under the old rules; regenerating it will apply the new ones.

## Open questions (details in PHASE3-QUESTIONS.md)
1. **Director quality on flash-lite.** All three passes fell back to flash-lite (503s). The draft-critique-revise loop
   still misses logic slips (l16). Should the director retry later on 3.8-flash instead of falling back?
2. **Plan granularity.** Video #2 got one beat per scene; Bhasmasura needed 2–8. Should we ask for a minimum (e.g. a
   beat per speaker change), or leave it to "Revise with note"?
3. **Transformations** (Mohini → Vishnu inside one line): add a beat-level `transform` or a second image per beat?
4. **Kaggle time.** A 6-beat story ≈ 2.5 h of T4 time per round of candidates. Is 2 candidates per beat right, or 1?
5. **"boundary" flag threshold** (0.4 s) is tuned on one story; it may be noisy on long narrator takes.
6. **Merge:** `feature/phase3` stays unmerged until you have reviewed the dry run and the compiled Bhasmasura preview.
