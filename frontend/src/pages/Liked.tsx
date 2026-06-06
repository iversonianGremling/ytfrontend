import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import VideoCard from '../components/VideoCard'
import CardActions from '../components/CardActions'
import type { LikedItem, InvidiousVideo } from '../types'
import { EmptyState, PageHero, SectionCard, SegmentedBar } from '../components/PageChrome'

function toVideoCard(item: LikedItem): InvidiousVideo {
  return {
    videoId: item.video_id,
    title: item.title || item.video_id,
    videoThumbnails: item.thumbnail ? [{ url: item.thumbnail }] : [{ url: `https://i.ytimg.com/vi/${item.video_id}/hqdefault.jpg` }],
    lengthSeconds: item.duration,
    author: item.author,
    authorId: item.author_id,
  }
}

function ratingColor(n: number): string {
  if (n >= 9) return 'bg-accent/20 text-accent'
  if (n >= 7) return 'bg-bg-3 text-text-2'
  return 'bg-orange-500/20 text-orange-400'
}

export type LikedSort = 'rating' | 'date' | 'title' | 'channel' | 'duration'

export const LIKED_SORT_LABELS: Record<LikedSort, string> = {
  rating: 'Rating',
  date: 'Date rated',
  title: 'Title',
  channel: 'Channel',
  duration: 'Duration',
}

interface LikedProps {
  embedded?: boolean
  sort?: LikedSort
  onSortChange?: (value: LikedSort) => void
}

export default function Liked({ embedded = false, sort, onSortChange }: LikedProps) {
  const navigate = useNavigate()
  const [videos, setVideos] = useState<LikedItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [internalSort, setInternalSort] = useState<LikedSort>('rating')
  const activeSort = sort ?? internalSort
  const handleSortChange = onSortChange ?? setInternalSort
  const usesExternalSortControl = embedded && sort !== undefined && typeof onSortChange === 'function'

  useEffect(() => {
    setLoading(true)
    setError(null)
    api.likedVideos(200, 0, activeSort)
      .then(setVideos)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [activeSort])

  const content = (
    <>
      {!embedded ? (
        <PageHero
        title="Liked"
        stats={[
          { label: 'Liked', value: videos.length },
          { label: 'Sort', value: LIKED_SORT_LABELS[activeSort], tone: 'accent' },
        ]}
        />
      ) : null}

      {!usesExternalSortControl ? (
        <SectionCard className={embedded ? '' : 'mt-6'}>
          <div>
            <SegmentedBar
              value={activeSort}
              onChange={handleSortChange}
              options={(Object.keys(LIKED_SORT_LABELS) as LikedSort[]).map((value) => ({
                id: value,
                label: LIKED_SORT_LABELS[value],
              }))}
            />
          </div>
        </SectionCard>
      ) : null}

      {loading && <div className="spinner">Loading...</div>}
      {error && <div className="error-box">{error}</div>}

      {!loading && !error && videos.length === 0 && (
        <EmptyState
          title="No liked videos yet"
          description="Videos rated 7 or higher will show up here."
          className="mt-6"
        />
      )}

      {videos.length > 0 && (
        <div className={`video-grid ${embedded ? 'mt-4' : 'mt-6'}`}>
          {videos.map((item) => (
            <div key={item.video_id} className="flex flex-col gap-2">
              <VideoCard
                video={toVideoCard(item)}
                onPlay={() => navigate(`/watch?v=${item.video_id}`)}
                actionBar={<CardActions video={{ videoId: item.video_id, title: item.title }} />}
              />
              <div className="flex items-center justify-end gap-2">
                <span className={`self-start rounded-full px-2.5 py-1 text-[11px] font-semibold ${ratingColor(item.rating)}`}>
                  {item.rating}/10
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )

  return embedded ? content : <div className="page-container">{content}</div>
}
