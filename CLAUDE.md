# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Monorepo layout

```
ytfrontend/
├── backend/          # FastAPI + Python — serves the API and the built frontend
│   ├── main.py       # App entry-point, router registration, background workers
│   ├── routers/      # Route handlers (video, invidious, local, music, categories, auth, mpv, comments)
│   └── services/     # Business logic (database, yt-dlp, crawlers, workers, PPR engine, music metadata)
├── frontend/         # React 18 + TypeScript + Vite + Tailwind CSS
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── stores/   # Zustand stores
│   │   └── lib/      # api.ts, utilities
│   └── CLAUDE.md     # Detailed frontend-specific instructions — read this for frontend work
└── data/             # SQLite DB at data/ytfrontend.db (runtime, not committed)
```

> **Many `.bak-*` / `.bak.YYYYMMDD-*` files exist throughout** — manual snapshots, never edit or import them.

## Commands

### Frontend

```bash
cd frontend
npm run dev        # Vite dev server with hot reload
npm run build      # tsc -b && vite build → dist/
npm run preview    # Preview production build locally
```

The backend serves `frontend/dist/` as static files. After `npm run build` the new version is live immediately — no restart needed.

### Backend

```bash
cd backend
source .venv/bin/activate
uvicorn main:app --host 0.0.0.0 --port 8080   # production (matches LISTEN_PORT)
uvicorn main:app --reload                       # dev with auto-reload

# Tests (pytest)
cd backend
pytest tests/
```

Required env vars are in `backend/.env` (copy from `.env.example`): `INVIDIOUS_URL`, `LISTEN_HOST`, `LISTEN_PORT`, `LASTFM_KEY`, `DISCOGS_TOKEN`, `YTDLP_CACHE_TTL`.

## Backend architecture

**API router → prefix mapping** (all under `/api/…`):

| Router | Prefix | Purpose |
|---|---|---|
| `video.py` | `/api/video` | yt-dlp stream extraction, mux, storyboards, media-override |
| `invidious.py` | `/api` | Invidious proxy: search, video info, channel, feed, recs |
| `local.py` | `/api/local` | History, liked, playlists, subscriptions, ratings |
| `music.py` | `/api/music` | Music metadata, tags, library, artists, albums, Bandcamp |
| `categories.py` | `/api/local/v2` | Video categories (AI-assisted tagging, category-scoped recs) |
| `comments.py` | `/api/video` | Comment proxy |
| `auth.py` | `/api/auth` | Auth |
| `mpv.py` | `/api/mpv` | Cast to local mpv instance |

**Background workers** started in `main.py` lifespan:
- `crawler` — RSS subscription crawler; populates `recommendation_edges` for PPR
- `music_worker` — enriches music metadata (MusicBrainz / Spotify / Deezer / Last.fm)
- `artist_release_worker` — release radar for followed artists
- `takeout_import_worker` — processes Google Takeout import queue
- `subscription_stats_background_worker` — per-channel stats
- `category_recs_worker` (×N) — category-scoped PPR workers

**yt-dlp** runs as a persistent warm worker pool (`ytdlp_service.py` / `ytdlp_worker.py`). Each subprocess handles one extraction at a time; the pool is pre-warmed at startup to avoid cold-start latency.

**PPR feed** (`services/ppr_engine.py`): Personalized PageRank over `recommendation_edges`. Seed weights come from watch history (`WATCH_BASE=0.01`), playlist membership (`PLAYLIST_BASE=3.0`), explicit ratings (quadratic scale for 6–10), and feed recs with a rating signal (`FEED_REC_BASE=1.5`).

**Database** — SQLite at `data/ytfrontend.db` (WAL mode, foreign keys on). Main tables: `subscriptions`, `playlists`, `playlist_videos`, `history`, `ratings`, `music_library`, `music_tags`, `recommendation_edges`, `feed_recommendations`, `category_tags`.

**Thumbnail proxy** — `/vi/…` is proxied to the configured `INVIDIOUS_URL` so relative `/vi/` thumbnail URLs stored locally resolve correctly. All other unknown paths fall through to `frontend/dist/index.html` (SPA catch-all).

## Frontend architecture

See `frontend/CLAUDE.md` for full details. Key points:

- **Single `<Player>` instance** in `App.tsx`; its layout mode (`mini`, `bottomBar`, `embeddedWatchOverlay`, `showMusicShell`) is determined by route and store state, not by mounting/unmounting.
- **Watch overlay pattern**: navigating to `/watch?v=…` from within the app opens the player as a fixed overlay above a frozen background route (`backgroundLocation` state). A direct deep-link (`backgroundLocation === null`) instead renders the page as a full route.
- **`searchMode` store** (`stores/searchMode.ts`) switches the entire app between `'video'` and `'music'` contexts — controls which sidebar is shown (`CategorySidebar` vs `MusicSidebar`), search behavior, and mini-player docking logic.
- **Queue** (`stores/queue.ts`) drives navigation: advancing the queue index replaces the URL; a URL change while a queue is active clears the queue.
- **Music pages**: `/music` → `Music.tsx`, `/music/artist/:name` → `MusicArtist.tsx`, `/music/album/:key` → `MusicAlbum.tsx`, `/music/library` → `MusicLibrary.tsx`.
