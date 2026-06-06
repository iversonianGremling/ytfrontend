import { useState } from 'react'

const STAR_PATH =
  'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z'

export type AlbumStarRatingProps = {
  rating: number | null
  loading?: boolean
  onChange: (value: number) => void
  /** `sm` for dense cards (e.g. artist discography grid). */
  size?: 'sm' | 'md'
  className?: string
  showClear?: boolean
}

/**
 * 5 whole stars. Each star writes the even value on the app’s 1–10 album scale
 * (★=2 … ★★★★★=10); stored odd values display rounded to the nearest whole star.
 */
export default function AlbumStarRating({
  rating,
  loading = false,
  onChange,
  size = 'md',
  className = '',
  showClear = true,
}: AlbumStarRatingProps) {
  const [hovered, setHovered] = useState<number | null>(null)
  const displayStars = Math.round((hovered ?? rating ?? 0) / 2)
  const starBox = size === 'sm' ? 'h-6 w-6' : 'h-9 w-9'
  const clearClass = size === 'sm' ? 'ml-0.5 text-[9px]' : 'ml-1 text-[10px]'

  return (
    <div
      className={`flex items-center ${className}`}
      onMouseLeave={() => setHovered(null)}
      role="group"
      aria-label={rating != null ? `Album rating ${Math.round(rating / 2)} out of 5 stars` : 'Rate album one to five stars'}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = star <= displayStars
        return (
          <div
            key={star}
            className={`relative ${starBox} shrink-0 cursor-pointer`}
            onMouseEnter={() => { if (!loading) setHovered(star * 2) }}
          >
            <svg viewBox="0 0 24 24" className="pointer-events-none h-full w-full text-amber-400" aria-hidden="true">
              <path
                d={STAR_PATH}
                fill={filled ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
                opacity={filled ? 1 : 0.22}
              />
            </svg>
            <button
              type="button"
              disabled={loading}
              className="absolute inset-0 opacity-0"
              onClick={() => onChange(star * 2)}
              tabIndex={-1}
              aria-label={`Rate ${star} ${star === 1 ? 'star' : 'stars'}`}
            />
          </div>
        )
      })}
      {showClear && rating != null && (
        <button
          type="button"
          disabled={loading}
          className={`${clearClass} text-white/30 transition-colors hover:text-white/60 disabled:opacity-50`}
          onClick={() => onChange(rating)}
          title="Clear rating"
        >
          ✕
        </button>
      )}
    </div>
  )
}
