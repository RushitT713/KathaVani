# Phase 3 plan: Scene Director + compiler + voices v2 + image jobs v2 (branch `feature/phase3`)

Written 30 Nov 2026, before implementation (unattended session). Questions and the choices made are in
`docs/PHASE3-QUESTIONS.md`; the outcome is in `docs/PHASE3-REPORT.md`.

**Goal:** a new story goes Source → Screenplay (G2) → **Scene Director** → **Voices v2** → **image jobs v2** (Kaggle)
→ the **compiled storybook plan** → 720p animatic (G4) → 1080p final (G5), with no hand-written plan.

## 0. Phase 2 finish (done before this branch)
End title fix + title-over-character check, last scene re-rendered, `feature/storybook` merged into `main` and
pushed, `renders/_storybook_work` deleted. `feature/phase3` branches from that `main`; it is NOT merged.

## 1. Flow switch: `project.flow`
`flow: 'classic' | 'storybook'` (default `classic`; every existing project stays classic and untouched).
A project switches to `storybook` when its first director plan is generated (or explicitly via
`POST /projects/:id/flow`). Storybook projects use `motionStyle: 'storybook'`. Gate rules (§6) branch on `flow`.

## 2. A: Scene Director (server, Gemini text, existing fallback chain)
- **Schema** `server/src/lib/schemas/director.js` (zod) + `docs/DIRECTOR.md` (`kathavani-director/1`):
  `characters[] {id, name_gu, name_en, gender, design_prompt (<40 words), voice}`,
  `locations[] {id, name_en, set_prompt}`, `scenes[] {id, location, title_en, beats[] {id, lines[], characters[] {id,
  pose, position (left|centre-left|centre|centre-right|right), facing (left|right)}, image_prompt, effects[] {type,
  target?}, camera (wide|two-shot|push:<id>)}}`, `opening_title_gu`, `moral_gu`.
- **Code checks** `server/src/lib/directorChecks.js` (deterministic, like screenplayChecks): every screenplay line
  covered exactly once and in order; 6–9 scenes (warning outside); ≤ 3 characters per beat; known ids; one location
  per scene; effects only from the storybook vocabulary (`rain sun birds leaves stars glow flash shake ash`), targets
  present in the beat; `push:<id>` targets present; design prompt < 40 words and contains "nothing in … hands";
  voices from `GEMINI_VOICES`; speakers of covered lines present in the beat (warning).
- **Prompts** `server/src/prompts/text-director.md`, `text-director-critique.md`, `text-director-revise.md`
  (+ `text-director-note.md` for "Revise with note"). Draft → code checks + AI critique (story logic, coverage,
  pose changes only where needed, possible effects, reverence, opening/ending establish the place) → one revision.
- **Storage**: `project.director = {plan, critique, checks, model, at, version, approved}` (Mixed, zod-validated
  before every write, like the screenplay). Jobs: `director.generate`, `director.revise` (note).
- **API**: `GET /projects/:id/director`, `POST …/director/generate`, `POST …/director/revise {note}`,
  `POST …/director/approve`. Generating/revising marks images/voices that depend on changed ids stale (simple
  rule: a new plan version un-approves the plan; slots whose prompt changed go stale).
- **UI** (Cast & World, storybook flow): `DirectorPanel` = read-only list of characters, locations, scenes → beats
  (lines, who/where/pose, effects, camera), check results + critique notes, Regenerate / Revise with note / Approve.

