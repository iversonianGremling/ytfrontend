# YT Frontend — Project Plan

## Overview

A custom web frontend that uses **Invidious** (ct133, `192.168.1.173:3000`) for discovery/metadata and **yt-dlp** for reliable stream extraction. Runs on ct134 (`192.168.1.174`).

## Architecture

```
┌─────────────────────────────────────────────────┐
│  Browser                                        │
│  ┌───────────────────────────────────────────┐  │
│  │  SPA Frontend (Svelte or vanilla JS)      │  │
│  │  - Video.js player (quality, speed,       │  │
│  │    subtitles, audio track selection)       │  │
│  │  - Search, browse, recommendations UI     │  │
│  │  - Subscription & playlist management     │  │
│  │  - Playlist/queue playback (auto-next)    │  │
│  └────────────────┬──────────────────────────┘  │
└───────────────────┼─────────────────────────────┘
                    │ HTTP
┌───────────────────┼─────────────────────────────┐
│  ct134 — Backend  │  (Python + FastAPI)          │
│  ┌────────────────┴──────────────────────────┐  │
│  │  /api/search, /api/feed, /api/subs, ...   │  │
│  │       │                    │               │  │
│  │  Invidious API        yt-dlp (Python lib)  │  │
│  │  (192.168.1.173:3000)  (local binary)      │  │
│  └───────────────────────────────────────────┘  │
└─────────────────────────────────────────────────┘
```

## Stack

| Layer    | Technology         | Why                                                    |
|----------|--------------------|--------------------------------------------------------|
| Backend  | Python 3 + FastAPI | yt-dlp has native Python bindings; FastAPI is fast/lean |
| Frontend | Svelte (SPA)       | Lightweight, minimal boilerplate, fast                  |
| Player   | Video.js           | Subtitle/audio track/speed/quality selection built-in   |
| Streams  | yt-dlp             | More reliable than Invidious's own stream extraction    |
| Metadata | Invidious API      | Search, recommendations, subscriptions, playlists       |

## Phase 1 — Core Playback

### 1.1 Container Setup
- [x] Create ct134 (Debian 12, 2GB RAM, 2 cores)
- [ ] Install Python 3.11+, pip, Node.js 20 LTS
- [ ] Install yt-dlp (`pip install yt-dlp`)
- [ ] Install ffmpeg (needed by yt-dlp for muxing)

### 1.2 Backend — Stream Extraction API
- [ ] FastAPI project scaffold at `/opt/ytfrontend/backend/`
- [ ] `GET /api/video/{video_id}/info` — calls yt-dlp to get:
  - Available video formats (resolution, codec, bitrate)
  - Available audio tracks (language)
  - Available subtitles (language, auto-generated vs manual)
- [ ] `GET /api/video/{video_id}/stream?format_id=X` — proxies the video stream
  - Needed because video URLs are often IP-locked to the server
- [ ] `GET /api/video/{video_id}/subtitle?lang=X` — fetches subtitle file (WebVTT)
- [ ] Basic caching of yt-dlp info (URLs expire, so cache ~30 min)

### 1.3 Frontend — Video Player Page
- [ ] Project scaffold at `/opt/ytfrontend/frontend/`
- [ ] Video player page (`/watch?v=VIDEO_ID`)
- [ ] Video.js player with:
  - Quality selector (from available formats)
  - Audio track selector (language)
  - Subtitle selector (language, on/off)
  - Playback speed control (0.25x–3x)
- [ ] Video title, description, channel info display
- [ ] Recommendation sidebar (from Invidious API)

## Phase 2 — Discovery & Browse

### 2.1 Backend — Invidious Proxy Endpoints
- [ ] `GET /api/search?q=...&page=N` — proxies Invidious search
- [ ] `GET /api/trending` — trending videos
- [ ] `GET /api/channel/{id}` — channel page with videos
- [ ] `GET /api/video/{id}/recommendations` — related videos (from Invidious)
- [ ] `GET /api/playlist/{id}` — fetch playlist videos from Invidious (both YT playlists and Invidious user playlists)

### 2.2 Frontend — Browse Pages
- [ ] Home page with trending/popular
- [ ] Search page with results
- [ ] Channel page
- [ ] Recommendation links on video page (click → play)

## Phase 3 — Auth, Subscriptions & Playlists

### 3.1 Backend — Auth
- [ ] `POST /api/auth/login` — authenticates with Invidious, stores session token
- [ ] Session management (store Invidious auth token per user session)
- [ ] All authenticated Invidious API calls go through backend with stored token

