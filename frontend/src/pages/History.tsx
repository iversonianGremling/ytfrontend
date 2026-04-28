import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import type { CategoryRef, HistoryItem, HistoryOrder, InvidiousVideo, VideoRating } from '../types'
import VideoCard from '../components/VideoCard'
import { EmptyState, PageHero, SectionCard, SegmentedBar } from '../components/PageChrome'
import RatingControl from '../components/RatingControl'
import VideoOrganizerButton from '../components/VideoOrganizerButton'

const HISTORY_ORDER_LABELS: Record<HistoryOrder, string> = {
  watched_at: 'Recently watched',
  score: 'Score',
  title: 'Title',
  channel: 'Channel',
  duration: 'Duration',
}

type HistoryView = 'all' | 'liked'

const HISTORY_VIEW_OPTIONS: Array<{ id: HistoryView; label: string }> = [
  { id: 'all', label: 'All history' },
  { id: 'liked', label: 'Show liked videos' },
]

function toVideoCard(item: HistoryItem): InvidiousVideo {
  return {
    videoId: item.video_id,
    title: item.title,
    videoThumbnails: item.thumbnail ? [{ url: item.thumbnail }] : [],
    lengthSeconds: item.duration,
    author: item.author,
    authorId: item.author_id,
  }
}

function timeAgo(ts: number): string {
  const diff = Math.floor(Date.now() / 1000 - ts)
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`
  return new Date(ts * 1000).toLocaleDateString()
}

function formatWatchedDate(ts: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ts * 1000))
}

function compareText(a?: string, b?: string): number {
  return (a ?? '').localeCompare(b ?? '', undefined, { sensitivity: 'base' })
}

function sortHistoryItems(items: HistoryItem[], orderBy: HistoryOrder): HistoryItem[] {
  return [...items].sort((left, right) => {
    switch (orderBy) {
      case 'score': {
        const leftRating = left.rating ?? -1
        const rightRating = right.rating ?? -1
        if (rightRating !== leftRating) return rightRating - leftRating
        return right.watched_at - left.watched_at
      }
      case 'title': {
        const byTitle = compareText(left.title, right.title)
        return byTitle || right.watched_at - left.watched_at
      }
      case 'channel': {
        const byChannel = compareText(left.author, right.author)
        return byChannel || right.watched_at - left.watched_at
      }
      case 'duration': {
        const byDuration = (right.duration ?? 0) - (left.duration ?? 0)
        return byDuration || right.watched_at - left.watched_at
      }
      case 'watched_at':
      default:
        return right.watched_at - left.watched_at
    }
  })
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="5.25" />
      <path d="M8 5.25v3.25l2.25 1.5" />
    </svg>
  )
}

function FolderIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4.5h3l1.2 1.5h6.8v5.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />
      <path d="M2.5 5.5V4a1 1 0 0 1 1-1h2.2l1.2 1.5" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 4.5h9" />
      <path d="M6 4.5v-1h4v1" />
      <path d="M5 6.5v5" />
      <path d="M8 6.5v5" />
      <path d="M11 6.5v5" />
      <path d="M4.5 4.5 5 13h6l.5-8.5" />
    </svg>
  )
}

function MetaChip({
  icon,
  children,
  title,
  tone = 'default',
}: {
  icon: ReactNode
  children: ReactNode
  title?: string
  tone?: 'default' | 'accent'
}) {
  const toneClass = tone === 'accent'
    ? 'border-accent/20 bg-accent/10 text-accent'
    : 'border-border/70 bg-bg-3/75 text-text-2'

  return (
    <span
      title={title}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-medium ${toneClass}`}
    >
      {icon}
      <span className="truncate">{children}</span>
    </span>
  )
}

function RatingButtons({
  videoId,
  initialRating = null,
  onRatingChange,
}: {
  videoId: string
  initialRating?: VideoRating | null
  onRatingChange?: (rating: VideoRating | null) => void
}) {
  const [rating, setRating] = useState<VideoRating | null>(initialRating)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setRating(initialRating ?? null)
  }, [initialRating])

  useEffect(() => {
    if (initialRating !== undefined) return
    api.getRating(videoId).then((response) => setRating(response.rating)).catch(() => {})
  }, [videoId, initialRating])

  async function handleRate(nextRating: number) {
    if (loading) return
    setLoading(true)
    try {
      const resolvedRating = rating === nextRating ? null : nextRating
      if (resolvedRating == null) {
        await api.removeRating(videoId)
      } else {
        await api.setRating(videoId, resolvedRating)
      }
      setRating(resolvedRating)
      onRatingChange?.(resolvedRating)
    } catch (error) {
      console.error(error)
    } finally {
      setLoading(false)
    }
  }

  return (
    <RatingControl
      rating={rating}
      loading={loading}
      onChange={handleRate}
      title={rating != null ? `Rated ${rating}/10` : 'Rate this video'}
      size="sm"
    />
  )
}

