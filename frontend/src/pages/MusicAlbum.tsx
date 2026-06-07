import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import AlbumStarRating from '../components/AlbumStarRating'
import MusicTagAssignModal from '../components/MusicTagAssignModal'
import { EmptyState } from '../components/PageChrome'
import { api } from '../lib/api'
import {
  formatMusicCompactCount,
  formatMusicDuration,
  musicAlbumPath,
  musicArtistPath,
} from '../lib/musicNavigation'
import { buildVirtualTrackMarkers, orderedAlbumTracks, virtualStartForTrack } from '../lib/albumVirtualTracks'
import { startRadioFromSeed } from '../lib/startRadio'
import { usePlayerStore } from '../stores/player'
import { useQueueStore } from '../stores/queue'
import type { FollowedArtist, InvidiousVideo, MusicAlbumDetailResponse, MusicAlbumGroup, MusicAlbumTrack, QueueItem, QueueSource } from '../types'

type AlbumPlayMode = 'songs' | 'fullAlbum' | 'bandcamp' | 'playlist'

/** Rating at or above this auto-follows the artist when not already following (best-effort). */
const AUTO_FOLLOW_THRESHOLD = 8

function sourceBadgeLabel(value?: string) {
  if (!value) return ''
  return value[0].toUpperCase() + value.slice(1)
}

/** Formats API ISO release dates (e.g. 1990-08-20T07:00:00Z) for display in Release radar. */
function formatReleaseRadarDate(iso?: string | null) {
  if (!iso?.trim()) return ''
  const d = new Date(iso.trim())
  if (Number.isNaN(d.getTime())) return iso.trim()
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}

function bandcampSearchUrl(query: string) {
  return `https://bandcamp.com/search?q=${encodeURIComponent(query)}`
}

async function searchFullAlbumYoutube(
  albumArtist: string,
  albumTitle: string,
  trackCount: number | undefined,
): Promise<InvidiousVideo[]> {
  if (!albumArtist && !albumTitle) return []
  const q = `${albumArtist} ${albumTitle} full album`.trim()
  const res = await api.search(q)
  const artistLower = albumArtist.toLowerCase()
  const titleWords = albumTitle.toLowerCase().split(/\s+/).filter((w) => w.length > 2)
  const tc = trackCount ?? 0
  const minDuration = tc > 0 ? tc * 2.5 * 60 : 0
  const filtered = (res.videos ?? []).filter((v) => {
    const vTitle = (v.title || '').toLowerCase()
    const hasFullAlbum = vTitle.includes('full album')
    const hasArtist = Boolean(artistLower) && vTitle.includes(artistLower)
    const hasTitleWords = titleWords.length > 0 && titleWords.filter((w) => vTitle.includes(w)).length >= Math.ceil(titleWords.length * 0.6)
    if (!hasFullAlbum && !(hasArtist && hasTitleWords)) return false
    if (minDuration > 0 && (v.lengthSeconds ?? 0) > 0 && v.lengthSeconds! < minDuration) return false
    return true
  })
  filtered.sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0))
  return filtered.slice(0, 5)
}

function BandcampIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M0 18.75 7.437 5.25H24l-7.438 13.5z" />
    </svg>
  )
}

function MoreAlbumCard({
  album,
  ratingBusy = false,
  onRate,
}: {
  album: MusicAlbumGroup
  ratingBusy?: boolean
  onRate: (album: MusicAlbumGroup, value: number) => void
}) {
  const navigate = useNavigate()
  const bandcampAlbumUrl = (album.bandcamp_url || '').trim()
  const bandcampPrimary = Boolean(album.primary_target_kind === 'bandcamp' && bandcampAlbumUrl)

  function handlePlay(e: React.MouseEvent) {
    e.stopPropagation()
    if (bandcampPrimary && bandcampAlbumUrl) {
      window.open(bandcampAlbumUrl, '_blank', 'noopener,noreferrer')
    } else {
      navigate(musicAlbumPath(album))
    }
  }

  const typeLabel = bandcampPrimary
    ? 'Bandcamp release'
    : album.primary_target_kind === 'video'
      ? 'Full album video'
      : album.primary_target_kind === 'playlist'
        ? 'YT stream'
        : 'Album'

  return (
    <article
      className="group flex w-full cursor-pointer flex-col overflow-hidden rounded-lg text-left transition-colors hover:bg-bg-2"
      onClick={() => navigate(musicAlbumPath(album))}
    >
      <div className="relative aspect-square overflow-hidden bg-bg-3">
        {album.cover_art ? (
          <img src={album.cover_art} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">♫</div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/72 via-black/12 to-transparent" />
        <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
          {typeLabel}
        </span>
        <button
          type="button"
          title="Play"
          className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full border-0 bg-black/70 text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100 hover:bg-black/90"
          onClick={handlePlay}
        >
          <span className="ml-0.5 text-[11px]">▶</span>
        </button>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <p className="line-clamp-2 text-[13px] font-semibold leading-[1.3] text-text">{album.title}</p>
        {album.version_label ? <p className="text-[11px] text-text-2">{album.version_label}</p> : null}
        <p className="text-[11px] text-text-2">
          {album.artist ? (
            <button
              type="button"
              className="border-0 bg-transparent p-0 text-left text-[11px] text-text-2 hover:text-text hover:underline"
              onClick={(e) => { e.stopPropagation(); navigate(musicArtistPath(album.artist!)) }}
            >
              {album.artist}
            </button>
          ) : 'Unknown artist'}
          {album.year ? <span className="before:mx-1.5 before:content-['·']">{album.year}</span> : null}
          {album.track_count ? <span className="before:mx-1.5 before:content-['·']">{album.track_count} tr</span> : null}
        </p>
        <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
          <AlbumStarRating
            rating={album.rating ?? null}
            loading={ratingBusy}
            onChange={(value) => onRate(album, value)}
          />
        </div>
      </div>
    </article>
  )
}

function AlbumScroller({
  albums,
  albumRatingBusy,
  onRate,
}: {
  albums: MusicAlbumGroup[]
  albumRatingBusy: Record<string, boolean>
  onRate: (album: MusicAlbumGroup, value: number) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  function checkScroll() {
    const el = scrollRef.current
    if (!el) return
    setCanLeft(el.scrollLeft > 4)
    setCanRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 4)
  }

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    checkScroll()
    el.addEventListener('scroll', checkScroll, { passive: true })
    const ro = new ResizeObserver(checkScroll)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', checkScroll)
      ro.disconnect()
    }
   
  }, [albums])

  function nudge(dir: 'left' | 'right') {
    scrollRef.current?.scrollBy({ left: dir === 'left' ? -420 : 420, behavior: 'smooth' })
  }

  return (
    <div className="relative">
      {canLeft && (
        <button
          type="button"
          className="absolute left-0 top-[45%] z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-bg-2/95 text-text shadow-lg backdrop-blur-sm transition hover:bg-bg-3"
          onClick={() => nudge('left')}
          aria-label="Scroll left"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15,18 9,12 15,6" />
          </svg>
        </button>
      )}
      <div
        ref={scrollRef}
        className="flex gap-3 overflow-x-auto pb-2 [&::-webkit-scrollbar]:h-[3px] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border/60 [&::-webkit-scrollbar-track]:bg-transparent"
        style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.15) transparent' }}
      >
        {albums.map((item) => (
          <div key={item.album_key} className="w-44 flex-shrink-0">
            <MoreAlbumCard
              album={item}
              ratingBusy={Boolean(albumRatingBusy[item.album_key])}
              onRate={onRate}
            />
          </div>
        ))}
      </div>
      {canRight && (
        <button
          type="button"
          className="absolute right-0 top-[45%] z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-bg-2/95 text-text shadow-lg backdrop-blur-sm transition hover:bg-bg-3"
          onClick={() => nudge('right')}
          aria-label="Scroll right"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9,18 15,12 9,6" />
          </svg>
        </button>
      )}
    </div>
  )
}