### 3.2 Backend — Subscriptions & Playlists
- [ ] `GET /api/subscriptions` — list subscriptions (via Invidious)
- [ ] `POST /api/subscriptions/{channel_id}` — subscribe
- [ ] `DELETE /api/subscriptions/{channel_id}` — unsubscribe
- [ ] `GET /api/feed` — subscription feed
- [ ] `GET /api/playlists` — list playlists
- [ ] `POST /api/playlists` — create playlist
- [ ] `PUT /api/playlists/{id}` — update playlist (title, description)
- [ ] `DELETE /api/playlists/{id}` — delete playlist
- [ ] `POST /api/playlists/{id}/videos` — add video to playlist
- [ ] `DELETE /api/playlists/{id}/videos/{video_id}` — remove from playlist

### 3.3 Frontend — Subscription & Playlist UI
- [ ] Login page/modal
- [ ] Subscription feed page
- [ ] Subscribe/unsubscribe buttons on channel/video pages
- [ ] Playlist management page (create, edit, delete, reorder)
- [ ] "Add to playlist" button on videos

## Phase 4 — Playlist & Queue Playback

### 4.1 Backend — Playlist Playback Support
- [ ] `GET /api/playlist/{id}/videos` — returns full ordered list of videos in a playlist
  - Works for both YouTube playlists (via Invidious) and user playlists
  - Supports pagination for large playlists
- [ ] `GET /api/video/{video_id}/info` — pre-fetch next video info for gapless transition

### 4.2 Frontend — Queue & Playlist Player
- [ ] Play queue state management (client-side)
  - Current queue (ordered list of video IDs)
  - Current position in queue
  - Shuffle / repeat modes (off, repeat-all, repeat-one)
- [ ] "Play playlist" button — loads all playlist videos into queue
- [ ] Auto-advance to next video when current finishes
- [ ] Queue panel / drawer UI:
  - Shows upcoming videos
  - Drag-to-reorder
  - Remove from queue
  - Clear queue
- [ ] Playback controls:
  - Next / Previous buttons
  - Shuffle toggle
  - Repeat toggle (off → repeat-all → repeat-one)
- [ ] "Add to queue" button on any video/search result (appends to current queue)
- [ ] "Play next" option (inserts after current video in queue)
- [ ] URL support: `/playlist?list=PLAYLIST_ID` starts playlist playback
- [ ] Mini-player / persistent player bar at bottom (keeps playing across page navigation)

## Phase 5 — Polish

- [ ] Keyboard shortcuts (space=pause, f=fullscreen, j/k/l=seek, </>=speed, n/p=next/prev in queue)
- [ ] Remember playback position (resume where left off)
- [ ] Dark/light theme
- [ ] Mobile-responsive layout
- [ ] Nginx reverse proxy with SSL (integrate with NPM on ct113)
- [ ] Systemd services for backend

## Configuration

```
# /opt/ytfrontend/backend/.env
INVIDIOUS_URL=http://192.168.1.173:3000
LISTEN_HOST=0.0.0.0
LISTEN_PORT=8080
YTDLP_CACHE_TTL=1800
```

## Ports

| Service  | Port | Notes                           |
|----------|------|---------------------------------|
| Backend  | 8080 | FastAPI (serves API + static)   |
| Invidious| 3000 | On ct133 (192.168.1.173)        |

## File Structure

```
/opt/ytfrontend/
├── backend/
│   ├── main.py              # FastAPI app entry
│   ├── routers/
│   │   ├── video.py         # Stream extraction & proxy
│   │   ├── invidious.py     # Invidious API proxy
│   │   └── auth.py          # Auth & session management
│   ├── services/
│   │   ├── ytdlp_service.py # yt-dlp wrapper
│   │   └── invidious_client.py # Invidious API client
│   ├── .env
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── pages/
│   │   │   ├── Watch.svelte
│   │   │   ├── Search.svelte
│   │   │   ├── Home.svelte
│   │   │   ├── Channel.svelte
│   │   │   └── Playlists.svelte
│   │   ├── components/
│   │   │   ├── Player.svelte
│   │   │   ├── VideoCard.svelte
│   │   │   ├── QueuePanel.svelte
│   │   │   ├── MiniPlayer.svelte
│   │   │   └── Sidebar.svelte
│   │   ├── stores/
│   │   │   └── queue.js     # Queue/playlist playback state
│   │   └── App.svelte
│   └── package.json
└── PLAN.md                  # This file
```
