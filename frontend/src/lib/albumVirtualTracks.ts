import type { MusicAlbumTrack } from '../types'

/** Match backend `routers/video.py` ordering for `_build_track_markers`. */
export function orderedAlbumTracks(tracks: MusicAlbumTrack[]): MusicAlbumTrack[] {
  return [...tracks].sort((a, b) => {
    const da = a.disc_number ?? 1
    const db = b.disc_number ?? 1
    if (da !== db) return da - db
    return (a.position ?? 0) - (b.position ?? 0)
  })
}

export interface VirtualTrackMarker {
  start: number
  duration: number
  title: string
}

/**
 * Map catalog track durations onto a single full-video runtime (same scaling rules as backend).
 * Returns null when scaling is unreliable — caller should fall back to per-track search.
 */
export function buildVirtualTrackMarkers(
  tracks: MusicAlbumTrack[],
  videoDurationSec: number | undefined | null,
): VirtualTrackMarker[] | null {
  if (!tracks.length || !videoDurationSec || videoDurationSec < 1) return null
  const ordered = orderedAlbumTracks(tracks)
  if (ordered.length < 2) return null
  const totalTrackDuration = ordered.reduce((s, t) => s + (t.duration ?? 0), 0)
  if (totalTrackDuration <= 0) return null
  const scale = videoDurationSec / totalTrackDuration
  if (scale < 0.5 || scale > 1.55) return null

  let cursor = 0
  const out: VirtualTrackMarker[] = []
  for (const t of ordered) {
    const raw = Math.floor(t.duration ?? 0)
    const scaled = Math.max(1, Math.round(raw * scale))
    out.push({ start: cursor, duration: scaled, title: t.title })
    cursor += scaled
  }
  return out
}

export function virtualStartForTrack(
  tracks: MusicAlbumTrack[],
  target: MusicAlbumTrack,
  videoDurationSec: number | undefined | null,
): number | null {
  const markers = buildVirtualTrackMarkers(tracks, videoDurationSec)
  if (!markers?.length) return null
  const ordered = orderedAlbumTracks(tracks)
  const idx = ordered.findIndex(
    (t) => (t.disc_number ?? 1) === (target.disc_number ?? 1)
      && (t.position ?? 0) === (target.position ?? 0)
      && t.title === target.title,
  )
  if (idx < 0 || idx >= markers.length) return null
  return markers[idx].start
}
