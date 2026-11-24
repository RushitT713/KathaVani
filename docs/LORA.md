# Warli style LoRA — beginner guide

A **LoRA** is a small add-on file (~50–150 MB `.safetensors`) that teaches an image model one look. We teach
FLUX.2 [klein] 4B our Warli look from Rushit's ChatGPT images; afterwards any prompt that starts with the trigger word
**`kthwarli`** comes out in that look. Training and batch generation run on a free Kaggle GPU, not on this laptop
(the RTX 3050's 4 GB is far too small).

Status: **Part 1 (dataset) is ready.** Parts 3–5 (training, generating, back into the app) arrive with the two
notebooks and the dashboard Export/Import buttons.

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
  flash-lite is not used because its captions were often wrong. Override with `--caption-models`;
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

## 5. Train, download, generate

*(Filled in with the training and generation notebooks.)*
