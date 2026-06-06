import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueueStore } from '../stores/queue'
import type { QueueItem } from '../types'
import WatchLaterButton from './WatchLaterButton'
import VideoOrganizerButton from './VideoOrganizerButton'
import CardOverflowMenu, { cardMenuItemClass, cardMenuIconClass } from './CardOverflowMenu'
import CardRatingButton from './CardRatingButton'
import { QueueIcon, NextIcon } from './VideoCard'
import type { CategoryRef } from '../types'

export interface CardActionVideo {
  videoId: string
  title?: string
  thumbnail?: string
  duration?: number
  author?: string
  authorId?: string | null
}

/**
 * Uniform video-card action bar: [Watch Later] [Organize] …… [rightSlot] [⋯].
 * ⋯ = (extraOverflow) · Queue · Play next · (Organize when folded) · Rating · (context action).
 * Feed passes `rightSlot` (like/dislike) and `extraOverflow` (Why); other cards pass `context`.
 */
export default function CardActions({
  video,
  watchLater = true,
  rating = true,
  initialRating,
  onRatingChange,
  onCategoryChange,
  rightSlot,
  extraOverflow,
  context,
}: {
  video: CardActionVideo
  watchLater?: boolean
  rating?: boolean
  initialRating?: number | null
  onRatingChange?: (rating: number | null) => void
  onCategoryChange?: (category: CategoryRef | null) => void
  rightSlot?: ReactNode
  extraOverflow?: (close: () => void) => ReactNode
  context?: { label: string; onClick: () => void; danger?: boolean }
}) {
  const addToQueue = useQueueStore((s) => s.addToQueue)
  const playNext = useQueueStore((s) => s.playNext)
  const barRef = useRef<HTMLDivElement>(null)
  const [roomForOrganize, setRoomForOrganize] = useState(true)

  useEffect(() => {
    const el = barRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setRoomForOrganize(el.clientWidth >= 300))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const queueItem: QueueItem = {
    videoId: video.videoId,
    title: video.title ?? '',
    thumbnail: video.thumbnail,
    duration: video.duration,
    author: video.author,
  }
  const organizerVideo = {
    video_id: video.videoId,
    title: video.title ?? '',
    thumbnail: video.thumbnail,
    duration: video.duration,
    author: video.author,
    author_id: video.authorId ?? undefined,
  }
  const organizePill =
    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-bg-3/70 px-2.5 text-[11px] font-medium text-text-2 transition-colors hover:border-accent/35 hover:text-text'

  return (
    <div ref={barRef} className="flex w-full min-w-0 items-center gap-1.5">
      {watchLater ? <WatchLaterButton videoId={video.videoId} variant="labeled" /> : null}
      {roomForOrganize ? (
        <VideoOrganizerButton iconOnly video={organizerVideo} label="Organize" onCategoryChange={onCategoryChange} buttonClassName={organizePill} />
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {rightSlot}
        <CardOverflowMenu title="More actions">
          {(close) => (
            <>
              {extraOverflow ? extraOverflow(close) : null}
              <button type="button" role="menuitem" className={cardMenuItemClass} onClick={() => { addToQueue(queueItem); close() }}>
                <span className={cardMenuIconClass}><QueueIcon /></span><span>Add to queue</span>
              </button>
              <button type="button" role="menuitem" className={cardMenuItemClass} onClick={() => { playNext(queueItem); close() }}>
                <span className={cardMenuIconClass}><NextIcon /></span><span>Play next</span>
              </button>
              {!roomForOrganize ? (
                <VideoOrganizerButton iconOnly video={organizerVideo} label="Organize" onPanelOpen={close} onCategoryChange={onCategoryChange} buttonClassName={cardMenuItemClass} />
              ) : null}
              {rating ? (
                <div className="mt-1 flex items-center gap-2 border-t border-border/50 px-3 pb-1 pt-2.5">
                  <span className="text-[11px] font-medium text-text-2">Rating</span>
                  <span className="ml-auto"><CardRatingButton videoId={video.videoId} initialRating={initialRating} onChange={onRatingChange} /></span>
                </div>
              ) : null}
              {context ? (
                <button
                  type="button"
                  role="menuitem"
                  className={`${cardMenuItemClass} ${context.danger ? '!text-red-300 hover:!text-red-200' : ''}`}
                  onClick={() => { context.onClick(); close() }}
                >
                  <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[13px] leading-none">{context.danger ? '✕' : '+'}</span>
                  <span>{context.label}</span>
                </button>
              ) : null}
            </>
          )}
        </CardOverflowMenu>
      </div>
    </div>
  )
}
