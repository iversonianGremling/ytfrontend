import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { VideoRating } from '../types'
import RatingControl from './RatingControl'

/**
 * Shared single-star rating control for video cards (card overflow menu).
 * 1–10 backend, whole-star UI. `initialRating` seeds + skips the fetch (pages that
 * already hold the rating); `onChange` notifies the parent so its list can stay live.
 */
export default function CardRatingButton({
  videoId,
  initialRating,
  onChange,
}: {
  videoId: string
  initialRating?: number | null
  onChange?: (rating: number | null) => void
}) {
  const seeded = initialRating !== undefined
  const [rating, setRating] = useState<VideoRating | null>((initialRating ?? null) as VideoRating | null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (seeded) return
    let cancelled = false
    api.getRating(videoId).then((r) => { if (!cancelled) setRating(r.rating) }).catch(() => {})
    return () => { cancelled = true }
  }, [videoId, seeded])

  async function handleRate(next: number) {
    if (loading) return
    setLoading(true)
    try {
      const resolved = rating === next ? null : (next as VideoRating)
      if (resolved == null) await api.removeRating(videoId)
      else await api.setRating(videoId, resolved)
      setRating(resolved)
      onChange?.(resolved)
    } catch (error) {
      console.error('Failed to update rating:', error)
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
      direction="up"
      variant="icon"
      compact
    />
  )
}
