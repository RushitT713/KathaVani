# START HERE — Beginner step-by-step (Windows)

Follow in order. Tick each box. Don't skip the "Check" lines: they catch problems early, when they're cheap to fix.
Use **PowerShell** (Start → type "PowerShell") for all commands unless told otherwise.
After installing anything, **close and reopen** PowerShell and VS Code so they see the new PATH.

---

## Part 1 — Install the tools (≈30 min)

### 1.1 Git
- [ ] Check: `git --version`. If you get an error, install from git-scm.com (default options).

### 1.2 Node.js (v20 or newer)
- [ ] Check: `node -v` → should print v20.x or higher.
- [ ] If not: install the **LTS** version from nodejs.org.

### 1.3 Python 3.11
- [ ] Check: `py -3.11 --version` → `Python 3.11.x`.
- [ ] If not: install Python 3.11 from python.org. On the first installer screen, tick **"Add python.exe to PATH"**.
  (3.11 is safest for `rembg`/`onnxruntime`; newer versions can break them.)

### 1.4 MongoDB
You already have it installed.
- [ ] Check it's running: open **Services** (Start → "Services") → find **MongoDB Server** → Status = Running. If not, right-click → Start, and set Startup type = Automatic.
- [ ] Optional: install **MongoDB Compass** to look inside the database visually (connect to `mongodb://127.0.0.1:27017`).

### 1.5 FFmpeg (full build — important for Gujarati subtitles)
1. [ ] Go to **gyan.dev → FFmpeg builds** → download **ffmpeg-release-full.7z** (the *full* one, not essentials).
2. [ ] Extract it (7-Zip) and rename the folder to `C:\ffmpeg`, so `C:\ffmpeg\bin\ffmpeg.exe` exists.
3. [ ] Add it to PATH: Start → "Edit the system environment variables" → **Environment Variables** → under *User variables* select **Path** → Edit → New → `C:\ffmpeg\bin` → OK ×3.
4. [ ] Reopen PowerShell. Check: `ffmpeg -version`. The output must contain `--enable-libass` and `--enable-libharfbuzz`.

### 1.6 VS Code + Claude Code
You already have these.
- [ ] Open VS Code → **File → Open Folder** → `D:\kathavani-fyp`.
- [ ] Open the Claude Code panel (Claude icon in the sidebar/top bar) and make sure you're signed in.

---

## Part 2 — Get your free API keys (≈15 min)

> 🔒 **Golden rule:** API keys go **only** into `.env` files. Never paste a key into the Claude Code chat, a screenshot, a commit, or a PPT.
> For now, save them in a Notepad file **outside** the project, e.g. `Documents\kathavani-keys.txt`.

### 2.1 Gemini (text, OCR, voices)
- [ ] Go to **aistudio.google.com** → sign in → **Get API key** → Create API key → copy it.
  → saved as `GEMINI_API_KEY`

