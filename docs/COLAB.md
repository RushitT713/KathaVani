# Making AI motion clips on Google Colab (free T4)

This guide turns the still key frames of a few shots (for now **s16** and **s27**) into short moving clips with the
free **Wan2.2-TI2V-5B** model on Google Colab, then puts them back into the Studio. You don't need to install
anything on your PC; everything runs in Google's cloud.

**You need:** a Google account, `deliverables/motion-jobs.zip` (key frames + prompts) and the notebook
`notebooks/kathavani_wan22_colab.ipynb`.
**Time:** about 15 min of setup, then about 20–35 min of waiting per clip.

> AI clips are optional. A shot without one keeps its normal (procedural) animation.

---

## 1. Open Colab and choose the T4 GPU
1. Go to <https://colab.research.google.com> and sign in.
2. **File → Upload notebook → Browse**, pick `notebooks/kathavani_wan22_colab.ipynb` from this repo.
3. **Runtime → Change runtime type → Hardware accelerator: T4 GPU → Save.**
   (If T4 is greyed out, Google's free GPUs are busy. Try again later.)

## 2. Run the cells in order
A cell runs when you click the ▶ button on its left (or press **Shift+Enter**). Wait for each cell to finish
(the ▶ stops spinning, a green ✓ appears) before you start the next one.

| Cell | What it does | How long |
|---|---|---|
| **1 · Check the GPU** | Shows the GPU. It must say **Tesla T4**. If it says "No GPU", repeat step 1.3. | seconds |
| **2 · Install** | Installs the software. Warnings in red about other packages are normal. | ~1 min |
| **3 · Download the model** | Downloads ~35 GB from Hugging Face. | 10–20 min |
| **4 · Upload motion-jobs.zip** | Click **Choose Files** and pick `deliverables/motion-jobs.zip`. It lists s16 and s27 with their prompts. | ~1 min |
| **5 · Generate** | Makes one clip per shot and shows a preview under the cell. The time for each clip is printed. | 20–35 min per clip |
| **6 · Zip and download** | Downloads `kathavani-clips.zip` to your PC. | seconds |
| **7 · Re-run one shot** | Only when a clip looks wrong (see section 4). | 20–35 min |

While cell 5 runs, **keep the browser tab open and come back to it now and then**. Colab disconnects sessions that
look idle, and a free session ends after a few hours. If it disconnects, everything in it is lost, so run cell 6 as
soon as you have clips you like.

## 3. Put the clips into the Studio
1. Unzip `kathavani-clips.zip`. It holds `s16.mp4`, `s27.mp4`, `log.csv` (times) and a `takes/` folder
   (every try, including the ones you replaced).
2. In the Studio, open the project → **Storyboard** → click shot **s16** to open its drawer.
3. Under **AI motion clip**, click **Upload motion clip…** and pick `s16.mp4`. The video plays in the drawer.
4. Do the same for **s27** with `s27.mp4`.
5. Render the video as usual. The clip replaces that shot's procedural animation; border, subtitles, voices and
   ambience are added on top. Each clip is about 4 s long. If the shot is longer, the clip plays at normal speed
   and then **holds its last frame** for the rest of the shot.

To go back to the procedural animation, click **Use procedural animation** in the shot drawer. The uploaded file is
kept, not deleted.

## 4. If a clip looks wrong
Typical problems: the camera moves, a figure melts or changes shape, extra things appear, or nothing moves.

- **Try another seed:** in cell 7 set `SHOT = "s16"` (or `"s27"`), change `NEW_SEED` to any other number (8, 9, 42…),
  leave `NEW_PROMPT = ""`, run cell 7, then run cell 6 again to download.
- **Change the wording:** put a new prompt in `NEW_PROMPT`. Keep the start ("Flat Warli folk painting on a red mud
  wall, white paint figures, completely static camera…") and the end ("Flat 2D, no shading, no 3D, no new objects, no
  text."); change only the middle sentence about what moves. Short, concrete actions work best. If a new prompt
  works, copy it into `scripts/spikes/s2i/prompts.json` so the Studio shows it next time.
- The seed, size and prompt of every try are in `log.csv`.

## 5. Troubleshooting
| Message | What to do |
|---|---|
| `No GPU` in cell 1 | Runtime → Change runtime type → T4 GPU → Save; run cell 1 again. |
| `out of GPU memory at 1280×704 … trying the next size` | Normal; the clip is made at 832×480 instead (a little softer). |
| `out of GPU memory even at 832×480` | **Runtime → Restart session**, then run cells 1, 2, 4 and 5 again (the download in cell 3 is kept until the session ends). |
| The session crashed while loading ("used all available RAM") | Same as above. With Colab Pro, choose **High-RAM** in Change runtime type. |
| `came out black/NaN (fp16 overflow)` | Run cell 7 with another seed. |
| Download in cell 3 stops | Run cell 3 again; it continues where it stopped. |
| `files.upload` / `files.download` does nothing | Allow pop-ups and third-party cookies for colab.research.google.com, or use Chrome. |
| The Studio says the key frame changed after the clip was uploaded | The shot was edited after you exported the zip: export a new zip and make the clip again. |

## How the notebook works (for reference)
- Model: `Wan-AI/Wan2.2-TI2V-5B-Diffusers` through Hugging Face Diffusers 0.43.0 (`WanImageToVideoPipeline`).
  The official Wan2.2 repo was not used: its `ti2v-5B` task only accepts 1280×704, always runs in bf16, and loads
  the 11 GB text encoder next to the 10 GB video model, which is more than the free Colab RAM.
- The low-memory settings of the official repo map to these steps:
  - **t5_cpu / offload_model:** the text encoder runs alone, then is freed before the video model loads.
  - **convert_model_dtype:** the video model is loaded in fp16.
  - The VAE stays float32 and decodes in tiles.
- Size 1280×704 (falls back to 832×480), 97 frames at 24 fps (= 4 s; the model needs 4n+1 frames), 50 steps,
  guidance 5.0, the seed from `jobs.json` (fixed, so a re-run with the same seed and prompt repeats the clip).
- The 1920×1080 key frame is scaled and centre-cropped to the model size. The Studio scales the clip back to cover
  16:9.
- The zip comes from the Studio's clean key frames (no border, no subtitles). `jobs.json` holds
  `{shotId, image, prompt, seed, seconds}` per shot.
