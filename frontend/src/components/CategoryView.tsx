import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { catApi } from '../lib/api'
import VideoCard from './VideoCard'
import type {
  CategoryDetail, CategoryRecItem, CategoryTreeNode, InvidiousVideo, TagInfo,
} from '../types'
import TagPicker from './TagPicker'
import { getCached, setCached, type SlimVideo, type SlimChannel } from '../lib/categoryCache'

type Filter = 'all' | 'videos' | 'channels' | 'subcategories'

interface CategoryVideo {
  video_id: string
  title?: string
  thumbnail?: string
  duration?: number
  author?: string
  author_id?: string
}

interface CategoryChannel {
  channel_id: string
  channel_name?: string
  thumbnail?: string
}

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'videos', label: 'Videos' },
  { id: 'channels', label: 'Channels' },
  { id: 'subcategories', label: 'Subcategories' },
]

function pillClass(active: boolean): string {
  return active
    ? '!rounded-[12px] !border !border-border/80 !bg-bg-3 !px-4 !py-1.5 text-[12px] font-semibold !text-text shadow-[0_10px_24px_rgba(0,0,0,0.18)] transition-colors duration-200'
    : '!rounded-[12px] !border !border-transparent !bg-transparent !px-4 !py-1.5 text-[12px] font-semibold !text-text-2 transition-colors duration-200 hover:!border-border/70 hover:!bg-bg-3/70 hover:!text-text'
}

function toCardVideo(v: { video_id: string; title?: string; thumbnail?: string; duration?: number; author?: string; author_id?: string }): InvidiousVideo {
  return {
    videoId: v.video_id,
    title: v.title || v.video_id,
    videoThumbnails: v.thumbnail ? [{ url: v.thumbnail }] : [],
    lengthSeconds: v.duration,
    author: v.author,
    authorId: v.author_id,
  }
}

function recToCard(r: CategoryRecItem): InvidiousVideo {
  return {
    videoId: r.video_id,
    title: r.title || r.video_id,
    videoThumbnails: r.thumbnail ? [{ url: r.thumbnail }] : [],
    lengthSeconds: r.duration,
    author: r.author,
    authorId: r.author_id,
  }
}

interface Props {
  catId: number
  onBack: () => void
  onRefresh: () => void
}

function slimToVideo(s: SlimVideo): CategoryVideo {
  return { video_id: s.i, title: s.t, thumbnail: s.h, duration: s.d, author: s.a, author_id: s.A }
}
function slimToChannel(s: SlimChannel): CategoryChannel {
  return { channel_id: s.i, channel_name: s.n, thumbnail: s.h }
}

