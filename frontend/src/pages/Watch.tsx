import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { api, catApi } from '../lib/api'
import { markFeedBatchesDirty, warmPreferredFeedBatches } from '../lib/feedBatchCache'
import { musicAlbumLookupPath, musicArtistPath } from '../lib/musicNavigation'
import { flattenMusicTagOptions } from '../lib/musicTagFlat'
import VideoCard from '../components/VideoCard'
import RatingControl from '../components/RatingControl'
import VideoOrganizerButton from '../components/VideoOrganizerButton'
import WatchLaterButton from '../components/WatchLaterButton'
import { usePlayerStore } from '../stores/player'
import type { WatchExternalLinksState } from '../stores/player'
import { useSearchModeStore } from '../stores/searchMode'
import { useQueueStore } from '../stores/queue'
import type {
  VideoInfo,
  Recommendation,
  Comment,
  InvidiousVideo,
  QueueItem,
  VideoRating,
  MusicRecommendation,
  MusicFallbackResponse,
  ExploreResult,
  MusicLibraryItem,
  MusicTagGroup,
  MusicTagNode,
} from '../types'
import { SectionCard, SectionTitle, SegmentedBar } from '../components/PageChrome'

const DESCRIPTION_TOKEN_RE = /(https?:\/\/[^\s]+|www\.[^\s]+|\b\d{1,2}:\d{2}(?::\d{2})?\b)/g
const DESCRIPTION_URL_RE = /(https?:\/\/[^\s]+|www\.[^\s]+)/g

function watchChannelThumbUrl(info: VideoInfo): string | undefined {
  const thumbs = info.thumbnails
  if (thumbs?.length) {
    const tiny =
      thumbs.find((t) => /tiny|small|low|default/i.test(t.quality))
      ?? thumbs[thumbs.length - 1]
    return tiny?.url
  }
  return info.thumbnail
}

function formatLikes(n?: number): string {
  if (!n) return ''
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K'
  return String(n)
}

function formatViewCount(n?: number): string {
  if (n == null || !Number.isFinite(n)) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M views`
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K views`
  return `${Math.round(n)} views`
}

function formatTimestamp(totalSeconds: number): string {
  const value = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor((value % 3600) / 60)
  const seconds = value % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function parseTimestampToken(token: string): number | null {
  if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(token)) return null
  const parts = token.split(':').map((part) => Number(part))
  if (parts.some((part) => !Number.isFinite(part))) return null
  if (parts.length === 3) return (parts[0] * 3600) + (parts[1] * 60) + parts[2]
  return (parts[0] * 60) + parts[1]
}

function descriptionHasTimestamps(text: string): boolean {
  const matches = text.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g) || []
  return matches.some((token) => parseTimestampToken(token) != null)
}

function trimUrlToken(token: string) {
  let clean = token
  let trailing = ''

  while (clean.length > 0 && /[),.;!?]$/.test(clean)) {
    trailing = clean.slice(-1) + trailing
    clean = clean.slice(0, -1)
  }

  return { clean, trailing }
}

function extractDescriptionUrls(text: string): string[] {
  const urls = new Set<string>()
  const matches = text.match(DESCRIPTION_URL_RE) || []

  for (const token of matches) {
    const { clean } = trimUrlToken(token)
    if (!clean) continue
    urls.add(clean.startsWith('www.') ? `https://${clean}` : clean)
  }

  return [...urls]
}

function pickExternalLink(urls: string[], matchers: RegExp[]) {
  return urls.find((url) => matchers.some((matcher) => matcher.test(url))) || ''
}

function bandcampLinkFromDescription(description: string) {
  return pickExternalLink(extractDescriptionUrls(description), [/bandcamp\.com/i])
}

function renderDescriptionLine(line: string, onSeek: (time: number) => void, keyPrefix: string): ReactNode[] {
  if (!line) return [<span key={`${keyPrefix}-blank`}>&nbsp;</span>]

  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let tokenIndex = 0
  DESCRIPTION_TOKEN_RE.lastIndex = 0

  while ((match = DESCRIPTION_TOKEN_RE.exec(line)) !== null) {
    const token = match[0]
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index))
    }

    const timestamp = parseTimestampToken(token)
    if (timestamp !== null) {
      nodes.push(
        <button
          key={`${keyPrefix}-time-${tokenIndex}`}
          type="button"
          className="bg-transparent px-0 py-0 font-medium text-accent underline underline-offset-2 transition-colors hover:text-accent-hover"
          onClick={() => onSeek(timestamp)}
          title={`Seek to ${token}`}
        >
          {token}
        </button>,
      )
      tokenIndex += 1
      lastIndex = match.index + token.length
      continue
    }

    const { clean, trailing } = trimUrlToken(token)
    const href = clean.startsWith('www.') ? `https://${clean}` : clean
    nodes.push(
      <a
        key={`${keyPrefix}-link-${tokenIndex}`}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all text-accent underline underline-offset-2 transition-colors hover:text-accent-hover"
      >
        {clean}
      </a>,
    )
    if (trailing) nodes.push(trailing)
    tokenIndex += 1
    lastIndex = match.index + token.length
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex))
  }

  return nodes
}

function recommendationToVideo(rec: Recommendation): InvidiousVideo {
  const wr = rec as WatchRecommendation
  return {
    videoId: rec.videoId,
    title: rec.title,
    author: rec.author,
    authorId: wr.authorId,
    lengthSeconds: rec.lengthSeconds,
    videoThumbnails: rec.videoThumbnails,
  }
}

interface WatchRecommendation extends Recommendation {
  authorId?: string
  track?: string
  artist?: string
  album?: string
  recommendationSource?: string
  sourceKind?: 'youtube' | 'music-api' | 'explore' | 'library' | 'feed-saved'
  isExploreMatch?: boolean
  /** Present when the API returns a Bandcamp album URL without a matched YouTube id. */
  bandcampUrl?: string
}

