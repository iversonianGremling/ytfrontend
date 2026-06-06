import { useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQueueStore } from '../stores/queue'
import type { InvidiousVideo, QueueItem, Storyboard } from '../types'
import { fetchStoryboard as fetchSb, sbFrame } from '../lib/storyboard'
import CategoryToggle from './CategoryToggle'
import { useCategoryPanel } from '../stores/categoryPanel'
import { unlockAutoplay } from './Player'

interface VideoCardProps {
  video: InvidiousVideo
  onPlay?: () => void
  meta?: ReactNode
  actions?: ReactNode
  /** When set, fully replaces the built-in Queue/Next + actions row (new overflow-menu model). */
  actionBar?: ReactNode
  actionStyle?: 'default' | 'icon'
  metaSecondary?: 'duration' | 'published'
  /** Client-only “already watched” mark (e.g. feed dislike menu); shows a small thumbnail badge when visible. */
  markedWatchedLocally?: boolean
}

const actionButtonClass = 'inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full border border-border bg-bg-3/70 px-3 py-1.5 text-[11px] font-medium text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text'
const actionIconButtonClass = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 text-text-2 transition-colors duration-200 hover:bg-bg-3/80 hover:text-text'

function formatDuration(secs?: number): string {
  if (!secs) return ''
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

function formatViews(n?: number): string {
  if (!n) return ''
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B views`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M views`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K views`
  return `${n} views`
}

function formatPublishedDate(epochSeconds?: number): string {
  if (!epochSeconds) return ''
  return new Date(epochSeconds * 1000).toLocaleDateString()
}

/** YouTube-style “2 years ago” (past uploads). */
function formatPublishedRelative(epochSeconds?: number): string {
  if (!epochSeconds) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - epochSeconds * 1000) / 1000))
  if (diffSec < 10) return 'just now'
  try {
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
    if (diffSec < 60) return rtf.format(-diffSec, 'second')
    const diffMin = Math.floor(diffSec / 60)
    if (diffMin < 60) return rtf.format(-diffMin, 'minute')
    const diffHr = Math.floor(diffSec / 3600)
    if (diffHr < 24) return rtf.format(-diffHr, 'hour')
    const diffDay = Math.floor(diffSec / 86400)
    if (diffDay < 7) return rtf.format(-diffDay, 'day')
    const diffWeek = Math.floor(diffSec / 604800)
    if (diffWeek < 5) return rtf.format(-diffWeek, 'week')
    const diffMonth = Math.floor(diffSec / 2629800)
    if (diffMonth < 12) return rtf.format(-diffMonth, 'month')
    const diffYear = Math.floor(diffSec / 31557600)
    return rtf.format(-diffYear, 'year')
  } catch {
    return formatPublishedDate(epochSeconds)
  }
}

function toQueueItem(v: InvidiousVideo): QueueItem {
  return {
    videoId: v.videoId,
    title: v.title,
    thumbnail: v.videoThumbnails?.[0]?.url,
    duration: v.lengthSeconds,
    author: v.author,
  }
}

interface FrameState {
  url: string
  col: number
  row: number
  sbW: number
  sbH: number
}

export function QueueIcon({ large = false }: { large?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className={large ? 'h-[14px] w-[14px]' : 'h-3.5 w-3.5'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4h7" />
      <path d="M2.5 8h7" />
      <path d="M2.5 12h7" />
      <path d="M12.5 5.5v5" />
      <path d="m10.5 8 2-2.5 2 2.5" />
    </svg>
  )
}

export function NextIcon({ large = false }: { large?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className={large ? 'h-[14px] w-[14px]' : 'h-3.5 w-3.5'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m3.5 4 5 4-5 4z" fill="currentColor" stroke="none" />
      <path d="m8.5 4 5 4-5 4z" fill="currentColor" stroke="none" />
      <path d="M13.5 4v8" />
    </svg>
  )
}

export default function VideoCard({
  video,
  onPlay,
  meta,
  actions,
  actionBar,
  actionStyle = 'default',
  metaSecondary = 'duration',
  markedWatchedLocally = false,
}: VideoCardProps) {
  const addToQueue = useQueueStore((s) => s.addToQueue)
  const playNext = useQueueStore((s) => s.playNext)
  const thumb =
    video.videoThumbnails?.find((candidate) => candidate.quality === 'high')?.url
    || video.videoThumbnails?.find((candidate) => candidate.quality === 'medium')?.url
    || video.videoThumbnails?.[0]?.url
  const catSelected = useCategoryPanel((s) => s.selected)

  const hoverDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cycleRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const frameIdxRef = useRef(0)
  const hoveringRef = useRef(false)
  const [previewFrame, setPreviewFrame] = useState<FrameState | null>(null)

  function startCycle(sb: Storyboard) {
    const step = Math.max(1, Math.floor(sb.count / 12))
    frameIdxRef.current = step

    function showFrame() {
      const frame = sbFrame(sb, frameIdxRef.current)
      setPreviewFrame({
        url: frame.url,
        col: frame.col,
        row: frame.row,
        sbW: sb.storyboardWidth,
        sbH: sb.storyboardHeight,
      })
    }

    showFrame()
    cycleRef.current = setInterval(() => {
      frameIdxRef.current = (frameIdxRef.current + step) % sb.count
      showFrame()
    }, 500)
  }

  function stopCycle() {
    hoveringRef.current = false
    if (hoverDelayRef.current) {
      clearTimeout(hoverDelayRef.current)
      hoverDelayRef.current = null
    }
    if (cycleRef.current) {
      clearInterval(cycleRef.current)
      cycleRef.current = null
    }
    setPreviewFrame(null)
  }

  function onMouseEnter() {
    hoveringRef.current = true
    hoverDelayRef.current = setTimeout(async () => {
      const sb = await fetchSb(video.videoId)
      if (hoveringRef.current && sb) startCycle(sb)
    }, 350)
  }

  function handleClick(e: MouseEvent) {
    if (e.ctrlKey || e.metaKey) return
    unlockAutoplay()
    if (onPlay) {
      e.preventDefault()
      onPlay()
    }
  }

  return (
    <article className="group flex flex-col gap-2 rounded-panel border border-border/80 bg-bg-2 p-2 fade-in-up shadow-[0_1px_2px_rgba(0,0,0,0.3)] transition-[color,background-color,border-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-[0_12px_30px_-12px_rgba(0,0,0,0.6)]">
      <Link to={`/watch?v=${video.videoId}`} onClick={handleClick} className="block">
        <div
          className="relative aspect-video overflow-hidden rounded-panel bg-bg-3"
          onMouseEnter={onMouseEnter}
          onMouseLeave={stopCycle}
        >
          {thumb ? (
            <img
              src={thumb}
              alt={video.title}
              loading="lazy"
              className={`h-full w-full object-cover transition-all duration-300 ${previewFrame ? 'opacity-0' : 'group-hover:scale-[1.02]'}`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-3xl text-text-2">
              ▶
            </div>
          )}
          {previewFrame ? (
            <div
              className="absolute inset-0 bg-no-repeat"
              style={{
                backgroundImage: `url(${previewFrame.url})`,
                backgroundSize: `${previewFrame.sbW * 100}% ${previewFrame.sbH * 100}%`,
                backgroundPosition: `${previewFrame.sbW > 1 ? (previewFrame.col / (previewFrame.sbW - 1)) * 100 : 0}% ${previewFrame.sbH > 1 ? (previewFrame.row / (previewFrame.sbH - 1)) * 100 : 0}%`,
              }}
            />
          ) : null}

          <div className="absolute inset-0 bg-gradient-to-t from-black/58 via-black/6 to-transparent" />

          {markedWatchedLocally ? (
            <span
              className="absolute left-2 top-2 z-10 max-w-[calc(100%-1rem)] truncate rounded-md bg-black/78 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-white/95"
              title="Marked as already watched (same hide-watched filter as history)"
            >
              Marked watched
            </span>
          ) : null}

          {video.lengthSeconds != null ? (
            <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
              {formatDuration(video.lengthSeconds)}
            </span>
          ) : null}

          {catSelected ? (
            <span className="absolute right-2 top-2 z-10">
              <CategoryToggle videoId={video.videoId} channelId={video.authorId} />
            </span>
          ) : null}
        </div>
      </Link>

      <div className="flex min-h-[112px] flex-col justify-between gap-3 px-1 pb-1">
        <div className="flex flex-col gap-2">
          <Link
            to={`/watch?v=${video.videoId}`}
            onClick={handleClick}
            className="line-clamp-2 text-[13px] font-semibold leading-[1.35] text-text"
          >
            {video.title}
          </Link>

          <div className="mt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-[11px]">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              {video.author ? (
                video.authorId ? (
                  <Link
                    to={`/channel/${video.authorId}`}
                    className="min-w-0 max-w-full shrink truncate font-medium text-text-2 hover:text-text"
                  >
                    {video.author}
                  </Link>
                ) : (
                  <span className="min-w-0 max-w-full shrink truncate font-medium text-text-2">
                    {video.author}
                  </span>
                )
              ) : null}
              {video.viewCount != null ? (
                <span className="shrink-0 text-text-2">{formatViews(video.viewCount)}</span>
              ) : null}
              {metaSecondary === 'duration' && video.lengthSeconds != null ? (
                <span className="shrink-0 text-text-2">{formatDuration(video.lengthSeconds)}</span>
              ) : null}
            </div>
            {(metaSecondary === 'published' && video.published != null) || meta ? (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
                {metaSecondary === 'published' && video.published != null ? (
                  <span
                    className="shrink-0 whitespace-nowrap text-right text-text-2"
                    title={formatPublishedDate(video.published)}
                  >
                    {formatPublishedRelative(video.published)}
                  </span>
                ) : null}
                {meta}
              </div>
            ) : null}
          </div>
        </div>

        {actionBar ? (
          <div className="flex w-full min-w-0 items-center gap-1.5">{actionBar}</div>
        ) : (
        <div className="flex w-full min-w-0 flex-nowrap items-center justify-between gap-0 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            className={actionStyle === 'icon' ? actionIconButtonClass : actionButtonClass}
            onClick={() => addToQueue(toQueueItem(video))}
            aria-label={`Add ${video.title} to queue`}
            title="Add to queue"
          >
            <QueueIcon large={actionStyle === 'icon'} />
            {actionStyle === 'icon' ? null : 'Queue'}
          </button>
          <button
            type="button"
            className={actionStyle === 'icon' ? actionIconButtonClass : actionButtonClass}
            onClick={() => playNext(toQueueItem(video))}
            aria-label={`Play ${video.title} next`}
            title="Play next"
          >
            <NextIcon large={actionStyle === 'icon'} />
            {actionStyle === 'icon' ? null : 'Next'}
          </button>
          {actions}
        </div>
        )}
      </div>
    </article>
  )
}
