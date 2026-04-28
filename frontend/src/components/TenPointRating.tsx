import type { ComponentProps } from 'react'
import RatingControl from './RatingControl'

export type TenPointRatingProps = ComponentProps<typeof RatingControl>

export default function TenPointRating(props: TenPointRatingProps) {
  return <RatingControl {...props} />
}
