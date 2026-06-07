import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import TenPointRating from '../components/TenPointRating'
import VideoCard from '../components/VideoCard'
import CardActions from '../components/CardActions'
import { api } from '../lib/api'
import { autoFollowArtistAfterAlbumRating } from '../lib/musicFollow'
import { musicArtistPath } from '../lib/musicNavigation'
import { useQueueStore } from '../stores/queue'
import type { InvidiousVideo, MusicPlaylistResult, MusicRecommendation, PlaylistProgress, QueueItem, QueueSource } from '../types'

const UNAVAILABLE_VIDEO_TITLE_RE = /\b(private|deleted|unavailable)\s+video\b/i

interface RemotePlaylist {
  playlistId: string
  title: string
  author?: string
  authorId?: string
  playlistThumbnail?: string
  description?: string
  videoCount?: number
  viewCount?: number
  updated?: number
  videos: InvidiousVideo[]
}

function fmtDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return ''
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  return `${minutes}:${String(secs).padStart(2, '0')}`
}

function fmtCount(value?: number): string {
  if (value == null || !Number.isFinite(value)) return ''
  return new Intl.NumberFormat().format(value)
}

function fmtUpdated(value?: number): string {
  if (!value || !Number.isFinite(value)) return ''
  return new Date(value * 1000).toLocaleDateString()
}

function fmtReleaseDate(value?: string): string {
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

function thumbFor(video: InvidiousVideo): string {
  return video.videoThumbnails?.find((thumb) => thumb.quality === 'medium')?.url
    || video.videoThumbnails?.find((thumb) => thumb.quality === 'high')?.url
    || video.videoThumbnails?.[0]?.url
    || ''
}

function isUnavailableVideo(video: InvidiousVideo): boolean {
  return UNAVAILABLE_VIDEO_TITLE_RE.test(video.title || '')
}

function formatRecommendationSource(value?: string) {
  if (!value) return 'Music API'
  return value
    .split(/[_-\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function musicRecommendationToVideo(rec: MusicRecommendation): InvidiousVideo | null {
  if (!rec.video_id) return null
  return {
    videoId: rec.video_id,
    title: rec.title || rec.track,
    author: rec.artist || rec.author,
    lengthSeconds: rec.lengthSeconds,
    videoThumbnails: rec.thumbnail ? [{ url: rec.thumbnail, quality: 'high' }] : [],
  }
}

function toQueueItems(videos: InvidiousVideo[], albumInfo: MusicPlaylistResult | null): QueueItem[] {
  const cover = albumInfo?.album?.cover_art || ''
  const artist = albumInfo?.album?.artist || ''
  return videos.map((video) => ({
    videoId: video.videoId,
    title: video.title,
    thumbnail: cover || thumbFor(video),
    duration: video.lengthSeconds,
    author: artist || video.author,
  }))
}

function buildQueueSource(
  playlistId: string,
  playlist: RemotePlaylist,
  albumInfo: MusicPlaylistResult | null,
  totalItems: number,
): QueueSource {
  return {
    kind: albumInfo?.album ? 'album' : 'playlist',
    playlistId,
    title: albumInfo?.album?.title || playlist.title,
    thumbnail: albumInfo?.album?.cover_art || playlist.playlistThumbnail,
    author: albumInfo?.album?.artist || playlist.author,
    authorId: playlist.authorId,
    totalItems,
  }
}

function PlayStreamIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M8 5.14v13.72L18.77 12 8 5.14z" />
    </svg>
  )
}

function ResumeFromIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.31 2.69-6 6-6s6 2.69 6 6-2.69 6-6 6c-1.66 0-3.14-.69-4.22-1.78L9 19c1.28 1.28 3.05 2 4.95 2 3.87 0 7-3.13 7-7s-3.13-7-7-7z" />
    </svg>
  )
}

function PersonOutlineIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
    </svg>
  )
}