function formatRecommendationSource(value?: string) {
  if (!value) return 'Music API'
  return value
    .split(/[_-\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function normalizeVideoRecommendation(rec: Recommendation): WatchRecommendation {
  return {
    ...rec,
    sourceKind: 'youtube',
  }
}

function normalizeMusicRecommendation(rec: MusicRecommendation): WatchRecommendation | null {
  const vid = (rec.video_id || '').trim()
  const bandcampUrl = (rec.bandcamp_url || '').trim()
  if (!vid && !bandcampUrl) return null
  return {
    videoId: vid || `bc:${bandcampUrl}`,
    title: rec.title || rec.track,
    author: rec.artist || rec.author,
    lengthSeconds: rec.lengthSeconds,
    videoThumbnails: rec.thumbnail ? [{ url: rec.thumbnail, quality: 'high' }] : [],
    track: rec.track,
    artist: rec.artist,
    album: rec.album,
    recommendationSource: rec.source,
    sourceKind: 'music-api',
    bandcampUrl: bandcampUrl || undefined,
  }
}

function isMusicBandcampExternalRec(rec: WatchRecommendation) {
  return Boolean(rec.bandcampUrl && rec.videoId.startsWith('bc:'))
}

function bandcampHref(rec: WatchRecommendation) {
  return (rec.bandcampUrl || '').trim() || rec.videoId.replace(/^bc:/, '')
}

function normalizeMusicLibraryItem(item: MusicLibraryItem): WatchRecommendation | null {
  const vid = (item.video_id || '').trim()
  if (!vid) return null
  return {
    videoId: vid,
    title: (item.track || item.title || '').trim() || vid,
    author: item.artist || item.author,
    authorId: item.author_id,
    lengthSeconds: item.duration,
    videoThumbnails: item.thumbnail ? [{ url: item.thumbnail, quality: 'high' }] : [],
    track: item.track,
    artist: item.artist,
    album: item.album,
    sourceKind: 'library',
    recommendationSource: 'Library',
  }
}

function normalizeFeedSavedRow(row: {
  video_id: string
  title?: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
}): WatchRecommendation | null {
  const vid = (row.video_id || '').trim()
  if (!vid) return null
  return {
    videoId: vid,
    title: row.title || vid,
    author: row.author,
    authorId: row.author_id,
    lengthSeconds: row.duration,
    videoThumbnails: row.thumbnail ? [{ url: row.thumbnail, quality: 'high' }] : [],
    sourceKind: 'feed-saved',
    recommendationSource: 'Stored',
  }
}

function mergeWatchRecommendations(
  mode: 'default' | 'music' | 'bandcamp',
  buckets: {
    musicApi: WatchRecommendation[]
    internalLibrary: WatchRecommendation[]
    savedFromFeed: WatchRecommendation[]
    youtube: WatchRecommendation[]
    explore: WatchRecommendation[]
  },
): WatchRecommendation[] {
  const merged = new Map<string, WatchRecommendation>()
  const groups =
    mode === 'bandcamp'
      ? [buckets.musicApi, buckets.internalLibrary, buckets.savedFromFeed]
      : mode === 'music'
        ? [
            buckets.musicApi,
            buckets.internalLibrary,
            buckets.savedFromFeed,
            buckets.explore,
          ]
        : [buckets.explore, buckets.savedFromFeed, buckets.youtube]

  for (const rec of groups.flat()) {
    const id = rec.videoId?.trim()
    if (!id || merged.has(id)) continue
    merged.set(id, rec)
  }

  return [...merged.values()]
}

function RecoBandcampGlyph({ className = 'h-12 w-12' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M0 18.75l7.437-13.5H24l-7.5 13.5H0z" />
    </svg>
  )
}

function RecommendationRatingButton({ videoId }: { videoId: string }) {
  const [rating, setRating] = useState<VideoRating | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false

    api.getRating(videoId).then((response) => {
      if (!cancelled) setRating(response.rating)
    }).catch(() => {})

    return () => {
      cancelled = true
    }
  }, [videoId])

  async function handleRate(nextRating: number) {
    if (loading) return
    setLoading(true)
    try {
      const resolvedRating = rating === nextRating ? null : nextRating as VideoRating
      if (resolvedRating == null) {
        await api.removeRating(videoId)
      } else {
        await api.setRating(videoId, resolvedRating)
      }
      setRating(resolvedRating)
    } catch (error) {
      console.error('Failed to update recommendation rating:', error)
    } finally {
      setLoading(false)
    }
  }

  return (
    <RatingControl
      rating={rating}
      loading={loading}
      onChange={handleRate}
      title={rating != null ? `Rated ${rating}/10` : 'Rate this recommendation'}
      size="sm"
      direction="up"
      variant="stars"
      className="shrink-0"
    />
  )
}

function RecommendationCard({
  rec,
  onPlay,
}: {
  rec: WatchRecommendation
  onPlay: () => void
}) {
  const video = recommendationToVideo(rec)
  const sourceLabel = rec.sourceKind === 'music-api'
    ? formatRecommendationSource(rec.recommendationSource)
    : ''

  if (isMusicBandcampExternalRec(rec)) {
    const href = bandcampHref(rec)
    return (
      <article className="group flex flex-col gap-2 rounded-[18px] border border-border/80 bg-bg-2 p-2 transition-colors duration-200 hover:border-accent/25">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="block"
        >
          <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[14px] bg-gradient-to-br from-[#629aa0]/25 to-bg-3">
            <RecoBandcampGlyph className="h-12 w-12 text-[#629aa0]" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
          </div>
        </a>
        <div className="flex min-h-[112px] flex-col justify-between gap-3 px-1 pb-1">
          <div className="flex flex-col gap-2">
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="line-clamp-2 text-[13px] font-semibold leading-[1.35] text-text hover:text-accent"
            >
              {rec.title}
            </a>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="rounded-full border border-[#629aa0]/35 bg-[#629aa0]/12 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-[#8ec4c9]">
                Bandcamp
              </span>
              {rec.artist ? (
                <span className="rounded-full border border-border/70 bg-bg-3/65 px-2 py-0.5 text-text-2">
                  {rec.artist}
                </span>
              ) : null}
            </div>
          </div>
          <p className="text-[11px] text-text-2">Bandcamp only — no matched YouTube video.</p>
        </div>
      </article>
    )
  }

  return (
    <VideoCard
      video={video}
      onPlay={onPlay}
      meta={rec.isExploreMatch ? (
        <span className="rounded-full border border-emerald-400/30 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-emerald-300">
          Match
        </span>
      ) : rec.sourceKind === 'music-api' ? (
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
      ) : rec.sourceKind === 'library' ? (
        <span className="rounded-full border border-sky-400/35 bg-sky-500/12 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-sky-200">
          Music library
        </span>
      ) : rec.sourceKind === 'feed-saved' ? (
        <span className="rounded-full border border-amber-400/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-amber-200">
          Stored
        </span>
      ) : null}
      actions={(
        <>
          <VideoOrganizerButton
            video={{
              video_id: rec.videoId,
              title: rec.title,
              thumbnail: rec.videoThumbnails?.[0]?.url,
              duration: rec.lengthSeconds,
              author: rec.author,
            }}
          />
          <RecommendationRatingButton videoId={rec.videoId} />
        </>
      )}
    />
  )
}

/** Portaled over the player bottom row — shell is `h-8`; glyphs use `h-5` so they stay legible. */
const WATCH_OVERLAY_ICON_BTN_BASE =
  'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border shadow-[0_6px_18px_rgba(0,0,0,0.22)] backdrop-blur-sm transition-colors duration-200 disabled:opacity-40'
const WATCH_OVERLAY_ICON_BTN = `${WATCH_OVERLAY_ICON_BTN_BASE} border-white/16 bg-black/45 text-white/85 hover:border-white/28 hover:bg-black/65 hover:text-white pointer-events-auto`
/** Gray pill actions — no stroke border; height capped so the bar does not dominate small players. */
const WATCH_YT_ACTION_PILL =
  'inline-flex h-7 max-h-7 shrink-0 items-center gap-1 rounded-full border-0 !border-0 bg-bg-3 px-2 text-[11px] font-medium leading-none text-text shadow-none transition-colors hover:bg-bg-3/75 hover:text-text'
const WATCH_YT_ORGANIZE_PILL =
  `${WATCH_YT_ACTION_PILL} !min-h-7 hover:!border-transparent !gap-1 !px-2 !py-0`
const WATCH_YT_EXTRAS_ICON =
  'inline-flex h-7 w-7 max-h-7 max-w-7 shrink-0 items-center justify-center rounded-full border-0 !border-0 bg-bg-3 text-text-2 shadow-none transition-colors hover:bg-bg-3/75 hover:text-text'
/** Matches the star-rating pill: compact rounded control for in-flow artist/album links. */
const WATCH_MUSIC_META_PILL =
  'inline-flex max-w-full min-h-9 items-center gap-1.5 rounded-full border border-border/70 bg-bg-3/50 px-3 py-1.5 text-left text-[12px] leading-snug text-text transition-colors hover:border-accent/40 hover:bg-bg-3'
const WATCH_MUSIC_META_PILL_MUTED =
  'inline-flex max-w-full min-h-9 items-center gap-1.5 rounded-full border border-border/55 bg-bg-3/35 px-3 py-1.5 text-left text-[11.5px] leading-snug text-text-2 transition-colors hover:border-accent/35 hover:bg-bg-3/55 hover:text-text'

const WATCH_STAR_PATH = 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z'

function WatchFilmStripIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`shrink-0 ${className}`.trim()}>
      {/* Wide frame + heavy strokes so the glyph stays readable at ~20px inside the overlay shell. */}
      <rect
        x="2.25"
        y="4.25"
        width="19.5"
        height="15.5"
        rx="2.5"
        fill="currentColor"
        fillOpacity={0.14}
        stroke="currentColor"
        strokeWidth={2.65}
      />
      <path
        d="M8.25 4.25v15.5M15.75 4.25v15.5M8.25 9H4.75M8.25 12H4.75M8.25 15H4.75M19.25 9h-3.5M19.25 12h-3.5M19.25 15h-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.45}
        strokeLinecap="round"
      />
    </svg>
  )
}

function WatchHeadphonesIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M3 18v-6a9 9 0 0 1 18 0v6"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M21 19a2 2 0 0 1-2 2h-1v-8h1a2 2 0 0 1 2 2v4ZM3 19a2 2 0 0 0 2 2h1v-8H5a2 2 0 0 0-2 2v4Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function WatchUserIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M20 21a8 8 0 1 0-16 0M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function splitCommaArtistParts(value: string): string[] {
  return value.split(',').map((s) => s.trim()).filter(Boolean)
}

const watchArtistMenuItemClass =
  'block w-full px-3 py-2 text-left text-[12px] leading-snug text-text transition-colors hover:bg-bg-3/80 active:bg-bg-3/60'

