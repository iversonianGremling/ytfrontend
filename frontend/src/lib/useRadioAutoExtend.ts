import { useEffect, useRef } from 'react'
import { api } from './api'
import { useQueueStore } from '../stores/queue'
import { usePlayerStore } from '../stores/player'
import type { QueueItem } from '../types'

/** Start fetching more radio tracks when this many (or fewer) remain after the current one. */
const LOOKAHEAD = 2
/** Target number of tracks to fetch per extend. */
const BATCH = 12
/** Back-off after an empty/failed fetch so we don't hammer external APIs. */
const FAIL_BACKOFF_MS = 60_000

/** Strip a trailing " - Topic" channel suffix to recover the bare artist name. */
function cleanArtist(author?: string | null): string {
  if (!author) return ''
  return author.replace(/\s*-\s*topic\s*$/i, '').trim()
}

/** Best-effort (track, artist) for a queue item, preferring explicit metadata. */
function seedFromItem(item: QueueItem | undefined): { track: string; artist: string } {
  if (!item) return { track: '', artist: '' }
  const ps = usePlayerStore.getState()
  const sameAsNowPlaying = ps.videoId === item.videoId
  let artist = item.artist || (sameAsNowPlaying ? ps.artist : '') || cleanArtist(item.author)
  let track = item.track || (sameAsNowPlaying ? ps.track : '') || ''
  if (!track) {
    // Fall back to parsing "Artist - Track" out of the title.
    const title = item.title || ''
    const dash = title.split(/\s+[-–—]\s+/)
    if (dash.length >= 2) {
      if (!artist) artist = dash[0].trim()
      track = dash.slice(1).join(' - ').trim()
    } else {
      track = title.trim()
    }
  }
  return { track: track.trim(), artist: artist.trim() }
}

function radioTrackToQueueItem(t: {
  video_id: string; title: string; thumbnail?: string | null; duration?: number | null
  author?: string | null; track?: string; artist?: string
}): QueueItem {
  return {
    videoId: t.video_id,
    title: t.title || (t.artist && t.track ? `${t.artist} – ${t.track}` : t.track || t.title || ''),
    thumbnail: t.thumbnail || undefined,
    duration: t.duration || undefined,
    author: t.artist || cleanArtist(t.author) || t.author || undefined,
    artist: t.artist || undefined,
    track: t.track || undefined,
    fromRadio: true,
  }
}

/**
 * Endless per-track radio. When radio is active and the queue is running low,
 * fetch recommendations seeded by the *current* track and append them — which
 * gives the Player's existing next-track preloader something to play instantly.
 *
 * Mount once (in MusicApp). Seeding is strictly per current track.
 */
export function useRadioAutoExtend() {
  const radioActive = useQueueStore((s) => s.radioActive)
  const queueIndex = useQueueStore((s) => s.queueIndex)
  const queueLength = useQueueStore((s) => s.queue.length)

  const inFlightRef = useRef(false)
  const lastSeedRef = useRef<string>('')
  const failUntilRef = useRef<number>(0)

  useEffect(() => {
    if (!radioActive) {
      lastSeedRef.current = ''
      return
    }
    if (inFlightRef.current) return
    if (queueIndex < 0) return
    const remaining = queueLength - 1 - queueIndex
    if (remaining > LOOKAHEAD) return
    if (Date.now() < failUntilRef.current) return

    const state = useQueueStore.getState()
    const current = state.queue[state.queueIndex]
    const seed = seedFromItem(current)
    if (!seed.track && !seed.artist) return

    // Avoid re-fetching the same seed until the queue tail actually advances.
    const seedKey = `${seed.artist}|${seed.track}|${state.queue.length}`
    if (seedKey === lastSeedRef.current) return
    lastSeedRef.current = seedKey

    inFlightRef.current = true
    useQueueStore.getState().setRadioLoading(true)
    ;(async () => {
      try {
        const exclude = state.queue.map((q) => q.videoId).filter(Boolean)
        const tracks = await api.radio([{ track: seed.track, artist: seed.artist }], {
          limit: BATCH,
          exclude_video_ids: exclude,
        })
        const items = tracks
          .filter((t) => t.video_id && !exclude.includes(t.video_id))
          .map(radioTrackToQueueItem)
        if (items.length > 0) {
          useQueueStore.getState().appendToQueue(items)
        } else {
          failUntilRef.current = Date.now() + FAIL_BACKOFF_MS
        }
      } catch {
        failUntilRef.current = Date.now() + FAIL_BACKOFF_MS
      } finally {
        inFlightRef.current = false
        useQueueStore.getState().setRadioLoading(false)
      }
    })()
  }, [radioActive, queueIndex, queueLength])
}
