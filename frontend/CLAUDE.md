# ytfrontend — Claude Code Project Instructions

## Stack
React 18 · TypeScript · Vite · Tailwind CSS · Zustand · React Router v6

## Build
```bash
npm run build    # tsc -b && vite build  →  dist/
npm run dev      # Vite dev server (hot reload)
```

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

### Player
- `showMusicShell` — switches Player to vinyl/cover-art mode for pure music
- `mediaKind: 'video' | 'music'` in player store
- Call `setDuration(0)` AND `setDisplayTime(0)` at the top of `load()` to prevent bleed from previous video
- Volume menu opens on hover (250 ms close delay) via `soundHoverCloseRef`
- Mobile loading overlay: circular SVG ring with %; desktop: linear scan bar

### Watch page
- `isMusicTrack` — derived from `info.track || info.is_music_video`
- "Watch Later" / "Listen Later" buttons call `addToNamedPlaylist()`
- Old info is kept visible during video transitions (no `setInfo(null)` on change)

### Music pages
- Artist page: `MusicArtist.tsx` — discography grid, follow, release radar
- Album page: `MusicAlbum.tsx`
- Clicking an AlbumCard navigates to the album; play button routes: Bandcamp → external tab, playlist → /playlist/:id, video → /watch?v=
- "Bandcamp" button is only shown when Bandcamp is a *secondary* source, not when it's already the primary (badge already says "Bandcamp release")
