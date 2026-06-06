import { useEffect, useState } from 'react'
import { catApi } from '../lib/api'
import type { ItemAssignment } from '../types'

export const WATCH_LATER_CATEGORY_NAME = 'Watch Later'

function matchesWatchLater(name: string | undefined): boolean {
  if (!name) return false
  return name.trim().toLowerCase() === WATCH_LATER_CATEGORY_NAME.toLowerCase()
}

function WatchLaterIcon({ className = 'h-[14px] w-[14px] shrink-0' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M12 9v4l2.5 1.5" />
    </svg>
  )
}

interface WatchLaterButtonProps {
  videoId: string
  className?: string
  /** `pill`: filled circular control (watch chrome). `icon`: compact square with transparent idle state (default). */
  variant?: 'icon' | 'pill' | 'labeled'
}

export default function WatchLaterButton({ videoId, className, variant = 'icon' }: WatchLaterButtonProps) {
  const [inWatchLater, setInWatchLater] = useState(false)
  const [watchLaterCatId, setWatchLaterCatId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const assignment = await catApi.videoAssignment(videoId) as ItemAssignment
        if (cancelled) return
        const cat = assignment.category
        if (cat && matchesWatchLater(cat.name)) {
          setInWatchLater(true)
          setWatchLaterCatId(cat.id)
        } else {
          setInWatchLater(false)
          setWatchLaterCatId(null)
        }
      } catch {
        if (!cancelled) {
          setInWatchLater(false)
          setWatchLaterCatId(null)
        }
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [videoId])

  async function ensureCategoryId(): Promise<number> {
    if (watchLaterCatId != null) return watchLaterCatId
    const results = await catApi.search(WATCH_LATER_CATEGORY_NAME, 25)
    const exact = results.find((c) => matchesWatchLater(c.name))
    if (exact) {
      setWatchLaterCatId(exact.id)
      return exact.id
    }
    const created = await catApi.create(WATCH_LATER_CATEGORY_NAME)
    setWatchLaterCatId(created.id)
    return created.id
  }

  async function handleClick() {
    if (loading) return
    setLoading(true)
    try {
      if (inWatchLater) {
        await catApi.removeVideoCategory(videoId)
        setInWatchLater(false)
      } else {
        const id = await ensureCategoryId()
        await catApi.setVideoCategory(videoId, id)
        setInWatchLater(true)
      }
    } catch (e) {
      console.error('Watch later:', e)
    } finally {
      setLoading(false)
    }
  }

  const active = inWatchLater
  const toneIcon = active
    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
    : 'border-transparent bg-transparent text-text-2 hover:bg-bg-3/80 hover:text-text'
  const tonePill = active
    ? '!border-0 bg-amber-500/18 text-amber-100 hover:bg-amber-500/24'
    : '!border-0 bg-bg-3 text-text hover:bg-bg-3/75'

  if (variant === 'labeled') {
    return (
      <button
        type="button"
        className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors duration-200 disabled:opacity-50 ${active ? 'border-amber-500/40 bg-amber-500/15 text-amber-200' : 'border-border bg-bg-3/70 text-text-2 hover:border-accent/35 hover:text-text'} ${className ?? ''}`}
        onClick={handleClick}
        disabled={loading}
        title={active ? 'Remove from Watch Later' : 'Save to Watch Later'}
        aria-label={active ? 'Remove from Watch Later category' : 'Add to Watch Later category'}
      >
        <WatchLaterIcon className="h-[14px] w-[14px] shrink-0" />
        <span>{active ? 'Saved' : 'Later'}</span>
      </button>
    )
  }

  if (variant === 'pill') {
    return (
      <button
        type="button"
        className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors duration-200 disabled:opacity-50 ${tonePill} ${className ?? ''}`}
        onClick={handleClick}
        disabled={loading}
        title={active ? 'Remove from Watch Later' : 'Save to Watch Later'}
        aria-label={active ? 'Remove from Watch Later category' : 'Add to Watch Later category'}
      >
        <WatchLaterIcon className="h-5 w-5 shrink-0" />
      </button>
    )
  }

  return (
    <button
      type="button"
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors duration-200 disabled:opacity-50 ${toneIcon} ${className ?? ''}`}
      onClick={handleClick}
      disabled={loading}
      title={active ? 'Remove from Watch Later' : 'Save to Watch Later'}
      aria-label={active ? 'Remove from Watch Later category' : 'Add to Watch Later category'}
    >
      <WatchLaterIcon className="h-4 w-4 shrink-0" />
    </button>
  )
}