export default function CategoryView({ catId, onBack, onRefresh }: Props) {
  const navigate = useNavigate()
  const cached = getCached(catId)
  const [cat, setCat] = useState<CategoryDetail | null>(null)
  const [videos, setVideos] = useState<CategoryVideo[]>(cached ? cached.videos.map(slimToVideo) : [])
  const [channels, setChannels] = useState<CategoryChannel[]>(cached ? cached.channels.map(slimToChannel) : [])
  const [filter, setFilter] = useState<Filter>('all')
  const [recs, setRecs] = useState<CategoryRecItem[]>([])
  const [recStatus, setRecStatus] = useState<string>('loading')
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [loading, setLoading] = useState(true)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollDeadlineRef = useRef<number>(0)

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [])

  const loadRecs = useCallback(async (id: number): Promise<{ ready: boolean; count: number }> => {
    try {
      const r = await catApi.recommendations(id, 30)
      setRecs(r.items)
      setRecStatus(r.status)
      return { ready: r.status === 'ready' || r.items.length > 0, count: r.items.length }
    } catch {
      setRecStatus('failed')
      return { ready: false, count: 0 }
    }
  }, [])

  const startPollingForRecs = useCallback((id: number, durationMs = 120000) => {
    stopPolling()
    pollDeadlineRef.current = Date.now() + durationMs
    pollRef.current = setInterval(async () => {
      const { ready } = await loadRecs(id)
      if (ready || Date.now() > pollDeadlineRef.current) stopPolling()
    }, 10000)
  }, [loadRecs, stopPolling])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [c, vs, cs] = await Promise.all([
        catApi.get(catId),
        catApi.videos(catId, true, 200, 0) as Promise<CategoryVideo[]>,
        catApi.channels(catId, true, 200, 0) as Promise<CategoryChannel[]>,
      ])
      setCat(c)
      setVideos(vs)
      setChannels(cs)
      setEditName(c.name)
      setEditDesc(c.description)
      setCached(
        catId,
        vs.map(v => ({ i: v.video_id, t: v.title, h: v.thumbnail, d: v.duration, a: v.author, A: v.author_id })),
        cs.map(c => ({ i: c.channel_id, n: c.channel_name, h: c.thumbnail })),
      )
    } finally {
      setLoading(false)
    }
    // Recs load independently so a slow/unavailable backend doesn't block contents.
    setRecStatus('loading')
    const result = await loadRecs(catId)
    if (!result.ready && result.count === 0) {
      startPollingForRecs(catId)
    }
  }, [catId, loadRecs, startPollingForRecs])

  useEffect(() => {
    load()
    return () => stopPolling()
  }, [load, stopPolling])

  async function saveEdit() {
    if (!cat) return
    await catApi.update(cat.id, { name: editName.trim(), description: editDesc })
    setEditing(false)
    onRefresh()
    const c = await catApi.get(cat.id)
    setCat(c)
  }

  async function refreshRecs() {
    if (!cat) return
    setRecStatus('computing')
    await catApi.recompute(cat.id)
    startPollingForRecs(cat.id)
  }

  async function addRecToCategory(rec: CategoryRecItem) {
    if (!cat) return
    try {
      await catApi.setVideoCategory(rec.video_id, cat.id)
      setRecs(prev => prev.filter(r => r.video_id !== rec.video_id))
      setVideos(prev => [
        {
          video_id: rec.video_id,
          title: rec.title,
          thumbnail: rec.thumbnail,
          duration: rec.duration,
          author: rec.author,
          author_id: rec.author_id,
        },
        ...prev,
      ])
    } catch (e) {
      console.error('Failed to add to category', e)
    }
  }

  async function removeVideo(videoId: string) {
    if (!cat) return
    try {
      await catApi.removeVideoCategory(videoId)
      setVideos(prev => prev.filter(v => v.video_id !== videoId))
    } catch (e) {
      console.error('Failed to remove from category', e)
    }
  }

  async function handleTagsChange(next: TagInfo[]) {
    if (!cat) return
    const prev = cat.tags
    const added = next.find(t => !prev.find(p => p.id === t.id))
    const removed = prev.find(p => !next.find(t => t.id === p.id))
    if (added) await catApi.addCategoryTag(cat.id, added.id)
    if (removed) await catApi.removeCategoryTag(cat.id, removed.id)
    const c = await catApi.get(cat.id)
    setCat(c)
  }

  // First-paint with cached data: render contents even before `cat` resolves.
  const hasCached = videos.length > 0 || channels.length > 0
  if (!cat && !hasCached) {
    return <div className="p-6 text-text-2 text-sm">Loading…</div>
  }

  const subcats = (cat?.children as CategoryTreeNode[]) || []
  const showVideos = filter === 'all' || filter === 'videos'
  const showChannels = filter === 'all' || filter === 'channels'
  const showSubcats = filter === 'all' || filter === 'subcategories'
  const hasContent =
    (showVideos && videos.length > 0) ||
    (showChannels && channels.length > 0) ||
    (showSubcats && subcats.length > 0)

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex flex-col gap-2 border-b border-border/70 px-4 py-3">
        <div className="flex items-start gap-2">
          <button
            onClick={onBack}
            className="!rounded-[10px] !border !border-border/70 !bg-bg-3/70 !px-2 !py-1 text-[12px] !text-text-2 hover:!text-text"
            title="Back to categories"
          >
            ← Back
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-text-2 truncate">{cat?.path || ''}</div>
            {editing ? (
              <div className="mt-1 flex flex-col gap-2">
                <input
                  autoFocus
                  className="bg-bg-2 border border-border rounded px-2 py-1 text-[14px] outline-none"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') saveEdit() }}
                />
                <textarea
                  className="bg-bg-2 border border-border rounded px-2 py-1 text-[12px] outline-none resize-none h-14"
                  value={editDesc}
                  onChange={e => setEditDesc(e.target.value)}
                  placeholder="Description (optional)"
                />
                <div className="flex gap-2">
                  <button onClick={saveEdit} className="btn-primary text-[12px] px-3 py-1">Save</button>
                  <button
                    onClick={() => setEditing(false)}
                    className="!rounded-[10px] !border !border-border/70 !bg-bg-3 !px-3 !py-1 text-[12px] !text-text-2 hover:!text-text"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <h2 className="mt-0.5 text-[18px] font-semibold leading-tight">{cat?.name || '…'}</h2>
                {cat?.description && (
                  <p className="text-[12px] text-text-2 mt-0.5">{cat.description}</p>
                )}
              </>
            )}
          </div>
          <div className="flex flex-shrink-0 items-center gap-1">
            {!editing && (
              <button
                onClick={() => setEditing(true)}
                className="!rounded-[10px] !border !border-border/70 !bg-bg-3/70 !px-2 !py-1 text-[11px] !text-text-2 hover:!text-text"
                title="Edit category"
              >
                ✎ Edit
              </button>
            )}
            <button
              onClick={refreshRecs}
              className="!rounded-[10px] !border !border-border/70 !bg-bg-3/70 !px-2 !py-1 text-[11px] !text-text-2 hover:!text-text"
              title="Recompute recommendations"
            >
              ↻ Refresh recs
            </button>
          </div>
        </div>

        {cat ? (
          <div>
            <div className="text-[11px] text-text-2 mb-1">Tags (used for recommendations)</div>
            <TagPicker
              tags={cat.tags}
              onChange={handleTagsChange}
              contextCategoryId={cat.id}
              placeholder="Add tag to category…"
            />
          </div>
        ) : null}

        <div className="mt-1 inline-flex flex-wrap items-center gap-1 rounded-[18px] border border-border/80 bg-bg-2/80 p-1">
          {FILTERS.map(f => {
            const count =
              f.id === 'videos' ? videos.length :
              f.id === 'channels' ? channels.length :
              f.id === 'subcategories' ? subcats.length :
              videos.length + channels.length + subcats.length
            return (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                className={pillClass(filter === f.id)}
              >
                {f.label}{count > 0 ? <span className="ml-1.5 text-text-2">{count}</span> : null}
              </button>
            )
          })}
        </div>
      </div>

      {/* Contents */}
      <div className="flex-1 overflow-y-auto">
        <div className="px-4 pt-4">
          {!hasContent ? (
            <p className="text-text-2 text-[12px]">Nothing here yet — add videos or channels to this category.</p>
          ) : null}

          {showVideos && videos.length > 0 && (
            <div className="video-grid">
              {videos.map(v => (
                <VideoCard
                  key={v.video_id}
                  video={toCardVideo(v)}
                  onPlay={() => navigate(`/watch?v=${v.video_id}`)}
                  actions={
                    <button
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); removeVideo(v.video_id) }}
                      className="!rounded-full !border !border-border !bg-bg-3/70 !px-3 !py-1.5 text-[11px] !text-text-2 hover:!text-text"
                      title="Remove from category"
                    >
                      ✕ Remove
                    </button>
                  }
                />
              ))}
            </div>
          )}

          {showChannels && channels.length > 0 && (
            <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
              {channels.map(c => (
                <Link
                  key={c.channel_id}
                  to={`/channel/${c.channel_id}`}
                  className="flex items-center gap-2 rounded-[14px] border border-border/60 bg-bg-3/55 px-3 py-2 hover:border-accent/40"
                >
                  {c.thumbnail ? (
                    <img src={c.thumbnail} alt="" className="w-9 h-9 rounded-full object-cover flex-shrink-0" />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-bg-2 flex-shrink-0" />
                  )}
                  <span className="text-[12px] truncate">{c.channel_name || c.channel_id}</span>
                </Link>
              ))}
            </div>
          )}

          {showSubcats && subcats.length > 0 && (
            <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
              {subcats.map(sc => (
                <div
                  key={sc.id}
                  className="rounded-[14px] border border-border/60 bg-bg-3/55 px-3 py-2 text-[12px]"
                >
                  <div className="font-medium">{sc.name}</div>
                  <div className="text-[10px] text-text-2 mt-0.5">
                    {sc.video_count}v · {sc.channel_count}ch · {sc.children?.length || 0} children
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recommendations */}
        <div className="mt-6 border-t border-border/60 px-4 pb-6 pt-4">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[14px] font-semibold">Recommendations</h3>
            <span className="text-[11px] text-text-2">
              {recStatus === 'ready' && recs.length > 0 ? `${recs.length} items`
                : recStatus === 'failed' ? 'Failed — try Refresh'
                : recs.length === 0 ? 'Computing…'
                : recStatus}
            </span>
          </div>
          {recs.length > 0 ? (
            <div className="video-grid mt-3">
              {recs.map(r => (
                <VideoCard
                  key={r.video_id}
                  video={recToCard(r)}
                  onPlay={() => navigate(`/watch?v=${r.video_id}`)}
                  actions={
                    <button
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); addRecToCategory(r) }}
                      className="!rounded-full !border !border-accent/60 !bg-accent/10 !px-3 !py-1.5 text-[11px] !text-accent hover:!bg-accent hover:!text-white"
                      title={`Add to "${cat?.name || 'category'}"`}
                    >
                      + Add to category
                    </button>
                  }
                />
              ))}
            </div>
          ) : (
            <p className="mt-3 text-text-2 text-[12px]">
              {recStatus === 'failed'
                ? 'Could not compute recommendations.'
                : 'Recommendations will appear here once the background worker finishes. Add videos, channels, or tags to seed the algorithm.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
