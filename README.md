# ytfrontend

A self-hosted alternative for both youtube and spotify. Uses [Invidious](https://github.com/iv-org/invidious) for discovery and metadata, [yt-dlp](https://github.com/yt-dlp/yt-dlp) for reliable stream extraction, and a FastAPI backend + React UI that live together in this repo. The project is still in development state.

---

## Screenshots

![Home feed](docs/screenshots/feed.png)
_Figure 1 — Feed/homepage_
![Watch page](docs/screenshots/watch.png)
_Figure 2 — Watch view_
![Music mode](docs/screenshots/music.png)
_Figure 3 — Music view_

---

## Features

- **Video playback** — yt-dlp stream extraction with ffmpeg mux fallback; quality selection
- **Music mode** — vinyl/cover-art shell for pure-audio tracks; Bandcamp integration
- **Personalized feed** — Personalized PageRank (PPR) over the recommendation graph, seeded by your ratings
- **Semantic recommendations** — content-based filtering with local text embeddings (ollama); a Rocchio "taste vector" (liked − disliked) blended alongside PPR / cosine / serendipity, each tunable on the pipeline canvas
- **Topic suppression** — one tap on the dislike button to filter out any of a video's tags (e.g. a game or genre) so that topic stops appearing in your video feed *and* music recommendations
- **Live recompute sync** — editing weights/filters auto-clears and re-warms the feed/music caches so the UI reflects pipeline changes without a manual reload
- **Subscriptions** — RSS-based subscription feed with per-channel crawling
- **Watch history & liked videos** — local SQLite; import from Google Takeout
- **Playlists & queue** — persistent queue, named playlists, "Watch Later" / "Listen Later"
- **Music metadata** — MusicBrainz / Spotify / Deezer artist & album resolution
- **Categories** — AI-assisted video categorization with category-scoped recommendation panels
- **MPV integration** — cast to a local mpv instance from the UI

---

## Architecture

```
Browser
  └── React SPA (frontend/)
        │  HTTP
        ▼
  FastAPI backend (backend/)
        ├── /api/video  — yt-dlp stream extraction + proxy
        ├── /api/feed   — PPR feed, subscription crawl
        ├── /api/music  — MusicBrainz / Bandcamp / Spotify
        ├── /api/local  — history, liked, playlists, ratings
        └── /api/…      — search, comments, categories, auth
```

---

## Monorepo layout

```
ytfrontend/
├── backend/          # FastAPI + Python services
│   ├── main.py
│   ├── routers/
│   └── services/
├── frontend/         # React 18 + TypeScript + Vite + Tailwind
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── stores/
│   │   └── lib/
│   └── package.json
└── docs/
    └── screenshots/
```

---

## Stack

| Layer    | Tech                                        |
| -------- | ------------------------------------------- |
| Backend  | Python 3 + FastAPI                          |
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS |
| State    | Zustand                                     |
| Routing  | React Router v6                             |
| Streams  | yt-dlp + ffmpeg                             |
| Metadata | Invidious API, MusicBrainz, Spotify, Deezer |
| Database | SQLite (via `aiosqlite`)                    |
| Music    | Bandcamp download, AcoustID recognition     |

---

## Setup

### Prerequisites

- Python 3.11+
- Node.js 20 LTS
- ffmpeg
- yt-dlp
- A running [Invidious](https://github.com/iv-org/invidious) instance

### Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Copy and fill in env vars
cp .env.example .env

uvicorn main:app --host 0.0.0.0 --port 8000
```

**Required env vars** (see `.env.example`):

| Variable          | Description                      |
| ----------------- | -------------------------------- |
| `INVIDIOUS_URL`   | URL of your Invidious instance   |
| `LISTEN_HOST`     | Backend bind address             |
| `LISTEN_PORT`     | Backend port                     |
| `LASTFM_KEY`      | Last.fm API key (music metadata) |
| `DISCOGS_TOKEN`   | Discogs token (music metadata)   |
| `YTDLP_CACHE_TTL` | Stream URL cache TTL in seconds  |

### Frontend

```bash
cd frontend
npm install
npm run dev       # dev server with hot reload
npm run build     # production build → dist/
```

The backend serves `frontend/dist/` as static files — after `npm run build` the new version is live immediately, no restart needed.

---

## Development notes

- The backend runs several background workers on startup: subscription crawler, music metadata worker, artist release radar, Google Takeout import queue
- PPR scores are computed incrementally as the recommendation graph grows from crawler runs
- Music tracks are detected via `isMusicTrack` (derived from `info.track` or `info.is_music_video`)
- The player switches to vinyl/cover-art mode (`showMusicShell`) for pure-audio content
