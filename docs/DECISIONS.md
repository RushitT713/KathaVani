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

## 2026-11-21 — M0 foundations & spikes

### Provider facts (docs checked 2026-11-21)
- **Cloudflare:** `@cf/black-forest-labs/flux-2-klein-4b` / `-9b`. Input is **multipart** (the Klein pages list no fields; the FLUX.2 family uses `prompt`, `width`, `height`, `seed`, `input_image_0..3`). Confirmed working by a live probe. Refs are limited to **4 images, each ≤512×512**, so the provider downsizes refs with sharp (PROMPTS §5 assumed 1024² refs; real ref cost is ~1 tile). Output `{result:{image:base64}}`. **No usage header/API**: neurons are computed from the pricing table (4B 26.05/out-tile + 5.37/in-tile; 9B 1363.64 first MP + 181.82 per extra/input MP, rounded up → conservative). Text-to-image limit 720 rpm.
- **Gemini:** `gemini-3.5-flash-lite` (text/judge) and `gemini-3.8-flash-tts` exist; Gujarati ✔; Sulafat/Puck/Algenib ✔. TTS is documented only via the **Interactions API** → implemented with plain `fetch` (`store:false`) in `server/src/providers/gemini.js`; text/vision use `@google/genai` `generateContent` + `responseJsonSchema`, with SDK retries off (`retryOptions.attempts:1`) so our wrapper owns backoff + `RetryInfo.retryDelay` + usage counts. Docs no longer publish free-tier numbers; AI Studio shows for this project:
  | Model | RPM | TPM | RPD |
  |---|---|---|---|
  | gemini-3.8-flash-tts | 3 | 10K | **10** |
  | gemini-3.5-flash-lite | 15 | 250K | 500 |
  RPD resets at midnight Pacific (13:30 IST); limits are per project.

### Dependencies added
- root dev: `concurrently` (one `npm run dev` for client + server + worker).
- server: `express@5`, `mongoose@8`, `dotenv`, `zod@4` (`z.toJSONSchema` feeds Gemini structured output), `multer@2`, `cors`, `@google/genai@3`, **`sharp`** (new: ref downsizing ≤512², output dimensions for neuron accounting; used by every image call).
- worker: `pymongo`, `numpy`, `pillow`, `rembg` (model `isnet-general-use`), `onnxruntime` (CPU), `python-dotenv`, `pytest`.

### Implementation choices
- Usage is a per-UTC-day `usage` collection (`server/src/models/Usage.js`), separate from the M1 Settings singleton.
- Runner liveness is tracked in a `runners` collection (heartbeat 15 s; health = alive < 45 s). The py worker reports its FFmpeg probe there.
- Jobs retry with backoff (5 s·2ⁿ, max 5 min) up to `maxAttempts`; provider quota errors re-queue at the reset time instead of failing.
- Audio library mp3/wav files are gitignored (55 MB+ files); re-download per START-HERE §3.3.

### S1 — Klein (15 images, **6,409 neurons** est.: 4B 1,409 / 9B 5,000; Mongo usage counter agrees)
Contact sheet: `storage/spikes/s1/contact-sheet.png`.
| Asset | 4B | 9B |
|---|---|---|
| Character sheet 1024² + 1 ref | 110 n, ~9 s, clean, on-model | 1,545 n, ~10 s, marginally cleaner, no meaningful gain |
| Pose 1024² + 2 refs | 115 n, ~8 s | 1,727 n, ~12 s |
| Plate 1536×864 + 1 ref | 156–162 n, ~10 s | 1,727 n, ~10 s |
Observations (my visual review; the judge passed almost everything 5/5 and is too lenient):
- **Pose consistency is best with 4B poses from the 4B sheet:** dotted indigo dhoti, scalloped terracotta scarf, collar and anklets held across talk/scared/run. The gold earring dropped out in several poses.
- **4B poses from the 9B sheet drifted** (the `run` pose turned the dhoti brown). **The 9B pose drifted worse** (the face turned dog-like) at 15× the cost.
- **Plates come with a built-in frame** (cream margin + black rule) despite "no border", on both 4B and 9B. The style plate also had one variant with human figures.
- **Without a ref, the STYLE_BLOCK alone produced people** (probe: two women). Its face/jewellery sentences invite figures into backgrounds.
- The overall look is clean "folk storybook" with lighter ornament than the reference paintings. Acceptable to me; your call (G3).

**Recommendation (DRAFT — awaiting Rushit's approval):**
- **Sheets: Klein 4B**, 2 seeds per character, pick the best (~220 n). 9B is not worth 14× the budget.
- **Poses: Klein 4B from the approved 4B sheet** (~115 n each). Add the costume tokens as an explicit checklist in the judge and flag missing items (e.g. the earring).
- **Plates: Klein 4B** (~160 n) with two fixes in M2: (a) a landscape-only style block for plates/style plate (drop the faces/jewellery sentence; add "full-bleed, edge-to-edge painting"), and (b) an auto-crop guard in the compositor that trims a detected frame (~3% inset) before cover-fit.
- **Manual (Copy prompt → ChatGPT → Upload):** the fallback on every slot, and the default for interaction keyframes until 4B proves it can do two characters.
- **Judge:** tighten in M2 (temperature 0, a per-token costume checklist, explicit frame/margin check).
- Budget with 4B: ~3 characters × 2 sheets + ~12 poses + ~4 plates ≈ 2,700 n, ×1.5 retries ≈ 4,000 n → **one video's images fit in one day's 10k**.

### S2 — Gemini TTS (3 requests, 0 × 429)
Narrator/Sulafat 10.2 s, Jackal/Puck 5.7 s, Crocodile/Algenib 8.0 s (`storage/spikes/s2/`). Latency ~5.6 s per request; the 18–20 s gaps were our own 3 RPM throttle. Peaks −1 to −4 dBFS, so per-line normalisation is needed (planned in M3). Listening check pending (Rushit).
⚠ **RPD = 10 is a blocker for M3:** a 3-min video has ~40–70 lines, i.e. 4–7 days of quota at one line per request. Options to decide before M3:
1. Check `gemini-3.8-flash-lite-tts` limits in AI Studio (may have a larger RPD).
2. Synthesise per speaker-run (several consecutive lines of one speaker in one request with `<long pause>` between them), then split on silence. This cuts requests ~2–3×.
3. Sarvam Bulbul v3 (`gu-IN`) as the overflow voice provider (key present).
4. Start voicing early and spread it across days; the cache means a line is never paid for twice.

### S3 — Gujarati render + cut-out
- **FFmpeg ASS burn-in with Noto Sans Gujarati: conjuncts correct** (ક્ષ, જ્ઞ, શ્ર, દ્ધ, ર્ય). libass picked `NotoSansGujarati-Bold` from `assets/fonts` via `fontsdir`. `storage/spikes/s3/subtitle-test.png`.
- **Pillow 12.3 on Windows has no RAQM → Gujarati shaping is broken** (`pillow-text.png`: visible halants, misplaced i-matra). **Decision: all Gujarati text (subtitles, title/end cards, thumbnail title) is rendered through libass/FFmpeg, never Pillow text.** No new dependency.
- **rembg `isnet-general-use`:** clean cut-outs; outlines, bangles and anklets survive (0.8 s plain, 1.5 s with alpha matting, no visible gain). Default: plain, with matting as an option.
