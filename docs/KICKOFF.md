# Kickoff — how to run this build with Claude Code

## A. Before opening Claude Code (you, ~45 min)
1. **Install:** Node 20+ · Python 3.11 · MongoDB running locally · FFmpeg **full** build from gyan.dev, with `ffmpeg -version` working in a new terminal (libass must be listed).
2. **Keys:**
   - Google AI Studio → `GEMINI_API_KEY`.
   - Cloudflare dashboard → Account ID + API token with *Workers AI* permission.
   - (Optional) Sarvam key.
3. **Fonts:** download Noto Sans Gujarati + Noto Serif Gujarati (Google Fonts, OFL) → `assets/fonts/`.
4. **Style refs:** copy your 7 art-style PNGs → `assets/style/refs/` (for the S1 spike and the border build).
5. **Audio library (free, royalty-free; Pixabay or YouTube Audio Library):** download ~10 files into `assets/audio/` with tag-like names:
   - `ambience/`: `river.mp3`, `birds-day.mp3`, `forest.mp3`, `night-crickets.mp3`, `rain.mp3`, `wind.mp3`, `village.mp3`
   - `sfx/`: `splash.mp3`, `whoosh.mp3`, `thud.mp3`, `cloth.mp3`, `snap.mp3`
   - `music/` (optional): 1–2 soft folk instrumental beds
6. **Source text:** put the Gujarati Jackal & Crocodile story in `assets/stories/jackal-crocodile.gu.txt`, with the source credit (title, author/translator, URL) in the first lines.
7. Put `CLAUDE.md` at the repo root and the other files in `docs/` (already done if you received them in the folder). Commit: `git commit -m "docs: PRD and build plan"`.

## B. Session rules
- One milestone per session. Run `/clear` between milestones; CLAUDE.md + docs carry the context.
- Start each milestone in **plan mode** (Shift+Tab), review the plan, then let it implement.
- If it starts guessing an API shape: stop it and say *"check the provider docs first"*.
- After each milestone: tests, lint, smoke, tick TASKS.md, commit.

## C. Prompts to paste

**M0**
```
Read CLAUDE.md, docs/PRD.md, docs/TASKS.md and docs/PROMPTS.md fully. We are starting milestone M0 from docs/TASKS.md.
Plan first: list every file you will create and the dependencies you will add, with a one-line reason each.
Then implement the scaffolding (root scripts, server, worker, Mongo job queue with both runners, health endpoint, Vite proxy /api → :8787) and the three spikes S1–S3.
For the Cloudflare and Gemini providers, check the current official docs for exact model IDs, request fields and free-tier limits before writing code.
Stop after M0 and show me: smoke output, spike contact sheet path, neurons used, and a draft docs/DECISIONS.md entry with your recommendation for Klein 4B vs 9B vs manual.
```

**M1**
```
M0 is accepted (see docs/DECISIONS.md). Start M1 from docs/TASKS.md. Plan first, then implement.
Prompts must be template files following docs/PROMPTS.md §3.1–3.7 with structured output + zod.
Match the existing Studio design (client/src/styles/dashboard.css tokens, light/dark).
Finish by running the M1 acceptance check with assets/stories/jackal-crocodile.gu.txt and show me the approved screenplay JSON summary (word count, est. runtime, longest line).
```

**M2**
```
Start M2 from docs/TASKS.md. Plan first.
Key constraints: one character per generation, always facing right; style plate as style-only ref; judge per PROMPTS §6; every slot has Regenerate/Upload/Copy prompt/Approve; show neuron cost before every batch and pause on budget exhaustion.
Finish with the Jackal & Crocodile manifest generated, and report neurons spent vs estimated.
```

**M3**
```
Start M3 from docs/TASKS.md. Plan first.
Voice generation is per line, cached by hash, throttled, resumable. Compositor in the Python worker.
Finish with the full animatic of video #1 playable in the Storyboard stage.
```

**M4**
```
Start M4 from docs/TASKS.md. Plan first.
Renderer composes frames in Python and pipes rawvideo to FFmpeg; parallax, idle breath and speak-bob per PRD FR-27; ASS subtitles with Noto Sans Gujarati; loudnorm two-pass to -14 LUFS.
Finish with a 720p preview and a 1080p final of video #1, render times, and loudness measurements.
```

**M5/M6:** use TASKS.md directly: *"Do M5. Log issues in docs/ISSUES.md as you watch the render frame-by-frame at key timestamps (extract stills with ffmpeg); fix P0 issues."*

## D. When something breaks
- **Provider 429 / quota:** the job should pause and say when it resumes. If not, that's a bug; fix the provider wrapper, not the call site.
- **Klein output off-style:** regenerate with a note, then switch that slot to manual (Copy prompt → ChatGPT → Upload). Don't burn the budget on retries.
- **Bad cut-out:** upload a PNG with transparency, or enable alpha matting in the cut-out job.
