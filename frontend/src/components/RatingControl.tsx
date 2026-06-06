import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

interface RatingControlProps {
  rating: number | null
  loading?: boolean
  onChange: (value: number) => void
  title?: string
  className?: string
  size?: 'sm' | 'md'
  direction?: 'down' | 'up'
  /** Icon-only trigger (no “Rating” / score text); single star glyph. */
  /** `stars`: compact 5-star row mapped from the 1–10 scale. */
  /** `icon`/`stars` popovers use a whole 5-star picker (even 1–10 values); `default` uses the 1–10 grid. */
  variant?: 'default' | 'icon' | 'stars'
  /** Smaller trigger for dense rows (e.g. feed cards) when `variant` is `icon`. */
  compact?: boolean
}

function toneClass(value: number) {
  if (value === 1) return 'border-red-500/35 bg-red-500/14 text-red-200'
  if (value <= 4) return 'border-orange-500/35 bg-orange-500/14 text-orange-200'
  if (value <= 6) return 'border-amber-500/35 bg-amber-500/14 text-amber-200'
  return 'border-emerald-500/35 bg-emerald-500/14 text-emerald-200'
}

function toneIconClass(value: number) {
  if (value === 1) return 'text-red-300'
  if (value <= 4) return 'text-orange-300'
  if (value <= 6) return 'text-amber-300'
  return 'text-emerald-300'
}

/** Material-style star, viewBox 0 0 24 24 */
const STAR_PATH = 'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z'

/** Single-star trigger glyph for icon-only rating control. */
function RatingStarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d={STAR_PATH} />
    </svg>
  )
}

function starSlotState(rating: number | null, index: number): 'empty' | 'half' | 'full' {
  if (rating == null) return 'empty'
  return index < Math.round(rating / 2) ? 'full' : 'empty'
}

function RatingStarsTrigger({
  rating,
  size,
  clipIdPrefix,
}: {
  rating: number | null
  size: 'sm' | 'md'
  clipIdPrefix: string
}) {
  const starClass = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'
  return (
    <span className="inline-flex items-center gap-px" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => {
        const state = starSlotState(rating, i)
        const clipId = `${clipIdPrefix}-half-${i}`
        return (
          <svg key={i} viewBox="0 0 24 24" className={`${starClass} shrink-0`}>
            <defs>
              <clipPath id={clipId}>
                <rect x="0" y="0" width="12" height="24" />
              </clipPath>
            </defs>
            {state === 'full' ? (
              <path d={STAR_PATH} fill="currentColor" className="text-current" />
            ) : (
              <>
                <path
                  d={STAR_PATH}
                  className="text-text-2/30"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
                {state === 'half' ? (
                  <path
                    d={STAR_PATH}
                    fill="currentColor"
                    stroke="none"
                    clipPath={`url(#${clipId})`}
                    className="text-current"
                  />
                ) : null}
              </>
            )}
          </svg>
        )
      })}
    </span>
  )
}

/** 5-star row, whole stars (maps to even values on the 1–10 scale). */
function RatingStarsPickerPanel({
  rating,
  loading,
  clipIdPrefix,
  onSelect,
}: {
  rating: number | null
  loading: boolean
  clipIdPrefix: string
  onSelect: (value: number) => void
}) {
  const [hovered, setHovered] = useState<number | null>(null)
  const preview = hovered ?? rating

  return (
    <div
      className="flex items-center justify-center gap-0.5 px-1 py-1"
      onMouseLeave={() => setHovered(null)}
    >
      {[0, 1, 2, 3, 4].map((i) => {
        const fullVal = 2 * i + 2
        const clipId = `${clipIdPrefix}-pick-${i}`
        const state = starSlotState(preview, i)
        return (
          <div
            key={i}
            className="relative flex h-9 w-9 items-center justify-center"
            onMouseEnter={() => setHovered(fullVal)}
          >
            <svg viewBox="0 0 24 24" className="pointer-events-none h-8 w-8 shrink-0 text-amber-400" aria-hidden="true">
              <defs>
                <clipPath id={clipId}>
                  <rect x="0" y="0" width="12" height="24" />
                </clipPath>
              </defs>
              {state === 'full' ? (
                <path d={STAR_PATH} fill="currentColor" />
              ) : (
                <>
                  <path
                    d={STAR_PATH}
                    className="text-text-2/35"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                  {state === 'half' ? (
                    <path d={STAR_PATH} fill="currentColor" stroke="none" clipPath={`url(#${clipId})`} />
                  ) : null}
                </>
              )}
            </svg>
            <button
              type="button"
              disabled={loading}
              tabIndex={-1}
              className="absolute inset-0 cursor-pointer opacity-0"
              aria-label={`${fullVal / 2} out of 5 stars`}
              onClick={() => onSelect(fullVal)}
            />
          </div>
        )
      })}
    </div>
  )
}