### 2.2 Cloudflare Workers AI (images)
- [ ] Sign up free at **dash.cloudflare.com** (no card needed for Workers AI free usage).
- [ ] **Account ID:** shown in the dashboard (Account Home / the Workers & Pages overview, usually in the right sidebar). Copy it → `CF_ACCOUNT_ID`.
- [ ] **API token:** profile icon → **My Profile → API Tokens → Create Token** → use the **Workers AI** template → Continue → Create → copy it (it's shown only once) → `CF_API_TOKEN`.

### 2.3 Sarvam (optional, skip for now)

---

## Part 3 — Prepare project assets (≈30 min)

Create these folders inside `D:\kathavani-fyp` (File Explorer → New folder):
```
assets\
  fonts\
  style\refs\
  audio\ambience\
  audio\sfx\
  audio\music\
  stories\
```

### 3.1 Fonts
- [ ] **fonts.google.com** → search "Noto Sans Gujarati" → **Get font → Download** → unzip → copy the `.ttf` files from the `static` folder into `assets\fonts\`.
- [ ] Do the same for **Noto Serif Gujarati**.

### 3.2 Style references
- [ ] Copy the 7 PNGs from `miscellaneous\Art Style\` into `assets\style\refs\`.

### 3.3 Sounds (free, royalty-free)
From **pixabay.com/sound-effects** (or YouTube Audio Library), download and **rename** to exactly these names:
- [ ] `audio\ambience\`: `river.mp3`, `birds-day.mp3`, `forest.mp3`, `night-crickets.mp3`, `rain.mp3`, `wind.mp3`, `village.mp3`
- [ ] `audio\sfx\`: `splash.mp3`, `whoosh.mp3`, `thud.mp3`, `cloth.mp3`, `snap.mp3`
- [ ] `audio\music\` (optional): 1–2 soft Indian folk / flute instrumentals
(Pick 20 s–2 min loops for ambience and 1–3 s clips for sfx. The file names are the "tags" the AI uses.)

### 3.4 The story
- [ ] Create `assets\stories\jackal-crocodile.gu.txt` (VS Code → New File → save as **UTF-8**, which is VS Code's default).
- [ ] First lines = source credit, then a blank line, then the Gujarati story:
```
Title: The Jackal and the Crocodile
Source: Susette M. Taylor, Folk-Lore vol. 7 (1896) — public domain
URL: https://en.wikisource.org/wiki/Folk-Lore/Volume_7/Indian_Folktales

<Gujarati story text here>
```
(You can paste the `source` text from `miscellaneous\first-review\jackal-and-crocodile\production.json`. Only the *story text* is reused, not the old script.)

---

## Part 4 — Save a checkpoint with Git (≈2 min)
In VS Code: **Terminal → New Terminal**, then:
```
git status
git add CLAUDE.md .env.example docs assets\fonts assets\style assets\stories
git commit -m "docs: PRD, build plan and assets"
```
- [ ] Check: `git log --oneline -1` shows your commit.

Why: Git is your **undo button**. If Claude Code ever makes a mess, you can go back to the last commit. Commit after every milestone.

---

## Part 5 — Claude Code basics (read once, 5 min)

| Thing | What it means |
|---|---|
| **CLAUDE.md** | Claude Code reads it automatically every session. It's the project's rulebook (already written). |
| **Plan mode** | Press **Shift+Tab** until it shows *plan mode*. Claude only proposes a plan and doesn't touch files. You read the plan, then approve. **Always start a milestone this way.** |
| **Permission prompts** | Claude asks before running commands or editing files. Read what it wants to do. "Allow once" is safest; "always allow" is fine for harmless things like `npm install`, `git status`, running tests. Never approve anything that deletes folders you didn't expect. |
| **Esc** | Stops Claude mid-action if it goes the wrong way. Then tell it what's wrong. |
| **/clear** | Starts a fresh conversation (keeps files). Do this **between milestones** so it doesn't get confused by old context. |
| **Asking questions** | You can always ask: *"Explain what you just did in simple words"*, *"Why this approach?"*, *"Show me how to test this myself."* That's how you learn. |
| **Your keys** | When Claude needs keys, it will create `server\.env.example`. **You** copy it to `server\.env` and paste the keys yourself in VS Code. |

---

## Part 6 — Run Milestone M0 (today)

1. [ ] Open the Claude Code panel in VS Code (folder `D:\kathavani-fyp` open).
2. [ ] Press **Shift+Tab** → plan mode.
3. [ ] Paste the **M0 prompt** from `docs\KICKOFF.md` (section C) → Enter.
4. [ ] **Read the plan.** Check that it:
   - creates `server\`, `worker\`, and root scripts;
   - does **not** touch `client\src\components\landing\`;
   - mentions checking the Cloudflare and Gemini docs.
   If something looks off, reply e.g. *"Don't add Redis; follow CLAUDE.md."*
5. [ ] Approve the plan → it starts building. Approve permission prompts as they come (read them).
6. [ ] **When it asks for keys:** open `server\.env.example` → Save As `server\.env` → paste `GEMINI_API_KEY`, `CF_ACCOUNT_ID`, `CF_API_TOKEN` from your Notepad → save → tell Claude *"keys are added in server/.env"*.
   - [ ] Check that `.env` is ignored: `git status` should **not** list `server/.env`. If it does, tell Claude to fix `.gitignore` before anything else.
7. [ ] When it says M0 is done, **verify yourself**:
   - `npm run dev` → three processes start without red errors.
   - Browser: `http://localhost:5173` → landing page still works.
   - Browser: `http://localhost:5173/api/health` → shows Mongo OK, keys present, worker alive.
   - Open the spike outputs (`storage\spikes\`): look at the jackal sheet/poses/plate, play the 3 voice files, look at the Gujarati subtitle test frame (are ક્ષ, જ્ઞ, શ્ર correct?).
8. [ ] Decide the images question with Claude: *"Based on the spike images, which do you recommend for sheets, poses and plates: 4B, 9B or manual? Write it in docs/DECISIONS.md."*
9. [ ] Commit: `git add -A` → `git commit -m "M0: foundations and spikes"`.
10. [ ] Type `/clear`.

**Bring the spike images back to this chat** if you want a second opinion on the art quality before M1.

---

## Part 7 — Every milestone after that (M1 → M6)
Same loop, one milestone per day (dates in `docs\TASKS.md`):
1. `/clear` → Shift+Tab (plan mode) → paste that milestone's prompt from `KICKOFF.md`.
2. Read the plan → approve → approve prompts carefully.
3. When done: run its **Accept** check from `TASKS.md` yourself, in the browser.
4. Ask Claude to tick the boxes in `TASKS.md`.
5. `git add -A` → `git commit -m "M<n>: ..."`.

---

## Part 8 — If something goes wrong
| Problem | Do this |
|---|---|
| Claude goes in circles fixing the same error 3+ times | Esc → *"Stop. Explain the root cause in simple words before changing more code."* |
| Something that worked is now broken | `git status` to see changed files. Ask Claude: *"Compare with the last commit and fix the regression."* Last resort: `git restore .` (throws away **all** uncommitted changes). |
| `429` / quota errors | Normal on free tiers. Wait, or use the manual upload path. Cloudflare resets at **5:30 AM IST**. |
| Gujarati text shows boxes or broken letters | The font isn't loaded or FFmpeg isn't the full build. Re-check Parts 1.5 and 3.1. |
| `rembg` / Python install errors | Make sure the venv uses Python **3.11**: `worker\.venv\Scripts\python --version`. |
| You don't understand what Claude did | Ask it. Seriously, that's the fastest way to learn. |

---

## Part 9 — When to come back to this chat
- Spike results (art quality, voice quality) need a judgement call.
- Claude Code proposes something that contradicts the PRD and you're unsure who's right.
- Scope or deadline changes and the plan needs re-cutting.
