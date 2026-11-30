# Phase 3: questions met while working unattended, and the choice made

Each entry: the question, the choice (simplest option consistent with the docs), and why. Revisit any of these.

1. **Step 0 was already done.** The end-title fix, the title check, the last-scene re-render, the merge and the
   cleanup were finished in the previous session (main @ 50cb695). Choice: not redone; `feature/phase3` branched
   from that `main`.
2. **Which project for the dry run?** The Video #2 project (`6b04709a…`) is a classic-flow project at G3. Choice: clone
   its source + screenplay + voice bibles into a fresh storybook-flow project, so the classic project stays exactly as
   it was ("classic mode must keep working for old projects").
3. **Where does the director plan live?** Choice: `project.director` (Mixed, zod-validated before every write), the
   same way the screenplay is stored. No new collection.
4. **Where do the new image slots live?** design/set/beat images don't belong to the classic Character/Location
   docs. Choice: a `PlanImage` collection (one doc per slot, the standard slot fields), wired into the existing slot
   code so Upload / Approve / Kaggle import work the same way.
5. **Compiler in the worker or the server?** It needs the cut-outs (numpy) and the plan validator (`plan.py`). Choice:
   worker (`compile.py`), run by a py job `storybook.compile`.
6. **Voice prep (squeeze/tempo/loudnorm) where?** It already runs in the storybook render (`voice.prepare`). Choice:
   keep it there; the per-line takes stay raw-but-trimmed (audio.post), so a tempo change never needs new TTS.
7. **What does "Regenerate" do for a storybook image slot?** The generator is the Kaggle notebook, not an API.
   Choice: Regenerate = "include this slot in the next Kaggle export" (`requested: true`); Upload, Copy prompt and Approve
   work as in Cast & World. No Cloudflare path for the new slots (the LoRA look only comes from Kaggle).
8. **Where do voices come from in the storybook flow?** Choice: an approved Cast & World voice bible wins (the cloned
   Video #2 kept Puck / Orus / Enceladus); otherwise the director plan's voice choice, approved together with the plan;
   the narrator from Settings. Voices therefore need the director plan approved, but NOT the images (G3), so the
   Voices panel is open before G3 and only the animatic waits for G3.
9. **Expected line length "per speaker".** Choice: each line is compared with the speaker's OWN median seconds per word
   over its lines (not a global pace), so a slow narrator and a quick Bhima are both judged fairly.
10. **The revision broke a rule the draft kept** (dry run: a line repeated to make an "establishing" beat). Choice: one
    automatic repair pass with exactly the code-check errors, only when errors remain; and the prompts now say the
    establishing view is automatic. What still fails is shown and blocks approval.
11. **A word between two lines was dropped by nearest-pause snapping** (dry run, poor_man l6/l21). Choice: each boundary
    between two consecutive lines is ONE inter-line pause (the longest near the aligner's boundary), so every sound
    belongs to a line; a cut that moved > 0.4 s gets a `boundary` flag for a human to listen to. `boundary` does NOT
    trigger a TTS retry (a new take can't fix a cut); short / long / repeated / missing do.
12. **Mohini → Vishnu in one line (Bhasmasura L13/L19).** The director plan maps one beat to one image; a
    transformation inside one line can't be expressed. Choice: the compiled Bhasmasura shows Vishnu only in Vaikuntha,
    and in the forest Mohini fades out as Vishnu pops up at her place (two characters). A future `transform` field on a
    beat could swap one character into another.
13. **Pop-up order in the compiled plan.** Choice: every character pops up on its first beat in each scene (also in the
    closing scene, where the hand plan had Shiva and Parvati already there). Simple and consistent; the hand plan's
    `enter: none` could become a director option later.
14. **Dry-run approvals.** To continue the dry run unattended I approved the generated director plan (it had 0 errors)
    as the human would; nothing else was approved. The plan has visible weaknesses a human should fix with
    "Revise with note" (see PHASE3-REPORT.md § Dry run).

## After the review (1 Dec 2026): decisions taken by Rushit, and the choices made implementing them
15. **"Any character named as acting must be present": how does code tell acting from mentioning?** Choice: Gujarati
    case endings on the longest word of `name_gu`: subject (bare, `-ે/-એ`, `-જી`) and object (`-ને`, `-થી`) count,
    the genitive (`-ની/-નો/-ના/-નું`, "Shiva's help") does not. Narrator lines → error; dialogue lines naming someone as
    subject → warning (people talk about the absent). "Forgot Shiva" (Bhasmasura L14) is an object yet absent, so a
    beat may list such a character in `offscreen` (a deliberate choice the critique can still question).
16. **Emotion change** is read from the screenplay's per-line `emotion`; within one speaker a change is an error.
    A pose change is a new beat by construction (a pose is per beat).
17. **Where does the transformed figure come from?** Choice: a `beat:<beat>_to` slot = an edit of the approved beat
    image (refs: the beat image + `design:<to>`), cut at `from`'s position. Same slot code, kind `beat`, so Upload /
    Approve / Kaggle / cut-out need no new paths; the notebook needed no change (refs that are not designs are
    full-size backgrounds; the export role of a `beat:` ref is now `set`).
18. **Transform on screen:** one actor (the hand plan's way): a swap with a 0.6 s crossfade at `at`, a flash 0.3 s
    later, a whoosh. `to` then answers to that actor for the rest of the scene.
19. **Bhasmasura L19 needs Shiva AND Mohini before the transform**, an image the hand-made set never had. Choice:
    `compile_bhasmasur.py` composes it (`s9_shiva_mohini.png`) from the existing cut-outs (Shiva from s9_full, Mohini
    from s8_handhead) on the empty forest set: no new painting. L06/L07 split into two beats (speaker change); Bhasmasura
    joins the chase from L11 ("… and Bhasmasura behind him"); Shiva is `offscreen` in L14.
20. **Patient model chain**: backoff 30/60/120/120… s while the strong models are busy, total ≤ 10 min, then
    flash-lite; when every strong model is out of DAILY quota there is no point waiting, so flash-lite at once.
21. **Scene `enter`** is optional in the schema (structured output) with the default computed by the compiler (return
    to an earlier location → none), so old plans compile unchanged except returning scenes.
