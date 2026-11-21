# Decisions log

Append new entries at the bottom: date · decision · why · alternatives rejected.

## 2026-11-21 — Planning session (Rushit + Claude)
- **Rebuild from scratch.** Nothing from the deleted backend or `miscellaneous/first-review` is ported. That test video was rejected as robotic/slop.
- **Stack:** MERN (Express API + all AI calls) + a small Python worker for media only (rembg, compositing, render, audio). Keeps the MERN framing honest while using Python where it's strongest.
- **Queue:** MongoDB `jobs` collection, two runners. No Redis (no extra service on Windows).
- **Text/OCR/judge:** Gemini API free tier. Google Cloud Vision rejected (needs billing).
- **Voices:** Gemini TTS (audition judged "great"). Sarvam Bulbul v3 optional fallback. Edge TTS rejected (robotic).
- **Images:** Cloudflare Workers AI FLUX.2 Klein 4B primary (9B for hero sheets), manual ChatGPT upload as fallback on every slot. Gemini image API rejected (no free API tier).
- **Consistency:** cut-out animation pipeline (sheet → poses → cut-outs → composited on reused plates). Whole-scene generation only for interactions. Character-free style plate as the style ref to prevent subject bleeding.
- **Script mode:** "Katha Adaptation" (cold-open hook, one-sentence lines, dialogue-led, reflection ending, critique + 1 revision).
- **Gates:** 5 (Source, Screenplay, Cast & World, Storyboard, Final).
- **Output v1:** 16:9 1080p, 2–4 min, Gujarati burned subtitles + .srt, export package for manual YouTube upload.
- **Demo story:** The Jackal and the Crocodile (video #1); a second story as the live end-to-end test.
