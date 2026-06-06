import { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import type { InvidiousVideo } from '../types'
import { EmptyState, PageHero } from '../components/PageChrome'

const PAGE_SIZE = 36

function timeAgo(ts: number | undefined | null): string {
  if (!ts) return ''
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - ts))
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`
  if (diff < 86400 * 30) return `${Math.floor(diff / (86400 * 7))}w ago`
  if (diff < 86400 * 365) return `${Math.floor(diff / (86400 * 30))}mo ago`
  return `${Math.floor(diff / (86400 * 365))}y ago`
}

function fmtDuration(s: number | null | undefined): string {
  if (!s) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}

function VideoCard({ video }: { video: InvidiousVideo }) {
  const thumb =
    video.videoThumbnails?.find((t) => t.quality === 'high')?.url ||
    video.videoThumbnails?.find((t) => t.quality === 'medium')?.url ||
    video.videoThumbnails?.[0]?.url

  return (
    <Link
      to={`/watch?v=${video.videoId}`}
      className="group block"
    >
      <div className="relative overflow-hidden rounded-xl bg-bg-3">
        {thumb ? (
          <img
            src={thumb}
            alt={video.title}
            loading="lazy"
            className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center text-2xl text-text-2">▶</div>
        )}
        {video.lengthSeconds ? (
          <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {fmtDuration(video.lengthSeconds)}
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 line-clamp-2 text-[12px] leading-tight text-text">{video.title}</p>
      {video.author ? (
        <Link
          to={`/channel/${video.authorId}`}
          onClick={(e) => e.stopPropagation()}
          className="mt-0.5 block truncate text-[11px] text-text-2 hover:text-accent"
        >
          {video.author}
        </Link>
      ) : null}
      {video.published ? (
        <p className="mt-0.5 text-[11px] text-text-2">{timeAgo(video.published)}</p>
      ) : null}
    </Link>
  )
}

export default function RecentUploads() {
  const [videos, setVideos] = useState<InvidiousVideo[]>([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (nextOffset: number) => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.subscriptionRecentUploads(PAGE_SIZE, nextOffset)
      if (nextOffset === 0) {
        setVideos(data.videos)
      } else {
        setVideos((prev) => [...prev, ...data.videos])
      }
      setTotal(data.total)
      setOffset(nextOffset)
    } catch {
      setError('Failed to load recent uploads.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load(0) }, [load])

  const hasMore = offset + PAGE_SIZE < total

  return (
    <div className="mx-auto max-w-screen-xl px-4 py-6">
      <PageHero
        title="Recent uploads"
        description={total > 0 ? `${total} videos from subscribed channels` : 'From channels you subscribe to'}
        actions={
          <Link
            to="/subscriptions"
            className="rounded-full border border-border px-3 py-1 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
          >
            Browse subscriptions →
          </Link>
        }
      />

      {error && (
        <p className="mt-6 text-sm text-red-400">{error}</p>
      )}

      {!loading && videos.length === 0 && !error && (
        <EmptyState
          title="No recent uploads"
          description="Subscribe to channels and refresh their stats to see recent videos here."
          className="mt-12"
        />
      )}

      {videos.length > 0 && (
        <div
          className="mt-6 grid gap-4"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}
        >
          {videos.map((v) => (
            <VideoCard key={v.videoId} video={v} />
          ))}
        </div>
      )}

      {loading && (
        <div className="mt-8 flex justify-center">
          <span className="spinner-sm">Loading…</span>
        </div>
      )}

      {!loading && hasMore && (
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={() => load(offset + PAGE_SIZE)}
            className="rounded-full border border-border px-4 py-2 text-sm text-text-2 transition-colors hover:border-accent/35 hover:text-text"
          >
            Load more
          </button>
        </div>
      )}
    </div>
  )
}