export default function RatingControl({
  rating,
  loading = false,
  onChange,
  title,
  className = '',
  size = 'md',
  direction = 'down',
  variant = 'default',
  compact = false,
}: RatingControlProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({})
  const starsClipPrefix = useId().replace(/:/g, '')

  useEffect(() => {
    if (!open) return

    function handlePointer(event: MouseEvent) {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false)
      }
    }

    document.addEventListener('mousedown', handlePointer)
    return () => document.removeEventListener('mousedown', handlePointer)
  }, [open])

  useEffect(() => {
    if (!open) return

    function updatePanelPosition() {
      const root = rootRef.current
      const panel = panelRef.current
      if (!root || !panel || typeof window === 'undefined') return

      const viewportPadding = 12
      const viewportGap = 8
      const rootRect = root.getBoundingClientRect()
      const panelWidth = panel.offsetWidth
      const panelHeight = panel.offsetHeight
      const viewportWidth = window.innerWidth
      const viewportHeight = window.innerHeight

      let left = rootRect.right - panelWidth
      if (left < viewportPadding) {
        left = viewportPadding
      }
      if (left + panelWidth > viewportWidth - viewportPadding) {
        left = Math.max(viewportPadding, viewportWidth - panelWidth - viewportPadding)
      }

      let top = direction === 'up'
        ? rootRect.top - panelHeight - viewportGap
        : rootRect.bottom + viewportGap
      if (top < viewportPadding) {
        top = viewportPadding
      }
      if (top + panelHeight > viewportHeight - viewportPadding) {
        top = Math.max(viewportPadding, viewportHeight - panelHeight - viewportPadding)
      }

      setPanelStyle({
        left: `${Math.round(left)}px`,
        top: `${Math.round(top)}px`,
      })
    }

    const rafId = window.requestAnimationFrame(updatePanelPosition)
    window.addEventListener('resize', updatePanelPosition)
    window.addEventListener('scroll', updatePanelPosition, true)

    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', updatePanelPosition)
      window.removeEventListener('scroll', updatePanelPosition, true)
    }
  }, [direction, open])

  const buttonClass =
    variant === 'icon'
      ? compact
        ? 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 hover:bg-bg-3/85'
        : 'min-h-0 border-0 bg-transparent p-1.5 hover:bg-bg-3/85'
      : variant === 'stars'
        ? size === 'sm'
          ? 'min-h-[34px] px-2 py-1.5 text-[11px] flex-row gap-1'
          : 'min-h-[40px] px-2.5 py-2 text-[12px] flex-row gap-1'
        : size === 'sm'
          ? 'min-h-[34px] px-2.5 py-1.5 text-[11px]'
          : 'min-h-[40px] px-3 py-2 text-[12px]'
  const buttonShape =
    variant === 'icon' ? (compact ? 'rounded-full' : 'rounded-xl') : 'rounded-full border'
  const buttonTone =
    variant === 'icon'
      ? rating != null
        ? toneIconClass(rating)
        : 'text-text-2'
      : variant === 'stars'
        ? rating != null
          ? toneClass(rating)
          : 'border-border bg-bg-3 text-text-2'
        : rating != null
          ? toneClass(rating)
          : 'border-border bg-bg-3 text-text-2'
  const panelUsesStarPicker = variant === 'icon' || variant === 'stars'
  const panelClass = `fixed z-[420] rounded-sheet border border-border bg-bg-2/96 p-3 shadow-[0_22px_48px_rgba(0,0,0,0.34)] backdrop-blur-xl ${
    panelUsesStarPicker ? 'w-[min(300px,calc(100vw-2rem))]' : 'w-[min(260px,calc(100vw-2rem))]'
  }`
  const panel = open && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={panelRef}
          className={panelClass}
          style={panelStyle}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-text-2">
              Rate this
            </span>
            {rating != null ? (
              <button
                type="button"
                className="secondary px-2.5 py-1 text-[11px]"
                onClick={() => {
                  onChange(rating)
                  setOpen(false)
                }}
              >
                Clear
              </button>
            ) : null}
          </div>

          {panelUsesStarPicker ? (
            <RatingStarsPickerPanel
              rating={rating}
              loading={loading}
              clipIdPrefix={`${starsClipPrefix}-panel`}
              onSelect={(value) => {
                onChange(value)
                setOpen(false)
              }}
            />
          ) : (
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((value) => {
                const active = rating === value
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={loading}
                    className={`justify-center rounded-panel border px-0 py-2 text-[12px] font-semibold ${
                      active ? toneClass(value) : 'border-border bg-bg-3 text-text-2 hover:border-accent/35 hover:text-text'
                    }`}
                    onClick={() => {
                      onChange(value)
                      setOpen(false)
                    }}
                    title={value === 1 ? 'Block' : `${value}/10`}
                  >
                    {value}
                  </button>
                )
              })}
            </div>
          )}
        </div>,
        document.body,
      )
    : null

  return (
    <div ref={rootRef} className={`relative ${variant === 'icon' ? 'shrink-0' : ''} ${className}`} title={title}>
      <button
        type="button"
        disabled={loading}
        className={`${buttonShape} ${buttonTone} ${buttonClass} inline-flex items-center justify-center ${variant === 'icon' || variant === 'stars' ? '' : 'flex-col gap-0.5'} ${loading ? 'opacity-60' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-label={title ?? (rating != null ? `Rated ${rating} out of 10` : 'Set rating')}
      >
        {variant === 'icon' ? (
          <RatingStarIcon className={compact ? 'h-3.5 w-3.5' : 'h-5 w-5 sm:h-5'} />
        ) : variant === 'stars' ? (
          <RatingStarsTrigger rating={rating} size={size} clipIdPrefix={starsClipPrefix} />
        ) : (
          <>
            <span className="text-[10px] uppercase tracking-[0.2em] text-current/70">Rating</span>
            <span className="font-semibold text-current">{rating != null ? `${rating}/10` : 'Unset'}</span>
          </>
        )}
      </button>
      {panel}
    </div>
  )
}
