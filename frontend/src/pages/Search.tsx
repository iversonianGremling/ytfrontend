import { useEffect, useState, useRef } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { api } from '../lib/api'
import VideoCard from '../components/VideoCard'
import AddToPlaylist from '../components/AddToPlaylist'
import RatingControl from '../components/RatingControl'
import { EmptyState } from '../components/PageChrome'
import type { InvidiousVideo, SearchChannelResult, SearchPlaylistResult, VideoRating } from '../types'

const SECTION_PREVIEW_LIMIT = 6

function formatCount(value?: number, noun?: string): string {
  if (value == null) return ''
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
  return noun ? `${compact} ${noun}` : compact
}

function resultImageUrl(url?: string): string {
  return url || ''
}

function toPlaylistVideo(video: InvidiousVideo) {
  return {
    video_id: video.videoId,
    title: video.title,
    thumbnail: video.videoThumbnails?.find((candidate) => candidate.quality === 'high')?.url
      || video.videoThumbnails?.find((candidate) => candidate.quality === 'medium')?.url
      || video.videoThumbnails?.[0]?.url,
    duration: video.lengthSeconds,
    author: video.author,
    author_id: video.authorId,
  }
}

function SearchVideoActions({ video }: { video: InvidiousVideo }) {
  const [rating, setRating] = useState<VideoRating | null>(null)
  const [ratingLoading, setRatingLoading] = useState(false)
  const [showPlaylist, setShowPlaylist] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.getRating(video.videoId)
      .then((response) => {
        if (!cancelled) setRating(response.rating)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [video.videoId])

  async function handleRate(nextRating: number) {
    if (ratingLoading) return
    setRatingLoading(true)

    try {
      const resolvedRating = rating === nextRating ? null : nextRating as VideoRating
      if (resolvedRating == null) {
        await api.removeRating(video.videoId)
      } else {
        await api.setRating(video.videoId, resolvedRating)
      }
      setRating(resolvedRating)
    } catch (error) {
      console.error('Failed to update search result rating:', error)
    } finally {
      setRatingLoading(false)
    }
  }

  return (
    <>
      <RatingControl
        rating={rating}
        loading={ratingLoading}
        onChange={handleRate}
        title={rating != null ? `Rated ${rating}/10` : 'Rate this video'}
        size="sm"
        className="shrink-0"
      />
      <button
        type="button"
        className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full border border-border bg-bg-3/70 px-3 py-1.5 text-[11px] font-medium text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text"
        onClick={() => setShowPlaylist(true)}
        aria-label={`Add ${video.title} to playlist`}
      >
        Playlist
      </button>
      {showPlaylist ? (
        <AddToPlaylist
          video={toPlaylistVideo(video)}
          onClose={() => setShowPlaylist(false)}
        />
      ) : null}
    </>
  )
}

export default function Search() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const query = (searchParams.get('q') || '').trim()

  const [videos, setVideos] = useState<InvidiousVideo[]>([])
  const [playlists, setPlaylists] = useState<SearchPlaylistResult[]>([])
  const [channels, setChannels] = useState<SearchChannelResult[]>([])
  const [showAllPlaylists, setShowAllPlaylists] = useState(false)
  const [showAllChannels, setShowAllChannels] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pageRef = useRef(1)
  const prevQuery = useRef('')

  useEffect(() => {
    if (!query) {
      prevQuery.current = ''
      setVideos([])
      setPlaylists([])
      setChannels([])
      setError(null)
      setLoading(false)
      setShowAllPlaylists(false)
      setShowAllChannels(false)
      return
    }

    if (query.length < 3) {
      prevQuery.current = query
      setVideos([])
      setPlaylists([])
      setChannels([])
      setError(null)
      setLoading(false)
      setShowAllPlaylists(false)
      setShowAllChannels(false)
      return
    }

    if (query === prevQuery.current) return
    prevQuery.current = query
    pageRef.current = 1
    setLoading(true)
    setError(null)
    setVideos([])
    setPlaylists([])
    setChannels([])
    setShowAllPlaylists(false)
    setShowAllChannels(false)
    api.search(query, 1)
      .then(data => {
        setVideos(data.videos ?? [])
        setPlaylists(data.playlists ?? [])
        setChannels(data.channels ?? [])
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [query])

  async function loadMore() {
    pageRef.current++
    setLoading(true)
    try {
      const data = await api.search(query, pageRef.current)
      setVideos(prev => [...prev, ...(data.videos ?? [])])
      setPlaylists(prev => [...prev, ...(data.playlists ?? [])])
      setChannels(prev => [...prev, ...(data.channels ?? [])])
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Search failed')
    } finally {
      setLoading(false)
    }
  }

  const visiblePlaylists = showAllPlaylists ? playlists : playlists.slice(0, SECTION_PREVIEW_LIMIT)
  const visibleChannels = showAllChannels ? channels : channels.slice(0, SECTION_PREVIEW_LIMIT)

  return (
    <div className="page-container">
      <h2 className="section-title mb-4">Results for "{query}"</h2>
      {loading && videos.length === 0 && <div className="spinner">Searching...</div>}
      {error && <div className="error-box">{error}</div>}
      {!loading && !error && query.length > 0 && query.length < 3 && (
        <EmptyState
          title="Type at least 3 characters"
          description="Search starts after 3 characters."
        />
      )}

      {playlists.length > 0 && (
        <section className="mb-6 rounded-[18px] border border-border/80 bg-bg-2/70 p-3 sm:p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-text-2">Playlists</h3>
              <p className="mt-1 text-[12px] text-text-2">{playlists.length} match{playlists.length === 1 ? '' : 'es'}</p>
            </div>
            {playlists.length > SECTION_PREVIEW_LIMIT && (
              <button
                type="button"
                className="secondary px-3 py-1 text-[11px]"
                onClick={() => setShowAllPlaylists(prev => !prev)}
              >
                {showAllPlaylists ? 'Show less' : `Show all ${playlists.length}`}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {visiblePlaylists.map((pl) => (
              <Link
                key={pl.playlistId}
                to={`/playlist/${pl.playlistId}`}
                className="flex min-h-[78px] items-center gap-3 rounded-[16px] border border-border/70 bg-bg-3/50 px-3 py-2.5 transition-colors hover:border-accent/30 hover:bg-bg-3"
              >
                {pl.playlistThumbnail ? (
                  <img
                    src={resultImageUrl(pl.playlistThumbnail)}
                    alt=""
                    className="h-10 w-[72px] flex-shrink-0 rounded-[8px] object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-[72px] flex-shrink-0 items-center justify-center rounded-[8px] bg-bg text-[11px] font-semibold uppercase tracking-wide text-text-2">
                    PL
                  </div>
                )}
                <div className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold text-text">{pl.title}</span>
                  {pl.author && <span className="mt-0.5 block truncate text-[12px] text-text-2">{pl.author}</span>}
                  {pl.videoCount != null && (
                    <span className="mt-1 inline-flex rounded-full border border-border/70 px-2 py-0.5 text-[11px] text-text-2">
                      {formatCount(pl.videoCount, 'videos')}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {channels.length > 0 && (
        <section className="mb-6 rounded-[18px] border border-border/80 bg-bg-2/70 p-3 sm:p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-text-2">Channels</h3>
              <p className="mt-1 text-[12px] text-text-2">{channels.length} match{channels.length === 1 ? '' : 'es'}</p>
            </div>
            {channels.length > SECTION_PREVIEW_LIMIT && (
              <button
                type="button"
                className="secondary px-3 py-1 text-[11px]"
                onClick={() => setShowAllChannels(prev => !prev)}
              >
                {showAllChannels ? 'Show less' : `Show all ${channels.length}`}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {visibleChannels.map((channel) => (
              <Link
                key={channel.authorId}
                to={`/channel/${channel.authorId}`}
                className="flex min-h-[88px] items-center gap-3 rounded-[16px] border border-border/70 bg-bg-3/50 px-3 py-2.5 transition-colors hover:border-accent/30 hover:bg-bg-3"
              >
                {channel.authorThumbnails?.length ? (
                  <img
                    src={resultImageUrl(channel.authorThumbnails.at(-1)?.url)}
                    alt={channel.author}
                    className="h-12 w-12 flex-shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-bg text-sm font-semibold text-text-2">
                    {channel.author.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold text-text">{channel.author}</span>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-text-2">
                    {channel.subCount != null && (
                      <span className="rounded-full border border-border/70 px-2 py-0.5">
                        {formatCount(channel.subCount, 'subs')}
                      </span>
                    )}
                    {channel.videoCount != null && (
                      <span className="rounded-full border border-border/70 px-2 py-0.5">
                        {formatCount(channel.videoCount, 'videos')}
                      </span>
                    )}
                  </div>
                  {channel.description && (
                    <p className="mt-1 line-clamp-2 text-[11px] text-text-2">{channel.description}</p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {videos.length > 0 && (
        <>
          <div className="video-grid">
            {videos.map((v) => (
              <VideoCard
                key={v.videoId}
                video={v}
                onPlay={() => navigate(`/watch?v=${v.videoId}`)}
                actions={<SearchVideoActions video={v} />}
              />
            ))}
          </div>
          <div className="text-center mt-6">
            <button onClick={loadMore} disabled={loading}>
              {loading ? 'Loading...' : 'Load more'}
            </button>
          </div>
        </>
      )}
      {!loading && !error && query.length >= 3 && videos.length === 0 && playlists.length === 0 && channels.length === 0 && (
        <EmptyState
          title={`No results for "${query}"`}
          description="Try a different query."
          className="mt-6"
        />
      )}
    </div>
  )
}