export default function Playlist() {
  const { id = '' } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const playQueue = useQueueStore((s) => s.playQueue)

  const [playlist, setPlaylist] = useState<RemotePlaylist | null>(null)
  const [albumInfo, setAlbumInfo] = useState<MusicPlaylistResult | null>(null)
  const [playlistProgress, setPlaylistProgress] = useState<PlaylistProgress | null>(null)
  const [albumRating, setAlbumRating] = useState<number | null>(null)
  const [albumRatingLoading, setAlbumRatingLoading] = useState(false)
  const [videos, setVideos] = useState<InvidiousVideo[]>([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playlistRecs, setPlaylistRecs] = useState<MusicRecommendation[]>([])
  const [playlistRecsLoading, setPlaylistRecsLoading] = useState(false)
  const [playlistRecsSeeds, setPlaylistRecsSeeds] = useState<number | null>(null)
  const resumedRef = useRef(false)
  const [songFilter, setSongFilter] = useState('')
  const [songPage, setSongPage] = useState(1)
  const SONGS_PER_PAGE = 20

  const playableVideos = useMemo(() => videos.filter((video) => !isUnavailableVideo(video)), [videos])
  const hiddenUnavailableCount = Math.max(0, videos.length - playableVideos.length)
  const queue = useMemo(() => toQueueItems(playableVideos, albumInfo), [albumInfo, playableVideos])
  const totalVideos = playlist?.videoCount ?? videos.length
  const hasMore = videos.length < totalVideos
  const resumeRequested = searchParams.get('resume') === '1'
  const queueSource = playlist ? buildQueueSource(id, playlist, albumInfo, queue.length) : null
  const releaseLabel = fmtReleaseDate(albumInfo?.album?.release_date || albumInfo?.album?.year)
  const resumeIndex = useMemo(() => {
    if (!playlistProgress || queue.length === 0) return 0

    if (playlistProgress.current_video_id) {
      const currentIndex = playableVideos.findIndex((video) => video.videoId === playlistProgress.current_video_id)
      if (currentIndex >= 0) return currentIndex
    }

    return Math.max(0, Math.min(playlistProgress.queue_index ?? 0, Math.max(queue.length - 1, 0)))
  }, [playableVideos, playlistProgress, queue.length])
  const artistPageUrl = albumInfo?.album?.artist ? musicArtistPath(albumInfo.album.artist) : ''
  const bandcampAlbumUrl = (albumInfo?.album?.bandcamp_url || '').trim()
  const bandcampPrimary = Boolean(albumInfo?.album?.primary_target_kind === 'bandcamp' && bandcampAlbumUrl)
  const albumView = !!albumInfo?.album

  const filteredSongs = useMemo(() => {
    const q = songFilter.trim().toLowerCase()
    return playableVideos
      .map((video, i) => ({ video, originalIndex: i }))
      .filter(({ video }) => !q || video.title?.toLowerCase().includes(q) || video.author?.toLowerCase().includes(q))
  }, [playableVideos, songFilter])
  const totalSongPages = Math.max(1, Math.ceil(filteredSongs.length / SONGS_PER_PAGE))
  const pagedSongs = useMemo(
    () => filteredSongs.slice((songPage - 1) * SONGS_PER_PAGE, songPage * SONGS_PER_PAGE),
    [filteredSongs, songPage],
  )

  useEffect(() => { setSongPage(1) }, [songFilter, id])

  useEffect(() => {
    resumedRef.current = false
  }, [id])

  useEffect(() => {
    if (!id) {
      setPlaylist(null)
      setAlbumInfo(null)
      setPlaylistProgress(null)
      setVideos([])
      setError('Missing playlist id')
      setLoading(false)
      return
    }

    let cancelled = false

    async function load() {
      setLoading(true)
      setError(null)
      setPlaylist(null)
      setAlbumInfo(null)
      setPlaylistProgress(null)
      setAlbumRating(null)
      setVideos([])
      setPage(1)

      try {
        const [data, albumData, progress] = await Promise.all([
          api.playlist(id, 1) as Promise<RemotePlaylist>,
          api.musicPlaylistAlbum(id).catch(() => null),
          api.getPlaylistProgress(id).catch(() => null),
        ])
        if (cancelled) return
        setPlaylist(data)
        setVideos(data.videos ?? [])
        setAlbumInfo(albumData)
        setAlbumRating(albumData?.album?.rating ?? null)
        setPlaylistProgress(progress?.current_video_id ? progress : null)
        document.title = data.title ? `${data.title} • YTFront` : 'Playlist • YTFront'
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Failed to load playlist')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
      document.title = 'YTFront'
    }
  }, [id])

  useEffect(() => {
    if (!id || loading || error || !playlist || videos.length === 0) {
      setPlaylistRecs([])
      setPlaylistRecsSeeds(null)
      setPlaylistRecsLoading(false)
      return
    }

    let cancelled = false
    setPlaylistRecsLoading(true)

    api.musicPlaylistRecommendations(id)
      .then((res) => {
        if (cancelled) return
        setPlaylistRecs(res.recommendations ?? [])
        setPlaylistRecsSeeds(res.seed_tracks_used ?? 0)
      })
      .catch(() => {
        if (!cancelled) {
          setPlaylistRecs([])
          setPlaylistRecsSeeds(null)
        }
      })
      .finally(() => {
        if (!cancelled) setPlaylistRecsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [id, loading, error, playlist, videos.length])

  useEffect(() => {
    if (!resumeRequested || !playlist || !playlistProgress || !queueSource || queue.length === 0 || resumedRef.current) return
    resumedRef.current = true
    const next = queue[resumeIndex]
    if (!next) return
    playQueue(queue, resumeIndex, queueSource)
    navigate(`/watch?v=${encodeURIComponent(next.videoId)}`, { replace: true })
  }, [resumeIndex, resumeRequested, playlist, playlistProgress, queue, queueSource, playQueue, navigate])

  async function loadMore() {
    if (!id || loadingMore || !hasMore) return
    const nextPage = page + 1
    setLoadingMore(true)
    setError(null)
    try {
      const data = await api.playlist(id, nextPage) as RemotePlaylist
      setPlaylist((prev) => prev ? { ...prev, ...data, videos: prev.videos } : data)
      setVideos((prev) => {
        const seen = new Set(prev.map((video) => video.videoId))
        const extra = (data.videos ?? []).filter((video) => !seen.has(video.videoId))
        return [...prev, ...extra]
      })
      setPage(nextPage)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load more videos')
    } finally {
      setLoadingMore(false)
    }
  }

  function startAt(index: number, replace = false) {
    const next = queue[index]
    if (!next || !queueSource) return
    playQueue(queue, index, queueSource)
    navigate(`/watch?v=${encodeURIComponent(next.videoId)}`, replace ? { replace: true } : undefined)
  }

  function handleBack() {
    const historyState = typeof window !== 'undefined'
      ? (window.history.state as { idx?: number } | null)
      : null

    if (typeof historyState?.idx === 'number' && historyState.idx > 0) {
      navigate(-1)
      return
    }

    navigate('/playlists')
  }

  async function handleAlbumRating(value: number) {
    const album = albumInfo?.album
    if (!album || albumRatingLoading || !playlist) return
    setAlbumRatingLoading(true)
    try {
      if (albumRating === value) {
        await api.removeAlbumRating(album.album_key)
        setAlbumRating(null)
      } else {
        await api.setAlbumRating(album.album_key, {
          rating: value,
          album_title: album.title,
          album_artist: album.artist,
          cover_art: album.cover_art,
          source: album.source,
          playlist_id: id,
          playlist_title: playlist.title,
          video_ids: videos.map((video) => video.videoId),
        })
        setAlbumRating(value)
        autoFollowArtistAfterAlbumRating(album.artist, value, {
          name: album.artist,
          image: album.cover_art,
          source: album.source,
        })
      }
    } catch (e) {
      console.error('Album rating error:', e)
    } finally {
      setAlbumRatingLoading(false)
    }
  }

  return (
    <div className="page-container">
      {loading && <div className="spinner">Loading playlist...</div>}
      {error && <div className="error-box">{error}</div>}

      {!loading && !error && playlist && (
        <div className="flex flex-col gap-4">
          <section className={`border border-border bg-bg-2 p-4 ${albumView ? 'rounded-card' : 'rounded-panel'}`}>
            <button
              type="button"
              className="mb-3 flex h-9 w-9 items-center justify-center rounded-full bg-bg-3/80 text-text-2 transition-colors hover:text-text"
              onClick={handleBack}
              aria-label="Back"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>

            <div className="flex flex-col gap-4 md:flex-row">
              {(albumInfo?.album?.cover_art || playlist.playlistThumbnail) && (
                <img
                  src={albumInfo?.album?.cover_art || playlist.playlistThumbnail}
                  alt=""
                  className={albumView
                    ? 'self-start w-full max-w-[280px] aspect-square object-cover bg-bg-3'
                    : 'w-full max-w-[360px] aspect-video object-cover rounded-panel border border-border'}
                />
              )}

              <div className="min-w-0 flex-1 flex flex-col gap-4">
                <div>
                  <p className="text-[11px] uppercase tracking-[0.24em] text-text-2">
                    {albumInfo?.album ? (bandcampPrimary ? 'YouTube Album Fallback' : 'Album Playlist') : 'Playlist'}
                  </p>
                  <h1 className="text-2xl font-semibold leading-tight break-words">{playlist.title}</h1>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-text-2">
                  {playlist.authorId ? (
                    <Link to={`/channel/${playlist.authorId}`} className="hover:text-text">
                      {playlist.author || 'Unknown author'}
                    </Link>
                  ) : (
                    <span>{playlist.author || 'Unknown author'}</span>
                  )}
                  <span>{fmtCount(albumInfo?.album ? queue.length : totalVideos)} {albumInfo?.album ? 'tracks' : 'videos'}</span>
                  {playlist.viewCount != null && <span>{fmtCount(playlist.viewCount)} views</span>}
                  {releaseLabel
                    ? <span>Released {releaseLabel}</span>
                    : !albumInfo?.album && playlist.updated != null
                    ? <span>Updated {fmtUpdated(playlist.updated)}</span>
                    : null}
                </div>

                {albumInfo?.album && (
                  <div className="border-l-2 border-accent/25 pl-4">
                    <div className="min-w-0">
                      {(bandcampPrimary || albumInfo.album.matched) && (
                        <p className="text-[11px] uppercase tracking-[0.22em] text-text-2">
                          {bandcampPrimary
                            ? 'Bandcamp release with a YouTube fallback stream'
                            : `Matched via ${albumInfo.album.source}`}
                        </p>
                      )}
                      <h2 className={`text-[18px] font-semibold text-text ${bandcampPrimary || albumInfo.album.matched ? 'mt-1' : ''}`}>
                        {albumInfo.album.title}
                      </h2>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-text-2">
                        {albumInfo.album.artist && <span>{albumInfo.album.artist}</span>}
                        {releaseLabel && <span>Released {releaseLabel}</span>}
                        {albumInfo.album.track_count != null && <span>{albumInfo.album.track_count} tracks</span>}
                        {albumInfo.album.version_label && <span>{albumInfo.album.version_label}</span>}
                        {albumInfo.album.confidence != null && albumInfo.album.matched && (
                          <span>{Math.round(albumInfo.album.confidence * 100)}% match</span>
                        )}
                        {albumInfo.album.cover_art_origin === 'metadata' && <span>Metadata cover</span>}
                        {albumInfo.album.cover_art_origin === 'youtube_thumbnail' && <span>YouTube thumbnail</span>}
                      </div>
                      {hiddenUnavailableCount > 0 ? (
                        <p className="mt-2 text-[12px] text-accent">
                          Skipping {hiddenUnavailableCount} unavailable YouTube entr{hiddenUnavailableCount === 1 ? 'y' : 'ies'} in album playback.
                        </p>
                      ) : null}
                      {playlistProgress && (
                        <p className="mt-2 text-[12px] text-accent">
                          Resume from track {Math.min(resumeIndex + 1, Math.max(queue.length, 1))}
                          {playlistProgress.current_video_title ? ` · ${playlistProgress.current_video_title}` : ''}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {playlist.description && (
                  <p className="text-[13px] leading-6 text-text-2 whitespace-pre-wrap">{playlist.description}</p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {albumInfo?.album && (
                    <TenPointRating
                      variant="stars"
                      size="md"
                      rating={albumRating}
                      loading={albumRatingLoading}
                      onChange={handleAlbumRating}
                      title={albumRating != null ? `Album rated ${albumRating}/10` : 'Rate this album to influence recommendations'}
                      className="shrink-0"
                    />
                  )}
                  {bandcampAlbumUrl ? (
                    <a
                      href={bandcampAlbumUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={bandcampPrimary
                        ? 'btn-primary inline-flex rounded-full px-4 py-2 text-[12px] font-semibold transition-transform duration-200 hover:scale-[1.02] hover:text-white'
                        : 'secondary'}
                    >
                      Open on Bandcamp
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className={
                      bandcampPrimary
                        ? 'secondary inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full p-0 transition-transform hover:scale-[1.03] disabled:pointer-events-none disabled:opacity-45'
                        : 'btn-primary inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full p-0 shadow-lg shadow-black/20 transition-transform hover:scale-[1.03] disabled:pointer-events-none disabled:opacity-45'
                    }
                    onClick={() => startAt(0)}
                    disabled={queue.length === 0}
                    title={
                      albumInfo?.album
                        ? (bandcampPrimary ? 'Play YouTube fallback' : 'Play album stream')
                        : 'Play all'
                    }
                    aria-label={
                      albumInfo?.album
                        ? (bandcampPrimary ? 'Play YouTube fallback' : 'Play album stream')
                        : 'Play all'
                    }
                  >
                    <PlayStreamIcon
                      className={
                        bandcampPrimary
                          ? 'h-8 w-8 translate-x-[1px] text-current'
                          : 'h-8 w-8 translate-x-[1px] text-white'
                      }
                    />
                  </button>
                  {playlistProgress && queue.length > 0 && (
                    <button
                      type="button"
                      className="secondary inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full p-0"
                      onClick={() => startAt(resumeIndex)}
                      title={`Resume ${albumInfo?.album ? (bandcampPrimary ? 'fallback' : 'album') : 'playlist'}`}
                      aria-label={`Resume ${albumInfo?.album ? (bandcampPrimary ? 'YouTube fallback' : 'album') : 'playlist'}`}
                    >
                      <ResumeFromIcon className="h-5 w-5" />
                    </button>
                  )}
                  {artistPageUrl ? (
                    <Link
                      to={artistPageUrl}
                      className="secondary inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full p-0"
                      title="Artist page"
                      aria-label="Artist page"
                    >
                      <PersonOutlineIcon className="h-5 w-5" />
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex h-10 items-center gap-2 rounded-panel border border-border/80 bg-bg-2 px-3">
              <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-text-2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
              </svg>
              <input
                value={songFilter}
                onChange={(e) => setSongFilter(e.target.value)}
                placeholder="Filter by song, artist…"
                className="min-w-0 flex-1 border-none bg-transparent px-0 py-0 text-[13px] shadow-none focus:ring-0"
                aria-label="Filter songs"
              />
              {songFilter && (
                <button type="button" onClick={() => setSongFilter('')} className="shrink-0 text-text-2/60 hover:text-text-2" aria-label="Clear filter">
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              )}
            </div>

            {pagedSongs.map(({ video, originalIndex }) => {
              const thumbnail = albumInfo?.album?.cover_art || thumbFor(video)
              const isResumeTrack = playlistProgress?.current_video_id === video.videoId
              return (
                <div
                  key={`${video.videoId}-${originalIndex}`}
                  className={`group flex items-center gap-2 rounded-panel border bg-bg-2 p-2 transition-colors duration-200 ${
                    isResumeTrack
                      ? 'border-accent/45 shadow-[0_0_0_1px_rgba(255,255,255,0.04)]'
                      : 'border-border/80 hover:border-accent/25'
                  }`}
                >
                  <button
                    type="button"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 text-text-2 transition-colors duration-200 hover:bg-bg-3/80 hover:text-accent"
                    onClick={() => startAt(originalIndex)}
                    title="Play from here"
                  >
                    <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4 translate-x-[1px]" aria-hidden="true">
                      <path d="M5.5 4.5l10 5.5-10 5.5V4.5z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => startAt(originalIndex)}
                  >
                    <div
                      className={`relative shrink-0 overflow-hidden rounded-panel bg-bg-3 ${
                        albumView
                          ? 'h-16 w-16 sm:h-[72px] sm:w-[72px]'
                          : 'aspect-video w-[min(9rem,40vw)] max-w-[40vw]'
                      }`}
                    >
                      {thumbnail && (
                        <img src={thumbnail} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" loading="lazy" />
                      )}
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-black/5 to-transparent" />
                      {video.lengthSeconds ? (
                        <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
                          {fmtDuration(video.lengthSeconds)}
                        </span>
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-[13px] font-semibold leading-[1.35] text-text">
                        <span className="mr-1.5 tabular-nums text-text-2/40">{originalIndex + 1}.</span>
                        {video.title}
                      </p>
                      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                        {video.author ? (
                          <span className="min-w-0 max-w-full shrink truncate font-medium text-text-2">
                            {video.author}
                          </span>
                        ) : null}
                        {video.viewCount != null ? (
                          <span className="shrink-0 text-text-2">{fmtCount(video.viewCount)} views</span>
                        ) : null}
                        {isResumeTrack ? (
                          <span className="shrink-0 font-medium text-accent">Continue here</span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                </div>
              )
            })}

            {filteredSongs.length === 0 && songFilter && (
              <p className="text-[13px] text-text-2">No songs match "{songFilter}"</p>
            )}

            {totalSongPages > 1 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSongPage((p) => Math.max(1, p - 1))}
                  disabled={songPage === 1}
                >
                  ← Previous
                </button>
                <span className="text-[12px] text-text-2">
                  Page {songPage} of {totalSongPages}
                  {songFilter ? ` · ${filteredSongs.length} results` : ''}
                </span>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSongPage((p) => Math.min(totalSongPages, p + 1))}
                  disabled={songPage === totalSongPages}
                >
                  Next →
                </button>
              </div>
            )}
          </section>

          <section className="flex flex-col gap-3 border border-border bg-bg-2 p-4 rounded-panel">
            <div>
              <p className="text-[11px] uppercase tracking-[0.22em] text-text-2">Similar music</p>
              <p className="mt-1 text-[12px] text-text-2">
                Built from the same catalog pipeline as watch-page recommendations, blended across a sample of recognized
                tracks from the first page of this playlist
                {playlistRecsSeeds != null && playlistRecsSeeds > 0 ? ` (${playlistRecsSeeds} seeds)` : ''}.
              </p>
            </div>
            {playlistRecsLoading && <div className="spinner">Finding recommendations…</div>}
            {!playlistRecsLoading && playlistRecs.length === 0 && (
              <p className="text-[13px] text-text-2">
                No recommendations yet. Tracks need recognizable music metadata (or try a playlist with more standard uploads).
              </p>
            )}
            {playlistRecs.length > 0 && (
              <div className="video-grid">
                {playlistRecs.map((rec) => {
                  const video = musicRecommendationToVideo(rec)
                  if (!video) return null
                  const sourceLabel = formatRecommendationSource(rec.source)
                  return (
                    <VideoCard
                      key={rec.video_id}
                      video={video}
                      onPlay={() => navigate(`/watch?v=${rec.video_id}`)}
                      meta={(
                        <>
                          <span className="rounded-full border border-accent/30 bg-accent/12 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-accent">
                            {sourceLabel}
                          </span>
                          {rec.artist ? (
                            <span className="rounded-full border border-border/70 bg-bg-3/65 px-2 py-0.5 text-text-2">
                              {rec.artist}
                            </span>
                          ) : null}
                          {rec.album ? (
                            <span className="rounded-full border border-border/70 bg-bg-3/65 px-2 py-0.5 text-text-2">
                              {rec.album}
                            </span>
                          ) : null}
                        </>
                      )}
                      actionBar={(
                        <CardActions
                          video={{
                            videoId: rec.video_id!,
                            title: rec.title,
                            thumbnail: rec.thumbnail ?? undefined,
                            duration: rec.lengthSeconds ?? undefined,
                            author: rec.author ?? undefined,
                          }}
                        />
                      )}
                    />
                  )
                })}
              </div>
            )}
          </section>

          {!loading && queue.length === 0 && (
            <p className="text-[13px] text-text-2">This playlist does not have any playable entries.</p>
          )}

          {hasMore && (
            <div className="pt-2">
              <button onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading more...' : 'Load more videos'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
