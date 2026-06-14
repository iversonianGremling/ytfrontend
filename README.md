# ytfrontend

A self-hosted YouTube **and** Spotify in one app. It pulls everything from YouTube — discovery and
metadata through [Invidious](https://github.com/iv-org/invidious), streams through
[yt-dlp](https://github.com/yt-dlp/yt-dlp) — but gives video its own watch UI and audio a Spotify-style
music library (artists, albums, genres, vinyl now-playing). A FastAPI backend and a React frontend live
together in one repo. It runs; it's also still actively developed.

![Home feed](docs/screenshots/feed.png)
_The feed — a personalized grid seeded by your ratings and watch history._

![Music view](docs/screenshots/music.png)
_Music mode — the library organized by artist / album / genre, with per-track ratings._

![Watch page](docs/screenshots/watch.png)
_The watch page — player, recommendations, comments, and metadata._

## Run it

You need Python 3.11+, Node 20, `ffmpeg`, `yt-dlp`, and a reachable [Invidious](https://github.com/iv-org/invidious) instance.

```bash
# backend
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # set INVIDIOUS_URL, LISTEN_HOST/PORT, LASTFM_KEY, DISCOGS_TOKEN
uvicorn main:app --host 0.0.0.0 --port 8080

# frontend (separate terminal)
cd frontend
npm install
npm run dev                   # Vite on :5173, proxies /api → :8080
```

`npm run build` writes `frontend/dist/`, which the backend serves directly — after a build the new
version is live with no restart. The music app builds separately (`npm run dev:music` / `build:music`,
served under `/music/`).

| Variable | Description |
| --- | --- |
| `INVIDIOUS_URL` | URL of your Invidious instance |
| `LISTEN_HOST` / `LISTEN_PORT` | Backend bind address / port |
| `LASTFM_KEY`, `DISCOGS_TOKEN` | Music-metadata API keys |
| `YTDLP_CACHE_TTL` | Stream-URL cache TTL, seconds |

## What it does

- **Video** — yt-dlp stream extraction with an ffmpeg mux fallback and quality selection; a watch page
  with recommendations, comments, ratings, and editable metadata.
- **Music** — a full library view (artists/albums/genres/playlists) and a vinyl/cover-art shell for
  pure-audio tracks, with a Bandcamp fallback when a YouTube source isn't usable. Artist and album
  metadata is resolved against MusicBrainz / Spotify / Deezer / Last.fm.
- **Personalized feed** — Personalized PageRank over a recommendation graph built from your ratings and
  watch history, blended with semantic recommendations: local text embeddings (ollama) plus a Rocchio
  "taste vector" (liked − disliked). The PPR / cosine / serendipity mix is tunable, and editing the
  weights auto-rewarms the feed and music caches so the change shows without a reload.
- **Topic suppression** — one tap on dislike filters a video's tag (a game, a genre) out of both the
  video feed and music recommendations.
- **The rest** — RSS-based subscriptions with per-channel crawling, local watch history and likes
  (SQLite, importable from Google Takeout), persistent queue and named playlists, AI-assisted categories
  with per-category recommendation panels, and casting to a local mpv instance.

## Architecture

```
Browser
  └── React SPA (frontend/)
        │  HTTP
        ▼
  FastAPI backend (backend/)
        ├── /api/video  — yt-dlp stream extraction + proxy
        ├── /api/music  — MusicBrainz / Bandcamp / Spotify / Deezer
        ├── /api/local  — history, likes, playlists, ratings, categories
        └── /api/…      — search, comments, invidious proxy, mpv, auth
```

The backend runs several workers on startup — a subscription crawler that grows the recommendation
graph, a music-metadata enricher, an artist-release radar, and a Google Takeout import queue. When
yt-dlp and Invidious get IP-blocked, an in-tree `camoufox_proxy` service fetches through a stealth
browser as a fallback.

```
ytfrontend/
├── backend/          # FastAPI: main.py, routers/, services/ (ppr_engine, ytdlp, music_*, crawler …)
├── frontend/         # React 18 + TS + Vite + Tailwind: components/, pages/, stores/ (Zustand), lib/
├── camoufox_proxy/   # stealth-browser fallback fetcher
└── docs/screenshots/
```

## Notes for hacking on it

- Music tracks are detected via `isMusicTrack` (from `info.track` or `info.is_music_video`); the player
  switches to the vinyl shell (`showMusicShell`) for pure audio.
- PPR scores are computed incrementally as the graph grows from crawler runs.
- The big files are `frontend/src/components/Player.tsx`, `pages/Watch.tsx`, `pages/Feed.tsx`, and
  `pages/Music.tsx`; backend persistence is centralized in `backend/services/database.py`.
