# Local production studio

Run MongoDB, then start the backend and its queue worker from `server`.

```powershell
./venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
./venv/Scripts/python.exe -m app.worker
```

Run each in a separate terminal. Alternatively, `./start-studio.ps1` starts the worker with the API and stops both when the API exits. `-MongoExe /absolute/path/to/mongod.exe` also starts local MongoDB using `server/.local/db` on its default port. Keep `MONGODB_URI` consistent with that server.

Start the frontend with `npm run dev` from `client`, then open `/dashboard`. FFmpeg and FFprobe must be on PATH. `FFMPEG_PATH` and `FFPROBE_PATH` accept explicit executable paths. Noto Serif Gujarati and its licence are included under `server/resources` for thumbnail titles.

The live verification session stores its two story runs in `kathavani_connected_demo`. To reopen those runs, set `MONGODB_DB_NAME=kathavani_connected_demo` for both the API and worker processes. The downloaded local MongoDB binary is cached beneath `server/.local/mongodb`; its test data directory is `server/.local/db`. These local runtime files are excluded from Git.

## Credentials and production

Copy missing setting names from `.env.example` into the existing `server/.env`. Set `GEMINI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`. Text, speech and image models are independently configurable through `SCREENPLAY_MODEL`, `TTS_MODEL`, and `CLOUDFLARE_IMAGE_MODEL`. Billing and quotas follow the configured provider project.

1. Save the title, corrected source and duration target in Story. Existing stories offer creation of a production draft and keep their existing media.
2. In Understand, analyse, choose a treatment, draft, critique, revise and approve. Edit the screenplay, including speakers and silent visible characters, before generating shots.
3. Generate and approve visible character sheets. Refine appearance descriptions or upload replacements when needed.
4. Generate location references, then shots. Edit the shot plan and motion settings as needed. Each shot supports up to two visible characters alongside style and location references.
5. Audition voices, save voice settings and generate line clips. Upload reusable audio with licence and attribution. Place sounds by shot, or explicitly omit unmatched cues.
6. Render and approve the current preview, then build the YouTube package. Export copies the approved cut without encoding it again. The ZIP includes MP4, timed Gujarati SRT, thumbnail, upload text and project manifest with asset settings and sound attribution. The SRT timings follow each generated line; chunk timings within a long line are proportional estimates.

Media versions and job state are persisted in MongoDB. Changing text, appearance, reference assets, voices or timing makes affected results outdated through their input fingerprints. Prior files stay available in version history. Provider errors appear on individual jobs. Waiting jobs retry within a bounded attempt count and can be resumed manually. Expired job leases are recovered by the worker after interruption.

The five references under `miscellaneous/Art Style` and the versioned prompt in `app/services/studio.py` define the artwork. Reference upload copies are reduced to provider dimensions. The original files are retained. The floral frame is composed separately from the moving artwork.

## Verification

```powershell
./venv/Scripts/python.exe -m pytest -q -o asyncio_default_fixture_loop_scope=function
```

Set `KATHAVANI_TEST_MONGODB` to a disposable local MongoDB connection to include the persistent queue tests. They use the dedicated `kathavani_queue_test` database. Provider calls in those tests are replaced with deterministic image fixtures, so regression checks consume no API quota. Live provider and browser checks are performed separately.
