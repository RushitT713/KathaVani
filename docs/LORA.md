# Warli style LoRA — beginner guide

A **LoRA** is a small add-on file (~50–150 MB `.safetensors`) that teaches an image model one look. We teach
FLUX.2 [klein] 4B our Warli look from Rushit's ChatGPT images; afterwards any prompt that starts with the trigger word
**`kthwarli`** comes out in that look. Training and batch generation run on a free Kaggle GPU, not on this laptop
(the RTX 3050's 4 GB is far too small).

Status: dataset (§1), training (§5) and generation + import (§6) are ready; nothing has run on Kaggle yet.

---

## 1. Build the dataset (on this laptop)

Images live in `E:\warli-refs-folder` (prompts and rules: `docs/DATASET-PROMPTS.md`). Whenever you add images, run:

```
worker\.venv\Scripts\python scripts\lora\prepare_dataset.py
```

It only processes what is new, and:
- copies each image into `datasets\warli-v1\`, the training folder (the bordered scenes get their triangle bands
  cut off);
- cuts `animal-grid-N.png` into one image per animal, but puts them in `datasets\warli-v1-extra\`, **not** the
  training folder (they are blown up from ~300 px and look soft; the section E animals replace them);
- writes a caption `.txt` next to every image with Gemini 3.8-flash, falling back to 3.6-flash (what is in the
  picture only, never the style). If both are busy it waits and retries, then leaves the image for the next run.
  flash-lite is not used because its captions were often wrong. Override with `--caption-models`. The free tier
  allows only 20 requests a day per model (resets 13:30 IST), so a full re-caption of ~60 images takes two days;
- writes `datasets\warli-v1-report.md`: counts per category, facing, duplicates, and anything with a border, text,
  off-palette colours or a wall colour far from `#9D1100`.

**Read the report before every training run.** Open a few `.txt` files: each should read like
`kthwarli, a single figure of a king standing in side profile facing right, …`. Fix a bad caption by editing the
`.txt` by hand (keep the `kthwarli, ` start). To redo one: delete its `.txt` and run the script again. To redo all:
add `--recaption`. Captions corrected by hand (marked `edited` in `datasets\warli-v1-captions.json`) are never
overwritten. Gemini's new text is listed under them at the end of the report, so you can paste it in if it's better. To delete an image from the set, delete both the `.png` and its `.txt`.

Options: `--src <folder>`, `--out <folder>`, `--no-caption` (skip Gemini; captions can be added later).

---

## 2. Kaggle account (once, ~10 minutes)

1. Go to **kaggle.com** → *Register* (a Google sign-in is fine).
2. **Verify your phone** — without this Kaggle gives you no GPU and no internet inside notebooks:
   click your avatar (top right) → **Settings** → *Phone verification* → enter your mobile number → type the SMS code.
3. Check your GPU allowance: avatar → **Settings** or the *Your Work* page shows the weekly GPU quota
   (usually ~30 h per week; it resets every Saturday). Training uses about 3–5 h of it.

## 3. Upload the dataset to Kaggle

1. In File Explorer, right-click `D:\kathavani-fyp\datasets\warli-v1` → **Compress to ZIP file** → `warli-v1.zip`.
   (Zip the folder itself; the `.png` and `.txt` files must sit together inside it.)
2. kaggle.com → **Create** (left sidebar, the + button) → **New Dataset**.
3. Drag `warli-v1.zip` in. Title: `kathavani-warli-v1`. Leave visibility **Private**. Click **Create**.
   Kaggle unzips it for you; wait until the page shows the files.
4. **Adding images later:** rebuild the folder (step 1), zip it again, open the dataset on Kaggle → **New Version** →
   upload the new zip. Notebooks always read the newest version unless you pin one.

## 4. Open a notebook with a GPU

1. kaggle.com → **Create** → **New Notebook** (or open our notebook: *File → Import notebook* →
   upload `notebooks\kathavani_lora_train_kaggle.ipynb` once it exists).
2. Right-hand panel → **Session options**:
   - **Accelerator → GPU T4 x2** (or GPU T4). Confirm the dialog.
   - **Internet → On** (needed to download the model and ai-toolkit). If the switch is grey, the phone is not verified.
   - Persistence: *No persistence* is fine.
3. Right-hand panel → **Input → + Add Input** → *Your Work → Datasets* → pick `kathavani-warli-v1`.
   It appears at `/kaggle/input/kathavani-warli-v1/`.
4. Kaggle stops an idle session after ~20 minutes without activity in the browser tab, and any session after 12 hours.
   For a long training run use **Save Version → Save & Run All (Commit)**: it runs in the background, even with the
   laptop closed, and keeps the output files.

## 5. Train the LoRA

Notebook: `notebooks\kathavani_lora_train_kaggle.ipynb`.

1. On Kaggle: **Create → New Notebook → File → Import Notebook** → upload the `.ipynb`. Set the session options
   and add the dataset as in §4.
2. **Quick test first.** Cell 1 has `QUICK_TEST = True`. Click **Run All** and stay on the page (~45 min: install,
   model download, 30 steps, two rounds of two 512 px samples). What to check:
   - cell 2 prints the GPU (Tesla T4) and `-> training dtype: bf16 (emulated: … slower than fp16)`. Training is
     always bf16: fp16 overflows the klein model (black samples, `nan` loss);
   - cell 3 prints `flux2_klein_4b found` (a red `ERROR: pip's dependency resolver…` block above it, listing
     packages like bigframes or ydata-profiling, is a harmless warning about Kaggle's own packages);
   - cell 5 prints the image count, which must match your dataset folder;
   - cell 7 ends with `exit code 0`;
   - cell 8 shows a small sample sheet. The 30-step images will hardly look Warli yet; that's normal.

   If something fails, copy the last ~30 lines of the failing cell's output and send them to Claude Code.
3. **The real run.** Set `QUICK_TEST = False` in cell 1. Click **Save Version** (top right) → **Save & Run All
   (Commit)** → **Save**. It runs in the background; cell 1 prints the ETA (~6 h on a T4: 1500 steps at 640 px).
   You can close the browser. Follow it under *Your Work → Notebooks → (this notebook) → Versions*. It uses part of
   your weekly GPU hours.
4. **Download.** Open the finished version → **Output** → download `kthwarli-v1-output.zip`. Inside:
   - the last 4 step LoRAs (`kthwarli-v1_000000750.safetensors` … `_000001250`, one per 250 steps) and
     `kthwarli-v1.safetensors` (step 1500);
   - `samples/` and `samples-sheet.jpg` (two rows, step 750 and step 1500; two columns, king and royal court);
   - `kthwarli-v1.yaml` (the exact settings) and `train.log`.
5. **Pick a checkpoint from the sheet, not the loss.** Choose the earliest step where the figures clearly look
   Warli and still follow their prompt. Later steps start copying the training images. Put the chosen
   `.safetensors` in `D:\kathavani-fyp\deliverables\lora\` (that folder is gitignored) and note the step in
   `docs/DECISIONS.md`.

**If cell 7 says `CUDA out of memory`:** check that its first line is `[run_kv] text encoder / transformer swap
installed` (the memory fix; re-import the latest notebook if it isn't). If it still fails while "Caching text embeddings",
set `LAYER_OFFLOAD = True` in cell 1; if it fails during the training steps, set `RESOLUTIONS = [512]`. Then Run All again.

Settings live in cell 1 (rank 32/16, 1500 steps, lr 1e-4, batch 1, no accumulation, `resolution: [640]`). In
ai-toolkit, `640` is a pixel budget per image (width × height ≤ 640²) and the aspect ratio is kept, so wide scenes
train at about 848×480 and 3:2 pairs at about 784×528. Out of memory or too slow → `RESOLUTIONS = [512]`.

**Time budget (T4, bf16, measured 2026-11-24 at 768 px: 17.5 s per image-step, 592 s per 768 px sample):**

| resolution | training (1500 steps) | samples (4 × 512 px) | setup | total |
|---|---|---|---|---|
| 768 | 7.3 h | 0.2 h | ~0.5 h | 8.0 h, too tight |
| **640** (chosen) | **5.1 h** | 0.2 h | ~0.5 h | **~5.8 h** |
| 512 | 3.2 h | 0.2 h | ~0.5 h | 4.0 h |

Smaller sizes are estimated by scaling the 768 timing by pixel count. Cell 7 prints an `[eta]` line every 10 minutes
from the real speed. A **time guard** stops training at 11 h of session so cell 8 still zips the checkpoints saved
so far (one every 250 steps).

**Hard stop in cell 7:** it kills the run and prints why if the loss becomes `nan` or a sample is black. There are
no baseline samples before step 1 (they cost ~10 min each); the NaN check catches the fp16-style failure at step 1.
The fix it suggests: in cell 1 set `QTYPE = "qint8"`; if that also fails, `QUANTIZE = False`. At the end, cell 7
prints `[timing] … s per step`; check it against the table before starting the real run.

## 6. Generate a project's images with the LoRA

Notebook: `notebooks\kathavani_images_kaggle.ipynb`. It runs the fast **distilled** klein 4B (4 steps) with your LoRA.
A LoRA trained on the base model works on it, and BFL and Hugging Face recommend that combination. Each round is
export → Kaggle → import, mirroring the app's order: **sheets first**, then the `_a` frames, singles, props and plates
(each `_a` uses its approved sheet as a reference image), then the `_b` frames (each uses its approved `_a`).

**Once: upload the LoRA as a dataset.** kaggle.com → Create → New Dataset → drag in the chosen `.safetensors` file
(from §5) → title `kathavani-lora` → Private → Create. A new LoRA later → *New Version* of the same dataset.

**Every round:**
1. **Studio → Cast & World → Export image jobs.** It lists every slot that is waiting for an image and whose
   reference is approved. Tick *include unapproved images* to also redo images you haven't approved yet; approved
   images are never exported. When the job is done, click **Download jobs zip**.
2. **Upload the jobs zip to Kaggle:** the first time, Create → New Dataset → drag in the zip → title
   `kathavani-image-jobs` → Private → Create. Next rounds: open that dataset → **New Version** → upload the new zip.
3. **Open the notebook on Kaggle** (Import Notebook the first time). Under *Input* it needs both datasets,
   `kathavani-lora` and `kathavani-image-jobs`. Use *GPU T4 x2* and Internet On, then **Run All**.
   - Cell 4 lists the slots, sizes and references.
   - Cell 6 shows one king **without | with** the LoRA. The right half must look Warli; if not, the LoRA did not load.
   - Cell 7 makes 2 candidates per slot (rough guess: tens of seconds per image on a T4).
   - Cell 8 shows a contact sheet and writes `results.zip`. Click the link or use Output → download.
4. **Studio → Cast & World → Import image results…** → choose `results.zip`. Every slot gets its candidates; the
   cut-out runs as for an upload. Then pick and **Approve** as usual. Each image's details show *Kaggle LoRA · seed …*.
   Approved slots are skipped, never replaced. The import also accepts a zip of images you made elsewhere, if each
   is named after its slot (`char__jackal__sheet.png`, `prop__banyan.png`, `loc__river__plate.png`).

Settings (cell 1): `LORA_PICK` picks a checkpoint when the dataset has several files; `LORA_SCALE` (0.8–1.2) sets
the LoRA strength; `CANDIDATES` sets the number per slot; `ONLY_SLOTS` redoes only some slots; `USE_REFS = False`
turns off the reference image. For the slower but sometimes sharper base model, set
`MODEL = "black-forest-labs/FLUX.2-klein-base-4B"`, `STEPS = 50`, `GUIDANCE = 4.0`.

If an image keeps coming out wrong, edit that character's or prop's description in Cast & World and export again.
The notebook prompt is `kthwarli, ` + that description, without the words "Warli", "stylized" and "white". Cloudflare
generation stays available for any slot.
