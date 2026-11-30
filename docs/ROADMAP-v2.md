# Kathavani v2 Roadmap: "Every video like Bhasmasura" (Review 2, first week of Feb 2027)

Review 1 (28 Nov 2026): 45/50. Reviewers loved the hand-assembled ભસ્માસુર prototype.
**Goal for Review 2:** the dashboard produces Bhasmasura-quality videos for ANY story, end to end,
with humans only approving at the gates. Free tools only (Gemini free tier, Kaggle T4).

## The Bhasmasura method (the target process)
1. Screenplay → 6–9 scenes, each a fixed location; ~22 lines, narrator + 3–5 speakers.
2. Per scene: a FULL painted image (characters inside the set) + the SAME image EMPTY.
   Variants (same set, new poses) = more FULL images against the same EMPTY.
3. Characters are cut out automatically: |FULL − EMPTY| & white paint → masks → RGBA layers
   at their exact painted position and scale (reference code: `bhasmasur/cutout.py`).
4. Voices: one TTS request per speaker (all their lines), then a Gemini text model returns
   per-line timestamps → cut at real pauses. Checks: repeated takes (e.g. L17 was read twice),
   duration vs text length, missing lines.
5. Render ("Storybook" mode): empty set + layers; pop-up hinge reveal with overshoot, breathing,
   pose crossfades, camera pans/push-ins on the speaker, rain/glow/leaves/birds/ash particles,
   Gujarati subtitles, music + ambience, xfade between scenes, −14 LUFS.
   (Reference code: `bhasmasur/engine.py, fx.py, movie.py, scenes.py, assemble.py`.)

## Phases
| # | Phase | Dates (target) | Done when |
|---|---|---|---|
| 1 | **Proof: automatic scene pairs** with Klein-base + kthwarli (empty→full by reference editing, full→empty by removal, text→set) | 30 Nov – 3 Dec | Kaggle test scores ≤ 6% background change on ≥ 1 method, clean cut-outs |
| 2 | **Storybook renderer** in worker/, driven by a scene-plan JSON; re-render Bhasmasura from the dashboard with its existing images | 4 – 14 Dec | Bhasmasura from the dashboard ≈ bhasmasur_v3.mp4 |
| 3 | **Scene Director + voices**: Gemini writes the scene plan (locations, who/where, pose beats, effect tags, camera beats); batched TTS + auto-alignment + checks | 15 – 28 Dec | A new story goes screenplay → plan → timed voices with no manual cuts |
| 4 | **LoRA v2 + scene generation**: scene-level dataset (characters inside sets), retrain; character identity via reference images; prompts per DOC LORA "Prompts that work" | Dec – mid Jan (parallel) | LoRA scenes pass Phase-1 scoring; same character recognisable across scenes |
| 5 | **Full automation**: "Generate on Kaggle" (Kaggle API: push dataset, run notebook, poll, import); ChatGPT/external upload kept as an option on every image slot; approvals only | 5 – 20 Jan | One click per gate from story to MP4 |
| 6 | **Formats**: English subtitles (Gemini translation of SRT), 9:16 Shorts/Reels (speaker-following reframe, taller art if needed), 8–12 min episodes (chapters, TTS quota planning) | 20 – 28 Jan | Same story exported in 16:9 + 9:16, GU + EN subs |
| — | Buffer, report, demo videos (≥ 3 new stories) | 29 Jan – Feb review | |

Parked (optional): rigged Warli limbs; AI image-to-video (LTX/Wan) for hero shots.

## Rules
- Keep **classic** render mode working; new work behind a mode/flag until verified.
- Every image slot keeps **Regenerate / Upload (ChatGPT or any tool) / Copy prompt / Approve**.
- Free tiers: TTS 10 requests/day → always batch per speaker; Kaggle T4 ~3 min per 1 MP image (base model, 50 steps).
- Composition rule for all art: important content in the central 16:9 band (3:2 art is cropped top/bottom).
