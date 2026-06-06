import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { catApi } from '../lib/api'
import type { CategoryRef, ItemAssignment, PlaylistVideo, TagInfo } from '../types'
import AddToPlaylist from './AddToPlaylist'
import CategoryPicker from './CategoryPicker'
import TagPicker from './TagPicker'

interface VideoOrganizerButtonProps {
  video: Partial<PlaylistVideo> & { video_id: string }
  onCategoryChange?: (category: CategoryRef | null) => void
  /** Merged into the trigger button `className` (e.g. full-width menu row). */
  buttonClassName?: string
  /** Called when the organize panel is opened (e.g. close a parent overflow menu). */
  onPanelOpen?: () => void
  /** Icon-only control (category, tags, playlist from panel). */
  iconOnly?: boolean
  /** Optional label rendered next to the icon (e.g. an overflow-menu row). */
  label?: ReactNode
  /**
   * `above` (default): panel opens upward — normal for triggers in page content.
   * `below`: panel opens downward — use for bottom sheets / dock menus to avoid overlapping content above.
   */
  panelPlacement?: 'above' | 'below'
}

function LibraryIcon({ large, dense }: { large?: boolean; dense?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={
        large
          ? 'h-8 w-8 shrink-0 sm:h-9 sm:w-9'
          : dense
            ? 'h-[14px] w-[14px] shrink-0'
            : 'h-[20px] w-[20px] shrink-0'
      }
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 4.5h11" />
      <path d="M3.5 7.5h9" />
      <path d="M4.5 10.5h7" />
      <path d="M5.5 13h5" />
    </svg>
  )
}