function WatchMusicArtistPill({ artist }: { artist: string }) {
  const parts = useMemo(() => splitCommaArtistParts(artist), [artist])
  const fullPath = musicArtistPath(artist)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [panelPos, setPanelPos] = useState<{ top: number; left: number; width: number } | null>(null)

  const updatePanelPosition = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const vw = window.innerWidth
    const maxW = Math.min(360, Math.max(0, vw - 32))
    const minW = Math.min(280, Math.max(0, vw - 48))
    let width = Math.min(maxW, Math.max(minW, r.width))
    let left = Math.round(r.left)
    if (left + width > vw - 16) left = Math.round(vw - 16 - width)
    if (left < 16) left = 16
    setPanelPos({ top: Math.round(r.bottom + 4), left, width })
  }, [])

  useLayoutEffect(() => {
    if (!open) {
      setPanelPos(null)
      return
    }
    updatePanelPosition()
    window.addEventListener('resize', updatePanelPosition)
    window.addEventListener('scroll', updatePanelPosition, true)
    return () => {
      window.removeEventListener('resize', updatePanelPosition)
      window.removeEventListener('scroll', updatePanelPosition, true)
    }
  }, [open, updatePanelPosition])

  useEffect(() => {
    if (!open) return
    function handlePointer(event: MouseEvent) {
      const t = event.target as Node
      if (rootRef.current?.contains(t)) return
      if (popoverRef.current?.contains(t)) return
      setOpen(false)
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const pillClass = `${WATCH_MUSIC_META_PILL} font-semibold`

  if (parts.length <= 1) {
    return (
      <Link to={fullPath} title="Open artist page" className={pillClass}>
        <WatchUserIcon className="h-[15px] w-[15px] shrink-0 text-text-2/55" />
        <span className="min-w-0 truncate">{artist}</span>
      </Link>
    )
  }

  return (
    <div ref={rootRef} className="relative inline-flex max-w-full min-w-0">
      <button
        type="button"
        title="Choose full string or individual artist"
        aria-expanded={open}
        aria-haspopup="menu"
        className={pillClass}
        onClick={() => setOpen((o) => !o)}
      >
        <WatchUserIcon className="h-[15px] w-[15px] shrink-0 text-text-2/55" />
        <span className="min-w-0 flex-1 truncate text-left">{artist}</span>
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-2/55">
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && panelPos && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              role="menu"
              className="overflow-hidden rounded-[10px] border border-border/80 bg-bg-2 py-1 shadow-[0_8px_28px_rgba(0,0,0,0.45)]"
              style={{
                position: 'fixed',
                top: panelPos.top,
                left: panelPos.left,
                width: panelPos.width,
                zIndex: 130,
              }}
            >
              <Link
                role="menuitem"
                to={fullPath}
                title="Open artist page for full string"
                className={watchArtistMenuItemClass}
                onClick={() => setOpen(false)}
              >
                <span className="block font-medium">Full string</span>
                <span className="mt-0.5 block max-w-full truncate text-[11px] font-normal text-text-2/80">{artist}</span>
              </Link>
              <div className="mx-2 h-px bg-border/55" role="separator" />
              {parts.map((name, i) => (
                <Link
                  key={`${i}-${name}`}
                  role="menuitem"
                  to={musicArtistPath(name)}
                  title="Open artist page"
                  className={watchArtistMenuItemClass}
                  onClick={() => setOpen(false)}
                >
                  {name}
                </Link>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

function WatchDiscIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  )
}

function WatchYoutubeGlyph({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={`shrink-0 ${className}`.trim()}>
      <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
    </svg>
  )
}

function WatchCartIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M9 22a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm10 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM1 1h3l2.7 13.4a1 1 0 0 0 1 .8h10.2a1 1 0 0 0 1-.78L23 6H6"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function WatchPatreonIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <circle cx="14.5" cy="8.5" r="5.5" />
      <rect x="4" y="4" width="3.5" height="16" rx="1.75" />
    </svg>
  )
}

function WatchStarRow({
  rating,
  busy,
  onChange,
  overlayChrome = false,
}: {
  rating: number | null
  busy?: boolean
  onChange: (v: number | null) => void
  overlayChrome?: boolean
}) {
  const uid = useId()
  const [hovered, setHovered] = useState<number | null>(null)
  const display = hovered ?? rating ?? 0
  return (
    <div className="flex items-center gap-0.5" onMouseLeave={() => setHovered(null)}>
      {[1, 2, 3, 4, 5].map((star) => {
        const halfVal = star * 2 - 1
        const fullVal = star * 2
        const clipId = `${uid}-w${star}`
        const fillPx = display >= fullVal ? 24 : display >= halfVal ? 12 : 0
        return (
          <div
            key={star}
            className="relative h-7 w-7 cursor-pointer"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              setHovered((e.clientX - rect.left) < rect.width / 2 ? halfVal : fullVal)
            }}
          >
            <svg viewBox="0 0 24 24" className="pointer-events-none h-full w-full text-amber-400" aria-hidden="true">
              <defs>
                <clipPath id={clipId}>
                  <rect x="0" y="0" width={fillPx} height="24" />
                </clipPath>
              </defs>
              <path
                d={WATCH_STAR_PATH}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
                opacity="0.25"
              />
              {fillPx > 0 ? (
                <path
                  d={WATCH_STAR_PATH}
                  fill="currentColor"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  clipPath={`url(#${clipId})`}
                />
              ) : null}
            </svg>
            <button type="button" disabled={busy} className="absolute inset-y-0 left-0 w-1/2 opacity-0" onClick={() => onChange(halfVal)} tabIndex={-1} aria-hidden />
            <button type="button" disabled={busy} className="absolute inset-y-0 right-0 w-1/2 opacity-0" onClick={() => onChange(fullVal)} tabIndex={-1} aria-hidden />
          </div>
        )
      })}
      {rating != null ? (
        <button
          type="button"
          disabled={busy}
          className={
            overlayChrome
              ? 'ml-1 text-[10px] text-white/45 hover:text-white/80 disabled:opacity-40'
              : 'ml-1 text-[10px] text-text-2/50 hover:text-text-2 disabled:opacity-40'
          }
          onClick={() => onChange(null)}
          title="Clear rating"
        >
          ✕
        </button>
      ) : null}
    </div>
  )
}

function WatchMusicStarRating({
  rating,
  ratingLoading,
  onApply,
  ratingPanelSide = 'top',
  overlayChrome = false,
  triggerClassName,
}: {
  rating: number | null
  ratingLoading: boolean
  onApply: (next: number | null) => Promise<void>
  /** Open the star panel toward the top (default) or bottom — use bottom when controls sit inside the player (overflow). */
  ratingPanelSide?: 'top' | 'bottom'
  /** Light-on-dark styling for controls portaled over the player. */
  overlayChrome?: boolean
  /** When set, replaces the default trigger shell (e.g. match pill action row). */
  triggerClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  async function handleChange(next: number | null) {
    setBusy(true)
    try {
      await onApply(next)
      setOpen(false)
    } catch {
      /* onApply logs */
    } finally {
      setBusy(false)
    }
  }

  const triggerClass =
    triggerClassName != null && triggerClassName.trim() !== ''
      ? triggerClassName
      : overlayChrome
        ? 'pointer-events-auto inline-flex h-8 min-w-[2rem] items-center justify-center gap-1 rounded-full border border-white/16 bg-black/45 px-2 text-[11px] font-semibold tabular-nums text-white/90 shadow-[0_6px_18px_rgba(0,0,0,0.22)] backdrop-blur-sm transition-colors hover:border-white/28 hover:bg-black/65'
        : 'pointer-events-auto inline-flex h-10 min-w-[2.25rem] items-center justify-center gap-1 rounded-full border border-border/70 bg-bg-3/50 px-2.5 text-[12px] font-semibold tabular-nums text-text transition-colors hover:border-accent/40 hover:bg-bg-3'
  const panelEdge = overlayChrome ? 'right-0' : 'left-0'
  const panelClass =
    ratingPanelSide === 'top'
      ? `absolute bottom-full ${panelEdge} z-[80] mb-1.5 rounded-[12px] border px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.32)] ${overlayChrome ? 'border-white/12 bg-[rgba(4,8,16,0.96)] backdrop-blur-xl' : 'border-border/80 bg-bg-2'}`
      : `absolute ${panelEdge} top-full z-[80] mt-1.5 rounded-[12px] border px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.32)] ${overlayChrome ? 'border-white/12 bg-[rgba(4,8,16,0.96)] backdrop-blur-xl' : 'border-border/80 bg-bg-2'}`

  return (
    <div ref={ref} className="relative flex shrink-0">
      <button
        type="button"
        title={rating != null ? `Rated ${rating}/10 — click to change` : 'Rate this track'}
        onClick={() => setOpen((o) => !o)}
        className={triggerClass}
        aria-label={rating != null ? `Rated ${rating} out of 10` : 'Open rating'}
      >
        {rating != null ? (
          <>
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 text-amber-400" aria-hidden="true">
              <path d={WATCH_STAR_PATH} />
            </svg>
            <span>{(rating / 2).toFixed(1).replace(/\.0$/, '')}</span>
          </>
        ) : (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className={overlayChrome ? 'h-[16px] w-[16px] text-white/45' : 'h-[18px] w-[18px] text-text-2/45'}
            aria-hidden="true"
          >
            <path d={WATCH_STAR_PATH} strokeLinejoin="round" />
          </svg>
        )}
      </button>
      {open ? (
        <div className={panelClass}>
          <WatchStarRow
            rating={rating}
            busy={busy || ratingLoading}
            overlayChrome={overlayChrome}
            onChange={(v) => void handleChange(v)}
          />
        </div>
      ) : null}
    </div>
  )
}

function inferredGenreFromApi(g: string | undefined): string {
  if (!g?.trim()) return ''
  if (g.trim().toLowerCase() === 'music') return ''
  return g.trim()
}

/** Matches `preferredTagGroup` / Genres bucket on the Music page — not e.g. "General" meta-tags. */
function tagGroupIsGenresBucket(groupName: string | null | undefined): boolean {
  const n = (groupName || '').trim().toLowerCase()
  if (!n) return false
  return n === 'genres' || n === 'genre' || n.includes('genres')
}

function resolveMusicGenreDisplay(
  info: VideoInfo,
): { label: string; source: 'library' | 'tag' | 'api' | 'catalog' | 'none' } {
  const lib = (info.library_genre || '').trim()
  if (lib) return { label: lib, source: 'library' }
  const tag = info.music_tags?.find((x) => x.name?.trim() && tagGroupIsGenresBucket(x.group_name))
  if (tag?.name?.trim()) return { label: tag.name.trim(), source: 'tag' }
  const inf = inferredGenreFromApi(info.genre)
  if (inf) return { label: inf, source: 'api' }
  const cat = (info.catalog_genre_hint || '').trim()
  if (cat) return { label: cat, source: 'catalog' }
  return { label: '', source: 'none' }
}

function preferredGenreTagGroup(groups: MusicTagGroup[]) {
  if (groups.length === 0) return null
  const norm = (group: MusicTagGroup) => group.name.trim().toLowerCase()
  return (
    groups.find((group) => norm(group) === 'genres' || norm(group) === 'genre')
    ?? groups.find((group) => norm(group).includes('genres'))
    ?? null
  )
}

/** Splits strings like "Experimental Hip Hop" when `roots` contains "Hip Hop". */
function splitCompoundGenreLabel(raw: string, roots: string[]): { root: string; modifier: string } | null {
  const t = raw.trim()
  if (!t) return null
  const sorted = [...new Set(roots.map((r) => r.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  const lower = t.toLowerCase()
  for (const root of sorted) {
    const rl = root.toLowerCase()
    if (lower === rl) return { root, modifier: '' }
    if (lower.endsWith(` ${rl}`)) {
      const modifier = t.slice(0, t.length - root.length).trim()
      if (modifier) return { root, modifier }
    }
  }
  return null
}

/** Splits strings like "Rap/Experimental" when the first segment matches a root in `roots`. */
function splitSlashGenreLabel(raw: string, roots: string[]): { root: string; modifier: string } | null {
  const t = raw.trim()
  if (!t.includes('/')) return null
  const parts = t.split('/').map((p) => p.trim()).filter(Boolean)
  if (parts.length !== 2) return null
  const [first, second] = parts
  if (!first || !second) return null
  const sorted = [...new Set(roots.map((r) => r.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  const low = first.toLowerCase()
  for (const root of sorted) {
    if (low === root.toLowerCase()) {
      return { root, modifier: second }
    }
  }
  return null
}

type GenreSearchPick = { key: string; label: string; detail?: string }

function buildGenreSearchPicks(
  tabs: string[],
  tagsRes: { groups: MusicTagGroup[]; tags: MusicTagNode[] } | null,
): GenreSearchPick[] {
  const picks: GenreSearchPick[] = []
  const seen = new Set<string>()
  const add = (key: string, label: string, detail?: string) => {
    const k = label.trim().toLowerCase()
    if (seen.has(k)) return
    seen.add(k)
    picks.push({ key, label: label.trim(), detail })
  }

  for (const g of tabs) add(`tab:${g}`, g)

  if (!tagsRes) return picks
  const groupMap = new Map(tagsRes.groups.map((g) => [g.id, g]))
  const genreGroup = preferredGenreTagGroup(tagsRes.groups)
  if (!genreGroup) return picks

  const genreRoots = tagsRes.tags.filter((t) => t.group_id === genreGroup.id)
  const flat = flattenMusicTagOptions(genreRoots, groupMap)
  for (const f of flat) {
    add(`tag:${f.id}`, f.path, f.groupName)
  }

  return picks
}

function matchesGenreSearchQuery(pick: GenreSearchPick, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  const hay = `${pick.label} ${pick.detail ?? ''}`.toLowerCase()
  return q.split(/\s+/).filter(Boolean).every((w) => hay.includes(w))
}

function collectGenreRootsForSplit(
  tabs: string[],
  tagsRes: { groups: MusicTagGroup[]; tags: MusicTagNode[] } | null,
): string[] {
  const roots = new Set<string>(tabs.map((t) => t.trim()).filter(Boolean))
  if (tagsRes) {
    const groupMap = new Map(tagsRes.groups.map((g) => [g.id, g]))
    const genreGroup = preferredGenreTagGroup(tagsRes.groups)
    if (genreGroup) {
      const genreRoots = tagsRes.tags.filter((t) => t.group_id === genreGroup.id)
      const flat = flattenMusicTagOptions(genreRoots, groupMap)
      for (const f of flat) roots.add(f.name)
    }
  }
  return [...roots]
}

function computeWatchGenreGuesses(
  info: VideoInfo,
  roots: string[],
): { id: string; titleLine: string; hintLine?: string; applyLabel: string }[] {
  const signals: string[] = []
  const push = (s?: string | null) => {
    const t = (s || '').trim()
    if (t) signals.push(t)
  }
  push(info.catalog_genre_hint)
  push(inferredGenreFromApi(info.genre))
  const tag = info.music_tags?.find((x) => x.name?.trim() && tagGroupIsGenresBucket(x.group_name))
  if (tag?.name?.trim()) push(tag.name.trim())

  const out: { id: string; titleLine: string; hintLine?: string; applyLabel: string }[] = []
  const seenApply = new Set<string>()
  for (const raw of signals) {
    const sp = splitCompoundGenreLabel(raw, roots) ?? splitSlashGenreLabel(raw, roots)
    if (!sp || !sp.modifier) continue
    const applyLabel = `${sp.modifier} ${sp.root}`.replace(/\s+/g, ' ').trim()
    const lk = applyLabel.toLowerCase()
    if (seenApply.has(lk)) continue
    seenApply.add(lk)
    out.push({
      id: `guess:${lk}`,
      titleLine: `${sp.root} · ${sp.modifier}`,
      hintLine: raw.toLowerCase() === lk ? undefined : `From “${raw}”`,
      applyLabel,
    })
  }
  return out
}

function WatchMusicGenreBlock({
  videoId,
  info,
  onUpdated,
}: {
  videoId: string
  info: VideoInfo
  onUpdated: (next: VideoInfo) => void
}) {
  const uid = useId()
  const listboxId = `${uid}-genre-suggestions`
  const display = useMemo(() => resolveMusicGenreDisplay(info), [info])
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [genreTabs, setGenreTabs] = useState<string[]>([])
  const [tagsRes, setTagsRes] = useState<{ groups: MusicTagGroup[]; tags: MusicTagNode[] } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [panelPos, setPanelPos] = useState<{ top: number; left: number; width: number } | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([api.musicGenres(), api.musicTags()])
      .then(([tabs, tags]) => {
        if (cancelled) return
        setGenreTabs(Array.isArray(tabs) ? tabs : [])
        setTagsRes(tags && tags.groups && tags.tags ? tags : null)
      })
      .catch(() => {
        if (!cancelled) {
          setGenreTabs([])
          setTagsRes(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const genrePicks = useMemo(() => buildGenreSearchPicks(genreTabs, tagsRes), [genreTabs, tagsRes])
  const splitRoots = useMemo(() => collectGenreRootsForSplit(genreTabs, tagsRes), [genreTabs, tagsRes])
  const genreGuesses = useMemo(() => computeWatchGenreGuesses(info, splitRoots), [info, splitRoots])

  const filteredGenreSuggestions = useMemo(() => {
    const q = draft
    const ranked = genrePicks.filter((p) => matchesGenreSearchQuery(p, q))
    const lim = q.trim() ? 64 : 28
    return ranked.slice(0, lim)
  }, [draft, genrePicks])

  const updatePanelPosition = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPanelPos({ top: Math.round(r.bottom + 8), left: Math.round(r.left), width: Math.round(r.width) })
  }, [])

  useEffect(() => {
    if (open) setDraft((info.library_genre || '').trim())
  }, [open, info.library_genre])

  useLayoutEffect(() => {
    if (!open) {
      setPanelPos(null)
      return
    }
    updatePanelPosition()
    window.addEventListener('resize', updatePanelPosition)
    window.addEventListener('scroll', updatePanelPosition, true)
    return () => {
      window.removeEventListener('resize', updatePanelPosition)
      window.removeEventListener('scroll', updatePanelPosition, true)
    }
  }, [open, updatePanelPosition])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      const t = e.target as Node
      if (rootRef.current?.contains(t)) return
      if (popoverRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  async function persist(next: string | null) {
    setSaving(true)
    setErr(null)
    try {
      await api.setMusicLibraryGenre(videoId, next)
      const meta = await api.videoInfo(videoId)
      onUpdated(meta)
      setOpen(false)
    } catch {
      setErr('Could not save.')
    } finally {
      setSaving(false)
    }
  }

  const hint =
    display.source === 'api' ? 'Inferred from API / file tags' :
      display.source === 'catalog' ? 'Inferred from catalog match (e.g. Apple Music / Deezer)' :
        display.source === 'tag' ? 'From your music meta-tag' :
          null

  const inferredMuted = display.source === 'api' || display.source === 'catalog'

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start gap-2 rounded-[14px] border border-border/55 bg-bg-3/40 px-2.5 py-1.5 text-left transition-colors hover:border-accent/35 hover:bg-bg-3/65"
        aria-expanded={open}
      >
        <span className="mt-0.5 shrink-0 text-[9px] font-semibold uppercase leading-none tracking-[0.14em] text-text-2/55">
          Genre
        </span>
        <div className="min-w-0 flex-1">
          {display.label ? (
            <p
              className={`text-[13px] font-semibold leading-tight tracking-tight ${
                inferredMuted ? 'text-text-2/88' : 'text-text'
              }`}
            >
              {display.label}
            </p>
          ) : (
            <p className="text-[12px] leading-tight text-text-2/75">Tap to set genre</p>
          )}
          {hint ? <p className="mt-0.5 text-[9px] leading-tight text-text-2/48">{hint}</p> : null}
        </div>
      </button>
      {open && panelPos && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              className="rounded-[14px] border border-border/80 bg-bg-2 p-3 shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
              style={{
                position: 'fixed',
                top: panelPos.top,
                left: panelPos.left,
                width: panelPos.width,
                zIndex: 130,
              }}
            >
              {genreGuesses.length > 0 ? (
                <div className="mb-2 space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-text-2/55">
                    Suggested from metadata
                  </p>
                  <div className="flex flex-col gap-1">
                    {genreGuesses.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        className="rounded-[10px] border border-border/55 bg-bg-3/45 px-2 py-1.5 text-left transition-colors hover:border-accent/35 hover:bg-bg-3/75"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setDraft(g.applyLabel)}
                      >
                        <span className="block text-[12px] font-medium text-text">{g.titleLine}</span>
                        {g.hintLine ? (
                          <span className="mt-0.5 block text-[10px] leading-snug text-text-2/65">{g.hintLine}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <label className="text-[11px] text-text-2" htmlFor={`${uid}-genre-input`}>
                Your genre label
              </label>
              <div className="relative mt-1">
                <input
                  id={`${uid}-genre-input`}
                  type="text"
                  role="combobox"
                  aria-expanded={filteredGenreSuggestions.length > 0}
                  aria-controls={filteredGenreSuggestions.length > 0 ? listboxId : undefined}
                  aria-autocomplete="list"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Search genre tabs & tags, or type…"
                  autoComplete="off"
                  className="w-full rounded-[10px] border border-border/70 bg-bg-3/70 px-2.5 py-1.5 text-[13px] text-text outline-none focus:border-accent/45"
                />
                {filteredGenreSuggestions.length > 0 ? (
                  <ul
                    id={listboxId}
                    role="listbox"
                    className="absolute left-0 right-0 z-10 mt-1 max-h-40 overflow-auto rounded-[10px] border border-border/70 bg-bg-2 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
                  >
                    {filteredGenreSuggestions.map((pick) => (
                      <li key={pick.key} role="presentation">
                        <button
                          type="button"
                          role="option"
                          className="w-full px-2.5 py-1.5 text-left transition-colors hover:bg-bg-3/80"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setDraft(pick.label)}
                        >
                          <span className="block text-[13px] text-text">{pick.label}</span>
                          {pick.detail ? (
                            <span className="mt-0.5 block text-[10px] text-text-2/65">{pick.detail}</span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              {err ? <p className="mt-2 text-[11px] text-rose-300/90">{err}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persist(draft.trim() || null)}
                  className="rounded-full border border-border/70 bg-bg-3/80 px-3 py-1.5 text-[12px] font-medium text-text hover:border-accent/40 disabled:opacity-50"
                >
                  Save
                </button>
                {(info.library_genre || '').trim() ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => persist(null)}
                    className="rounded-full border border-border/55 px-3 py-1.5 text-[12px] text-text-2 hover:border-accent/30 disabled:opacity-50"
                  >
                    Clear saved
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setOpen(false)}
                  className="rounded-full px-3 py-1.5 text-[12px] text-text-2 hover:text-text"
                >
                  Cancel
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

function WatchChannelIdentityRow({ info, resolvedArtist }: { info: VideoInfo; resolvedArtist: string }) {
  const thumb = watchChannelThumbUrl(info)
  const initial = (info.uploader || info.uploader_id || resolvedArtist || '?').slice(0, 1).toUpperCase()
  const displayName = info.uploader || resolvedArtist || 'Channel'
  const viewsLine =
    formatViewCount(info.view_count) ||
    (info.upload_date != null && String(info.upload_date).trim()
      ? `Published ${String(info.upload_date)}`
      : '')

  const avatar = thumb ? (
    <img
      src={thumb}
      alt=""
      className="h-8 w-8 max-h-8 max-w-8 shrink-0 rounded-full border border-border/50 object-cover"
    />
  ) : (
    <span className="flex h-8 w-8 max-h-8 max-w-8 shrink-0 items-center justify-center rounded-full border border-border/50 bg-bg-3 text-[11px] font-semibold text-text-2">
      {initial}
    </span>
  )

  const meta = (
    <div className="min-w-0 flex-1">
      {info.uploader_id ? (
        <span className="block truncate text-[13px] font-semibold leading-tight text-text transition-colors group-hover:text-accent">
          {displayName}
        </span>
      ) : (
        <span className="block truncate text-[13px] font-semibold leading-tight text-text">{displayName}</span>
      )}
      <p className="mt-0.5 truncate text-[11px] leading-snug text-text-2">{viewsLine}</p>
    </div>
  )

  if (info.uploader_id) {
    return (
      <Link
        to={`/channel/${info.uploader_id}`}
        className="group flex w-full min-w-0 items-start gap-2 rounded-lg py-0.5 no-underline outline-none transition-colors hover:bg-bg-3/55 focus-visible:ring-2 focus-visible:ring-accent/50"
        title={info.uploader ? `Open channel: ${info.uploader}` : 'Open channel'}
        aria-label={info.uploader ? `Open channel: ${info.uploader}` : 'Open channel'}
      >
        {avatar}
        {meta}
      </Link>
    )
  }

  return (
    <div className="flex w-full min-w-0 items-start gap-2">
      {avatar}
      {meta}
    </div>
  )
}

export default function Watch({
  cinemaView = false,
  watchDeeplinkExpanded: _watchDeeplinkExpanded = false,
  playerOverlayMode = false,
}: {
  cinemaView?: boolean
  /** True when `/watch?v=` was opened without prior in-app navigation (see App). */
  watchDeeplinkExpanded?: boolean
  /** True when this instance renders in the fixed player stack (metadata below the video). */
  playerOverlayMode?: boolean
}) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const videoId = searchParams.get('v') || ''
  const playQueue = useQueueStore((s) => s.playQueue)
  const watchPageActionsHost = usePlayerStore((s) => s.watchPageActionsHost)
  const preferMusicChrome = usePlayerStore((s) => s.preferMusicChrome)
  const playerVideoId = usePlayerStore((s) => s.videoId)
  const playerMediaKind = usePlayerStore((s) => s.mediaKind)
  const navMusicMode = useSearchModeStore((s) => s.mode === 'music')

  const [info, setInfo] = useState<VideoInfo | null>(null)
  const [displayedVideoId, setDisplayedVideoId] = useState('')
  const [youtubeRecommendations, setYoutubeRecommendations] = useState<WatchRecommendation[]>([])
  const [musicApiRecommendations, setMusicApiRecommendations] = useState<WatchRecommendation[]>([])
  const [internalLibraryRecommendations, setInternalLibraryRecommendations] = useState<WatchRecommendation[]>([])
  const [savedFeedRecommendations, setSavedFeedRecommendations] = useState<WatchRecommendation[]>([])
  const [exploreRecommendations, setExploreRecommendations] = useState<WatchRecommendation[]>([])
  const [comments, setComments] = useState<Comment[]>([])
  const [commentsLoading, setCommentsLoading] = useState(false)
  const [commentsError, setCommentsError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [descExpanded, setDescExpanded] = useState(false)
  const [rating, setRating] = useState<VideoRating | null>(null)
  const [ratingLoading, setRatingLoading] = useState(false)
  const [overrideLoading, setOverrideLoading] = useState(false)
  const [listenLaterDone, setListenLaterDone] = useState(false)
  const [detailTab, setDetailTab] = useState<'upnext' | 'comments'>('upnext')
  const [musicFallback, setMusicFallback] = useState<MusicFallbackResponse | null>(null)
  const bandcampUrlFromDescriptionEarly = useMemo(
    () => bandcampLinkFromDescription(info?.description || ''),
    [info?.description],
  )
  const bandcampMergeContext = Boolean(
    bandcampUrlFromDescriptionEarly.trim() || (musicFallback?.bandcamp_url || '').trim(),
  )
  const watchRecMergeMode: 'default' | 'music' | 'bandcamp' = !info
    ? 'default'
    : bandcampMergeContext
      ? 'bandcamp'
      : info.playback_kind === 'music'
        ? 'music'
        : 'default'

  const watchExternalLinksPayload = useMemo((): WatchExternalLinksState | null => {
    if (!videoId || !watchPageActionsHost || !info) return null
    const bc = ((musicFallback?.bandcamp_url || '') || (bandcampUrlFromDescriptionEarly || '')).trim()
    const patreonFromDesc = pickExternalLink(extractDescriptionUrls(info.description || ''), [/patreon\.com/i])
    const isMt = info.playback_kind === 'music' && !info.is_music_video
    const creatorPatreon = !isMt ? (patreonFromDesc || '') : ''
    const pat = creatorPatreon.trim()
    if (!bc && !pat) return null
    return {
      bandcampUrl: bc || undefined,
      patreonUrl: pat || undefined,
    }
  }, [
    videoId,
    watchPageActionsHost,
    info,
    musicFallback?.bandcamp_url,
    bandcampUrlFromDescriptionEarly,
  ])

  useEffect(() => {
    usePlayerStore.getState().setWatchExternalLinks(watchExternalLinksPayload)
  }, [watchExternalLinksPayload])

  useEffect(() => () => {
    usePlayerStore.getState().setWatchExternalLinks(null)
  }, [])

  const recommendations = useMemo(
    () =>
      mergeWatchRecommendations(watchRecMergeMode, {
        musicApi: musicApiRecommendations,
        internalLibrary: internalLibraryRecommendations,
        savedFromFeed: savedFeedRecommendations,
        youtube: youtubeRecommendations,
        explore: exploreRecommendations,
      }),
    [
      watchRecMergeMode,
      musicApiRecommendations,
      internalLibraryRecommendations,
      savedFeedRecommendations,
      youtubeRecommendations,
      exploreRecommendations,
    ],
  )

  useEffect(() => {
    if (!videoId) return
    let cancelled = false

    async function load() {
      setLoading(true)
      setError(null)
      setMusicFallback(null)
      setComments([])
      setCommentsError(null)
      setRating(null)
      setDescExpanded(false)
      setDetailTab('upnext')
      setMusicApiRecommendations([])
      setInternalLibraryRecommendations([])
      setSavedFeedRecommendations([])
      setExploreRecommendations([])

      try {
        const meta = await api.videoInfo(videoId)
        if (cancelled) return
        setInfo(meta)
        setDisplayedVideoId(videoId)
        document.title = meta.title || 'YTFront'

        const skipInvidiousRecs = Boolean(bandcampLinkFromDescription(meta.description || ''))
        const recs = skipInvidiousRecs
          ? []
          : await api.recommendations(videoId).catch(() => [] as Recommendation[])
        if (cancelled) return
        setYoutubeRecommendations(recs.map(normalizeVideoRecommendation))

        api.saveRecs(videoId, meta.title)
          .then(() => {
            markFeedBatchesDirty()
            // Proactively recompute PPR scores and re-warm feed batches while the user
            // is still on the watch page, so returning to the feed is instant.
            api.recomputeFeed()
              .then(() => warmPreferredFeedBatches())
              .catch(() => {})
          })
          .catch(() => {})
        api.getRating(videoId).then((result) => {
          if (!cancelled) {
            setRating(result.rating)
            // Non-blocking: if the video is rated >= 6, run explore with enriched seeds
            // Seeds: the video itself + its channel + channels from the video's category
            if (result.rating != null && result.rating >= 6) {
              if (bandcampLinkFromDescription(meta.description || '')) return
              ;(async () => {
                const seeds: { type: string; id: string }[] = [{ type: 'video', id: videoId }]
                if (meta.uploader_id) seeds.push({ type: 'channel', id: meta.uploader_id })
                try {
                  const asgn = await catApi.videoAssignment(videoId)
                  if (asgn.category?.id) {
                    const catChannels = await catApi.channelIds(asgn.category.id, true)
                    for (const cid of catChannels.slice(0, 10)) {
                      seeds.push({ type: 'channel', id: cid })
                    }
                  }
                } catch {}
                const results = await api.explore(seeds, 20)
                if (cancelled) return
                const exploreRecs: WatchRecommendation[] = (results as ExploreResult[]).map((r) => ({
                  videoId: r.video_id,
                  title: r.title,
                  author: r.author,
                  authorId: r.author_id,
                  lengthSeconds: r.duration,
                  videoThumbnails: r.thumbnail ? [{ url: r.thumbnail, quality: 'high' as const }] : [],
                  sourceKind: 'explore' as const,
                  isExploreMatch: true,
                }))
                setExploreRecommendations(exploreRecs)
              })().catch(() => {})
            }
          }
        }).catch(() => {})
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
      document.title = 'YTFront'
    }
  }, [videoId])

  useEffect(() => {
    if (!info || displayedVideoId !== videoId) return
    const shouldLoadMusicRecs =
      info.playback_kind === 'music'
      || Boolean(bandcampLinkFromDescription(info.description || ''))
      || Boolean((musicFallback?.bandcamp_url || '').trim())
    if (!shouldLoadMusicRecs) {
      setMusicApiRecommendations([])
      return
    }

    let cancelled = false

    const bandcampSeed =
      bandcampUrlFromDescriptionEarly.trim() || (musicFallback?.bandcamp_url || '').trim()
    api
      .musicRecommendations(videoId, bandcampSeed ? { bandcamp_url: bandcampSeed } : {})
      .then((result) => {
        if (cancelled) return
        const normalized = result
          .map(normalizeMusicRecommendation)
          .filter((rec): rec is WatchRecommendation => rec != null)
        setMusicApiRecommendations(normalized)
      })
      .catch(() => {
        if (!cancelled) setMusicApiRecommendations([])
      })

    return () => {
      cancelled = true
    }
  }, [displayedVideoId, info, videoId, musicFallback?.bandcamp_url])

  useEffect(() => {
    if (!info || displayedVideoId !== videoId) return
    const shouldLoadMusicRecs =
      info.playback_kind === 'music'
      || Boolean(bandcampLinkFromDescription(info.description || ''))
      || Boolean((musicFallback?.bandcamp_url || '').trim())
    if (!shouldLoadMusicRecs) {
      setInternalLibraryRecommendations([])
      return
    }

    let cancelled = false
    api
      .musicLibrary({ kind: 'recommended', source_video_id: videoId, per_page: 28, sort: 'rating' })
      .then((res) => {
        if (cancelled) return
        const rows = (res.items || [])
          .map(normalizeMusicLibraryItem)
          .filter((rec): rec is WatchRecommendation => rec != null)
        setInternalLibraryRecommendations(rows)
      })
      .catch(() => {
        if (!cancelled) setInternalLibraryRecommendations([])
      })

    return () => {
      cancelled = true
    }
  }, [displayedVideoId, info, videoId, musicFallback?.bandcamp_url])

  useEffect(() => {
    if (!info || displayedVideoId !== videoId) return
    let cancelled = false
    api
      .feedRecommendationsForSource(videoId, 28)
      .then((rows) => {
        if (cancelled) return
        setSavedFeedRecommendations(
          rows.map(normalizeFeedSavedRow).filter((rec): rec is WatchRecommendation => rec != null),
        )
      })
      .catch(() => {
        if (!cancelled) setSavedFeedRecommendations([])
      })
    return () => {
      cancelled = true
    }
  }, [displayedVideoId, info, videoId])

  /** Drop Invidious/explore buckets when Bandcamp context appears (e.g. only from `/music/fallback` after load). */
  useEffect(() => {
    if (!info || displayedVideoId !== videoId) return
    if (!bandcampMergeContext) return
    setYoutubeRecommendations([])
    setExploreRecommendations([])
  }, [bandcampMergeContext, info, displayedVideoId, videoId])

  useEffect(() => {
    if (!info || displayedVideoId !== videoId) return
    if (info.playback_kind !== 'music' || info.is_music_video) {
      setMusicFallback(null)
      return
    }

    let cancelled = false

    api.musicFallback({
      video_id: videoId,
      title: info.track || info.title,
      artist: info.artist || info.uploader || '',
    }).then((result) => {
      if (!cancelled) setMusicFallback(result)
    }).catch(() => {
      if (!cancelled) setMusicFallback(null)
    })

    return () => {
      cancelled = true
    }
  }, [displayedVideoId, info, videoId])

  async function loadComments() {
    if (comments.length > 0) return
    setCommentsLoading(true)
    setCommentsError(null)
    try {
      const data = await api.comments(videoId)
      setComments(data.comments || [])
    } catch (e: unknown) {
      setCommentsError(e instanceof Error ? e.message : 'Failed')
    } finally {
      setCommentsLoading(false)
    }
  }

  function playWithRecs() {
    if (!info) return
    const ytRecs = recommendations.filter((rec) => /^[\w-]{11}$/.test(rec.videoId))
    const all: QueueItem[] = [
      { videoId, title: info.track || info.title, thumbnail: info.cover_art || info.thumbnail, author: info.artist || info.uploader },
      ...ytRecs.map((rec) => ({
        videoId: rec.videoId,
        title: rec.title,
        thumbnail: rec.videoThumbnails?.[0]?.url,
        duration: rec.lengthSeconds,
        author: rec.author,
      })),
    ]
    playQueue(all, 0)
  }

  async function applyStarRating(next: number | null) {
    if (ratingLoading) return
    setRatingLoading(true)
    try {
      if (next == null) {
        await api.removeRating(videoId)
        setRating(null)
      } else {
        await api.setRating(videoId, next)
        setRating(next)
      }
    } catch (e) {
      console.error('Rating error:', e)
    } finally {
      setRatingLoading(false)
    }
  }

  async function handleToggleMusicVideo() {
    if (overrideLoading || !info) return
    setOverrideLoading(true)
    try {
      if (info.is_music_video) {
        await api.clearMediaOverride(videoId)
      } else {
        await api.setMediaOverride(videoId, 'music_video')
      }
      const updated = await api.videoInfo(videoId)
      setInfo(updated)
      if (updated.playback_kind !== 'music') {
        try {
          if (bandcampLinkFromDescription(updated.description || '')) {
            setYoutubeRecommendations([])
          } else {
            const recs = await api.recommendations(videoId)
            setYoutubeRecommendations(recs.map(normalizeVideoRecommendation))
          }
        } catch {
          setYoutubeRecommendations([])
        }
      }
    } catch (e) {
      console.error('Media override error:', e)
    } finally {
      setOverrideLoading(false)
    }
  }

  async function addToNamedPlaylist(playlistTitle: string, done: (v: boolean) => void) {
    if (!info) return
    try {
      const playlists = await api.localPlaylists()
      let pl = playlists.find((p) => p.title === playlistTitle)
      if (!pl) pl = await api.createPlaylist(playlistTitle)
      await api.addToPlaylist(pl.id, {
        video_id: videoId,
        title: info.title,
        thumbnail: info.cover_art || info.thumbnail || undefined,
        duration: info.duration,
        author: info.uploader || undefined,
        author_id: info.uploader_id || undefined,
      })
      done(true)
      window.setTimeout(() => done(false), 2000)
    } catch { /* ignore */ }
  }

  function seekFromDescription(time: number) {
    window.dispatchEvent(new CustomEvent('ytfront:seek', {
      detail: { videoId, time },
    }))
  }

  if (!videoId) return <div className="page-container"><p className="text-text-2">No video selected.</p></div>

  /** Portal into `Player` watch action host whenever the player exposes it (including mini dock on /watch). */
  const useInPlayerWatchOverlays = Boolean(watchPageActionsHost)

  const descriptionText = info?.description || ''
  const descriptionUrls = useMemo(() => extractDescriptionUrls(descriptionText), [descriptionText])
  const patreonUrl = useMemo(
    () => pickExternalLink(descriptionUrls, [/patreon\.com/i]),
    [descriptionUrls],
  )
  const merchUrlFromDescription = useMemo(
    () => pickExternalLink(descriptionUrls, [
      /(?:shop|store|merch)\b/i,
      /shopify\.com/i,
      /bigcartel\.com/i,
      /spring\.link/i,
      /teespring\.com/i,
    ]),
    [descriptionUrls],
  )
  const isMusicTrack = info?.playback_kind === 'music' && !info?.is_music_video
  /**
   * Hide duplicate title/channel under the player when the shell uses music chrome for this video
   * (matches `App.tsx`: `playerMediaKind === 'music' || navSearchMusic`).
   */
  const playerShowsMusicChromeForWatch = Boolean(
    videoId && playerVideoId === videoId && (playerMediaKind === 'music' || navMusicMode),
  )
  const hideWatchTitleAndChannel = Boolean(isMusicTrack || preferMusicChrome || playerShowsMusicChromeForWatch)
  /** Prefer Invidious/yt-dlp tags, then /music/fallback enrichment (Bandcamp / search hints). */
  const resolvedArtist = (info?.artist || musicFallback?.artist || '').trim()
  const resolvedAlbum = (info?.album || musicFallback?.album || '').trim()
  const resolvedTrack = (info?.track || musicFallback?.track || '').trim()
  const musicArtistUrl = isMusicTrack && resolvedArtist ? musicArtistPath(resolvedArtist) : ''
  const albumPageUrl = isMusicTrack ? musicAlbumLookupPath(resolvedAlbum || undefined, resolvedArtist || undefined) : ''
  const bandcampUrl = musicFallback?.bandcamp_url || bandcampUrlFromDescriptionEarly
  /** Music merch opens from the artist page; non-music keeps description shop links here. */
  const merchUrl = !isMusicTrack ? merchUrlFromDescription : ''
  const creatorPatreonUrl = !isMusicTrack ? (patreonUrl || '') : ''
  const hasYoutubeDescription = descriptionText.trim().length > 0
  const hasDescriptionTimestamps = descriptionHasTimestamps(descriptionText)
  const canExpandDescription = descriptionText.length > 320 || descriptionText.split(/\r?\n/).length > 6
  const generatedTrackMarkers = hasDescriptionTimestamps ? [] : (info?.album_track_markers || [])
  const showDetailsCard = isMusicTrack || (!isMusicTrack && hasYoutubeDescription) || generatedTrackMarkers.length > 0
  const watchShellPrimary = playerOverlayMode
    ? 'mx-auto w-full min-w-0 max-w-none px-3 pb-4 pt-0 sm:px-4 sm:pb-5 lg:px-5'
    : `page-container mx-auto w-full min-w-0 ${cinemaView ? 'max-w-[1180px] pt-3 sm:pt-4' : 'max-w-[1400px]'}`
  const watchShellSecondary = playerOverlayMode
    ? 'mx-auto w-full min-w-0 max-w-none px-3 pb-6 pt-0 sm:px-4 lg:px-5'
    : `page-container mx-auto w-full min-w-0 pt-0 ${cinemaView ? 'max-w-[1180px]' : 'max-w-[1400px]'}`

  return (
    <>
      <div className={watchShellPrimary}>
        <div className={`grid w-full min-w-0 grid-cols-1 ${playerOverlayMode ? 'gap-3' : 'gap-4'}`}>
          <div className="flex w-full min-w-0 flex-col gap-3">
            {loading && !info ? <div className="spinner">Loading...</div> : null}
            {error ? <div className="error-box">{error}</div> : null}

            {info && (
              <>
                {showDetailsCard ? (
                  <SectionCard className="flex w-full min-w-0 flex-col gap-3">
                    {info ? (
                      <>
                        {!hideWatchTitleAndChannel && info.title?.trim() ? (
                          <header className="relative w-full min-w-0 shrink-0 pl-3.5">
                            <span
                              className="absolute left-0 top-0.5 bottom-0.5 w-[3px] rounded-full bg-accent shadow-[0_0_14px_rgb(var(--color-accent)_/_0.38)]"
                              aria-hidden
                            />
                            <h2 className="text-[1.1rem] font-semibold leading-[1.25] tracking-[-0.03em] text-text sm:text-[1.3rem]">
                              {info.title.trim()}
                            </h2>
                          </header>
                        ) : null}
                        {!hideWatchTitleAndChannel ? (
                          <WatchChannelIdentityRow info={info} resolvedArtist={resolvedArtist} />
                        ) : null}
                        <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5">
                          <WatchLaterButton videoId={videoId} variant="pill" />
                          <VideoOrganizerButton
                            video={{
                              video_id: videoId,
                              title: isMusicTrack ? (info.track || info.title) : info.title,
                              thumbnail: isMusicTrack ? (info.cover_art || info.thumbnail) : info.thumbnail,
                              duration: info.duration,
                              author: isMusicTrack ? (info.artist || info.uploader) : info.uploader,
                              author_id: info.uploader_id,
                            }}
                            iconOnly
                            buttonClassName={WATCH_YT_EXTRAS_ICON}
                          />
                          <WatchMusicStarRating
                            rating={rating}
                            ratingLoading={ratingLoading}
                            onApply={applyStarRating}
                            ratingPanelSide="bottom"
                            triggerClassName={`${WATCH_YT_ACTION_PILL} !min-h-7 border-0 shadow-none`}
                          />
                          {isMusicTrack ? (
                            <button
                              type="button"
                              className={
                                listenLaterDone
                                  ? `${WATCH_YT_ACTION_PILL} bg-emerald-500/18 text-emerald-100 hover:bg-emerald-500/24`
                                  : WATCH_YT_ACTION_PILL
                              }
                              onClick={() => addToNamedPlaylist('Listen Later', setListenLaterDone)}
                              disabled={listenLaterDone}
                              title={listenLaterDone ? 'Saved to Listen Later' : 'Listen Later'}
                              aria-label={listenLaterDone ? 'Saved to Listen Later' : 'Add to Listen Later playlist'}
                            >
                              <WatchHeadphonesIcon className="h-3.5 w-3.5" />
                              <span>{listenLaterDone ? 'Saved' : 'Listen later'}</span>
                            </button>
                          ) : null}
                          <a
                            href={`https://www.youtube.com/watch?v=${videoId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={WATCH_YT_EXTRAS_ICON}
                            title="Open on YouTube"
                            aria-label="Open on YouTube"
                          >
                            <WatchYoutubeGlyph />
                          </a>
                        </div>
                        {!useInPlayerWatchOverlays ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {merchUrl ? (
                              <a
                                href={merchUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={WATCH_YT_EXTRAS_ICON}
                                title="Merch or store"
                                aria-label="Merch or store (from description)"
                              >
                                <WatchCartIcon />
                              </a>
                            ) : null}
                            {creatorPatreonUrl ? (
                              <a
                                href={creatorPatreonUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={WATCH_YT_EXTRAS_ICON}
                                title="Support this creator on Patreon (opens Patreon)"
                                aria-label="Open Patreon link from description"
                              >
                                <WatchPatreonIcon />
                              </a>
                            ) : null}
                            <button
                              type="button"
                              className={WATCH_YT_EXTRAS_ICON}
                              onClick={handleToggleMusicVideo}
                              disabled={overrideLoading}
                              title={info.is_music_video ? 'Unmark as music video' : 'Mark as music video'}
                              aria-label={info.is_music_video ? 'Unmark as music video' : 'Mark as music video'}
                            >
                              <WatchFilmStripIcon className="h-5 w-5" />
                            </button>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                    {isMusicTrack && info ? (
                      <div className="flex flex-col gap-3">
                        {resolvedTrack ? (
                          <p className="text-[15px] font-semibold leading-snug tracking-tight text-text">{resolvedTrack}</p>
                        ) : null}
                        {(resolvedArtist || resolvedAlbum) ? (
                          <div className="flex flex-col gap-1.5">
                            {resolvedArtist ? (
                              musicArtistUrl ? (
                                <WatchMusicArtistPill artist={resolvedArtist} />
                              ) : (
                                <span className={`${WATCH_MUSIC_META_PILL} cursor-default font-semibold opacity-90`}>
                                  <WatchUserIcon className="h-[15px] w-[15px] shrink-0 text-text-2/45" />
                                  <span className="min-w-0 truncate">{resolvedArtist}</span>
                                </span>
                              )
                            ) : null}
                            {resolvedAlbum ? (
                              albumPageUrl ? (
                                <Link
                                  to={albumPageUrl}
                                  title="Open album page"
                                  className={`${WATCH_MUSIC_META_PILL_MUTED} max-w-full`}
                                >
                                  <WatchDiscIcon className="h-[14px] w-[14px] shrink-0 text-text-2/45" />
                                  <span className="min-w-0 truncate">{resolvedAlbum}</span>
                                </Link>
                              ) : (
                                <span className={`${WATCH_MUSIC_META_PILL_MUTED} max-w-full cursor-default`}>
                                  <WatchDiscIcon className="h-[14px] w-[14px] shrink-0 text-text-2/40" />
                                  <span className="min-w-0 truncate">{resolvedAlbum}</span>
                                </span>
                              )
                            ) : null}
                          </div>
                        ) : null}
                        <WatchMusicGenreBlock videoId={videoId} info={info} onUpdated={setInfo} />
                        {musicFallback?.source ? (
                          <p className="text-[10px] text-text-2/80">
                            Lookup ref: {musicFallback.source}
                            {musicFallback.query ? ` · ${musicFallback.query}` : ''}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {!isMusicTrack && hasYoutubeDescription ? (
                      <>
                        <div
                          className={`relative overflow-hidden transition-[max-height] duration-300 ease-out motion-reduce:transition-none ${
                            descExpanded ? 'max-h-[min(100rem,8000px)]' : 'max-h-24'
                          }`}
                        >
                          <div className="space-y-2 text-[13px] leading-relaxed text-text-2">
                            {descriptionText.split(/\r?\n/).map((line, index) => (
                              <p key={`desc-line-${index}`} className="whitespace-pre-wrap break-words">
                                {renderDescriptionLine(line, seekFromDescription, `desc-line-${index}`)}
                              </p>
                            ))}
                          </div>
                          {!descExpanded && canExpandDescription ? (
                            <div
                              className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-14 bg-gradient-to-t from-bg-2 from-[18%] via-bg-2/90 via-55% to-transparent"
                              aria-hidden
                            />
                          ) : null}
                        </div>
                        {canExpandDescription ? (
                          <button
                            type="button"
                            className="bg-transparent px-0 py-1 text-xs text-accent"
                            onClick={() => setDescExpanded((value) => !value)}
                          >
                            {descExpanded ? 'Show less' : 'Show more'}
                          </button>
                        ) : null}
                      </>
                    ) : null}

                    {generatedTrackMarkers.length > 0 ? (
                      <div className="rounded-[18px] border border-border/80 bg-bg-2/70 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-[11px] uppercase tracking-[0.18em] text-text-2">Generated track list</p>
                            <p className="mt-1 text-[12px] text-text-2">
                              Built from {info?.album_track_markers_source || 'music metadata'} because the description has no timestamps.
                            </p>
                          </div>
                        </div>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {generatedTrackMarkers.map((marker) => (
                            <button
                              key={`${marker.index}-${marker.start}`}
                              type="button"
                              className="flex items-center gap-3 rounded-[14px] border border-border/80 bg-bg-3/70 px-3 py-2 text-left transition-colors hover:border-accent/35 hover:text-text"
                              onClick={() => seekFromDescription(marker.start)}
                            >
                              <span className="rounded-full border border-border px-2 py-1 text-[11px] font-medium text-text-2">
                                {formatTimestamp(marker.start)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] font-medium text-text">{marker.title}</span>
                                <span className="block text-[11px] text-text-2">Track {marker.index}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </SectionCard>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      {info && (
        <div className={watchShellSecondary}>
          <SectionCard className="w-full min-w-0">
            <SectionTitle title="More" />
            <div className="mt-3">
              <SegmentedBar
                value={detailTab}
                onChange={(value) => {
                  setDetailTab(value)
                  if (value === 'comments') loadComments()
                }}
                options={[
                  { id: 'upnext', label: `Up next (${recommendations.length})` },
                  { id: 'comments', label: `Comments${comments.length > 0 ? ` (${comments.length})` : ''}` },
                ]}
              />
            </div>

            {detailTab === 'upnext' ? (
              <div className="mt-4">
                {recommendations.length > 0 ? (
                  <div className="video-grid">
                    {recommendations.map((rec) => (
                      <RecommendationCard
                        key={rec.videoId}
                        rec={rec}
                        onPlay={() => {
                          if (isMusicBandcampExternalRec(rec)) {
                            const url = bandcampHref(rec)
                            if (url) window.open(url, '_blank', 'noopener,noreferrer')
                            return
                          }
                          navigate(`/watch?v=${rec.videoId}`, { replace: true })
                        }}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-[13px] text-text-2">No recommendations available for this video.</p>
                )}
              </div>
            ) : (
              <div className="mt-4">
                {commentsLoading && <div className="spinner">Loading comments...</div>}
                {commentsError && <div className="error-box">{commentsError}</div>}
                {!commentsLoading && !commentsError && comments.length === 0 && (
                  <p className="py-4 text-[13px] text-text-2">No comments found.</p>
                )}
                {comments.length > 0 && (
                  <div className="flex flex-col gap-4">
                    {comments.map((comment, index) => (
                      <div
                        key={index}
                        className={`flex flex-col gap-1.5 ${comment.is_pinned ? 'rounded-[20px] border border-border bg-bg-2 p-3' : ''}`}
                      >
                        <div className="flex items-center gap-2">
                          {comment.author_thumbnail ? (
                            <img src={comment.author_thumbnail} alt="" className="h-7 w-7 flex-shrink-0 rounded-full object-cover" />
                          ) : (
                            <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-bg-3 text-[13px] font-semibold text-text-2">
                              {comment.author?.[0] || '?'}
                            </div>
                          )}
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold">{comment.author}</span>
                            {comment.time_text && <span className="text-[11px] text-text-2">{comment.time_text}</span>}
                          </div>
                          {comment.is_pinned && (
                            <span className="ml-auto rounded-[10px] bg-bg-3 px-1.5 py-px text-[10px] text-text-2">
                              Pinned
                            </span>
                          )}
                        </div>
                        <div className="whitespace-pre-wrap text-[13px] leading-relaxed">{comment.text}</div>
                        <div className="flex items-center gap-2">
                          {comment.likes > 0 && <span className="text-xs text-text-2">&uarr; {formatLikes(comment.likes)}</span>}
                          {comment.is_hearted && <span className="text-sm text-accent">&hearts;</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </SectionCard>
        </div>
      )}
    </>
  )
}
