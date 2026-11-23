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

### S1b — style fidelity retest (10 images, **1,243 neurons**, 4B only, cap 3,000)
Review of S1 (Rushit): generic Western cartoon instead of the folk refs; costume drift (dhoti→shorts→briefs); plates framed with cream margins; the probe "lotus" produced people; the judge gave 5/5 to off-style images. **S1 recommendation above is superseded by this section.**
Contact sheet: `storage/spikes/s1b/contact-sheet.png` (S1 left, S1b right). Scripts: `scripts/spikes/s1b/{prep.py,generate.mjs,report.py}`.

**What changed**
- **Style swatch** `assets/style/style-swatch.png` replaces the generated style plate: 2×2 character-free crops (ref 1672×941 px): banyan foliage (Jackal & Crocodile, 40,80,360,400), river water (Jackal & Crocodile, 1472,600,1672,800), sky + swirl clouds (Barbarika, 720,80,1000,360), textile carpet (Mystical Bowls, 520,700,900,850). Approved by Rushit.
- **STYLE_BLOCK split** into STYLE_CORE (medium, outlines, flat pigment, dense dot stippling, "not a Western cartoon") and STYLE_CHARACTER (faces, jewellery, clothing). Plates and style images get CORE only. Plate prompts say "full-bleed, edge to edge" and never "panel"/"frame" (a unit test enforces it); plates use `avoid-plate.md`.
- **Identity ref** `assets/style/jackal-identity.png`: jackal crop (195,185,815,775) → rembg (alpha ≥ 64, largest component, bottom-right plant erased) → cream. rembg drops the tail at every threshold tried, so the tail lives only in the costume tokens. The costume tokens now describe this jackal (turban, red dotted tunic, cream dhoti with circles, pearls, gold hoop, bracelets, black-and-cream tail), 8 tokens with colours.
- **Klein 9B disabled by default** (`CF_IMAGE_HQ_ENABLED=false`; the provider refuses 9B unless it's set).
- **Checklist judge** (PROMPTS §6): swatch + sheet passed as images; evidence-then-boolean per trait; pass computed in code.
- **Frame detector** `worker/kv_worker/media/frame_detect.py` (uniform margin or straight edge in the outer 15 %, ≥ 2 sides or a ≥ 2 % margin). Flags 5/5 S1 plates and the border bands of 7/7 refs (insets 71–95 px); 0/7 false positives on the ref interiors with borders cropped; 3 synthetic unit tests.

**Results**
| | S1 | S1b |
|---|---|---|
| Checklist judge | **15/15 fail** (old judge passed 11): every image fails `dotStippling` + `notWesternCartoon`; plates also `borderOrMargins`; poses `missing gold hoop earring` | 4/10 pass (sheet-11, pose-talk-22, both plates) |
| Frame detector on river plates | 2/2 framed (inset 27–39 px) | **0/2 framed — full-bleed** |
| Look (my review) | clean Western storybook | folk treatment: thick black outlines, flat pigment, dotted textiles, turban/jewellery held |

- **Plates: fixed.** Both full-bleed, ornamental foliage, stippled sky and ground, swirl cloud, no figures. Side effect: swatch tiles leak in as objects (a lotus floating in the sky, a swirl cloud on the riverbank); the water is grey-blue rather than the swatch's indigo. Acceptable for M2, with the plate retried on judge failure.
- **Style on characters: much closer** to the refs; stippling still sparser than the refs (the judge flags `dotStippling` on 4/6 poses, correctly).
- **Sheet: NOT solved.** Both sheets are near-copies of the identity crop: same crouch (the prompt asked for standing three-quarter), the hard rectangular edge of my erase box, a tree-trunk fragment and a plant. Klein treats image 1 as an image to edit, not as an identity reference. **Poses inherit it:** talk-22 and both scared poses are the same crouch; only talk-21 and run-21/22 actually re-pose. Costume holds well across all of them (turban, red dotted tunic, dhoti circles, pearls), but the tail is invented differently each time because the sheet has none.
- **Judge blind spots:** it passed sheet-11 and pose-talk-22 (1.0) despite the wrong pose and the cut-out artefacts. It has no check for "pose matches request", "near-copy of a ref" or "cut-out artefacts". Its costume check is not fully stable (S1 pose-4b-from9b-talk: the dhoti→briefs swap was caught on one run, missed on the re-run). Style checks are reliable: they separated S1 from S1b correctly.

**Decision (DRAFT — awaiting Rushit):**
- **Images: Klein 4B only.** 9B stays disabled.
- **Plates: 4B + swatch + STYLE_CORE + full-bleed wording + frame detector** (detected frame → retry, else trim by insets).
- **Sheets: do not pass a raw crop as image 1.** Options before M2: (a) text + swatch only (no identity ref), with the costume tokens; (b) identity ref passed as image 2 behind the swatch, with a clean hand-made cut-out including the tail; (c) the manual path (ChatGPT/upload) for the first sheet per character, then 4B poses from it. Needs one more small run (~500 n) to pick.
- **Judge: add `poseMatchesIntent` and `artefacts` (hard edges, leftover background, copied reference) checks** before M2 relies on it for auto-retry; keep human approval at the gates regardless.

### M0 accepted — 2026-11-21 (Rushit)
- S1 and S1b are done. M0 is accepted: smoke passed, server tests 30/30, worker tests 13/13.
- **The Ornamental Folk style is retired for automated generation.** Klein 4B can't hold it on characters: the dots stay sparse, and the sheet copies the identity ref. The S1b "Decision (DRAFT)" above is closed and not adopted for M2.
- **A new house style is pending a style shootout** before M2 image generation. M1 (source + screenplay) has no image work and is not blocked.
- Kept from S1b, whatever style wins: Klein 4B only (9B disabled); every plate goes through the frame detector; the checklist judge (pose and artefact checks still to add); the core/character style split; and style references that contain no characters.
- PROMPTS §1 still describes Ornamental Folk until the shootout replaces it. It is not the automation style any more.

### Subtitles and Gujarati text (S1b follow-up)
- **Subtitle style: semi-opaque dark box** — ASS `BorderStyle=3`, box `&H60101010` (≈ 62 % opaque near-black) via OutlineColour and BackColour, `Outline=14` (box padding), `Shadow=0`, bold Noto Sans Gujarati 64 px at 1080p. Re-rendered `storage/spikes/s3/subtitle-test.png`; conjuncts still correct.
- Reminder: **Pillow has no RAQM → never draw Gujarati with Pillow.** The thumbnail title is rendered with ASS/FFmpeg (one frame from the hero image + an ASS title event), like the subtitles and title cards.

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

### S1d — style shootout: Tholu Bommalata vs Warli (18 images, **1,959.92 neurons**, 4B only, cap 2,200) — ✅ decided: Warli
Prompts use only the two STYLE_CORE texts from the brief (in `scripts/spikes/s1d/input.json`), not `server/src/prompts/style-*.md` or PROMPTS §1. No refs except each style's chosen jackal sheet for its poses. No Gemini judge (the checklist judge is tuned to the retired style); review is visual.
Scripts: `scripts/spikes/s1d/{input.json,generate.mjs,compose.py}`. Outputs: `storage/spikes/s1d/` — `tholu/contact-sheet.png`, `warli/contact-sheet.png`, `frames-side-by-side.png`, `<style>/test-frame.png`, `<style>/cutouts/`, `manifest.json` (neurons + ms per image), `report.json`.

| | Tholu Bommalata | Warli |
|---|---|---|
| Images / neurons | 9 / 953.91 n | 9 / 1,006.01 n (incl. 1 plate, 156.3 n) |
| Time | 81.5 s (sheets ~10.5 s, poses ~6.4 s) | 74.3 s (sheets ~9.8 s, poses ~5.0 s) |
| Background | procedural screen (numpy, 0 n) | generated plate; frame detector found and trimmed margins (top 45, bottom 16, left 18 px) |
| Cut-out | rembg isnet: 9.4 s for 8; clean edges, rivets and holes survive | colour key (median border key ≈ #A66E44, not #8B4A2B): 0.7 s for 8; clean |
| Jackal sheet picked | seed 41: more perforation and translucency, visible rivets, saffron turban (42 is more painted than punched) | seed 41: proper two-triangle torso (42 has an "A" torso and a crown-like hat) |

**Observations (Claude's read; for Rushit to confirm):**
- **Tholu — strengths:** pose consistency from the sheet is the best of any spike so far (turban, red tunic, multicolour legs and tail kept through talk/scared/run); costume and character are rich and readable; it faces right; cut-outs are clean; the procedural screen costs 0 neurons and fits the medium. **Weaknesses:** it reads as a *photographed* puppet (soft floor shadow, 3/4 body, gloss) more than a flat backlit silhouette; "strict side profile" is only partly obeyed; few visible rivets on poses; the **banyan prop became a tree-headed humanoid** (fail — props need a different prompt or the manual path); the crocodile stands on its hind legs wearing armour (charming, but not specified).
- **Warli — strengths:** the plate is beautiful and on-style; the figures are on-style (triangle torsos, stick limbs, white only) and cheap to key. **Weaknesses:** **white figures on a busy white plate don't separate** — the jackal and crocodile vanish into the huts and the tree in the test frame (this needs sparse plates, an empty lower band, or a halo/outline at composite time); the talk pose added a red mouth and black nose (breaks "only white"); the pose backgrounds drift greyish (harmless with a per-image key); the king and girl face front (direction is ambiguous for Warli, which weakens the facing-right/flip rule); the jackal is identifiable mainly by its ears and tail, and the characters are low on expression.
- **Subtitles:** the ASS box (S1b follow-up style) renders `મગરભાઈ, તમે તો મારા સાચા મિત્ર છો!` correctly over both backgrounds; it stays legible on the white Warli plate thanks to the box.
- **Budget:** a per-video set of ~6 characters × 4 images ≈ 2,600 n with no plates for Tholu; Warli adds ~160 n per plate.

**Decision (2026-11-22, Rushit): Warli is the house style for the first review.** Claude's earlier lean towards Tholu was not adopted.
- **Tholu Bommalata is kept as a future option** (its S1d prompts, scripts and outputs stay in place).
- Known Warli issues to handle in M2: plate rules (sparse plates, empty action band), a halo/outline at composite time so white figures separate from the plate, a "white only" check (no red mouth/black nose), and a facing-direction rule for front-facing figures.
- PROMPTS §1 and the style templates are not updated yet; that is a separate step.

### S1e — Warli refinement + 10 s motion test (11 images, **1,235.89 neurons**, 4B only, cap 2,000; 104.6 s generation)
Prompts use only the brief's Warli STYLE_CORE (in `scripts/spikes/s1e/input.json`); no Ornamental Folk text, no `miscellaneous/` refs. The only image refs are our own: `s1d/warli-jackal-sheet-41` for the first pose of each pair, then each `_b` uses its `_a`.
Scripts: `scripts/spikes/s1e/{input.json,generate.mjs,border.py,compose.py,motion.py,sheet.py}`. Outputs: `storage/spikes/s1e/` — `contact-sheet.png`, `cutout-compare.png`, `motion-test.mp4`, `cutouts/`, `plate-paint.png`, `plate-flat.png`, `report.json`. New assets: `assets/style/warli-border.png`, `assets/style/warli-heights.json`.

| Item | Result |
|---|---|
| Jackal talk_a/b, walk_a/b, scared (1024², 109.6 n each) | On-style, all face right. **Pair trick works:** with `_a` as image 1 and "change only the jaw/legs", Klein edits only the jaw or the legs, so the frames swap without jitter (a shared crop box per pair). Talk_b has a red mouth and the jackal has a black nose dot; the brightness cut removes both. |
| Crocodile swim_a/b (1024×512, 52–57 n) | Crosshatch body is good. swim_b (seed 61) grew a fin/paddle with a grey drop shadow → re-rolled with "no fins, no flippers, no shadow" (seed 62): legs forward, OK (the legs are striped rather than plain). |
| Banyan prop (768×1024, 104 n) | Clean tree, no creatures (unlike the S1d Tholu banyan). It includes its own short ground stroke, which shows as a second line on the plate's ground. |
| Plate 2048×768 (208.4 n) | **2048×768 accepted** (Cloudflare documents no size limits). Seed 81 ignored "no figures": 2 stick humans and a creature → re-rolled (seed 82, prompt adds "no stick figures… only huts, bushes, grass and motifs"): clean frieze on top, huts at the edges, empty middle, a river below. The ground line came out at **55 %** height, not the prompted ~80 %. |
| Frame detector | **False positive on Warli:** it reads the plain wall above the frieze (62 px) and below the river (115 px) as margins; cropping removed the river. New rule: **a margin whose median colour is within 25 of the wall key is empty wall, not a frame**. |
| Cut-out | Brightness alpha (luma above the wall key, smoothstep, speck removal by opening) + RGB set to #F3EDE2 × brush texture: ~0.08 s per image. It **enforces "white only"**. **The 3 px dark-wall outline + soft shadow separates white figures from a busy white plate** (`cutout-compare.png`); the S1d colour key and plain brightness both disappear into the huts and grass. |
| Plate decomposition | Paint alpha + a wall-luminance texture lets the wall be recoloured per frame (terracotta → maroon works) and normalises it to exactly #8B4A2B, while keeping the cracks and mottling. |
| Border | Procedural, 64 px top and bottom bands: dark-wall fill, alternating triangles with dots, thin rules. 1920×1080 RGBA, centre alpha 0. |
| Motion test | 1280×720, 24 fps, 10.0 s, AAC audio; **render 22.5 s** (Pillow/numpy → FFmpeg pipe, border overlay + ASS). Walk at 6 fps with a step bob; talk on RMS (threshold 0.35 × p95 = 0.106, 107/134 frames voiced) alternating jaw open/closed at 8 fps; RMS bob; dotted sound arc; crocodile at 4 fps; sine river; 3 flapping birds; ochre sun rotating; tree sway ±1°; maroon over the last 2 s; Gujarati subtitle split at "!" and snapped to the quietest frame (7.79 s); conjuncts correct. |

**Findings / open for M2 (Claude's read; for Rushit to confirm):**
- **Adopt:** the pair trick for animation frames (≈110 n per extra frame); the brightness cut-out + outline + shadow as the Warli default (it replaces the colour key and rembg); plate decomposition (paint alpha + wall texture) so mood colours are a render-time parameter, not a regeneration; the wall-margin rule in the frame detector; the procedural border.
- **Scale conflict:** the plate is scaled so its ground line lands at `groundLine` (0.70), but the plate's huts then come out about as tall as the 140 px jackal, not 1.3 × human. A generated plate's internal scale can't be controlled. Either generate huts and trees as separate props placed by the height table (the plate then holds only the ground, river and frieze), or accept the mismatch.
- **Pan vs characters:** the plate pans 1,154 px while the characters are in screen space, so the talking jackal seems to glide over the grass tufts. M2 should hold the camera during dialogue (pan only between beats) or put characters in world space.
- The prompt can't place the ground line reliably (55 % vs 80 % asked). Detect it, as here, and scale to it.
- Klein still ignores "no figures" on plates sometimes (1 of 2). Plates need a check (judge or human) and a retry.
- Minor: some orange-tinted grass where the plate paint is semi-transparent; the banyan's own ground stroke should be cropped before placing.

### 2026-11-22 — Docs updated for Warli (S1d/S1e adopted)
Docs only (PRD v1.1, PROMPTS §1–§6, TASKS M1–M4, CLAUDE.md "Visual rules"); no app code changed. The S1e "Adopt" list above is accepted.
- **Style:** Warli is the visual identity; PROMPTS §1 holds the S1e STYLE_CORE, CHARACTER_FRAME, PAIR_NOTE and the AVOID texts. **Ornamental Folk is retired: available only via manual upload.** No style reference image (the swatch was Ornamental-specific).
- **Palette:** mood walls day `#8B4A2B` / drama `#5B1A12` / night `#1F3557`, paint `#F3EDE2`, ONE accent per story (ochre `#D9A441` or saffron `#E07A2E`). Every image is generated on the day wall; the wall colour is a render-time parameter (paint/texture split). Locations lose their time-of-day variants: one plate per location.
- **Asset model:** characters = pose pairs (`talk`, `walk`, `swim`, `run`; `_b` made by editing `_a`, shared crop box) + singles (`scared`, `happy`, `sad`, `angry`, `sit`); `talk_a` is the idle frame. Props (hut, tree, well, cart, melon patch…) are separate cut-outs placed by anchor and sized by `warli-heights.json` (resolves the S1e scale conflict). Plates = ground line + river/field band + minimal grass, prompt says "no symbols, no letters, no pattern band".
- **Cut-out:** brightness alpha + 3 px dark outline + soft shadow replaces rembg and the colour key; rembg stays for non-wall manual uploads.
- **Shot plan:** adds `purpose`, `shotSize` (wide/medium/close ≈ 20/35/50 % of the frame for the tallest cast member), `mood`, `props[]`, per-cast `behavior`; `cast.scale`, `variant` and the `tilt-up` move are dropped. Camera holds during dialogue (validated in code); pans/pushes only on establishing/travel/transition shots, with plate, props and cast in world space (resolves the S1e glide).
- **Motion (FR-27 replaced):** stepped 6–8 fps pose swaps, behaviour presets, RMS speaker bob + dotted sound arc, still non-speakers (idle breath dropped), procedural ambients, mood crossfades, draw-on/pop-in reveals; formations P1.
- **Judge:** Warli checklist (white-only paint, geometric construction, letters/glyphs, extra figures, pair match, plate empty, signature features); the S1b style checks and `costume[]` are dropped.
- **Cost:** measured 4B costs (1024² 109.6 n, 1024×512 52–57 n, prop 104 n, plate 2048×768 208.4 n) → ≈ 5,300–6,800 n per video with retries, inside one UTC day.
- **Not changed yet (M2 work):** `server/src/prompts/*` still hold the Ornamental Folk texts, and `judge-checklist.md` / `JudgeChecklistSchema` still have the S1b fields.

## 2026-11-22 — M1 Projects, Source, Screenplay

### Dependencies added
- client: **`@tanstack/react-query@5`** (already named in the PRD §8 stack): server-state cache + 1.5 s job polling. No other dependency; no server/worker dependency.

### Implementation choices
- **Warli templates take the PROMPTS §1 names.** The Ornamental texts moved to `ornamental-style-core.md`, `ornamental-avoid.md`, `ornamental-avoid-plate.md` (the S1/S1b spike scripts and the plate test now load those). `style-core.md`, `character-frame.md`, `pair-note.md`, `avoid.md`, `avoid-plate.md` hold the S1e Warli texts. The image templates themselves stay M2 work.
- **StylePreset "Warli" is seeded on server boot from those 5 template files** (single source for prompt text), with the §1.1 palette and the border/heights paths. Idempotent: an existing preset is never overwritten. The Settings singleton (`_id: "settings"`) gets `stylePresetId`; daily usage stays in `usage`.
- **Line length = Unicode code points** (`[...s].length`; a matra or virama counts) — conservative for 2-line subtitles. **Runtime estimate = words ÷ 2.5 words/s** (one constant in `lib/textMetrics.js`, mirrored in the client); re-tune in M3 from real TTS durations.
- **Editing an approved stage revokes its gate** and marks downstream stale (PRD §5.2, `lib/stale.js`); nothing is deleted. A source edit after G1 → G1 revoked + analysis/treatments/screenplay stale (+ shot plan/cast after G2…). A screenplay text edit marks those line ids stale (for M3 audio) and revokes G2; a structure edit marks the shot plan/storyboard stale. Re-running a step clears its flag; "Keep as is" (`POST /projects/:id/stale/clear`) accepts a stale item without regenerating.
- **Hard rules are checked in code, not in the JSON schema** (a schema limit would burn the retry-on-invalid pass). G2 is blocked while any hard rule fails (word range, > 90 chars, hook > 10 s, ending, unknown speaker).
- **Length control (found in the acceptance runs):** gemini-3.5-flash-lite can't count Gujarati words — runs 1–2 gave 225 and 281 words. Fixes: (1) the draft/revision prompts carry an explicit **beat plan** (hook 2–3 lines; 7 beats × 6–8 lines; 1–2 line reflection); (2) code-checker failures are added to the critique as `high` notes and the revision gets measured counts with the word deficit in lines; (3) **after the one critique revision (FR-11), up to 2 checker-only fix passes** run while hard rules still fail, keeping the best. Run 3: draft 285 → revision 337 → fix pass 1 379 words. Cost: 3–5 text requests per draft job.
- OCR cleanup keeps only changes whose `before` occurs in the OCR text, and the clean text is recomputed in code from the non-reverted changes, so every fix can be reverted. Page text = clean text (else OCR text); pages are joined into `source.text`.
- `generateJson` gained an optional `call` transport parameter (default: the throttled, retried, usage-counted SDK call) as the unit-test seam.
- The landing page's global `index.css` styles bare `.row`, `.stage`, `.card`, `p`, `h1–h3` and `input`; the landing is untouched and `studio.css` neutralises those rules inside `.studio-page`.
- Not built in M1: project duplicate/delete (archive/restore only), Settings page.

## 2026-11-22 — M1 review fixes (Rushit)

### Bug: "New project" did nothing
- **Cause:** React StrictMode's dev-only mount → cleanup → remount ran `showModal()`, `close()`, `showModal()`. The queued `close` event then reached `onClose` → `setCreating(false)`, unmounting the dialog ~20 ms after it opened. No error, no request, so nothing showed in the console.
- **Fix:** the dialog never closes in an effect cleanup and doesn't listen to `close`; only user actions close it (Escape via the user-only `cancel` event, Cancel button). Verified by clicking in headless Chrome over CDP, plus a 35-step click-through of every control on the projects list and the Source/Screenplay stages (all respond; the 2 first-run failures were test-script artefacts, re-checked).
- **Found on the way:** a job whose cancel was requested was re-queued as "stale" after a server restart and ran again; and the double-click dedupe returned such a job. `requeueStale` (Node and Python) now cancels stale cancel-requested jobs; the dedupe ignores them.

### Screenplay rules (supersede the M1 length choices above)
- **Words 260–420; runtime = words ÷ 1.6 + 0.4 s per line** (measured TTS pace ≈ 1.6 words/s; M3 calibrates from real durations). **Never pad:** the length-fixing passes are removed; the prompts carry a beat plan (35–45 lines typical, fewer if the story is told) and "never pad"; under-length is reported but the only fix suggested is a missing story step.
- **New hard rules in code (block G2):** the hook's last line ends with `?`, `!` or `…`; the ending has no moral words (બોધ, શીખ, શિખામણ…) and no generalising words (હંમેશાં, ક્યારેય, દરેક…); no 3+ consecutive lines by one speaker; no word from `server/src/lib/foreignWords.js` (Hindi: દુલ્હન, ઝૂઠ*, બહુત, લેકિન, હૈ, ક્યોં, શાદી, ઇંતજાર; English: બાય, ઓકે, સોરી, થેંક્યુ). Deliberately not listed because they are valid Gujarati too: થા, ઔર, મેં. Near-duplicate lines (word-set Jaccard ≥ 0.7) are a warning.
- **Critique:** new `logic` score and a logic/continuity check (cause and effect, the trick explained as in the source); notes carry a `category`; the code word list is in the prompt.
- **`GEMINI_SCRIPT_MODEL`** for draft/critique/revise, an ordered list: default `gemini-3.8-flash,gemini-3.6-flash`, then `GEMINI_TEXT_MODEL` (flash-lite) as the last fallback. Docs (2026-11-22): 3.8-flash is "our most intelligent Flash model", stable, free tier; 3.6-flash stable, free tier; RPM/RPD aren't published. **3.8-flash returned 503 UNAVAILABLE ("high demand") on every call today**, so 3.6-flash was added as the middle step.
- **Provider:** text requests now time out after 120 s (a 3.8-flash call hung > 4 min); fallback also on 503/504 and timeouts; a model with a fallback after it gets 1 inline retry instead of 4.
- v3 run: all three steps fell back to 3.6-flash; 133 s; 297 words / 30 lines / est. 3:18; 0 checker errors.

## 2026-11-22 — M2 Shot plan, Cast & World (Warli)

### Implementation choices
- **Slots, not per-type image endpoints:** every image is a slot id (`char:<key>:sheet`, `char:<key>:pose:<frame>`, `prop:<key>`, `loc:<key>:plate`) with one route set: `POST /projects/:id/slots/:slot/{generate,upload,select,approve}`, `GET …/prompt`. Replaces the PRD §8.3 per-type image routes; same behaviour everywhere, one UI component.
- **Ornamental prompts** moved to `server/src/prompts/retired/` (manual-upload reference, S1/S1b spikes only); the old judge schemas to `lib/schemas/judgeOrnamental.js`. Warli templates: `image-sheet`, `image-pose-a`, `image-pose-b`, `image-prop`, `image-plate`, `image-interaction`, `copy-prompt`, `judge-checklist`, `text-shotplan`.
- **Long animals** (`heightKey` `*Length`) get body-appropriate pose texts (`lib/poses.js`): §2.3's "one front paw raised" is for upright figures. Sheet pose for them: "resting on its belly, side view".
- **One node job per image** (`image.generate`); a batch = N jobs with a `batchId`. **Budget preflight** before every paid call; over budget (or a Cloudflare quota error) → `queue.defer()` re-queues at 00:00 UTC **without spending an attempt** (`Job.pausedUntil`).
- **Judge is advisory:** hard faults (letters, extra figures, border, geometry, facing, plain wall, same character, pose, pair match, plate empty) trigger ≤ 2 retries (next seed), keep the best; `whiteOnlyPaint` and missing signature features are soft (the cut-out strips colour marks; feature checks were unstable in S1b). Sheets: 2 seeds, no auto-retry (the user picks).
- **The py worker writes its own results** (`kv_worker/store.py`: Asset docs + guarded slot updates keyed on the source asset id, so a newer upload is never overwritten).
- **Cut-out storage:** plain cut-out (compositor input; M3 draws the outline in the shot's mood colour) + a day-wall outlined preview. A character is re-cut as a whole so both frames of a pair share one crop box; unchanged frames are skipped.
- **Wall-margin rule refined** (S1e took the median of the whole margin): now line by line from the edge, so a cream frame followed by plain wall trims only the frame. **Prop ground stroke:** removed from its tapered ends up (S1e banyan left a sliver otherwise).
- **Shot plan checks fix mechanical rules** (speaker → talk, speaking shot → dialogue → camera hold, invalid pose/tag dropped) and send real errors (unknown keys, line coverage/order, speaker missing) back to the model once. A re-plan archives old shots.
- G3 = shot plan current + every required manifest item approved with its worker output; `?dryRun=1` lists blockers. Voice approval is shown but does not block G3.
- Gemini TTS voices checked 2026-11-22: 30 prebuilt voices; Gujarati supported by `gemini-3.8-flash-tts` and `-flash-lite-tts`. Auditions cached by `sha1(model|voice|style|text)`.
- No new dependencies.

### Acceptance run (project 6b02c9a9dc69f902481a73b7) — see TASKS M2
- 17/17 slots approved, G3 dry run clean; spent **3,499 n** (banner 2,258 n, +55 %: 14 extra attempts). First-attempt costs equal the formula exactly; actual Cloudflare billing is not visible (no usage header).
- Klein findings: the crocodile is painted with an open, toothed jaw almost every time (6 attempts before a closed `talk_a`); figures often carry a brown/grey fill on one limb or the tail, which the brightness cut-out turns into a gap (re-rolled with a note); one banyan had a face in the trunk (replaced by an upload). The judge passed the face and flagged the open jaw correctly.
- Open for Rushit: G3 click, voice listening/approval, the cost-banner retry factor, the laundry-stone prop (reads as a disc on a stick).

## 2026-11-22 — M2 review (Rushit): story coverage before G3
- **Cost banner ×1.5 (approved):** manifest items carry `estFirst` (one attempt) and `estNeurons` (× `RETRY_FACTOR` 1.5); the banner and batch API show the ×1.5 figure. A slot regeneration can cap paid attempts (`attempts: 1–3`), used when the budget is tight.
- **Pose vocabulary extended:** singles `caught`, `eat` (+ the existing `sit`); pairs `laugh`, `bite` (crocodile `bite` has its own long-animal text). Behaviours `laugh`, `bite`; a speaking character may be `talk`, `laugh` or `bite` (the pair swaps on the voice RMS: a gripping crocodile can speak without letting go). `pose` on idle/jab/hop may be any single incl. `caught`, `eat`, `sit`. (M4 motion presets to add: `laugh`, `bite`.)
- **Riding:** cast entries take `on: <characterKey>` (jackal `sit` on crocodile `swim`), two cut-outs composited; never a two-character generation. Checked in code (rider and carrier in the same shot; no chains).
- **Landmark props:** `Location.requiredProps` (banyan_spot → banyan_tree); the shot-plan check adds a missing one as a fix.
- **Whole-plan save:** `PUT /projects/:id/shots` saves a revised plan as a new version (checks run; the old plan is archived). The revised Jackal & Crocodile plan is `scripts/m2-review-plan.mjs`: 30 shots, every beat staged (cold-open grip, crossing on the back, melon feast, bride built/presented/hug/collapse, ambush grip, root trick, lunge + hop free, laugh, walk-out escape, reflection at the root).
- **Props:** `bride_dummy`, `bride_fallen`, `watermelon_patch` added (POST /projects/:id/props). `laundry_stone` is kept but no longer used in any shot (not required, nothing deleted).
- **Accent colour exception (SUPERSEDED 2026-11-23: dropped, see "ChatGPT image set" below):** `image-prop-accent.md` asks for flat colour fills; the worker's `colour_cut` keys alpha on colour distance from the wall and keeps the paint colours. Project accent stays saffron (#E07A2E = the melon flesh).
- Contact sheet task takes `slots`, `includePending`, `name`, `title` (review sheets of a subset).
- **Run:** 2,436 n spent this round (cap 2,500): 10 new slots, 8 approved. Not solved within the cap: jackal `caught` (Klein does not stretch the leg back) and `eat` (the word "watermelon" pulls it into a coloured cartoon; the cut-out leaves a ring). Klein also gave the first melon patch legs and heads (judge `extraFigures`, re-rolled once with "fruit only").
- The river_bank plate lost its approval at 15:19 UTC through three candidate selections in the Studio UI (not by a script); left for Rushit.
- **Follow-up (Rushit):** `caught` and `eat` are staged with existing frames instead of new generations. Caught = jackal `tremble` (the `scared` frame) with the crocodile `bite` in front (z 2 over 1) so its jaws overlap the hind foot (s1, s21, s22; s23 the same z-order). Eat (s9) = jackal `laugh` beside the watermelon patch, the laugh_a/b swap read as chewing; the laugh frames are standing, so the jackal stands rather than sits (sitting while chewing would need a `sit` pair). The `caught`/`eat` pose slots were removed from the jackal (their Asset files and docs are kept).

## 2026-11-22 — Spike S1f: Kathavani Bestiary seed (cap 800 n, spent 720.26 n)
- **Bestiary seed:** `assets/bestiary/` = 35 animals cropped from Rushit's own ChatGPT grids (`assets/style/warli-refs-own/animal-grid-{1,2}.png`, cleared as model references): brightness cut → dilated connected components → only the animal's own component kept in its box (no neighbour parts) → repainted #F3EDE2 on a flat day wall #8B4A2B → mirrored to face right (owl, bat, frog are frontal). `bestiary.json` records source, crop box, flip. Script `scripts/spikes/s1f/bestiary.py`; index `storage/spikes/s1f/bestiary-index.png`. scipy (`ndimage.label`) is used from the venv where rembg already installs it; not added to requirements (spike only).
- **Generation:** same M2 templates (`image-pose-a` with the bestiary PNG as image 1, `image-pose-b` + pair-note from the `_a` with the same seed), Klein 4B, one attempt each, no judge. Jackal = four-legged bestiary jackal (no turban, Rushit's choice), pose texts local to the spike.
- **Result** (`storage/spikes/s1f/contact-sheet.png`, `report.json`, `flips/`):
  - Crocodile: strong. Identity follows the bestiary (triangle back, toothed snout, ridged tail). talk pair IoU **0.809** / 8.5 px vs M2 0.676 / 2.5 px; the jaw opens cleanly. bite_a reads as open jaws, not clamped.
  - Jackal sit: good; bestiary identity kept, clean cut-out.
  - Jackal walk: identity good, but walk_b lost a hind leg instead of swapping legs (IoU 0.735, shift **32.2 px**); Klein also painted ground shadows.
  - Jackal talk: **failed**. Klein painted a brown, semi-realistic jackal (not white paint), so the brightness cut-out is nearly empty; the pair numbers (0.549 / 10.1 px) are meaningless.
  - Every S1f image came back on a lighter tan/orange wall rather than #8B4A2B (the cut-out tolerates it via the wall key). The M2 images, made from Klein's own sheet, held the wall better.
- M2 jitter recomputed from the approved cut-outs matches the stored values exactly. The approved project was only read.

## 2026-11-22 — M3 Voices & Storyboard (project 6b02c9a9dc69f902481a73b7)
- **TTS quota checked before generating:** `gemini-3.8-flash-tts` free tier = 3 RPM / **10 RPD** (AI Studio; Google's 429 says "limit: 10 requests per day on Free Tier"); docs publish no free-tier table. 33 lines + 3 auditions already used → a full run does not fit one day. Rushit chose **spread over days**: one request per line, the batch pauses and resumes; everything else proceeds on planned seconds meanwhile. Run 1 voiced 9 lines today (the window allowed 2 more than counted), 24 resume 23–25 Nov after 13:30 IST.
- **Pause, never fail:** the first daily 429 stores `Settings.providerPause.geminiTts` = next 00:00 Pacific + 2 min (`msUntilNextPacificMidnight`, Intl America/Los_Angeles); every queued `voice.line` defers to it **without a request** (`queue.defer` keeps attempts). The quota view counts gemini audio Assets since 00:00 PT.
- **Line currency by hash, not flags:** a line is current when `LineAudio.hash` = sha1(model|voice|style|text) of the line now (style = PROMPTS §4 + pace + optional regenerate note). Text/emotion/direction/voice-bible/note edits therefore need a new take automatically; old takes are kept. A raw take with the same hash is reused (reverting an edit costs 0 requests). Uploads take the current hash and run the same post.
- **Voice batch needs approved voices** (409 `voices_not_approved` names them). Rushit approved narrator/jackal/crocodile in the UI on 22 Nov.
- **Audio post:** trim −48 dBFS with 80 ms pad; two-pass `loudnorm` I=−16 LUFS, TP=−1.5 dBTP (linear) per line — M4 masters the mix to −14; takes < 0.6 s get a −3 dBFS peak normalise. RMS envelope per 24 fps frame, max = 1. Output mono 24 kHz s16 WAV. `TaskError` moved to `kv_worker/errors.py` (tasks import it; runner re-exports).
- **Durations (FR-23):** max(planned, Σ lines + 0.6 + 0.35); `null` + "est." until every line of the shot is voiced; written back on every storyboard read. Calibration: least-squares `dur = words/wps + secPerLine` stored in `Settings.runtimeCalibration`, used for estimates once n ≥ 10.
- **Compositor:** 1920×1080; ground row = groundLine 0.70; plate scaled so its ground line sits there, first-frame crop by camera (pan-right starts left, pan-left right, pull-out starts zoomed 6 %×intensity); wall = mood × texture; **anchor x: left .16, center-left .33, center .50, center-right .67, right .84**; offsets in px at 1080p; one size factor per character from its `talk_a` (pairs don't jitter); outline + shadow drawn in the mood colour; accent prop composited as cut (colours kept); border last. Heights merge like the server (table → cast relHeight → project overrides).
- **Staging:** caught = a `bite` figure's jaw tip (front-most opaque column) placed 6 % of the held figure's width past its hind foot (back-most column of its bottom 12 %), z decides who is in front; ride = rider bottom-centre on the carrier's top edge at its x + 8 % of the carrier height, drawn above it; eat (s9) restaged to jackal idle/`sit` beside the watermelon patch. **Open for Rushit:** s2, s24, s25 keep the crocodile behind the jackal (as planned in M2); close/medium crocodile-only shots (s15–s18) are very large because a length counts as height/3, and the bride is cut by the top border in s16; the s6 swimmer sits just below the ground stroke rather than deep in the river band.
- **Shot edits in the Storyboard** no longer revoke G3 unless the edit needs a cast item that is not approved (G3 dry-run blockers); otherwise they unapprove the shot, mark its frame stale and queue `media.keyframe` (0 neurons).
- **G4** = every line has a current take, every shot has a current key frame and is approved.
- The storyboard sheet burns Gujarati subtitles with one FFmpeg ASS pass (Pillow has no RAQM).
- No new dependencies.

### TTS batching (Rushit, 2026-11-22) — several lines per request
- **Why:** the free tier is 10 requests/day; one request per line needed ~4 days for 33 lines. No extra keys or projects.
- **Shape (docs checked 2026-11-22, Interactions API):** each line is its own text turn with `speech_metadata {style, speaker?}`, so a line keeps its own emotion/direction. One voice → `speech_config: [{voice}]`; two → `speech_config: {speakers: [{speaker, voice}]}` (max 2). Turns end with `<short pause> <short pause>` (the documented pause tag) so lines are separated by a clear gap. `providers/gemini.js` `ttsTurns` / `ttsPayload`; `tts()` is the one-turn case.
- **Groups** (`lib/ttsGroups.js`): narrator lines → ≤ 2 single-speaker requests; each beat's dialogue → 1 request (≤ 2 speakers, larger casts split by runs); ≤ 8 lines per group; a group of one, or a line with a regenerate note, is voiced alone (`voice.line`). Grouped is the default batch mode (`{mode:'line'}` keeps per-line).
- **Split** (`audio.split`, py): silent runs ≥ 200 ms (below max(−48 dBFS, loudest − 40 dB)) are cut candidates; a small DP picks N−1 of them so each segment's speech best matches its line's expected seconds (calibrated pace) while preferring long pauses. Accept only if every segment is 0.45–2.2× its expectation; otherwise the group falls back to per-line `voice.line` jobs (that group only). Each segment becomes a `line-raw` asset with **its own line hash** (provider `worker`, source = the `group-raw` asset), then the normal post (trim, loudnorm, RMS) — so the per-line cache and "re-voice only the changed line" are unchanged.
- **Accounting:** one Gemini request = one `group-raw` or Gemini `line-raw` asset; the Storyboard shows requests used vs lines voiced; "fits today" counts planned requests. Remaining 24 lines plan to **6 requests**. The 24 paused per-line jobs of run 1 were cancelled (they would have spent one request per line at the reset); the grouped batch runs after the 13:30 IST reset.

### Staging fixes (Rushit, 2026-11-23) — M3 storyboard review B
- **Shot size = camera crop** (`heights.ZOOM`: wide 1.0, medium 1.6, close 2.2): the scene is laid out at wide scale (tallest cast member 20 % of H) and the zoom scales plate and figures together. The ground line is the anchor and drops as the camera moves in (`GROUND_DROP` +6 % / +10 % of H), so medium/close crops cut empty wall above, never the ground. `SHOT_SIZE_FRAC` is now derived (20 / 32 / 44 %).
- **Caps:** the zoom is pulled back until no cast member exceeds 50 % of frame height; also 60 % of frame width, because a crocodile alone at close (length counts as height/3) overflowed the frame horizontally even when short (s16 now zoom 1.78). Props that are still too tall for the room between the top border (rows 65–1015 of `warli-border.png`, + 14 px) and the ground row shrink on their own (`fit:` in the frame meta), then are moved fully inside the width. The banyan therefore shrinks in medium/close shots: a deliberate break from strict relative scale so it is never cut.
- **Dialogue** (purpose `dialogue`, no biter): two standing characters at 35 % / 65 %, left faces right, right faces left (`walk_in/out`, `hop`, `jab` keep their planned facing); a single character is clamped to 40–60 %. Riders follow their carrier.
- **River:** an aquatic character (same rule as server `isAquatic`) in a `band: river` location, not walking/hopping, stands in the river band, 70 % of the way down. The band is detected from the plate paint (painted rows ≥ 15 % below the ground stroke), and the ground row is lifted when needed so the band stays above the bottom border.
- **Caught:** the biter is always drawn in front of what it holds (s2, s24, s25). A biter with nobody to hold bites the nearest prop's base and, if swimming, rises to the bank (≤ 35 % of its height below the prop's base). s30 now has `banyan_tree` (center-right) + crocodile `bite`: the closing image.
- Key-frame inputs hash now includes `purpose` and `COMPOSITOR_VERSION` (2), so every frame composited under the old rules is stale.

### ChatGPT image set replaces the Klein cast and world (Rushit, 2026-11-23)
- **What:** `assets/chatgpt/` (Rushit's own ChatGPT images) replaces every character frame, four props and the three plates of Jackal & Crocodile. Done by `scripts/ingest_chatgpt.py` (in-process, same state changes as a Cast & World upload): an Asset per file (`provider: manual`, `origin: uploaded`, `meta.source: chatgpt`), slot images reset (approval, cut-out, crop, plate split cleared), G3 revoked, then the worker steps. **Nothing is approved**: Rushit approves in the UI. Old assets stay in each slot's `candidates` as history and are not deleted.
- **Mapping:** `jackal-*.png` / `crocodile-*.png` → all poses (9 + 7, incl. the new jackal `caught` single; every old frame had a replacement, so no Klein frame is in use). The sheet slot of each character is replaced by that character's `talk_a` image: the sheet is the identity reference for any later generated pose, so keeping the Klein sheet would mix the two sets. `prop-banyan → banyan_tree`, `prop-bride → bride_dummy`, `prop-bride-fallen → bride_fallen`, `prop-watermelons → watermelon_patch`; `plate-river → river_bank`, `plate-field → melon_field`, `plate-path → banyan_spot`. `laundry_stone` has no replacement (no shot uses it) and is still the Klein image.
- **Wall colour:** the images are on a saturated red, so terracotta `#8B4A2B` is retired. DAY = the median wall pixel of the three plates (paint excluded) = **`#9D1100`** (157, 17, 0); it is also the cut-out outline's base and the Studio wall swatch. A plate's own wall is the day wall as is (the texture is normalised to the plate's own median, so day reproduces the plate). DRAMA = the same red in HSV at 0.55 × value and 0.85 × saturation = **`#56150D`**. NIGHT stays indigo `#1F3557`. Updated: `plate.py` MOODS, `cutout.py` DAY_WALL, server seed + the prompt templates + the live Warli StylePreset (palette; `characterFrame` only if still the unedited text), client `WALL` + CSS, PROMPTS §1/§2, PRD §4.1, CLAUDE.md. The generation prompts now name the red wall (Cloudflare generation stays as the fallback path).
- **Cut-outs key on the red wall** with the existing brightness key (wall luminance ≈ 57 vs paint ≈ 200+; the wall median of each image is used, so the 148–176 drift of R between images does not matter). Pair metrics after the cut (alpha IoU / centroid shift of `_a` vs `_b`): jackal talk 0.95 / 0.7 px, walk 0.75 / 8 px, laugh 0.93 / 7 px; crocodile talk 0.85 / 9 px, swim 0.84 / 13 px, bite 0.72 / 23 px (source px; legs and jaws really differ). The pair crop box is the union of both frames, but the two ChatGPT frames are not registered to each other: **check the flip GIFs in `review/flips/` before M4** (swap jitter).
- **White-only, accent exception dropped:** the watermelons are white, so `palette: accent`, `colours`, `colour_cut`, the `image-prop-accent` template (moved to `prompts/retired/`) and the colour-expected judge intent are removed; the Prop `palette`/`colours` fields were unset on `watermelon_patch`. The story accent (ochre/saffron) stays for procedural elements. **Open for M4:** the supplied sun sprite is white; use it as is, or tint it with the accent.
- **Plate ground line + band:** `media.plate` now stores `plate.band` {y0, y1, frac0, frac1} next to `groundLine`: the densest cluster of painted rows under the ground stroke (≥ 5 % paint per row, gaps < 6 % of the height join). Results (plate px of 941): ground 611 / 611 / 612 (0.649 / 0.649 / 0.650); band river 670–920, field 680–910, path 862–900. The ChatGPT river's waves run to the plate's bottom edge, so the compositor seats a swimmer in the **top part** of a band (`RIVER_USE`: at most 14 % of the frame height × zoom, 70 % of the way down it), not in the whole band; the ground row is lifted only if the swimmer's base would pass the bottom border. `river_band` falls back to detecting the band on the paint for plates split before this change. Frame detector: no frame on any plate (the ChatGPT plates are borderless; the hero images have their border baked in).
- **Sky sprites → `assets/sky/`** (`sun.png`, `bird_a.png`, `bird_b.png` + `sky.json`): white paint, transparent wall, wall-keyed; the two birds share one crop box so the flap swap does not jitter. **Hero images → `assets/hero/`** (`thumbnail.png`, `title-bg.png`, `bride.png`: borders baked in, not for the video frames). Both are static repo assets like the border, so they have no Asset docs.
- Key frames: compositor version 3 in the inputs hash (all frames stale by hash; all 30 recomposited, 0 neurons).


## 2026-11-23 — Painted sets replace the plates; one scale per location; wide by default

- **Sets:** `set-river → river_bank`, `set-field → melon_field`, `set-banyan → banyan_spot` (16:9, 1672×941) replace the `plate-*` images. The ground line and the river/field band are detected as before (stored on the plate). The compositor now takes the ground row from the plate's own ground line, so the painted sun/clouds are never cropped. The banyan set has a river band, so `banyan_spot.band = river` (an aquatic character sits in the water there, the jackal on the bank).
- **Painted landmarks:** `Location.painted` lists what a set already paints (`banyan_spot`: banyan_tree, sun, cloud, deer; the other two: sun, cloud). The compositor skips a shot prop listed there (no shot data deleted; `banyan_tree` stays for s30 at the river). M4 places no sprite of a painted kind on that location.
- **Sprites** (`assets/sky/`, `sky.json`, with a `kind`): sun, cloud, bird_a/b, deer_a/b (ground), fish_a/b (water); a/b pairs share one crop.
- **Steady scale:** the tallest cast member over ALL shots of a location is 20 % of the frame at wide (`ref_tallest`, in the inputs hash; COMPOSITOR_VERSION 4), so no character changes size between shots.
- **Shot sizes:** medium/close only on s1 (medium), s16 (close), s18 (medium), s22 (close), s27 (medium); all others wide. These five carry `camera: push-in`: the key frame is the first frame at wide scale and `camera.zoomEnd` is the target M4 eases to. A hold/other camera on a medium/close shot would still hard-crop: the plan should not ask for it.

## 2026-11-23 — Wide-shot scale 20 % → 32 %
Tallest cast member of a location = 32 % of frame height at wide (`WIDE_FRAC`); a `*Length` figure stands as length / 1.95 (`LENGTH_DIV`) so a lone crocodile is ~35 % of the frame width. One scale per location and dialogue X at 35 %/65 % unchanged. The "no character taller than half the frame" cap now pulls medium/close back to ~1.56× (both effectively the same crop). s30: banyan prop dropped; crocodile swims alone, jackal walks away on the bank. COMPOSITOR_VERSION 5.

## 2026-11-23 — M3 close-out staging (compositor v6–v7)
- **Contact staging:** a `bite` crocodile leaves the river band for the bank edge (held figure's base + 1.2 % H, drawn in front), jaw on the hind foot (s1, s2, s21–s25). With a bride prop and nobody else in the shot (s15–s18) the crocodile comes up on the bank beside her, facing her, snout 10 % into her near side, in front. s29 is `bite` and clamps the **painted** banyan's trunk base: the trunk is found on the set's paint (densest columns 10–40 % above the ground inside the root span).
- **Biter offsets:** the jaw rule positions the biter from the held figure, so a pair is moved by offsetting the held figure only (s24/s25: jackal +300 px clears the painted deer).
- **m3-accept:** a shot's duration is max(planned, speech + 0.95 s), so the duration test checks the speech part; 0 TTS requests is accepted when an earlier run already voiced the edited text (cached raw take).

## 2026-11-23 — M4 renderer: a living painting
- **Brief over PRD (Rushit, M4 brief):** everything moves smoothly at 24 fps (continuous eased transforms on the cut-outs); only mouths, legs, wings and tails swap a/b. Everyone on screen breathes (vertical scale +1.2 %, 3.6 s; the PRD's "non-speakers still" is dropped). The speaker's mouth swaps on the RMS (8 fps, 2-frame hold) with a small bob + forward lean; the PRD's **dotted sound arc is dropped** (user choice). Dialogue keeps a very slow drift (≤ 0.5 % zoom) instead of a dead hold. Mood wall crossfade 0.5 s (not 1 s); title card 3 s.
- **Layout = key frame:** each shot is laid out by `compose_frame` (same placements, facing, z, staging), so frame 0 of a shot equals its approved key frame; the camera is a crop of that world (push-in eases to `zoomEnd` centred on the cast; wide shots drift ≤ 2 %).
- **Ambients:** 1–2 sprite **clouds** drift slowly even though every set paints clouds (user choice: added, kept clear of the painted rows and masked behind the paint); birds (V of 2–3, a/b flap, not at night); fish jumps in river bands (~every 7 s, away from the crocodile); a grazing deer only where no deer is painted, on free ground; a soft glow pulse on the painted sun (found as the solid disc); river-band rows shimmer ±3 px.
- **Key moments:** `Project.render.keyMoments` (PATCH `/projects/:id/render-settings`) lists the shots with the soft glow + drifting dotted particles (s16, s17, s24, s25, s27 here). Not a shot field: a shot PATCH re-runs the plan checks, which would turn the five push-ins back to holds.
- **Transitions:** cut by default; dissolve (12 f) when the location changes or the plan says so; dip to black (8 f + 8 f) where planned (after s2, after s18) and into the end card.
- **Cards & text:** title card = `assets/hero/title-bg.png` + the title (Noto Serif Gujarati) + "કથાવાણી"; end card "કથાવાણી"; thumbnail = `assets/hero/thumbnail.png` + title in a dark box. All Gujarati text is drawn by libass (ASS in FFmpeg), never Pillow.
- **Subtitles:** 56 px at 1080p, ≤ 32 chars × 2 lines, ≈ 62 % opaque box; a longer line splits at punctuation snapped to the quietest audio frame; `.srt` written alongside.
- **Audio:** ambience beds loop at -34 dBFS RMS, 0.5 s crossfades, ducked 8 dB under speech; SFX peak -9 dBFS at their cue; loudnorm two-pass to -14 LUFS / -1 dBTP. When the raw peak would overshoot -1 dBTP, loudnorm falls back to its dynamic mode (measured result still -14 LUFS, TP ≈ -4).
- **Render currency:** a render is current when it was made after the last G4 approval; G5 needs a current final render and its export package. No new dependencies.

## 2026-11-23 — M5 fix round, part 1
- **Plates are drawn from the original set image.** The paint/texture split (brightness alpha + texture × mood + paint) lost thin and anti-aliased strokes (sun rays, mountain edges, cloud curls: 8–34 k of 180–240 k stroke pixels per set) and left red smudges. Now: **day = the original set, untouched** (byte-identical crop); **drama/night = one linear RGB colour transform of the whole image**: plate wall → mood wall, plate paint → `#F3EDE2`, black → black, the orthogonal direction kept. Every wall/paint mix (each stroke edge) maps to the same mix, so no stroke is lost. Highlights pushed past 255 are scaled down as a whole pixel, not clipped per channel. Measured at 100 %: 0 lost stroke pixels at day, 0–257 at drama/night (threshold-edge rounding). The paint alpha is kept for analysis only (sun glow, cloud room, ground stroke). Mood previews use the same transform. A matrix was chosen over an HSL hue/lightness shift because it keeps edge mixes exact; same intent (no alpha split). The key-frame inputs hash is unchanged (paint/texture still identify the plate; the source is what they were made from).
- **Ambients:** a sprite cloud drifts (slow sine, 70–110 s period) only inside a stretch of sky whose rows have no paint at all (24 px margin), so it never overlaps a painted cloud, sun, mountain or tree; no room, no cloud. The grazing deer is placed only where ≥ 60 % of the columns it covers over its whole wander (±10 % of the width) carry the painted ground stroke within ±14 px of the ground row, and its feet stand on that stroke's median row (never in the river/field band). Verified on every frame of all 30 shots: 0 cloud pixels on paint; deer feet ≤ stroke + 1 px.
- **Subtitles:** 78 px (1.4 × 56), ONE line, centred on the bottom border strip (rows 1015–1080 at 1080p) on a dark box exactly the strip's height (≈ 80 % opaque, so the strip's triangles don't show through). The Gujarati ink at 78 px is 62 px tall, inside the 64 px strip. libass's own box follows the line height (80 px), so the box is an ASS drawing sized from a libass measuring pass (one FFmpeg run). ≤ 60 chars per event (longer lines split as before); a line wider than 86 % of the frame would be squeezed (`\fscx`), not wrapped (none today). Verified: 0 subtitle pixels outside the strip over all 33 events. RENDERER_VERSION 2.
- **l25 (s23, jackal) re-voiced** with the note "clear, confident, playful": 1 TTS request, 3.27 s (was 5.36 s); awaits approval in Stage 3.
- **Spike S2i (image-to-video), outside the pipeline** (`scripts/spikes/s2i/`): deAPI `Ltx2_5_22B_Dist_INT8` (LTX-2.5 22B distilled), multipart `POST https://api.deapi.ai/api/v2/videos/animations`, poll `GET /api/v2/jobs/{id}`; 512–1344 px per side, 49–241 frames at 24 fps (2–10 s); free tier 1 RPM / 15 RPD, $5 sign-up credit (30 days). The per-clip price is only available from `POST /api/v2/videos/animations/price` (needs the key). Clean key frames = `compose_frame` with no border; input canvas 1344×768 (cover-crop); composite back = cover-scale to 1920×1080, the renderer's border + subtitle layout, the shots' line audio. Key: `DEAPI_API_KEY` in `server/.env`. No new dependencies (Node fetch/FormData).

## 2026-11-23 — S2i API parked; manual AI motion clip per shot
- **deAPI credits are unavailable, so the S2i API path is parked** (`scripts/spikes/s2i/` kept as is, nothing deleted). Replaced by a manual per-shot option in the Storyboard shot drawer ("AI motion clip"): *Download clean key frame* (a `media.clean_frame` py job: the key-frame composition with no border; subtitles are never in a key frame), *Copy motion prompt* (the shot's entry in `scripts/spikes/s2i/prompts.json` when it has one, else generated from the shot's cast behaviours and painted landmarks, same style), *Upload motion clip* (MP4/WebM ≤ 150 MB → Asset `role: motion-clip`, `shot.motionClip`), *Use procedural animation* (clears `shot.motionClip`; the file and Asset stay).
- **Renderer (v3):** a shot with a clip uses it as its picture layer instead of `ShotRenderer`: FFmpeg decodes to 24 fps, cover-scaled and centre-cropped to the output 16:9; the border, ASS subtitles, voices, ambience, transitions and fades are applied exactly as before. Fit to the shot duration D (clip C): C ≥ D plays at native speed and is cut at D; C < D slows down to fit up to 1.5× (speed ≥ 0.667), then holds the last frame. No looping (a loop would show a visible jump in a painting). A missing or unreadable clip falls back to the procedural animation with a render warning, never a failed render.
- **Clip vs key frame:** the clip records which key frame it was made for; if the key frame changes afterwards the drawer shows a warning (the clip is kept, not dropped). No new dependencies.

## 2026-11-23 — AI motion clips on Colab (Wan2.2-TI2V-5B); clips hold, never stretch
- **s16 / s27 motion prompts approved** by Rushit (`scripts/spikes/s2i/prompts.json`, `"approved": true`). Jobs zip `deliverables/motion-jobs.zip` = clean key frames `<shotId>.png` + `jobs.json` `{projectId, jobs: [{shotId, image, prompt, promptSource, seed, seconds, shotSeconds, fps}]}`; seed 7, `seconds: 4` (the shots are ~5 s).
- **Renderer v4, clip fit:** a clip shorter than its shot plays at native speed and then holds its last frame (Rushit: no stretching, no looping). The v3 "slow down up to 1.5×" step is removed (`fit_plan` modes: `trim`, `exact`, `hold`).
- **Colab notebook** `notebooks/kathavani_wan22_colab.ipynb` (guide: `docs/COLAB.md`), outside the app (no server/worker dependency; clips come back through the existing per-shot *Upload motion clip*). The "Export AI motion jobs" / "Import clips zip" buttons are deferred.
- **Diffusers, not the official Wan2.2 repo** (checked 2026-11-23): the repo's `ti2v-5B` task accepts only `1280*704`/`704*1280` (no 832×480 fallback), `--convert_model_dtype` always converts to the config's bf16 (no fp16 on the T4), and `WanTI2V` loads UMT5 (11.4 GB) next to the 5B DiT, which is over free Colab's ~12.7 GB RAM. With `Wan-AI/Wan2.2-TI2V-5B-Diffusers` + `diffusers==0.43.0` (`WanImageToVideoPipeline`, `expand_timesteps: true` from `model_index.json`), the text encoder runs alone on the GPU (bf16), its embeddings are cached on the CPU and it is freed. Then the transformer loads in fp16 with `device_map="cuda"` (its norms/RoPE stay fp32 via `_keep_in_fp32_modules`), the VAE in fp32 with `enable_tiling()`, and the pipeline gets `prompt_embeds` + `negative_prompt_embeds` (with both given, the text encoder is never called). Size 1280×704, falling back to 832×480 on `OutOfMemoryError`; 97 frames (4n+1) at 24 fps; 50 steps, guidance 5.0; fixed seed (CPU generator). The official Chinese negative prompt is replaced by an English one, because it lists "style, artwork, painting, static", which works against a flat painting.
- **Not yet run on a T4**: the timings in COLAB.md are estimates; record the real ones from `outputs/log.csv`.

## 2026-11-23 — One Gemini fallback chain for every text call
- **What:** analyse, treatments, OCR, cleanup, draft/critique/revise, shot plan and the judge all go through `generateText()` (`providers/gemini.js`): `GEMINI_SCRIPT_MODEL` in order (default `gemini-3.8-flash,gemini-3.6-flash`), then `GEMINI_TEXT_MODEL` (flash-lite) last.
- **503 / 504 / timeout / quota → next model at once** (no inline retry on a non-last model; the last keeps the normal backoff). A model that failed is skipped for the rest of that job; the next job starts at the first model again. Job log: `<step>: <model> unavailable (503); switching to <next>` and `<step>: answered by <model>`.
- **Why:** Analyse on Video #2 kept retrying 3.8-flash on "high demand" 503s; most text calls had no fallback at all.

## 2026-11-23 — Screenplay: source-scaled length, Fix with critique, Revise with note (Video #2 findings)
- **Word target = 0.8–1.5 × source words, clamped 120–420**, at least 60 words wide (`wordTarget`, `lib/textMetrics.js`, mirrored in the client). The runtime target follows it (`secondsTarget`: words / 1.6 + 0.4 s per ~7-word line, rounded to 5 s), and draft/treatments get it as `targetSeconds` when none is passed. Video #2's 306-word source → 245–420 words (~2:45–4:45).
- **Outside the target is a warning, not a G2 blocker.** Only < 100 or > 450 words is an error. The checker writes a cut note when over the target; it writes **no** length note when under (never pad) unless < 100.
- **Fix with critique** (`screenplay.fix`, `pipeline/screenplayFix.js`): critiques the CURRENT screenplay, applies every high + medium note (checker + AI) in one revision, re-runs the hard checks, and repeats **up to 2 more rounds automatically** (checker notes only) while hard errors remain. Result = a pending `project.proposal` with a per-line diff (change / add / remove keyed by line id); nothing is applied until **Accept all / Accept selected / Reject**. The critique is saved with `appliesTo {version, at, kind}`.
- **Revise with note** (`screenplay.revise`, `text-revise-note.md`): the editor's instruction, "change only the affected lines, return every other line identical"; same diff and accept flow.
- **Versions + auto-resolve:** `project.screenplayVersion` +1 on every screenplay write (draft, manual save, accepted proposal). A proposal can only be accepted on the version it was made from (409 otherwise). On every write, a critique note whose line changed or was removed is marked `resolved` (`resolvedBy: 'edit'`) against `critique.lineTexts` (the texts the critique saw). Accepting goes through the same write path as a manual save, so stale propagation (PRD §5.2) is unchanged.
- **Reverence rule** (`lib/reverence.js`): for scripture/epic sources (Mahabharata, Ramayana, Puranas…, detected from the source, metadata, analysis names or `sensitivity.involvesDeities`), the draft, critique, revision and note prompts get: elders and deities respectful in every line; Yudhishthira righteous but mistaken, never mocked; humour never at an elder's expense. The critique has a new `reverence` note category. Detection uses explicit forms only (no bare `વેદ`, which matches વેદના "pain"; no `\b`, which never fires between Gujarati letters).
- **Version filter:** projects drafted before versioning have no `screenplayVersion` field, and Mongoose defaults are not applied to filters, so "still at v0" matches `{$in: [0, null]}` (`versionFilter`). This was the false "screenplay was edited while the AI was working" failure.
- **The fix critique is saved as soon as it returns** (`appliesTo.jobId`), so the panel shows it at once and a runner retry of the same job after a provider error reuses it instead of paying for it again (`reusableCritique`). A new click always critiques again.
- **Verified on 6b04709a… (Video #2):** Fix with critique → 4 notes (2 reverence/ending high), 1 round, 10 changed lines, 143 → 137 words, 0 hard errors before and after. Accepted 9 lines; l11 rejected (the AI critique wrongly called `નહીં` Hindi and the revision made it ungrammatical: per-line accept is the guard). v0 → v1; the notes on l1/l7/l16 resolved automatically, the l11 note stays open.

## 2026-11-24 — Fallback chain: pause only when every model is out of quota
- **Before:** when the whole chain failed, the job got the LAST model's error. On 2026-11-23, 3.6-flash and flash-lite were only busy (503/504) and 3.8-flash was out of daily quota, so the fix job was re-queued for 13 h.
- **Now** (`chainError`, `providers/gemini.js`): a daily-quota failure falls through to the next model like a 503. When the chain is exhausted, the job **pauses** (`defer`, no attempt used) only if **every** model failed on quota, until the earliest reset (1 h if no model gave one). If any model was merely busy, its error is thrown and the runner retries with the normal short backoff.
