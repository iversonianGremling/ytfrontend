import { usePlayerStore } from '../stores/player'
import { useSearchModeStore } from '../stores/searchMode'
import type { QueueItem } from '../types'

/** Strip a trailing " - Topic" channel suffix to recover the bare artist name. */
function cleanArtist(author?: string | null): string {
  if (!author) return ''
  return author.replace(/\s*-\s*topic\s*$/i, '').trim()
}

/**
 * Activate the player on a queue item, seeding now-playing text/art from the
 * queue metadata so the title updates instantly while the stream resolves.
 *
 * The music app has no queueIndex→player bridge (unlike the video app, which
 * advances via the /watch route), so manual Next/Prev and queue-row jumps must
 * activate the target track explicitly or playback won't follow the queue.
 */
export function activateQueueItem(item: QueueItem | null | undefined): void {
  if (!item?.videoId) return
  const isMusic = useSearchModeStore.getState().mode === 'music'
  usePlayerStore.getState().activatePlayer(item.videoId, {
    title: item.title || undefined,
    thumbnail: item.thumbnail || undefined,
    duration: item.duration || undefined,
    artist: item.artist || cleanArtist(item.author) || undefined,
    track: item.track || undefined,
    mediaKind: isMusic ? 'music' : 'video',
    // Keep curated music metadata over raw upload titles; let plain video info populate.
    preferClientNowPlaying: isMusic && Boolean(item.title || item.track || item.artist),
  })
}