interface HistoryProps {
  embedded?: boolean
  initialLikedOnly?: boolean
  initialOrderBy?: HistoryOrder
}

export default function History({
  embedded = false,
  initialLikedOnly = false,
  initialOrderBy = 'watched_at',
}: HistoryProps) {
  const navigate = useNavigate()
  const [items, setItems] = useState<HistoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)
  const offsetRef = useRef(0)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [likedOnly, setLikedOnly] = useState(initialLikedOnly)
  const [orderBy, setOrderBy] = useState<HistoryOrder>(initialOrderBy)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setLikedOnly(initialLikedOnly)
  }, [initialLikedOnly])

  useEffect(() => {
    setOrderBy(initialOrderBy)
  }, [initialOrderBy])

  useEffect(() => () => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
  }, [])

  const fetchHistory = useCallback((nextSearch: string, nextLikedOnly: boolean, nextOrderBy: HistoryOrder) => {
    setLoading(true)
    setError(null)
    offsetRef.current = 0
    api.getHistory(100, 0, nextSearch, '', nextLikedOnly, nextOrderBy)
      .then((data) => {
        setItems(sortHistoryItems(data, nextOrderBy))
        offsetRef.current = data.length
        setHasMore(data.length >= 100)
      })
      .catch((requestError: Error) => setError(requestError.message))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    fetchHistory(search, likedOnly, orderBy)
  }, [search, likedOnly, orderBy, fetchHistory])

  function handleSearchInput(value: string) {
    setSearchInput(value)
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => setSearch(value), 400)
  }

  function clearFilters() {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    setSearch('')
    setSearchInput('')
    setLikedOnly(false)
    setOrderBy('watched_at')
  }

  async function loadMore() {
    try {
      const more = await api.getHistory(100, offsetRef.current, search, '', likedOnly, orderBy)
      setItems((previous) => sortHistoryItems([...previous, ...more], orderBy))
      offsetRef.current += more.length
      setHasMore(more.length >= 100)
    } catch (requestError: unknown) {
      setError(requestError instanceof Error ? requestError.message : 'Failed')
    }
  }

  async function removeItem(videoId: string) {
    await api.deleteFromHistory(videoId).catch(() => {})
    setItems((previous) => previous.filter((video) => video.video_id !== videoId))
  }

  async function markNotMusic(videoId: string) {
    // Remove genre classification by patching the history item genre to empty
    // We do this by calling the setMediaOverride endpoint to mark as not music video
    // and removing it from the music-genre filtered view
    await api.setMediaOverride(videoId, 'not_music').catch(() => {})
    setItems((previous) => previous.map((item) =>
      item.video_id === videoId ? { ...item, genre: undefined } : item
    ))
  }

  async function clearAll() {
    if (!confirm('Clear all watch history?')) return
    await api.clearHistory().catch(() => {})
    offsetRef.current = 0
    setItems([])
    setHasMore(false)
  }

  function handleItemCategoryChange(videoId: string, nextCategory: CategoryRef | null) {
    setItems((previous) => previous.map((item) => (
      item.video_id === videoId
        ? { ...item, category: nextCategory?.path ?? undefined }
        : item
    )))
  }

  function handleItemRatingChange(videoId: string, nextRating: VideoRating | null) {
    setItems((previous) => {
      const updated = previous
        .map((item) => (item.video_id === videoId ? { ...item, rating: nextRating } : item))
        .filter((item) => !likedOnly || (item.rating ?? 0) >= 7)
      return sortHistoryItems(updated, orderBy)
    })
  }

  const filtersActive = Boolean(search || likedOnly || orderBy !== 'watched_at')
  const scopedFilters = Boolean(search || likedOnly)
  const emptyTitle = scopedFilters
    ? likedOnly && !search
      ? 'No liked videos in history yet'
      : 'No history results match those filters'
    : 'No watch history yet'
  const emptyDescription = scopedFilters
    ? 'Adjust the current filters and try again.'
    : 'Played videos will show up here.'

  const content = (
    <>
      {!embedded ? (
        <PageHero
          title="History"
          actions={items.length > 0 && !filtersActive ? (
            <button type="button" className="secondary" onClick={clearAll}>
              Clear history
            </button>
          ) : undefined}
          stats={[
            { label: 'Loaded', value: items.length },
            { label: 'View', value: likedOnly ? 'Liked only' : 'All history', tone: likedOnly ? 'accent' : 'default' },
            {
              label: 'Order',
              value: HISTORY_ORDER_LABELS[orderBy],
              tone: orderBy === 'watched_at' ? 'default' : 'accent',
            },
            {
              label: 'Filters',
              value: scopedFilters ? 'Active' : 'None',
              tone: scopedFilters ? 'accent' : 'default',
            },
          ]}
        />
      ) : null}

      <SectionCard className={embedded ? '' : 'mt-6'}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <input
              type="search"
              value={searchInput}
              onChange={(event) => handleSearchInput(event.target.value)}
              placeholder="Search history by title or channel..."
              className="min-w-[220px] flex-1 text-[13px]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-medium uppercase tracking-[0.18em] text-text-2">Filter</span>
              <SegmentedBar
                value={likedOnly ? 'liked' : 'all'}
                onChange={(value) => setLikedOnly(value === 'liked')}
                options={HISTORY_VIEW_OPTIONS}
              />
              {filtersActive ? (
                <button className="secondary text-[12px]" onClick={clearFilters}>
                  Reset view
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-medium uppercase tracking-[0.18em] text-text-2">Order by</span>
              <div className="relative">
                <select
                  value={orderBy}
                  onChange={(event) => setOrderBy(event.target.value as HistoryOrder)}
                  className="h-10 min-w-[168px] appearance-none rounded-full border border-border bg-bg-3/70 px-3 pr-8 text-[12px] font-medium text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text focus:border-accent/35 focus:outline-none focus:ring-0"
                  aria-label="Order history"
                  title="Order history"
                >
                  {(Object.keys(HISTORY_ORDER_LABELS) as HistoryOrder[]).map((value) => (
                    <option key={value} value={value}>
                      {HISTORY_ORDER_LABELS[value]}
                    </option>
                  ))}
                </select>
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[10px] text-text-2">
                  ▾
                </span>
              </div>
            </div>
          </div>
        </div>
      </SectionCard>

      {loading && <div className="spinner">Loading...</div>}
      {error && <div className="error-box">{error}</div>}

      {!loading && !error && items.length === 0 ? (
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          className="mt-6"
        />
      ) : null}

      {items.length > 0 ? (
        <>
          <div className={`video-grid ${embedded ? 'mt-4' : 'mt-6'}`}>
            {items.map((item, index) => (
              <div key={`${item.video_id}-${index}`}>
                <VideoCard
                  video={toVideoCard(item)}
                  onPlay={() => navigate(`/watch?v=${item.video_id}`)}
                  meta={(
                    <>
                      <MetaChip
                        icon={<ClockIcon />}
                        title={`${formatWatchedDate(item.watched_at)} (${timeAgo(item.watched_at)})`}
                      >
                        Watched {formatWatchedDate(item.watched_at)}
                      </MetaChip>
                      {item.category ? (
                        <MetaChip icon={<FolderIcon />} tone="accent" title={item.category}>
                          {item.category}
                        </MetaChip>
                      ) : null}
                      {item.genre && item.genre !== item.category ? (
                        <MetaChip icon={<FolderIcon />} title={item.genre}>
                          {item.genre}
                        </MetaChip>
                      ) : null}
                    </>
                  )}
                  actions={(
                    <>
                      <VideoOrganizerButton
                        video={{
                          video_id: item.video_id,
                          title: item.title,
                          thumbnail: item.thumbnail,
                          duration: item.duration,
                          author: item.author,
                          author_id: item.author_id,
                        }}
                        onCategoryChange={(nextCategory) => handleItemCategoryChange(item.video_id, nextCategory)}
                      />
                      <RatingButtons
                        videoId={item.video_id}
                        initialRating={item.rating}
                        onRatingChange={(nextRating) => handleItemRatingChange(item.video_id, nextRating)}
                      />
                      <button
                        type="button"
                        title="Remove from history"
                        onClick={() => removeItem(item.video_id)}
                        className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full border border-red-500/18 bg-red-500/10 px-3 py-1.5 text-[11px] font-medium text-red-200 transition-colors duration-200 hover:border-red-500/45 hover:text-red-100"
                      >
                        <TrashIcon />
                        Remove
                      </button>
                    </>
                  )}
                />
              </div>
            ))}
          </div>
          {hasMore ? (
            <div className="mt-6 text-center">
              <button onClick={loadMore}>Load more</button>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  )

  return embedded ? content : <div className="page-container">{content}</div>
}
