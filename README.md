# 🎬 Kathavani — કથાવાણી

**Old stories. New voices.**

> An end-to-end AI pipeline that transforms Gujarati stories into upload-ready animated videos.

---

## What It Does

Hand Kathavani a page from a worn old book, or a story of your own. It reads it, draws the cast, builds every frame, and gives each character a Gujarati voice of their own.

**Pipeline:** `Page → Story → Cast → Frames → Voices → Video`

The connected dashboard guides you from corrected story text through screenplay approval, character references, shots, directed Gujarati voices, sound mixing and a YouTube export package. Start its local worker alongside the API using the [studio setup instructions](server/STUDIO.md). The earlier [first-review film package](miscellaneous/first-review/README.md) remains available as a production reference.

## Architecture

| Layer | Technology |
|-------|-----------|
| **Frontend** | React (Vite) + Zustand |
| **Backend** | FastAPI (Python) |
| **Database** | MongoDB (Motor + Beanie) |
| **Task Queue** | Celery + Redis |
| **LLM** | Gemini 2.5 Flash/Pro |
| **Image Gen** | Stability AI + HuggingFace |
| **TTS** | Google Cloud TTS + ElevenLabs |
| **Video** | MoviePy + FFmpeg |

## Quick Start

### Prerequisites

- Node.js 18+
- Python 3.11+
- MongoDB (local or Atlas)
- Redis (for Celery, optional in dev)

### Frontend

```bash
cd client
npm install
npm run dev        # → http://localhost:5173
```

### Backend

```bash
cd server
python -m venv venv
venv\Scripts\activate         # Windows
# source venv/bin/activate    # macOS/Linux
pip install -r requirements.txt
cp .env.example .env          # Edit with your API keys
uvicorn app.main:app --reload # → http://localhost:8000
```

### API Docs

With the server running, visit: `http://localhost:8000/docs`

## Project Structure

```
kathavani-fyp/
├── client/                    # React Frontend
│   ├── public/                # Static assets (logo, images)
│   └── src/
│       ├── components/
│       │   ├── common/        # Sidebar, Drawer, RoughFilter
│       │   ├── landing/       # Landing page sections
│       │   └── dashboard/     # Pipeline dashboard
│       ├── services/          # API client
│       ├── store/             # Zustand state
│       └── styles/            # Design system CSS
│
├── server/                    # Python Backend
│   ├── app/
│   │   ├── api/routes/        # REST endpoints
│   │   ├── core/              # Config, database
│   │   ├── models/            # MongoDB document models
│   │   ├── pipeline/
│   │   │   ├── base.py        # Stage base class
│   │   │   ├── orchestrator.py
│   │   │   └── stages/        # 6 pipeline stages
│   │   │       ├── extract.py     # Stage 1: OCR
│   │   │       ├── understand.py  # Stage 2: LLM Analysis
│   │   │       ├── cast.py        # Stage 3: Character Gen
│   │   │       ├── frames.py      # Stage 4: Scene Gen
│   │   │       ├── voices.py      # Stage 5: TTS
│   │   │       └── video.py       # Stage 6: Video Assembly
│   │   ├── services/          # Shared service layer
│   │   └── utils/
│   ├── requirements.txt
│   └── .env.example
│
└── KathaVani - Website Design/  # Original design reference
```

## Team

- **Rushit** & **Kishan** — B.Tech Computer Engineering, Marwadi University, Rajkot

---

*Final Year Project · 2026*
