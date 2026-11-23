# Kathavani (કથાવાણી)

**Kathavani turns a Gujarati story into a finished YouTube video.** You give it a story (typed, pasted, or photographed from an old book). It gives back a 2–4 minute, 16:9 video with:

- **Warli-style pictures**: white geometric figures on a red mud wall, like the folk wall paintings of Gujarat and Maharashtra.
- **Voiced characters**: each character has their own AI voice.
- **Gujarati subtitles**, burned into the video.

It is a **local studio**. It runs on your own computer, for one user, and costs ₹0 because it only uses free tiers. A person approves the work at **5 checkpoints ("gates")**, so the AI never ships something you haven't seen.

> Deadline: 2026-11-28. First video: *"The Jackal and the Crocodile"*.

---

## Contents
1. [How it works (architecture)](#how-it-works-architecture)
2. [Setup](#setup)
3. [Run it](#run-it)
4. [The pipeline: 5 stages, 5 gates](#the-pipeline-5-stages-5-gates)
5. [Free-tier limits we hit, and how we solved them](#free-tier-limits-we-hit-and-how-we-solved-them)
6. [Folder structure](#folder-structure)
7. [Where to read more](#where-to-read-more)

---

## How it works (architecture)

There are three programs plus a database:

| Part | What it is | Port |
|---|---|---|
| **client** | The website you click around in (React + Vite) | 5173 |
| **server** | The API (Node + Express). It also runs the "AI" jobs | 8787 |
| **worker** | A Python program that does heavy media work (images, audio, FFmpeg video) | none |
| **MongoDB** | Stores projects, files' records, and the **job queue** | 27017 |

The key idea: **the website never waits for slow work.** A click creates a *Job* in MongoDB and returns a job id straight away. A *runner* picks the job up in the background, and the website checks on it every couple of seconds.

```mermaid
flowchart LR
    UI["Client<br/>React · :5173"] -- "HTTP: enqueue, returns jobId" --> API["API server<br/>Express · :8787"]
    UI -. "polls job status" .-> API
    API <--> DB[("MongoDB<br/>projects · assets · jobs")]

    DB -- "jobs: runner = node" --> NR["Node runner<br/>(AI calls)"]
    DB -- "jobs: runner = py" --> PW["Python worker<br/>(media)"]

    NR --> G["Gemini<br/>text · OCR · judge · TTS"]
    NR --> CF["Cloudflare Workers AI<br/>FLUX images"]
    NR -.-> SV["Sarvam<br/>optional TTS fallback"]

    PW --> FF["FFmpeg<br/>cut-outs · frames · render"]
    NR --> FS[("storage/projects/&lt;id&gt;/<br/>files on disk")]
    PW --> FS
```

Rules the code follows (so you know where to look):

- **Two kinds of jobs.** `runner: "node"` jobs call AI services. `runner: "py"` jobs do media work (cutting out characters, splitting audio, compositing frames, running FFmpeg). Request handlers never call a provider or FFmpeg directly.
- **Providers live in one place**: `server/src/providers/` (Gemini, Cloudflare, Sarvam). Each one throttles itself, retries on 429/5xx errors, counts usage, and raises typed errors.
- **Every file is an Asset.** Generated or uploaded, each file gets an `Asset` record that remembers where it came from (provider, model, prompt, seed…). Files sit under `storage/projects/<id>/`.
- **Editing upstream never silently deletes downstream work.** It marks dependants *stale* (yellow badge); you click "Refresh stale".
- **The manual path always works.** Every image slot has *Regenerate*, *Upload my own*, *Copy prompt* and *Approve*, so a provider outage cannot block you.

---

## Setup

You need a **Windows 11** machine (the project is built and tested there). A GPU is not required.

### 1. MongoDB
Install **MongoDB Community Server** and let it run as a service. The app expects `mongodb://127.0.0.1:27017`. The database `kathavani` is created automatically.

### 2. Node.js
Install **Node 20 or newer** (<https://nodejs.org>). Check with `node -v`.

### 3. Python 3.11 + virtual environment
Install **Python 3.11**, then from the repo root:

```powershell
python -m venv worker\.venv
worker\.venv\Scripts\pip install -r worker\requirements.txt
```

### 4. FFmpeg (the *full* build)
Download the **full build** from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) (`ffmpeg-release-full.7z`), unzip it, and add its `bin` folder to your `PATH`. Check with `ffmpeg -version`.

The "full" build matters: subtitles are burned in with `libass`, which the smaller builds can lack. If FFmpeg is not on `PATH`, set `FFMPEG_PATH` in the `.env` files (step 7).

### 5. Fonts
Gujarati text needs fonts, in two places:

- **Video subtitles**: use the Noto fonts already in [assets/fonts/](assets/fonts/) (Noto Sans Gujarati and Noto Serif Gujarati). Nothing to install.
- **The website** loads *Noto Serif / Sans Gujarati* (and Fraunces) from Google Fonts, so you need an internet connection the first time. Optionally, install the `.ttf` files from `assets/fonts/` on Windows so Gujarati also looks right offline.

### 6. Install dependencies

```powershell
npm install
npm --prefix client install
npm --prefix server install
```

### 7. Keys and settings in `.env`
Copy the example files:

```powershell
copy server\.env.example server\.env
copy worker\.env.example worker\.env
```

Then fill in `server\.env`:

| Variable | What it is | Where to get it |
|---|---|---|
| `GEMINI_API_KEY` | Text, OCR, judging, voices | Free key from [Google AI Studio](https://aistudio.google.com) |
| `CF_ACCOUNT_ID`, `CF_API_TOKEN` | Image generation | Free [Cloudflare](https://dash.cloudflare.com) account → Workers AI |
| `SARVAM_API_KEY` | *Optional* backup Gujarati voice | [Sarvam](https://www.sarvam.ai) |
| `GEMINI_*_MODEL`, `CF_IMAGE_MODEL` | Which models to use | Defaults are in the example file. Model names change, so check the provider docs |

`worker\.env` only needs `MONGO_URI`, `STORAGE_DIR`, `ASSETS_DIR` and `FFMPEG_PATH`; the defaults in the example work as they are.

> 🔒 **Keys stay in `server/.env` and `worker/.env`.** They are never sent to the browser or written to logs. Don't commit them.

---

## Run it

```powershell
npm run dev
```

This starts the client (<http://localhost:5173>), the server (:8787) and the worker together. Open <http://localhost:5173>: the landing page is at `/`, and the Studio is at `/dashboard`.

Other useful commands:

```powershell
npm run smoke                          # health check + a dummy job through both runners
npm --prefix server test               # server tests
worker\.venv\Scripts\python -m pytest worker\tests    # worker tests
npm --prefix client run build          # production build
npm --prefix client run lint
```

If something doesn't start, check that MongoDB is running, `ffmpeg -version` works, and `npm run smoke` passes. It tells you which part is broken.

---

## The pipeline: 5 stages, 5 gates

```
[1 Source] ─G1─▶ [2 Screenplay] ─G2─▶ [3 Shot plan + Cast & World] ─G3─▶ [4 Storyboard] ─G4─▶ [5 Final] ─G5─▶ Export
```

| # | Stage | What the AI does | What you approve (gate) |
|---|---|---|---|
| 1 | **Source** | You paste text or upload page photos. Gemini reads the photos (OCR) and fixes only the OCR mistakes. | **G1**: the source text (you can edit it) |
| 2 | **Screenplay** | Analyses the story, proposes 2 treatments, you pick one. It writes a draft, critiques it, then revises once. | **G2**: lines, speakers and directions |
| 3 | **Shot plan + Cast & World** | Plans the shots, then makes character sheets and poses, props and background plates. A "judge" checks each image. Each character gets a voice. | **G3**: each character, prop, location and the shot plan |
| 4 | **Storyboard** | Voices every line, trims and levels the audio, sets shot lengths from the audio, and composes a key frame per shot. | **G4**: each shot (re-pose, nudge, redo a voice line, or upload a replacement) |
| 5 | **Final** | Renders a 720p preview, then the 1080p video (24 fps, H.264 + AAC, −14 LUFS), then an export package. | **G5**: approve and export |

How the pictures are made (the "cut-out pipeline"): the AI draws **one character or prop at a time** (side view), and the Python worker cuts each one out of the red wall. The renderer then **composes** them onto painted backgrounds and swaps between two poses (6–8 times a second) for a stepped, wall-painting feel. This keeps characters looking the same in every shot.

Optional extras: a shot can use an **AI motion clip** made on Google Colab instead of the normal animation; see [docs/COLAB.md](docs/COLAB.md).

---

## Free-tier limits we hit, and how we solved them

The whole project runs on free plans. Here are the walls we hit.

### 1. Voices: only 10 Gemini TTS requests per day
**Problem:** a 3-minute video has 40–70 spoken lines. At one line per request, that is 4–7 days of quota.

**Solution: TTS batching.** One request now carries *several lines*, each as its own turn with its own emotion and direction. The server groups them: narrator lines go into at most 2 single-voice requests, and each scene's dialogue into 1 request (max 2 speakers, max 8 lines). The worker then **splits the returned audio** back into lines by finding silent gaps and matching each piece to its line's expected length. If a split looks wrong, only that group falls back to one-line-at-a-time. The first daily 429 error pauses all voice jobs until the quota resets, with no wasted requests. Result: the remaining 24 lines of our first story went from 24 requests to **6**.

### 2. Images: Cloudflare's 10,000 "neurons" per day
**Problem:** each FLUX image costs neurons (about 100–150 for the 4B model), and the free budget resets only at 00:00 UTC.

**Solution: a neuron budget.**
- Every image is its own job, and a **budget check runs before every paid call**.
- The Studio shows an estimated cost banner (with a ×1.5 safety margin for retries) before you start a batch.
- If we're over budget, or Cloudflare reports its quota error, the job is **deferred to the next reset without using up a retry**, so nothing fails; it just waits.
- We only use the cheaper 4B model, a small 1.5× retry cap, and a judge that retries at most twice.
- Cut-outs, composing and rendering run locally in Python, so they cost **0 neurons**.

### 3. Image quality: the free model can't draw our style reliably
**Problem:** the free FLUX model struggled with two characters in one picture and with keeping characters consistent.

**Solution: manual ChatGPT slots.** Every image slot has **Copy prompt → paste into ChatGPT → Upload**. We used this for the final character, prop and background set (kept in [assets/chatgpt/](assets/chatgpt/)). The Studio treats uploaded images exactly like generated ones: same cut-out, same approval, same provenance record. If a provider is down or over quota, you are never blocked.

### 4. Busy models and rate limits
Gemini sometimes answers `503 high demand`, and free tiers have per-minute limits. Each provider **throttles itself** and retries with backoff. Script writing tries a list of models in order (`GEMINI_SCRIPT_MODEL`), ending with a lighter fallback model.

---

## Folder structure

```
kathavani-fyp/
├─ client/            React 19 + Vite app (landing page + Studio dashboard)
│  └─ src/            components/, pages/, hooks/, lib/, styles/ (tokens in dashboard.css)
├─ server/            Node + Express API and the "node" job runner
│  ├─ src/routes/     HTTP endpoints (projects, cast, storyboard, final, jobs…)
│  ├─ src/pipeline/   Stage logic: source, screenplay, shot plan, cast, voice, storyboard
│  ├─ src/providers/  The only place that talks to Gemini / Cloudflare / Sarvam
│  ├─ src/jobs/       Queue, runner and job handlers
│  ├─ src/models/     Mongoose models (Project, Asset, Job, Shot, Character…)
│  ├─ src/prompts/    Prompt templates (*.md); prompt text lives only here
│  ├─ src/lib/        Helpers (stale propagation, TTS grouping, schemas…)
│  └─ test/           node --test tests
├─ worker/            Python media worker ("py" jobs)
│  ├─ kv_worker/      media/ (cut-outs, plates, composite), render/ (clips, subtitles, mix), tasks/
│  └─ tests/          pytest tests
├─ assets/            Static repo assets: fonts/, style/ (Warli border, heights), chatgpt/ (image set),
│                     sky/ (sun, clouds, birds), hero/, bestiary/, stories/, audio/
├─ scripts/           smoke test, worker launcher, milestone acceptance scripts, spikes/
├─ docs/              PRD.md, TASKS.md, PROMPTS.md, DECISIONS.md, COLAB.md
├─ notebooks/         Colab notebook for optional AI motion clips
├─ deliverables/      Packaged outputs (e.g. motion-job bundles)
├─ storage/           Generated files per project (created at run time, not committed)
└─ miscellaneous/     Old reference material only. Do not run or port from it.
```

---

## Where to read more

- [docs/PRD.md](docs/PRD.md): what we are building and why.
- [docs/TASKS.md](docs/TASKS.md): milestones and the current checklist.
- [docs/PROMPTS.md](docs/PROMPTS.md): prompt and model contracts.
- [docs/DECISIONS.md](docs/DECISIONS.md): the running log of design decisions, including the spike results behind the limits above.
- [docs/COLAB.md](docs/COLAB.md): making optional AI motion clips on free Google Colab.
- [CLAUDE.md](CLAUDE.md): rules for AI coding assistants working in this repo.