function albumSourceForRating(kind: MusicAlbumGroup['primary_target_kind']): string {
  if (kind === 'bandcamp') return 'bandcamp'
  if (kind === 'video') return 'youtube_video'
  if (kind === 'metadata') return 'metadata'
  return 'youtube_playlist'
}

export default function MusicAlbum() {
  const navigate = useNavigate()
  const { albumKey = '' } = useParams()
  const [searchParams] = useSearchParams()
  const [data, setData] = useState<MusicAlbumDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [trackLoadingIdx, setTrackLoadingIdx] = useState<number | null>(null)
  const [fullAlbumCandidates, setFullAlbumCandidates] = useState<InvidiousVideo[]>([])
  const [fullAlbumLoading, setFullAlbumLoading] = useState(false)
  const [albumPlayBusy, setAlbumPlayBusy] = useState(false)
  const [albumRadioBusy, setAlbumRadioBusy] = useState(false)
  const [playMode, setPlayMode] = useState<AlbumPlayMode>('songs')
  const [songsProgress, setSongsProgress] = useState<{ done: number; total: number } | null>(null)
  const activatePlayer = usePlayerStore((s) => s.activatePlayer)
  const setWatchTimestamps = usePlayerStore((s) => s.setWatchTimestamps)
  const playQueue = useQueueStore((s) => s.playQueue)

  const titleParam = (searchParams.get('title') || '').trim()
  const artistParam = (searchParams.get('artist') || '').trim()

  const [albumRatingBusy, setAlbumRatingBusy] = useState<Record<string, boolean>>({})
  const [followedArtist, setFollowedArtist] = useState<FollowedArtist | null>(null)
  const [followBusy, setFollowBusy] = useState(false)
  const [autoFollowToast, setAutoFollowToast] = useState<string | null>(null)
  const [tagAssignOpen, setTagAssignOpen] = useState(false)
  const [tagVideoId, setTagVideoId] = useState<string | null>(null)
  const [tagVideoMeta, setTagVideoMeta] = useState<{
    title?: string
    thumbnail?: string
    duration?: number
    author?: string
    authorId?: string
  } | null>(null)
  const [tagResolveBusy, setTagResolveBusy] = useState(false)
  const [tagResolveError, setTagResolveError] = useState<string | null>(null)
  const [openTrackMenu, setOpenTrackMenu] = useState<number | null>(null)
  const [recTab, setRecTab] = useState<'recommended' | 'more'>('recommended')
  const [recommendations, setRecommendations] = useState<MusicAlbumGroup[]>([])
  const [recsLoading, setRecsLoading] = useState(false)

  useEffect(() => {
    if (openTrackMenu === null) return
    function handleClose() { setOpenTrackMenu(null) }
    document.addEventListener('mousedown', handleClose)
    return () => document.removeEventListener('mousedown', handleClose)
  }, [openTrackMenu])

  useEffect(() => {
    const currentAlbum = data?.album
    const artistName = currentAlbum?.artist?.trim()
    if (!currentAlbum || !artistName) return
    const bandcampUrl = (currentAlbum.bandcamp_url || '').trim()
    let cancelled = false
    setRecsLoading(true)
    setRecommendations([])

    const bcPromise = bandcampUrl
      ? api.musicBandcampAlbumRecommendations(bandcampUrl).catch((): { albums: MusicAlbumGroup[] } => ({ albums: [] }))
      : Promise.resolve({ albums: [] as MusicAlbumGroup[] })

    Promise.all([api.musicArtistDetail(artistName), bcPromise])
      .then(async ([artistData, bcPack]) => {
        if (cancelled) return
        const relatedNames = artistData.related_artists.slice(0, 6).map((a) => a.name)
        const results = await Promise.allSettled(relatedNames.map((name) => api.musicSearch(name)))
        if (cancelled) return

        const seen = new Set<string>()
        seen.add(currentAlbum.album_key)
        const recs: MusicAlbumGroup[] = []

        for (const a of bcPack.albums) {
          if (seen.has(a.album_key)) continue
          seen.add(a.album_key)
          recs.push(a)
        }

        for (const r of results) {
          if (r.status !== 'fulfilled') continue
          for (const a of r.value.albums) {
            if (seen.has(a.album_key)) continue
            seen.add(a.album_key)
            recs.push(a)
          }
        }

        const sourcePriority = (a: MusicAlbumGroup) =>
          a.primary_target_kind === 'bandcamp' ? 3
          : a.primary_target_kind === 'metadata' ? 2
          : a.primary_target_kind === 'playlist' ? 1
          : 0

        recs.sort((a, b) => sourcePriority(b) - sourcePriority(a))
        setRecommendations(recs.slice(0, 24))
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setRecsLoading(false) })

    return () => { cancelled = true }
  }, [data?.album?.album_key, data?.album?.artist, data?.album?.bandcamp_url])

  useEffect(() => {
    let cancelled = false
    const key = albumKey.trim()
    if (!key) {
      setData(null)
      setError('Album key is missing.')
      setLoading(false)
      return
    }

    setLoading(true)
    setError('')

    api.musicAlbumDetail(key, { title: titleParam, artist: artistParam })
      .then((next) => {
        if (cancelled) return
        setData(next)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setData(null)
        setError(err instanceof Error ? err.message : 'Failed to load album page')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [albumKey, artistParam, titleParam])

  const album = data?.album
  const releaseLabel = album?.year
    ? String(album.year)
    : album?.release_date
      ? String(album.release_date).slice(0, 4)
      : ''
  const canOpenPlaylist = Boolean(album?.primary_playlist_id)
  const canOpenVideo = Boolean(album?.primary_video_id)
  const bandcampAlbumUrl = (album?.bandcamp_url || '').trim()
  const bandcampPrimary = Boolean(album?.primary_target_kind === 'bandcamp' && bandcampAlbumUrl)
  const videoPrimary = Boolean(album?.primary_target_kind === 'video' && canOpenVideo)

  const availableModes = useMemo((): AlbumPlayMode[] => {
    if (!album) return []
    const modes: AlbumPlayMode[] = []
    if ((data?.tracks?.length ?? 0) > 0) modes.push('songs')
    if (fullAlbumCandidates.length > 0 || fullAlbumLoading) modes.push('fullAlbum')
    if (bandcampAlbumUrl) modes.push('bandcamp')
    if (canOpenPlaylist) modes.push('playlist')
    return modes
  }, [album, data?.tracks, fullAlbumCandidates.length, fullAlbumLoading, bandcampAlbumUrl, canOpenPlaylist])

  useEffect(() => {
    if (!data) return
    if ((data.tracks?.length ?? 0) > 0) setPlayMode('songs')
    else if (data.album.bandcamp_url) setPlayMode('bandcamp')
    else if (data.album.primary_playlist_id) setPlayMode('playlist')
    else setPlayMode('fullAlbum')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.album?.album_key])

  useEffect(() => {
    if (availableModes.length > 0 && !availableModes.includes(playMode)) {
      setPlayMode(availableModes[0])
    }
  }, [availableModes, playMode])

  const latestReleaseTitle = followedArtist?.last_release_title || ''

  useEffect(() => {
    const name = album?.artist?.trim()
    if (!name) {
      setFollowedArtist(null)
      return
    }
    let cancelled = false
    api.musicArtistFollowState(name)
      .then((result) => {
        if (!cancelled) setFollowedArtist(result.artist)
      })
      .catch(() => {
        if (!cancelled) setFollowedArtist(null)
      })
    return () => {
      cancelled = true
    }
  }, [album?.artist])

  async function handleFollowToggle() {
    const name = album?.artist?.trim()
    if (!name || followBusy) return
    setFollowBusy(true)
    try {
      if (followedArtist) {
        await api.unfollowMusicArtist(name)
        setFollowedArtist(null)
      } else {
        const result = await api.followMusicArtist(name, {
          name,
          source: bandcampPrimary ? 'bandcamp' : undefined,
        })
        setFollowedArtist(result.artist)
      }
    } finally {
      setFollowBusy(false)
    }
  }

  async function handleAlbumRating(group: MusicAlbumGroup, value: number) {
    if (albumRatingBusy[group.album_key]) return
    setAlbumRatingBusy((current) => ({ ...current, [group.album_key]: true }))
    try {
      if (group.rating === value) {
        await api.removeAlbumRating(group.album_key)
      } else {
        await api.setAlbumRating(group.album_key, {
          rating: value,
          album_title: group.title,
          album_artist: group.artist,
          cover_art: group.cover_art,
          source: albumSourceForRating(group.primary_target_kind),
          playlist_id: group.primary_playlist_id,
          playlist_title: group.primary_playlist_title,
        })
      }

      const newRating = group.rating === value ? null : value
      setData((current) => {
        if (!current) return current
        const nextPrimary =
          current.album.album_key === group.album_key
            ? { ...current.album, rating: newRating }
            : current.album
        const nextMore = current.more_from_artist.map((item) => (
          item.album_key === group.album_key ? { ...item, rating: newRating } : item
        ))
        return { ...current, album: nextPrimary, more_from_artist: nextMore }
      })

      if (
        newRating != null
        && newRating >= AUTO_FOLLOW_THRESHOLD
        && !followedArtist
        && group.artist?.trim()
        && album?.artist?.trim()
        && group.artist.trim() === album.artist.trim()
      ) {
        const n = album.artist.trim()
        try {
          const result = await api.followMusicArtist(n, {
            name: n,
            source: group.primary_target_kind === 'bandcamp' ? 'bandcamp' : undefined,
          })
          setFollowedArtist(result.artist)
          setAutoFollowToast(`Auto-followed ${n}`)
          window.setTimeout(() => setAutoFollowToast(null), 3000)
        } catch {
          // best-effort
        }
      }
    } catch (err) {
      console.error('Album rating error:', err)
    } finally {
      setAlbumRatingBusy((current) => {
        const next = { ...current }
        delete next[group.album_key]
        return next
      })
    }
  }

  async function handleOpenTagModal() {
    if (!album) return
    setTagResolveError(null)
    setTagResolveBusy(true)
    try {
      let vid = (album.primary_video_id || '').trim()
      let resolvedMeta: typeof tagVideoMeta = {
        title: album.title,
        thumbnail: album.cover_art,
        author: album.artist || undefined,
      }
      if (!vid && album.primary_playlist_id) {
        const pl = await api.playlist(album.primary_playlist_id, 1)
        const firstVideo = pl.videos[0]
        vid = (firstVideo?.videoId || '').trim()
        if (firstVideo) {
          resolvedMeta = {
            title: firstVideo.title || album.title,
            thumbnail: firstVideo.videoThumbnails?.[0]?.url || album.cover_art,
            duration: firstVideo.lengthSeconds,
            author: firstVideo.author || album.artist || undefined,
            authorId: firstVideo.authorId || undefined,
          }
        }
      }
      if (!vid) {
        setTagResolveError('Add a YouTube stream or full-album video to this release before tagging (Bandcamp-only pages have no video id).')
        return
      }
      setTagVideoId(vid)
      setTagVideoMeta(resolvedMeta)
      setTagAssignOpen(true)
    } catch {
      setTagResolveError('Could not resolve a YouTube video for tagging. Try again from a playlist or watch link.')
    } finally {
      setTagResolveBusy(false)
    }
  }

  // Always search for full-album YouTube video as an available play mode.
  useEffect(() => {
    if (!album) return
    let cancelled = false
    const albumArtist = album.artist || ''
    const albumTitle = album.title || ''
    if (!albumArtist && !albumTitle) return

    setFullAlbumLoading(true)
    setFullAlbumCandidates([])

    searchFullAlbumYoutube(albumArtist, albumTitle, album.track_count ?? undefined)
      .then((filtered) => {
        if (cancelled) return
        setFullAlbumCandidates(filtered)
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setFullAlbumLoading(false) })

    return () => { cancelled = true }
  }, [album?.album_key])

  async function handlePlayAll() {
    if (!album || albumPlayBusy) return
    switch (playMode) {
      case 'songs': await handlePlayAllSongs(); break
      case 'fullAlbum': await handlePlayFullAlbumVideo(); break
      case 'bandcamp': handlePlayBandcamp(); break
      case 'playlist': handlePlayPlaylist(); break
    }
  }

  function handlePlayBandcamp() {
    if (!album) return
    if (bandcampAlbumUrl) {
      window.open(bandcampAlbumUrl, '_blank', 'noopener,noreferrer')
    } else if (album.artist) {
      window.open(bandcampSearchUrl(album.artist), '_blank', 'noopener,noreferrer')
    }
  }

  async function handleStartRadio() {
    if (!album || albumRadioBusy) return
    setAlbumRadioBusy(true)
    try {
      await startRadioFromSeed({
        artist: album.artist || undefined,
        track: data?.tracks?.[0]?.title || undefined,
      })
    } finally {
      setAlbumRadioBusy(false)
    }
  }

  async function playPlaylistById(playlistId: string, label?: string) {
    setAlbumPlayBusy(true)
    try {
      const { videos } = await api.playlist(playlistId)
      const items: QueueItem[] = (videos || [])
        .filter((v) => v.videoId)
        .map((v) => ({
          videoId: v.videoId,
          title: v.title,
          thumbnail: v.videoThumbnails?.[0]?.url || album?.cover_art || undefined,
          duration: v.lengthSeconds ?? undefined,
          author: v.author || album?.artist || undefined,
        }))
      if (items.length === 0) return
      const source: QueueSource = {
        kind: 'playlist',
        playlistId,
        title: label || album?.title || 'Playlist',
        thumbnail: album?.cover_art || undefined,
        author: album?.artist || undefined,
        totalItems: items.length,
      }
      playQueue(items, 0, source)
      const first = items[0]
      activatePlayer(first.videoId, {
        title: first.title,
        artist: first.author || album?.artist || '',
        album: album?.title,
        thumbnail: first.thumbnail || album?.cover_art,
        mediaKind: 'music',
        preferClientNowPlaying: true,
      })
    } finally {
      setAlbumPlayBusy(false)
    }
  }

  function handlePlayPlaylist() {
    if (!album?.primary_playlist_id) return
    void playPlaylistById(album.primary_playlist_id)
  }

  async function handlePlayAllSongs() {
    if (!data?.tracks?.length || !album) return
    const tracks = orderedAlbumTracks(data.tracks)
    setAlbumPlayBusy(true)
    setSongsProgress({ done: 0, total: tracks.length })
    try {
      const resolved = await Promise.allSettled(
        tracks.map(async (track): Promise<QueueItem | null> => {
          const trackArtist = track.artist || album.artist || ''
          const q = `${track.title} ${trackArtist}`.trim()
          const results = await api.musicSearch(q)
          let videoId = results.tracks[0]?.matched_video_id || results.videos[0]?.videoId
          let thumbnail = results.tracks[0]?.cover_art || results.videos[0]?.videoThumbnails?.[0]?.url || album.cover_art || ''
          if (!videoId && trackArtist) {
            try {
              const topicRes = await api.search(`${trackArtist} - Topic ${track.title}`)
              videoId = topicRes.videos[0]?.videoId
              thumbnail = topicRes.videos[0]?.videoThumbnails?.[0]?.url || album.cover_art || ''
            } catch { /* ignore */ }
          }
          setSongsProgress((p) => p ? { ...p, done: p.done + 1 } : p)
          if (!videoId) return null
          return {
            videoId,
            title: track.title,
            thumbnail: thumbnail || undefined,
            duration: track.duration ?? undefined,
            author: trackArtist || undefined,
          }
        }),
      )

      const items: QueueItem[] = resolved
        .filter((r): r is PromiseFulfilledResult<QueueItem | null> => r.status === 'fulfilled')
        .map((r) => r.value)
        .filter((item): item is QueueItem => item !== null)

      if (items.length === 0) {
        if (bandcampAlbumUrl) handlePlayBandcamp()
        else if (canOpenPlaylist) handlePlayPlaylist()
        return
      }

      const source: QueueSource = {
        kind: 'album',
        playlistId: album.album_key,
        title: album.title,
        thumbnail: album.cover_art || undefined,
        author: album.artist || undefined,
        totalItems: items.length,
      }
      playQueue(items, 0, source)
      const first = items[0]
      activatePlayer(first.videoId, {
        title: first.title,
        track: first.title,
        artist: first.author || album.artist || '',
        album: album.title,
        thumbnail: first.thumbnail || album.cover_art,
        mediaKind: 'music',
        preferClientNowPlaying: true,
      })
    } finally {
      setSongsProgress(null)
      setAlbumPlayBusy(false)
    }
  }

  async function handlePlayFullAlbumVideo(video?: InvidiousVideo) {
    if (!album) return
    let target = video
    if (!target) {
      let candidates = fullAlbumCandidates
      if (candidates.length === 0) {
        setAlbumPlayBusy(true)
        try {
          candidates = await searchFullAlbumYoutube(album.artist || '', album.title || '', album.track_count ?? undefined)
          setFullAlbumCandidates(candidates)
        } catch {
          candidates = []
        } finally {
          setAlbumPlayBusy(false)
        }
      }
      if (candidates.length === 0) return
      target = candidates[0]
    }

    activatePlayer(target.videoId, {
      title: album.title,
      artist: album.artist || '',
      album: album.title,
      thumbnail: album.cover_art || target.videoThumbnails?.[0]?.url,
      mediaKind: 'music',
      preferClientNowPlaying: true,
    })

    if (data?.tracks?.length && target.lengthSeconds) {
      const markers = buildVirtualTrackMarkers(data.tracks, target.lengthSeconds)
      if (markers?.length) {
        setWatchTimestamps(markers.map((m) => ({ time: m.start, label: m.title })))
      }
    }
  }

  async function handlePlayTrack(track: MusicAlbumTrack, idx: number) {
    if (!album || trackLoadingIdx !== null) return
    setTrackLoadingIdx(idx)
    try {
      const trackArtist = track.artist || album.artist || ''

      // Full-album YouTube primary: one video; seek using catalog track durations (same idea as player markers).
      if (
        videoPrimary
        && album.primary_video_id
        && data?.tracks?.length
        && album.primary_video_duration
      ) {
        const start = virtualStartForTrack(data.tracks, track, album.primary_video_duration)
        if (start != null) {
          activatePlayer(album.primary_video_id, {
            title: track.title,
            track: track.title,
            artist: trackArtist,
            album: album.title,
            thumbnail: album.cover_art,
            mediaKind: 'music',
            position: Math.floor(start),
            preferClientNowPlaying: true,
          })
          return
        }
      }

      const q = `${track.title} ${trackArtist}`.trim()
      const results = await api.musicSearch(q)
      let videoId = results.tracks[0]?.matched_video_id || results.videos[0]?.videoId
      let thumbnail = results.tracks[0]?.cover_art || results.videos[0]?.videoThumbnails?.[0]?.url || album.cover_art

      // Fallback: try "(Artist) - Topic" channel search
      if (!videoId && trackArtist) {
        try {
          const topicQ = `${trackArtist} - Topic ${track.title}`
          const topicRes = await api.search(topicQ)
          videoId = topicRes.videos[0]?.videoId
          thumbnail = topicRes.videos[0]?.videoThumbnails?.[0]?.url || album.cover_art
        } catch {
          console.warn('[MusicAlbum] Topic channel fallback failed for', track.title)
        }
      }

      if (videoId) {
        activatePlayer(videoId, {
          title: track.title,
          track: track.title,
          artist: trackArtist,
          album: album.title,
          thumbnail,
          mediaKind: 'music',
          preferClientNowPlaying: true,
        })
      } else {
        console.warn('[MusicAlbum] No match found for track:', track.title)
      }
    } catch (e) {
      console.error('Track search error:', e)
    } finally {
      setTrackLoadingIdx(null)
    }
  }

  return (
    <div className="page-container">

      {loading && !data ? <div className="spinner">Loading album…</div> : null}
      {error ? <div className="error-box">{error}</div> : null}

      {!loading && !album ? (
        <EmptyState
          title="Album not available"
          description="Try opening it again from the music search results."
          className="mt-6 min-h-[30vh]"
        />
      ) : null}

      {album ? (
        <>
          {autoFollowToast ? (
            <div className="fixed bottom-6 left-1/2 z-[999] -translate-x-1/2 rounded-full border border-emerald-400/30 bg-bg-2/92 px-4 py-2 text-[13px] font-medium text-emerald-300 shadow-lg backdrop-blur-sm">
              {autoFollowToast}
            </div>
          ) : null}
          <section className="relative -mx-3 -mt-3 overflow-hidden bg-[linear-gradient(180deg,rgba(73,49,23,0.95),rgba(17,21,32,0.98)_58%,rgba(9,12,20,1))] sm:-mx-4 sm:-mt-4 lg:-mx-5 lg:-mt-5">
            <div className="absolute inset-x-0 top-0 h-40 bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.18),transparent_44%)]" />
            <div className="relative flex flex-col gap-4 p-5 md:p-7">
              <div className="flex items-center">
                <button
                  type="button"
                  className="border-0 bg-transparent p-1 text-white/45 transition-colors hover:text-white"
                  onClick={() => navigate(-1)}
                  aria-label="Go back"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="15,18 9,12 15,6" />
                  </svg>
                </button>
              </div>
              <div className="flex flex-col gap-5 md:flex-row md:items-end md:gap-6">
              <div className="relative h-44 w-44 flex-shrink-0 overflow-hidden bg-black/20 md:h-56 md:w-56">
                {album.cover_art ? (
                  <img src={album.cover_art} alt={album.title} className="h-full w-full object-cover" loading="lazy" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-5xl text-white/70">♫</div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-white/72">Album</p>
                <h1 className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-5xl">{album.title}</h1>
                {album.artist ? (
                  <button
                    type="button"
                    className="mt-2 border-0 bg-transparent p-0 text-[15px] text-white/80 hover:text-white hover:underline"
                    onClick={() => navigate(musicArtistPath(album.artist!))}
                  >
                    {album.artist}
                  </button>
                ) : (
                  <p className="mt-2 text-[15px] text-white/80">Unknown artist</p>
                )}
                <p className="mt-2 text-[13px] text-white/60">
                  {[
                    releaseLabel,
                    album.track_count ? `${album.track_count} tracks` : null,
                    album.source ? sourceBadgeLabel(album.source) : null,
                    album.confidence != null ? `${Math.round(album.confidence * 100)}% match` : null,
                  ].filter(Boolean).join(' · ')}
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full bg-accent text-on-accent shadow-lg transition-all duration-200 hover:scale-[1.06] hover:bg-accent-hover hover:text-on-accent hover:brightness-100 active:scale-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100"
                    onClick={() => { void handlePlayAll() }}
                    disabled={albumPlayBusy || (playMode === 'fullAlbum' && fullAlbumLoading && fullAlbumCandidates.length === 0)}
                    title={
                      playMode === 'songs' ? 'Play album — individual tracks'
                      : playMode === 'fullAlbum' ? 'Play full album video with chapter markers'
                      : playMode === 'bandcamp' ? 'Open on Bandcamp'
                      : 'Play via YouTube playlist'
                    }
                  >
                    <svg viewBox="0 0 24 24" className="ml-0.5 h-6 w-6" fill="currentColor"><polygon points="5,3 19,12 5,21" /></svg>
                  </button>
                  <button
                    type="button"
                    className="flex h-9 items-center gap-2 border-0 bg-transparent px-1 text-[13px] font-semibold text-white/75 transition-colors hover:text-white disabled:opacity-50"
                    onClick={() => { void handleStartRadio() }}
                    disabled={albumRadioBusy}
                    title="Start an endless radio from this album"
                  >
                    <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M7.76 16.24a6 6 0 0 1 0-8.48M16.24 7.76a6 6 0 0 1 0 8.48M4.93 19.07a10 10 0 0 1 0-14.14M19.07 4.93a10 10 0 0 1 0 14.14" />
                      <circle cx="12" cy="12" r="2" />
                    </svg>
                    {albumRadioBusy ? 'Starting' : 'Radio'}
                  </button>
                  {bandcampAlbumUrl ? (
                    <a
                      href={bandcampAlbumUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open on Bandcamp"
                      className="flex h-9 w-9 items-center justify-center border-0 bg-transparent text-white/55 transition-colors hover:text-white"
                    >
                      <BandcampIcon />
                    </a>
                  ) : album.artist ? (
                    <a
                      href={bandcampSearchUrl(album.artist)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Search on Bandcamp"
                      className="flex h-9 w-9 items-center justify-center border-0 bg-transparent text-white/55 transition-colors hover:text-white"
                    >
                      <BandcampIcon />
                    </a>
                  ) : null}
                  {album.artist ? (
                    <button
                      type="button"
                      className={`flex h-9 w-9 items-center justify-center border-0 bg-transparent transition-colors ${
                        followedArtist
                          ? 'text-white hover:text-white'
                          : 'text-white/55 hover:text-white'
                      }`}
                      onClick={() => { void handleFollowToggle() }}
                      disabled={followBusy}
                      title={followBusy ? '…' : followedArtist ? `Following ${album.artist}` : `Follow ${album.artist}`}
                    >
                      {followBusy ? (
                        <span className="text-[11px]">…</span>
                      ) : followedArtist ? (
                        <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="currentColor" aria-hidden="true">
                          <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="12" cy="8" r="4" />
                          <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
                        </svg>
                      )}
                    </button>
                  ) : null}
                  <AlbumStarRating
                    rating={album.rating ?? null}
                    loading={Boolean(albumRatingBusy[album.album_key])}
                    onChange={(value) => { void handleAlbumRating(album, value) }}
                  />
                  <button
                    type="button"
                    className="flex h-9 w-9 items-center justify-center border-0 bg-transparent text-white/55 transition-colors hover:text-white disabled:opacity-50"
                    onClick={() => { void handleOpenTagModal() }}
                    disabled={tagResolveBusy}
                    title={tagResolveBusy ? 'Preparing…' : 'Add to meta-tag'}
                  >
                    {tagResolveBusy ? (
                      <span className="text-[11px]">…</span>
                    ) : (
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                      </svg>
                    )}
                  </button>
                </div>
                {availableModes.length >= 2 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {availableModes.map((mode) => {
                      const labels: Record<AlbumPlayMode, string> = {
                        songs: 'Songs',
                        fullAlbum: 'Full Album',
                        bandcamp: 'Bandcamp',
                        playlist: 'Playlist',
                      }
                      return (
                        <button
                          key={mode}
                          type="button"
                          className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                            playMode === mode
                              ? 'bg-white/22 text-white'
                              : 'bg-white/8 text-white/58 hover:bg-white/14 hover:text-white/85'
                          }`}
                          onClick={() => setPlayMode(mode)}
                        >
                          {labels[mode]}
                        </button>
                      )
                    })}
                    {songsProgress ? (
                      <span className="self-center text-[11px] text-white/55">
                        Resolving {songsProgress.done}/{songsProgress.total}…
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {tagResolveError ? (
                  <p className="mt-2 max-w-xl text-[11px] text-amber-200/90">{tagResolveError}</p>
                ) : null}
                {followedArtist && album.artist ? (
                  <div className="mt-4 rounded-sheet border border-white/12 bg-black/20 px-4 py-3 text-[12px] text-white/78 shadow-[0_14px_34px_rgba(0,0,0,0.18)]">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/48">Release radar</p>
                    <p className="mt-1 text-[14px] font-semibold text-white">
                      {latestReleaseTitle || 'Waiting for the first tracked release'}
                    </p>
                    <p className="mt-1 text-[11px] text-white/62">
                      {followedArtist.last_release_date ? formatReleaseRadarDate(followedArtist.last_release_date) : 'No release date yet'}
                      {followedArtist.last_release_source ? ` · via ${sourceBadgeLabel(followedArtist.last_release_source)}` : ''}
                    </p>
                  </div>
                ) : null}
              </div>
              </div>
            </div>
          </section>

          <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_360px]">
            <section className="min-w-0">
              {data?.tracks?.length ? (
                <div>
                  {data.tracks.map((track, idx) => (
                    <div
                      key={`${track.disc_number || 1}-${track.position}-${track.title}`}
                      className="group relative grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-bg-3/60"
                      onClick={() => { void handlePlayTrack(track, idx) }}
                    >
                      <div className="relative w-8 flex-shrink-0 text-center text-[12px] font-medium text-text-2">
                        <span className={trackLoadingIdx === idx ? 'invisible' : 'group-hover:invisible'}>
                          {track.position || '·'}
                        </span>
                        {trackLoadingIdx === idx ? (
                          <span className="absolute inset-0 flex items-center justify-center text-[10px] text-text-2">…</span>
                        ) : (
                          <span className="absolute inset-0 flex items-center justify-center text-[11px] text-accent opacity-0 transition-opacity group-hover:opacity-100">▶</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-medium text-text">{track.title}</p>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-text-2">
                          {track.artist ? <span>{track.artist}</span> : null}
                          {track.disc_number && track.disc_number > 1 ? <span>Disc {track.disc_number}</span> : null}
                        </div>
                      </div>
                      <div className="flex flex-shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <span className="w-10 text-right text-[11px] text-text-2">{formatMusicDuration(track.duration)}</span>
                        <div className="relative">
                          <button
                            type="button"
                            className="flex h-7 w-7 items-center justify-center rounded-full text-text-2 opacity-0 transition-all group-hover:opacity-100 hover:bg-bg-2 hover:text-text"
                            onClick={(e) => { e.stopPropagation(); setOpenTrackMenu(openTrackMenu === idx ? null : idx) }}
                            title="More options"
                          >
                            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
                              <circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" />
                            </svg>
                          </button>
                          {openTrackMenu === idx && (
                            <div
                              className="absolute right-0 top-full z-30 mt-1 w-48 rounded-panel border border-border bg-bg-2/97 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.4)] backdrop-blur-xl"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] text-text-2 transition-colors hover:bg-white/5 hover:text-text"
                                onClick={() => { setOpenTrackMenu(null); void handlePlayTrack(track, idx) }}
                              >
                                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 flex-shrink-0" fill="currentColor"><polygon points="5,3 19,12 5,21" /></svg>
                                Play
                              </button>
                              {(track.artist || album.artist) ? (
                                <button
                                  type="button"
                                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] text-text-2 transition-colors hover:bg-white/5 hover:text-text"
                                  onClick={() => { setOpenTrackMenu(null); navigate(musicArtistPath(track.artist || album.artist!)) }}
                                >
                                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" /></svg>
                                  Go to artist
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] text-text-2 transition-colors hover:bg-white/5 hover:text-text"
                                onClick={() => { setOpenTrackMenu(null); window.open(`https://www.youtube.com/results?search_query=${encodeURIComponent(`${track.title} ${track.artist || album.artist || ''}`)}`, '_blank', 'noopener,noreferrer') }}
                              >
                                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 flex-shrink-0" fill="currentColor"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.28 8.28 0 0 0 4.84 1.55V6.79a4.85 4.85 0 0 1-1.07-.1z"/></svg>
                                Search on YouTube
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No tracklist yet"
                  description="The album match exists, but the current metadata sources did not return individual tracks."
                  className="min-h-[20vh]"
                />
              )}
            </section>

            <aside className="space-y-6">
              {[
                bandcampAlbumUrl ? (bandcampPrimary ? 'Bandcamp primary' : 'Bandcamp available') : null,
                album.cover_art_origin ? (album.cover_art_origin === 'metadata' ? 'Metadata artwork' : 'YouTube artwork') : null,
                album.cover_art_note || null,
                album.library_album_matches ? `${formatMusicCompactCount(album.library_album_matches)} library matches` : null,
                album.popularity_score != null ? `Popularity ${Math.round(album.popularity_score)}` : null,
              ].filter(Boolean).length > 0 ? (
                <p className="text-[11px] text-text-2/60">
                  {[
                    bandcampAlbumUrl ? (bandcampPrimary ? 'Bandcamp primary' : 'Bandcamp available') : null,
                    album.cover_art_origin ? (album.cover_art_origin === 'metadata' ? 'Metadata artwork' : 'YouTube artwork') : null,
                    album.cover_art_note || null,
                    album.library_album_matches ? `${formatMusicCompactCount(album.library_album_matches)} library matches` : null,
                    album.popularity_score != null ? `Popularity ${Math.round(album.popularity_score)}` : null,
                  ].filter(Boolean).join(' · ')}
                </p>
              ) : null}

              <section className="p-0">
                <h2 className="mb-3 text-[15px] font-semibold tracking-[-0.01em] text-text">Available Versions</h2>
                {album.variants.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    {album.variants.map((variant, index) => (
                      <button
                        key={variant.playlistId}
                        type="button"
                        className="flex items-center justify-between rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-bg-3"
                        onClick={() => void playPlaylistById(variant.playlistId, variant.album?.version_label)}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-medium text-text">{variant.album?.version_label || (index === 0 ? 'Primary match' : `Version ${index + 1}`)}</p>
                          <p className="mt-1 truncate text-[11px] text-text-2">{variant.title}</p>
                        </div>
                        <span className="ml-3 text-[10px] text-text-2">{variant.videoCount || 0} tracks</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 text-[12px] text-text-2">No playlist variants were matched for this release.</p>
                )}
              </section>
            </aside>
          </div>

          {(fullAlbumCandidates.length > 0 || fullAlbumLoading) ? (
            <section className="mt-7">
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-text">Full Album on YouTube</h2>
                {fullAlbumLoading ? <span className="text-[12px] text-text-2">Searching…</span> : null}
              </div>
              {fullAlbumCandidates.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {fullAlbumCandidates.map((v) => (
                    <div key={v.videoId} className="flex items-center gap-3 rounded-lg p-3 transition-colors hover:bg-bg-3">
                      {v.videoThumbnails?.[0]?.url ? (
                        <img src={v.videoThumbnails[0].url} alt="" className="h-14 w-24 flex-shrink-0 rounded-card object-cover" loading="lazy" />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[13px] font-medium text-text">{v.title}</p>
                        <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-text-2">
                          {v.author ? <span>{v.author}</span> : null}
                          {v.lengthSeconds ? <span>{formatMusicDuration(v.lengthSeconds)}</span> : null}
                          {v.viewCount ? <span>{formatMusicCompactCount(v.viewCount)} views</span> : null}
                          {data?.tracks?.length && v.lengthSeconds
                            ? (() => {
                                const m = buildVirtualTrackMarkers(data.tracks, v.lengthSeconds)
                                return m?.length
                                  ? <span className="text-accent/80">{m.length} chapters</span>
                                  : null
                              })()
                            : null}
                        </div>
                      </div>
                      <div className="flex flex-shrink-0 gap-1.5">
                        <button
                          type="button"
                          className="rounded-full bg-bg-3/70 px-3 py-1.5 text-[11px] text-text-2 transition-colors hover:text-text"
                          onClick={() => { void handlePlayFullAlbumVideo(v) }}
                        >
                          Play
                        </button>
                        <button
                          type="button"
                          className="rounded-full bg-bg-3/70 px-3 py-1.5 text-[11px] text-text-2 transition-colors hover:text-text"
                          onClick={() => activatePlayer(v.videoId, {
                            title: album.title,
                            artist: album.artist || '',
                            album: album.title,
                            thumbnail: album.cover_art || v.videoThumbnails?.[0]?.url,
                            mediaKind: 'music',
                            isMusicVideo: true,
                          })}
                        >
                          Watch
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="mt-7">
            {/* Full-width tab bar */}
            <div className="flex w-full border-b border-border/40">
              <button
                type="button"
                className={`flex flex-1 items-center justify-center gap-2 border-b-2 py-3 text-[13px] font-medium transition-colors ${
                  recTab === 'recommended'
                    ? 'border-accent text-text'
                    : 'border-transparent text-text-2 hover:text-text'
                }`}
                onClick={() => setRecTab('recommended')}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 17l-6.2 4.3 2.4-7.4L2 9.4h7.6z" />
                </svg>
                Recommended
              </button>
              <button
                type="button"
                className={`flex flex-1 items-center justify-center gap-2 border-b-2 py-3 text-[13px] font-medium transition-colors ${
                  recTab === 'more'
                    ? 'border-accent text-text'
                    : 'border-transparent text-text-2 hover:text-text'
                }`}
                onClick={() => setRecTab('more')}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
                </svg>
                More From {album.artist || 'Artist'}
              </button>
            </div>

            <div className="mt-5">
              {recTab === 'recommended' ? (
                recsLoading ? (
                  <div className="flex items-center justify-center py-16 text-[13px] text-text-2">
                    <span className="mr-3 inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-text-2/25 border-t-accent align-[-3px]" />Loading recommendations…
                  </div>
                ) : recommendations.length > 0 ? (
                  <AlbumScroller
                    albums={recommendations}
                    albumRatingBusy={albumRatingBusy}
                    onRate={handleAlbumRating}
                  />
                ) : (
                  <EmptyState
                    title="No recommendations yet"
                    description="We couldn't find related artists for this album."
                    className="mt-2 min-h-[18vh]"
                  />
                )
              ) : (
                data?.more_from_artist?.length ? (
                  <AlbumScroller
                    albums={data.more_from_artist}
                    albumRatingBusy={albumRatingBusy}
                    onRate={handleAlbumRating}
                  />
                ) : (
                  <EmptyState
                    title="No sibling releases yet"
                    description="The album matched, but there were no additional artist releases ready for this page."
                    className="mt-2 min-h-[18vh]"
                  />
                )
              )}
            </div>
          </section>

          <MusicTagAssignModal
            open={tagAssignOpen}
            videoId={tagVideoId}
            videoTitle={tagVideoMeta?.title}
            videoThumbnail={tagVideoMeta?.thumbnail}
            videoDuration={tagVideoMeta?.duration}
            videoAuthor={tagVideoMeta?.author}
            videoAuthorId={tagVideoMeta?.authorId}
            onClose={() => {
              setTagAssignOpen(false)
              setTagVideoId(null)
              setTagVideoMeta(null)
            }}
          />
        </>
      ) : null}
    </div>
  )
}
