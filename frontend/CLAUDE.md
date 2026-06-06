# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# ytfrontend — Claude Code Project Instructions

## Stack
React 18 · TypeScript · Vite · Tailwind CSS · Zustand · React Router v6

## Build
```bash
npm run build    # tsc -b && vite build  →  dist/
npm run dev      # Vite dev server (hot reload)
```

## Codebase notes
- Many `.bak-*` files exist alongside source files (e.g. `Player.tsx.bak-20260406-mobile-controls`). These are manual snapshots — never edit or import them, treat them as non-existent.

## Key conventions

### CSS / Tailwind
- Dark theme via CSS custom properties: `bg-bg-2`, `bg-bg-3`, `text-text`, `text-text-2`, `border-border`, `bg-accent`, etc.
- Global `button` rule applies `border border-border bg-bg-3 hover:border-accent hover:text-white` to ALL buttons.
  Override explicitly when that's wrong (e.g. use `hover:text-text` or add full class overrides).
- Subscribe / follow buttons: **outlined** style — `border border-accent bg-transparent text-accent hover:bg-accent hover:text-white` (not solid fill).
- Cards use `grid auto-fill minmax(Xpx, 1fr)` for uniform column widths.

### Shared class constants
- `WATCH_ACTION_BUTTON_CLASS` — rounded-pill action buttons on the Watch page
- `actionButtonClass` — action buttons inside VideoCard
- `BTN` — compact pill buttons inside AlbumCard (MusicArtist.tsx)

### Player architecture
There is a **single `<Player>` instance** mounted in `App.tsx`, rendered in all states via `mini` / `bottomBar` / `embeddedWatchOverlay` props. Player layout modes:
- `mini=false` — full-size player (watch page or cinema view)
- `mini=true, bottomBar=false` — floating mini player (corner)
- `mini=true, bottomBar=true` — bottom-bar mini player (persistent dock)
- `showMusicShell` — switches to vinyl/cover-art layout for pure music (derived from metadata, not a prop)
- `compactControlLayout` — true on mobile viewports and touch-fullscreen; collapses controls

**Watch page → Player communication** uses two channels:
1. `usePlayerStore` — Watch writes `watchExternalLinks` and `watchTimestamps` to the store; Player reads and renders them in the overlay chrome.
2. `ytfront:seek` custom event — Watch dispatches `new CustomEvent('ytfront:seek', { detail: { videoId, time } })` to seek without a direct ref.

**`watchPageActionsHost`** — a `<div>` ref inside Player's overlay bottom-bar, registered in the store. Watch checks `Boolean(watchPageActionsHost)` (aliased as `useInPlayerWatchOverlays`) to decide whether to show external links/actions inline vs. inside the Player overlay.

**Playback modes** (internal to Player, set by `playModeRef`):
- `'proxy'` — direct Invidious stream URL in `<video>`
- `'mux'` — yt-dlp + ffmpeg server-side mux, streamed progressively
- `'bandcamp'` — Bandcamp audio URL
- `'local'` — locally cached file

**Seeking on mux streams**: `el.duration` is often `Infinity` while buffering. `doSeek()` computes `mediaSpan = max(el.duration, apiDuration - muxStart)` and falls back to `doStartMux(videoId, quality, time)` (restart from seek point) when the target is outside the buffered range.

### SeekBar / scrub preview
`SeekBarWithPreview` handles hover preview and drag-scrub. Key props:
- `variant: 'default' | 'musicDock' | 'transportChrome'` — `musicDock` disables hover preview entirely; `transportChrome` is the thin bar under music-video controls.
- `previewPosterUrl` — fallback static thumbnail shown during hover when storyboards haven't loaded. During active scrubbing, a skeleton or filmstrip is shown instead.
- `chapters` — optional `{time, label}[]` passed to render tick marks on the bar; chapter title shows in the hover tooltip.

**Storyboard system** (`src/lib/storyboard.ts`): fetched via `/video/:id/storyboards`, cached in `sbCache`. `pickPreviewSb` selects a mid-density tier (avoids extreme frame counts). Sprite frames addressed by `sbFrame(sb, frameIdx)` which handles multi-sheet URLs via `$M` template substitution.

### Watch page
- `isMusicTrack` — derived from `info.track || info.is_music_video`
- `renderDescriptionLine` — renders a description line with clickable timestamp buttons and hyperlinks.
- `parseDescriptionTimestamps` — extracts `{time, label}` pairs from lines starting with a timestamp token (e.g. `1:23 - Title`). Only written to the store when ≥ 2 entries exist.
- "Watch Later" / "Listen Later" buttons call `addToNamedPlaylist()`
- Old info is kept visible during video transitions (no `setInfo(null)` on change)

### Music pages
- Artist page: `MusicArtist.tsx` — discography grid, follow, release radar
- Album page: `MusicAlbum.tsx`
- Clicking an AlbumCard navigates to the album; play button routes: Bandcamp → external tab, playlist → /playlist/:id, video → /watch?v=
- "Bandcamp" button is only shown when Bandcamp is a *secondary* source, not when it's already the primary (badge already says "Bandcamp release")
