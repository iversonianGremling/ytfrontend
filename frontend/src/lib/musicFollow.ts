import { api } from './api'

/** Album ratings at or above this value trigger following the album artist (when name is known). */
export const MUSIC_AUTO_FOLLOW_MIN_RATING = 8

/**
 * Best-effort follow after a high album rating. Safe to call on every rating save;
 * the API upserts and ignores duplicates.
 */
export function autoFollowArtistAfterAlbumRating(
  artistName: string | null | undefined,
  newRating: number | null,
  extras: {
    name?: string
    image?: string
    source?: string
    spotify_artist_id?: string
    deezer_artist_id?: string
    itunes_artist_id?: string
  } = {},
): void {
  if (newRating == null || newRating < MUSIC_AUTO_FOLLOW_MIN_RATING) return
  const name = (artistName || '').trim()
  if (!name) return
  void api
    .followMusicArtist(name, {
      name: extras.name || name,
      image: extras.image,
      source: extras.source,
      spotify_artist_id: extras.spotify_artist_id,
      deezer_artist_id: extras.deezer_artist_id,
      itunes_artist_id: extras.itunes_artist_id,
    })
    .catch(() => {})
}