export default function VideoOrganizerButton({
  video,
  onCategoryChange,
  buttonClassName = '',
  onPanelOpen,
  iconOnly = false,
  label,
  panelPlacement = 'above',
}: VideoOrganizerButtonProps) {
  const [open, setOpen] = useState(false)
  const [showPlaylistModal, setShowPlaylistModal] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [category, setCategory] = useState<CategoryRef | null>(null)
  const [tags, setTags] = useState<TagInfo[]>([])
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  /** Viewport-fixed coordinates; panel is portaled to `body` so it is not clipped by overflow ancestors (e.g. feed card action row). */
  const [panelStyle, setPanelStyle] = useState<{ top: number; left: number } | null>(null)

  useEffect(() => {
    setOpen(false)
    setLoaded(false)
    setCategory(null)
    setTags([])
  }, [video.video_id])

  useEffect(() => {
    if (!open || loaded) return
    let cancelled = false

    async function loadAssignment() {
      try {
        const assignment = await catApi.videoAssignment(video.video_id) as ItemAssignment
        if (cancelled) return
        setCategory(assignment.category ?? null)
        setTags(assignment.tags ?? [])
      } catch {
        if (cancelled) return
        setCategory(null)
        setTags([])
      } finally {
        if (!cancelled) setLoaded(true)
      }
    }

    loadAssignment()
    return () => { cancelled = true }
  }, [loaded, open, video.video_id])

  useEffect(() => {
    function handlePointer(event: MouseEvent) {
      const target = event.target as Node
      if (rootRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      setOpen(false)
    }

    document.addEventListener('mousedown', handlePointer)
    return () => document.removeEventListener('mousedown', handlePointer)
  }, [])

  useLayoutEffect(() => {
    if (!open) {
      setPanelStyle(null)
      return
    }

    const gap = 8
    const viewportPadding = 16

    function updatePanelPosition() {
      const root = rootRef.current
      const panel = panelRef.current
      if (!root || !panel) return

      const rootRect = root.getBoundingClientRect()
      const panelRect = panel.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight

      let left = rootRect.right - panelRect.width
      left = Math.max(viewportPadding, Math.min(left, vw - viewportPadding - panelRect.width))

      let top: number
      if (panelPlacement === 'below') {
        top = rootRect.bottom + gap
      } else {
        top = rootRect.top - panelRect.height - gap
      }
      top = Math.max(viewportPadding, Math.min(top, vh - viewportPadding - panelRect.height))

      setPanelStyle({ top, left })
    }

    updatePanelPosition()

    const panel = panelRef.current
    const ro = panel ? new ResizeObserver(() => updatePanelPosition()) : null
    if (panel && ro) ro.observe(panel)

    window.addEventListener('resize', updatePanelPosition)
    window.addEventListener('scroll', updatePanelPosition, true)

    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', updatePanelPosition)
      window.removeEventListener('scroll', updatePanelPosition, true)
    }
  }, [open, panelPlacement, loaded])

  async function handleCategoryChange(nextCategory: CategoryRef | null) {
    if (nextCategory) {
      const result = await catApi.setVideoCategory(video.video_id, nextCategory.id) as ItemAssignment
      setCategory(result.category ?? nextCategory)
      onCategoryChange?.(result.category ?? nextCategory)
      return
    }

    await catApi.removeVideoCategory(video.video_id)
    setCategory(null)
    onCategoryChange?.(null)
  }

  async function handleTagsChange(nextTags: TagInfo[]) {
    const added = nextTags.find((tag) => !tags.find((existing) => existing.id === tag.id))
    const removed = tags.find((tag) => !nextTags.find((existing) => existing.id === tag.id))

    if (added) {
      const result = await catApi.addVideoTag(video.video_id, added.id) as ItemAssignment
      setTags(result.tags ?? nextTags)
      return
    }

    if (removed) {
      await catApi.removeVideoTag(video.video_id, removed.id)
      setTags((previous) => previous.filter((tag) => tag.id !== removed.id))
    }
  }

  return (
    <>
      <div ref={rootRef} className={`relative ${iconOnly ? 'shrink-0' : ''}`}>
        <button
          type="button"
          className={
            iconOnly
              ? (buttonClassName?.trim()
                ? buttonClassName.trim()
                : 'flex h-8 w-8 shrink-0 items-center justify-center border-0 bg-transparent text-text-2 transition-colors hover:text-text')
              : `inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-bg-3/70 text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text ${buttonClassName}`.trim()
          }
          onClick={() => {
            setOpen((value) => {
              const next = !value
              if (next) onPanelOpen?.()
              return next
            })
          }}
          aria-expanded={open}
          title="Organize"
          aria-label={iconOnly ? `Organize in library: ${video.title ?? video.video_id}` : `Organize ${video.title ?? video.video_id}`}
        >
          <LibraryIcon dense={iconOnly} />
          {label ? <span className="min-w-0 flex-1 truncate">{label}</span> : null}
        </button>

        {open
          ? createPortal(
              <div
                ref={panelRef}
                className="fixed z-[200] w-[min(320px,calc(100vw-2rem))] rounded-sheet border border-border bg-bg-2/97 p-3 shadow-[0_22px_48px_rgba(0,0,0,0.34)] backdrop-blur-xl"
                style={
                  panelStyle
                    ? { top: panelStyle.top, left: panelStyle.left, visibility: 'visible' as const, pointerEvents: 'auto' as const }
                    : { top: 0, left: 0, visibility: 'hidden' as const, pointerEvents: 'none' as const }
                }
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-2">Library</p>
                    <p className="truncate text-[12px] text-text">{video.title ?? video.video_id}</p>
                  </div>
                  <button
                    type="button"
                    className="secondary px-2.5 py-1 text-[11px]"
                    onClick={() => setShowPlaylistModal(true)}
                  >
                    + Playlist
                  </button>
                </div>

                <div className="mt-3 flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-text-2">Category</span>
                    <CategoryPicker
                      value={category}
                      onChange={handleCategoryChange}
                      placeholder="Assign category..."
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-text-2">Tags</span>
                    <TagPicker
                      tags={tags}
                      onChange={handleTagsChange}
                      contextCategoryId={category?.id}
                      contextVideoId={video.video_id}
                      placeholder="Add tag..."
                    />
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}
      </div>

      {showPlaylistModal ? (
        <AddToPlaylist
          video={video}
          onClose={() => setShowPlaylistModal(false)}
        />
      ) : null}
    </>
  )
}
