import type { MusicAlbumGroup } from '../types'

type AlbumLinkTarget = Pick<MusicAlbumGroup, 'album_key' | 'title' | 'artist'>

function normalizeAlbumToken(value?: string) {
  if (!value) return ''
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function formatMusicCompactCount(value?: number) {
  if (value == null || !Number.isFinite(value)) return ''
  return new Intl.NumberFormat().format(value)
}

export function formatMusicReleaseDate(value?: string) {
  if (!value) return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^\d{4}$/.test(trimmed)) return trimmed
  if (/^\d{4}-\d{2}$/.test(trimmed)) {
    const [year, month] = trimmed.split('-').map(Number)
    return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 1)))
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [year, month, day] = trimmed.split('-').map(Number)
    return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(year, month - 1, day)))
  }
  return trimmed
}

export function formatMusicDuration(seconds?: number | null) {
  if (!seconds || !Number.isFinite(seconds)) return ''
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  return `${minutes}:${String(secs).padStart(2, '0')}`
}

/** Prefer API total runtime; fall back to the primary full-album video length when that is the main target. */
export function effectiveAlbumRuntimeSeconds(
  group: Pick<MusicAlbumGroup, 'total_duration_seconds' | 'primary_video_duration'>,
): number | undefined {
  const t = group.total_duration_seconds
  if (t != null && t > 0) return t
  const v = group.primary_video_duration
  if (v != null && v > 0) return v
  return undefined
}

export function musicArtistPath(artistName: string) {
  return `/music/artist/${encodeURIComponent(artistName)}`
}

export function musicAlbumPath(album: AlbumLinkTarget) {
  const params = new URLSearchParams()
  if (album.title) params.set('title', album.title)
  if (album.artist) params.set('artist', album.artist)
  const query = params.toString()
  return `/music/album/${encodeURIComponent(album.album_key)}${query ? `?${query}` : ''}`
}

export function musicAlbumLookupPath(title?: string, artist?: string) {
  const normalizedTitle = normalizeAlbumToken(title)
  const normalizedArtist = normalizeAlbumToken(artist)
  const albumKey = normalizedArtist && normalizedTitle
    ? `${normalizedArtist}::${normalizedTitle}`
    : normalizedTitle || normalizedArtist

  if (!albumKey) return ''

  const params = new URLSearchParams()
  if (title) params.set('title', title)
  if (artist) params.set('artist', artist)
  const query = params.toString()
  return `/music/album/${encodeURIComponent(albumKey)}${query ? `?${query}` : ''}`
}
