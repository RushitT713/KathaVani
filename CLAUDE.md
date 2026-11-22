# CLAUDE.md — Kathavani (કથાવાણી)

Local studio that turns Gujarati stories into 2–4 min illustrated, voiced, subtitled YouTube videos via an AI pipeline with 5 human approval gates.

**Read before any work:** `docs/PRD.md` (what/why), `docs/TASKS.md` (milestones, current checklist), `docs/PROMPTS.md` (prompt + model contracts). Log decisions in `docs/DECISIONS.md`.
**Deadline: 2026-11-28.** Prefer working, simple and finished over clever. Follow the TASKS.md order and the cut list.

## Stack
- `client/` React 19 + Vite 8 + react-router 7, plain CSS (tokens in `client/src/styles/dashboard.css`), @tanstack/react-query. JavaScript (no TS).
- `server/` Node 20+, Express 5, Mongoose 8, zod, multer, `@google/genai`. ESM JavaScript.
- `worker/` Python 3.11 venv: pymongo, numpy, pillow, rembg (manual uploads only), python-dotenv. FFmpeg (gyan.dev full build) on PATH.
- MongoDB local `mongodb://127.0.0.1:27017/kathavani`.
- OS: **Windows 11**, RTX 3050 4 GB. Use `path`/`pathlib`; no bash-only scripts; no hard-coded `/` paths.

## Commands
```
npm install && npm --prefix client install && npm --prefix server install
python -m venv worker/.venv && worker\.venv\Scripts\pip install -r worker/requirements.txt
npm run dev          # client :5173, server :8787, worker
npm run smoke        # health + dummy job through both runners
npm --prefix server test     # node --test
worker\.venv\Scripts\python -m pytest worker/tests
npm --prefix client run build && npm --prefix client run lint
```

## Architecture rules
- All long work is a **Job** in Mongo (`runner: "node"` for AI calls, `"py"` for media). Endpoints enqueue and return `jobId`; the UI polls. Never do provider calls or FFmpeg inside a request handler.
- Providers live only in `server/src/providers/` (gemini, cloudflare, sarvam). Each provider: throttle, retry with backoff on 429/5xx honouring retry hints, usage counter update, typed errors.
- LLM calls use structured output + zod validation (PROMPTS.md top). Prompt text lives in `server/src/prompts/*.md` templates only.
- Model IDs and limits come from env (`GEMINI_TEXT_MODEL`, `GEMINI_TTS_MODEL`, `CF_IMAGE_MODEL`, `CF_IMAGE_MODEL_HQ`). **Before implementing a provider, check its current docs** (exact model IDs, request fields, free-tier limits); do not guess API shapes.
- Every generated or uploaded file → an `Asset` doc with provenance (provider, model, prompt, refs, seed, judge). Files under `storage/projects/<id>/`.
- Edits go through the stale-propagation helper (`server/src/lib/stale.js`, PRD §5.2). Never silently delete downstream data.
- Every image slot supports Regenerate / Upload / Copy prompt / Approve. The manual path must always work even if a provider is down.
- Secrets only in `server/.env` and `worker/.env`. Never send keys to the client, never log them.

## Visual rules (non-negotiable)
- Style = **Warli** preset (PROMPTS §1, the S1e STYLE_CORE): white geometric figures on a flat red mud wall. Ornamental Folk is retired: available only via manual upload.
- Every image is made on the day wall `#9D1100` (the red of Rushit's ChatGPT images, sampled as the median wall of the three plates). Mood wall colours (day `#9D1100`, drama `#56150D` = the same red at 0.55× value / 0.85× saturation, night `#1F3557`), paint `#F3EDE2` and the story's ONE accent (ochre/saffron, procedural elements only) are applied at render time (paint/texture split), never generated. A plate's own wall is the day wall as is.
- Generated images never contain borders, text or symbols; the border `assets/style/warli-border.png` is overlaid at render time.
- **White-only, no exceptions.** The 2026-11-22 coloured-prop exception (`palette: "accent"`, `colour_cut`) was dropped on 2026-11-23: the watermelons are white now.
- One character or prop per generation, side profile facing right; the compositor flips. Characters = pose pairs (`talk_a/b`, `walk_a/b`, `swim_a/b`…; the `_b` is an edit of the `_a`) + singles (`scared`, `happy`, `sad`, `angry`, `sit`, `caught`).
- Plates = ground line + river/field band + minimal grass only. Huts, trees, wells, carts… are props, scaled by `assets/style/warli-heights.json` and the shot size.
- Cut-out = brightness alpha keyed on the red wall + 3 px dark outline + soft shadow (rembg only for non-wall uploads). Never mix frames from different image sets in one character.
- Camera holds during dialogue; it pans/pushes only on establishing, travel and transition shots. Motion is stepped (6–8 fps pose swaps), never tweened between poses.
- No style reference image is used; any future one must contain no characters or animals.

## Code conventions
- Small modules; named exports; async/await; no `any`-style JSON blobs without zod schemas.
- API errors: `{ error: { code, message, hint } }`. UI shows message + next action.
- UI copy: English UI, Gujarati content. Gujarati text uses `font-family: "Noto Serif Gujarati"` (headings) / `"Noto Sans Gujarati"` (body/editor).
- Reuse the existing landing/Studio design language (archival paper, block-print accents, light default + dark toggle). Do not restyle the landing page.
- Don't add dependencies without a reason noted in `docs/DECISIONS.md`.

## Do not
- Do not port, copy or run anything from `miscellaneous/` (reference material only; its test video was rejected). Exception: read `miscellaneous/first-review/gemini-tts-audition.py` for the TTS request shape, and `miscellaneous/Art Style/*.png` as style references for spikes.
- Do not use Edge TTS, Google Cloud Vision or any paid-only API.
- Do not modify `client/src/components/landing/**` unless asked.
- Do not mark a TASKS.md box done until its acceptance check passes.

## Working style
- Start each milestone in plan mode; propose the file list; then implement in small commits.
- After each milestone: run tests + lint + smoke, update TASKS.md checkboxes, append notable decisions to `docs/DECISIONS.md`.
