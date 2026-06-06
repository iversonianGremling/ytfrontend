import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Full-width row used for items inside the card overflow menu. */
export const cardMenuItemClass =
  'flex w-full items-center justify-start gap-3 rounded-control px-3 py-2.5 text-left text-[13px] leading-snug text-text transition-colors hover:bg-bg-3/70 active:bg-bg-3 disabled:cursor-not-allowed disabled:opacity-50'

/** Fixed leading-icon slot so every menu row's label starts at the same x (icon column). */
export const cardMenuIconClass =
  'inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center'

function MoreVerticalIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="12" cy="19" r="1.6" />
    </svg>
  )
}

/**
 * Kebab (⋯) trigger + dropdown for grouping secondary card actions.
 * Opens upward (the trigger sits at the bottom of a card). Children is a
 * render-prop receiving `close` so menu items can dismiss the menu on click.
 */
export default function CardOverflowMenu({
  title = 'More actions',
  align = 'right',
  className,
  children,
}: {
  title?: string
  align?: 'left' | 'right'
  className?: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointer(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const close = () => setOpen(false)

  return (
    <div ref={rootRef} className={`relative shrink-0 ${className ?? ''}`}>
      <button
        type="button"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 text-text-2 transition-colors duration-200 hover:bg-bg-3/80 hover:text-text"
        aria-expanded={open}
        aria-haspopup="menu"
        title={title}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreVerticalIcon />
      </button>
      {open ? (
        <div
          role="menu"
          className={`pop-in absolute bottom-full z-[60] mb-1.5 min-w-[210px] max-w-[min(280px,calc(100vw-2rem))] overflow-hidden rounded-panel border border-border bg-bg-2 p-1.5 shadow-[0_14px_44px_rgba(0,0,0,0.5)] ${align === 'left' ? 'left-0' : 'right-0'}`}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  )
}