## 3. B: Plan compiler (worker, deterministic)
- `worker/kv_worker/render/storybook/compile.py`: `compile_plan(director, screenplay_lines, images, *, cuts)` →
  `kathavani-storybook/1` dict → `parse_plan` validation. Inputs: director plan, ordered lines (id, speaker,
  text, audio path), image refs (`set:<loc>` → empty set path, `beat:<id>` → full beat path), and the cut-outs of
  each beat against its set.
  - one storybook scene per director scene, `location` = the set; lines in order;
  - cast = characters of the scene; first appearance → `popup` at the start of its first beat's first line
    (first beat of a scene: lead 0.6 s + 0.45 s stagger; later beats: line start + 0.3 s); figure image =
    `{cut: <beat image>, index}` matched to the director's character by **position order** (cut-outs are sorted
    left→right; director positions sorted the same way); a later beat with the character → **swap** at its first line
    (only when the beat image differs);
  - camera from intents: `wide` → `wide`; `two-shot` → wide-ish point on the two figures (the framing solver
    widens as needed); `push:<id>` → actor target zoom 1.3, `until` the beat's last line end, drift 0.02; first key of
    every scene = wide (opening establishes the place), last scene ends with a slow pull to wide;
  - effects from tags (sensible default params per type; `ash` = cast `ash` on the target at the beat's last line);
  - titles: opening title (scene 1, first 3.5 s, sky) + moral (last scene, after the last line, sky);
  - music/ambience: default music bed `sitar-tanpura` (assets library), no per-scene ambience unless known.
- **Fixture**: `worker/fixtures/bhasmasur/director.json` (hand-written director plan for Bhasmasura) + a test that
  compiles it with the existing images (`D:\bhasmasur\bg`) and `audio_v3` voices, validates it, checks the framing
  report (0 clips, 0 titles over characters) and compares scene/line/cast structure with the hand-written fixture.
  `worker/scripts/compile_bhasmasur.py` writes `renders/bhasmasur_compiled.json` and renders the 720p preview
  `renders/bhasmasur_compiled_720p.mp4`.
- **Job** `storybook.compile` (py): project director + approved image slots + current line takes → cut-outs
  (cutout.diff, cached) → compiled plan Asset (`storybook-plan`, `meta.compiled: true`) + `project.storybook`
  (same shape as the bundle import, so the existing storybook render path works unchanged).

## 4. C: Voices v2 (server + worker)
- `voice.speaker` (node): ONE TTS request per speaker with all its lines in script order (single-voice
  Interactions request, a `<long pause>` between lines) → `speaker-raw` Asset → `voice.align`.
- `voice.align` (node): Gemini text model gets the audio + ordered lines → JSON `[{id, start, end, repeated,
  missing}]` (zod) → py `audio.align`.
- `audio.align` (py): snap every boundary to the nearest real pause (RMS valley, ±0.6 s), cut each line, write
  `line-raw` Assets, upsert `LineAudio` (hash = the line's take hash, so the per-line cache keeps working), and
  **checks**: duration vs expected per speaker (< 0.5× or > 1.6× → `short`/`long`), `repeated` (model flag, or a
  long segment that splits into two similar halves at an inner pause), `missing` (no/zero-length segment). Then the
  existing `audio.post` (trim, loudnorm) per line. Flagged lines → node `voice.retry` (ONE single-line TTS retry,
  only if the daily TTS budget allows; `LineAudio.retried = true` so it never loops).
- Voice prep (squeeze 0.45 s, tempo 1.12/1.06, loudnorm) stays in the storybook render (`voice.prepare: true`).
- **TTS budget guard** in the provider: `GEMINI_TTS_DAILY_BUDGET` (env, default 10) checked against today's usage
  before every TTS attempt (and retries count), so a run can never spend more than the budget. For this session
  the budget is set to 5.
- UI: Voices panel (storybook flow) — "Voice all speakers (N requests)", per-line player + duration + flags +
  "Retry this line" / Upload.

## 5. D: Image jobs v2 (Kaggle)
- New slots `design:<char>`, `set:<loc>`, `beat:<beatId>` stored in a new `PlanImage` collection (one doc per
  slot, standard slot fields), wired into `parseSlot`/`loadOwner`/`ingestSlotImages` so Upload / Approve / import
  reuse the existing slot code. Worker step: a beat image → `cutout.diff` against its approved set (layers kept
  on the slot). A changed design/set marks the dependent beats stale.
- Export kinds in the jobs manifest (`kathavani-image-jobs/2`): `design` (768×1024, text), `set` (1024×688,
  text), `beat` (method A: set + design refs, 1024×688), `remove` (method B: an uploaded FULL beat → its empty
  set). Prompts from the director plan + LoRA trigger. Import reads `kathavani-image-results/1` (unchanged).
- `notebooks/kathavani_images_v2.ipynb`: klein-base-4B, 50 steps, guidance 4.0, kthwarli LoRA picked by name,
  fp16 + `set_attention_backend("_native_efficient")`, OOM retry smaller, wall colour-correct to `#9D1100`,
  `results.zip`. Not run; import tested with fake result zips.
- Every slot: Regenerate (= queue it for the next Kaggle export; design/set can also use Cloudflare text-to-image
  where it exists) / Upload / Copy prompt / Approve; a FULL beat upload can "Make empty set" (queues `remove`).

## 6. E: Gates (storybook flow only; classic unchanged)
- **G3** = director plan approved + every design/set/beat slot approved + every beat's cut-out done.
- **G4** = a current 720p storybook preview (compiled after the latest approvals and voices) exists.
- **G5** = the existing final rules (1080p render + export).

## 7. F: Dry run (Video #2 story, fresh project cloned from the classic one)
Director plan (real Gemini text) → image jobs export zip (not run) → voices (the ONE real TTS test: 4 speakers =
4 requests, ≤ 1 retry) → alignment + checks. Outputs under `renders/phase3_dryrun/`; the report lists what a human
still has to do.

## 8. Commits (small, on feature/phase3)
1 docs plan · 2 director schema+checks+docs+tests · 3 director pipeline+prompts+routes · 4 compiler+fixture+tests ·
5 compile job · 6 TTS budget + voices v2 server · 7 audio.align worker + tests · 8 plan image slots + export/import
v2 + tests · 9 notebook v2 · 10 gates v2 · 11 client panels · 12 dry run outputs · 13 HANDOFF + report.

## 9. Tests
Server: director schema/checks, director job with a fake model, export/import kinds with fake zips, TTS budget
guard, voice.speaker/align with fakes, gates v2. Worker: compiler on Bhasmasura (skipped without the data),
alignment snapping + checks on synthetic audio, compile job. Plus the existing suites, client build + lint.
