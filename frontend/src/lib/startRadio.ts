import { api } from './api'
import { unlockAutoplay } from '../components/Player'
import { usePlayerStore } from '../stores/player'
import { useQueueStore } from '../stores/queue'
import type { QueueItem } from '../types'

/** Strip a trailing " - Topic" channel suffix to recover the bare artist name. */
function cleanArtist(author?: string | null): string {
  if (!author) return ''
  return author.replace(/\s*-\s*topic\s*$/i, '').trim()
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Activate the player on the first track, play the queue, and turn on radio so
 *  `useRadioAutoExtend` keeps appending similar in-library tracks. */
function activateAndPlay(items: QueueItem[]): boolean {
  const first = items.find((t) => t.videoId)
  if (!first) return false
  unlockAutoplay()
  usePlayerStore.getState().activatePlayer(first.videoId, {
    title: first.title,
    thumbnail: first.thumbnail,
    mediaKind: 'music',
    artist: first.artist ?? cleanArtist(first.author) ?? undefined,
    track: first.track,
    duration: first.duration,
    preferClientNowPlaying: true,
  })
  const q = useQueueStore.getState()
  q.playQueue(items, 0)
  q.setRadioActive(true)
  return true
}

/** Endless radio seeded by an already-loaded collection (album, tag, genre). */
export function startRadioFromTracks(tracks: QueueItem[], opts: { shuffle?: boolean } = {}): boolean {
  const items = (opts.shuffle === false ? tracks : shuffle(tracks)).filter((t) => t.videoId)
  return activateAndPlay(items)
}

/** Endless radio seeded by an artist / track / video. Fetches an initial
 *  in-library batch from recommenderr, then auto-extend keeps it going. */
export async function startRadioFromSeed(
  seed: { artist?: string; track?: string; video_id?: string },
): Promise<boolean> {
  const tracks = await api.radio([seed], { limit: 30 })
  const items: QueueItem[] = tracks
    .filter((t) => t.video_id)
    .map((t) => ({
      videoId: t.video_id,
      title: t.title || (t.artist && t.track ? `${t.artist} – ${t.track}` : t.track || t.title || ''),
      thumbnail: t.thumbnail || undefined,
      duration: t.duration || undefined,
      author: t.artist || cleanArtist(t.author) || t.author || undefined,
      artist: t.artist || undefined,
      track: t.track || undefined,
      fromRadio: true,
    }))
  return activateAndPlay(items)
}
