import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, catApi } from '../lib/api'
import VideoCard from './VideoCard'
import CardActions from './CardActions'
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


function toCardVideo(v: CategoryVideo): InvidiousVideo {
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

function slimToVideo(s: SlimVideo): CategoryVideo {
  return { video_id: s.i, title: s.t, thumbnail: s.h, duration: s.d, author: s.a, author_id: s.A }
}
function slimToChannel(s: SlimChannel): CategoryChannel {
  return { channel_id: s.i, channel_name: s.n, thumbnail: s.h }
}

// ── Long-press wrapper ────────────────────────────────────────────────────────

interface LongPressProps {
  onLongPress: () => void
  children: React.ReactNode
  className?: string
}

function LongPressWrapper({ onLongPress, children, className }: LongPressProps) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firedRef = useRef(false)

  const start = () => {
    firedRef.current = false
    timerRef.current = setTimeout(() => {
      firedRef.current = true
      onLongPress()
    }, 500)
  }

  const cancel = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
  }

  const end = (e: React.TouchEvent) => {
    if (firedRef.current) e.preventDefault()
    cancel()
  }

  return (
    <div
      className={className}
      onTouchStart={start}
      onTouchEnd={end}
      onTouchMove={cancel}
      onMouseLeave={cancel}
    >
      {children}
    </div>
  )
}

// ── Confirm modal ─────────────────────────────────────────────────────────────

export interface ConfirmModalProps {
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmModal({ title, message, confirmLabel = 'Confirm', danger = true, onConfirm, onCancel }: ConfirmModalProps) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}>
      <div className="w-full max-w-[320px] rounded-sheet bg-bg-2 p-5 shadow-2xl">
        <h3 className="text-[15px] font-semibold">{title}</h3>
        <p className="mt-2 text-[13px] text-text-2 leading-relaxed">{message}</p>
        <div className="mt-4 flex gap-2">
          <button
            onClick={onCancel}
            className="flex-1 !rounded-card !border !border-border !bg-bg-3 !py-2 text-[13px] !text-text-2 hover:!text-text"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className={`flex-1 !rounded-card !border !py-2 text-[13px] font-medium ${
              danger
                ? '!border-red-500/40 !bg-red-500/15 !text-red-400 hover:!bg-red-500/25'
                : '!border-accent/40 !bg-accent/15 !text-accent hover:!bg-accent/25'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Action sheet (video / channel long-press) ─────────────────────────────────

interface ActionItem {
  type: 'video' | 'channel'
  id: string
  title: string
  channelName?: string
}

interface ActionSheetProps {
  item: ActionItem
  categoryName?: string
  onClose: () => void
  onRemove: () => void
  onRate?: (stars: number) => void
}

function StarRow({ onRate }: { onRate: (stars: number) => void }) {
  const [hover, setHover] = useState(0)
  return (
    <div className="flex items-center gap-1 py-1">
      {[1, 2, 3, 4, 5].map(n => (
        <button
          key={n}
          className={`!border-0 !bg-transparent text-[28px] !p-1 transition-colors ${n <= hover ? '!text-yellow-400' : '!text-text-2/40 hover:!text-yellow-400/70'}`}
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          onTouchStart={() => setHover(n)}
          onClick={() => onRate(n)}
        >★</button>
      ))}
    </div>
  )
}

export function ActionSheet({ item, categoryName, onClose, onRemove, onRate }: ActionSheetProps) {
  const [showRating, setShowRating] = useState(false)
  const [rated, setRated] = useState(false)

  function handleRate(stars: number) {
    onRate?.(stars)
    setRated(true)
    setTimeout(onClose, 600)
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
      onClick={onClose}
    >
      <div
        className="w-full rounded-t-sheet bg-bg-2 px-4 pb-8 pt-3 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Drag handle */}
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border/60" />

        <p className="mb-1 truncate text-[11px] text-text-2">{item.title}</p>

        {showRating && onRate ? (
          <div className="py-2">
            <p className="mb-2 text-[13px] text-text-2">Tap to rate</p>
            {rated
              ? <p className="text-[13px] text-accent py-2">Rating saved!</p>
              : <StarRow onRate={handleRate} />
            }
            <button
              onClick={() => setShowRating(false)}
              className="mt-3 w-full !rounded-panel !border !border-border !bg-bg-3 !py-2.5 text-[13px] !text-text-2 hover:!text-text"
            >
              Back
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 pt-1">
            {item.type === 'video' && onRate && (
              <button
                onClick={() => setShowRating(true)}
                className="flex items-center gap-3 !rounded-panel !border !border-border/60 !bg-bg-3/60 !px-4 !py-3 text-[14px] !text-text hover:!border-accent/40 hover:!bg-bg-3"
              >
                <span className="text-[18px]">★</span>
                <span>Rate this video</span>
              </button>
            )}
            <button
              onClick={onRemove}
              className="flex items-center gap-3 !rounded-panel !border !border-red-500/30 !bg-red-500/10 !px-4 !py-3 text-[14px] !text-red-400 hover:!bg-red-500/20"
            >
              <span className="text-[18px]">✕</span>
              <span>Remove from {categoryName ? `"${categoryName}"` : 'category'}</span>
            </button>
            <button
              onClick={onClose}
              className="mt-1 w-full !rounded-panel !border !border-border !bg-bg-3 !py-2.5 text-[13px] !text-text-2 hover:!text-text"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  catId: number
  onBack: () => void
  onRefresh: () => void
  drawerMode?: boolean
  onClose?: () => void
}

export default function CategoryView({ catId, onBack, onRefresh, drawerMode = false, onClose }: Props) {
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
  const [actionItem, setActionItem] = useState<ActionItem | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<{ label: string; onConfirm: () => void } | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollDeadlineRef = useRef<number>(0)

  const stopPolling = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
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
    setRecStatus('loading')
    const result = await loadRecs(catId)
    if (!result.ready && result.count === 0) startPollingForRecs(catId)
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
        { video_id: rec.video_id, title: rec.title, thumbnail: rec.thumbnail, duration: rec.duration, author: rec.author, author_id: rec.author_id },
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

  async function removeChannel(channelId: string) {
    if (!cat) return
    try {
      await catApi.removeChannelCategory(channelId)
      setChannels(prev => prev.filter(c => c.channel_id !== channelId))
    } catch (e) {
      console.error('Failed to remove channel from category', e)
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

  function handleLongPressVideo(v: CategoryVideo) {
    setActionItem({ type: 'video', id: v.video_id, title: v.title || v.video_id })
  }

  function handleLongPressChannel(c: CategoryChannel) {
    setActionItem({ type: 'channel', id: c.channel_id, title: c.channel_name || c.channel_id })
  }

  function handleActionRemove() {
    if (!actionItem) return
    const item = actionItem
    setActionItem(null)
    setConfirmRemove({
      label: item.title,
      onConfirm: () => {
        setConfirmRemove(null)
        if (item.type === 'video') removeVideo(item.id)
        else removeChannel(item.id)
      },
    })
  }

  async function handleActionRate(stars: number) {
    if (!actionItem || actionItem.type !== 'video') return
    const rating = stars * 2 as import('../types').VideoRating
    await api.setRating(actionItem.id, rating)
  }

  const hasCached = videos.length > 0 || channels.length > 0
  if (!cat && !hasCached) {
    return <div className="spinner">Loading…</div>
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
    <div className={`flex ${drawerMode ? '' : 'h-full min-h-0'} flex-col`}>
      {/* Header */}
      <div className="flex flex-col gap-2 border-b border-border/70 px-4 py-3">
        {/* Top row: bare chevron | name+path | edit | recs | [× close] */}
        <div className="flex items-center gap-2">
          <button
            onClick={onBack}
            className="!border-0 !bg-transparent !p-1 !text-text-2 hover:!text-text flex-shrink-0"
            title="Back to categories"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>

          <div className="min-w-0 flex-1">
            {editing ? (
              <div className="flex flex-col gap-2">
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
                    className="!rounded-card !border !border-border/70 !bg-bg-3 !px-3 !py-1 text-[12px] !text-text-2 hover:!text-text"
                  >Cancel</button>
                </div>
              </div>
            ) : (
              <>
                <h2 className="text-[18px] font-semibold leading-tight truncate">{cat?.name || '…'}</h2>
                {/* Show path only when it differs from the name (i.e. not a root category) */}
                {cat?.path && cat.path !== cat.name && (
                  <div className="mt-0.5 text-[11px] text-text-2 truncate">{cat.path}</div>
                )}
                {cat?.description && <p className="text-[12px] text-text-2 mt-0.5">{cat.description}</p>}
              </>
            )}
          </div>

          {/* Edit — big SVG icon, no chrome */}
          {!editing && (
            <button
              onClick={() => setEditing(true)}
              className="!border-0 !bg-transparent !p-1.5 !text-text-2 hover:!text-text flex-shrink-0"
              title="Edit category"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
            </button>
          )}

          {/* Recs — big SVG icon, no chrome */}
          <button
            onClick={refreshRecs}
            className="!border-0 !bg-transparent !p-1.5 !text-text-2 hover:!text-text flex-shrink-0"
            title="Recompute recommendations"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
          </button>

          {/* Close — only in drawer mode */}
          {onClose && (
            <button
              onClick={onClose}
              className="!border-0 !bg-transparent !p-1.5 !text-text-2 hover:!text-text flex-shrink-0"
              title="Close"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>

        {/* Tags — plain, no box */}
        {cat ? (
          <div>
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="text-[11px] font-medium text-text-2 uppercase tracking-wide">Tags</span>
              <span className="text-[11px] text-text-2/50">· seed recommendations</span>
              <span
                className="ml-auto flex h-4 w-4 items-center justify-center rounded-full border border-border/60 text-[9px] text-text-2/60 cursor-default"
                title="Tags help the AI find related videos to recommend for this category."
              >?</span>
            </div>
            <TagPicker
              tags={cat.tags}
              onChange={handleTagsChange}
              contextCategoryId={cat.id}
              placeholder="Search or create a tag…"
            />
          </div>
        ) : null}

        {/* Filter bar — joined segments, rounded only on extremes */}
        <div className="flex overflow-hidden rounded-card">
          {FILTERS.map((f, i) => {
            const count =
              f.id === 'videos' ? videos.length :
              f.id === 'channels' ? channels.length :
              f.id === 'subcategories' ? subcats.length :
              videos.length + channels.length + subcats.length
            const active = filter === f.id
            const first = i === 0
            const last = i === FILTERS.length - 1
            return (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                className={[
                  'flex-1 px-3 py-1.5 text-[12px] font-medium transition-colors',
                  first ? 'rounded-l-card' : '',
                  last  ? 'rounded-r-card' : '',
                  active
                    ? '!bg-bg-3 !text-text'
                    : '!bg-transparent !text-text-2 hover:!text-text',
                ].join(' ')}
              >
                {f.label}
                {count > 0 && <span className={`ml-1 text-[11px] ${active ? 'text-text-2' : 'text-text-2/60'}`}>{count}</span>}
              </button>
            )
          })}
        </div>
      </div>

      {/* Contents */}
      <div className={drawerMode ? '' : 'flex-1 overflow-y-auto'}>
        <div className="px-4 pt-4">
          {!hasContent && !loading && (
            <p className="text-text-2 text-[12px]">Nothing here yet — add videos or channels to this category.</p>
          )}

          {showVideos && videos.length > 0 && (
            <div className="video-grid">
              {videos.map(v => (
                <LongPressWrapper
                  key={v.video_id}
                  onLongPress={() => handleLongPressVideo(v)}
                >
                  <VideoCard
                    video={toCardVideo(v)}
                    onPlay={() => navigate(`/watch?v=${v.video_id}`)}
                    actionBar={
                      <CardActions
                        video={{ videoId: v.video_id, title: v.title }}
                        context={{ label: 'Remove from category', danger: true, onClick: () => removeVideo(v.video_id) }}
                      />
                    }
                  />
                </LongPressWrapper>
              ))}
            </div>
          )}

          {showChannels && channels.length > 0 && (
            <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
              {channels.map(c => (
                <LongPressWrapper
                  key={c.channel_id}
                  onLongPress={() => handleLongPressChannel(c)}
                >
                  <Link
                    to={`/channel/${c.channel_id}`}
                    className="flex items-center gap-2 rounded-panel border border-border/60 bg-bg-3/55 px-3 py-2 hover:border-accent/40"
                  >
                    {c.thumbnail ? (
                      <img src={c.thumbnail} alt="" className="w-9 h-9 rounded-full object-cover flex-shrink-0" loading="lazy" />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-bg-2 flex-shrink-0" />
                    )}
                    <span className="text-[12px] truncate">{c.channel_name || c.channel_id}</span>
                  </Link>
                </LongPressWrapper>
              ))}
            </div>
          )}

          {showSubcats && subcats.length > 0 && (
            <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
              {subcats.map(sc => (
                <div
                  key={sc.id}
                  className="rounded-panel border border-border/60 bg-bg-3/55 px-3 py-2 text-[12px]"
                >
                  <div className="font-medium">{sc.name}</div>
                  <div className="text-[10px] text-text-2 mt-0.5">
                    {sc.video_count}v · {sc.channel_count}ch · {sc.children?.length || 0} sub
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
                  actionBar={
                    <CardActions
                      video={{ videoId: r.video_id, title: r.title }}
                      context={{ label: `Add to "${cat?.name || 'category'}"`, onClick: () => addRecToCategory(r) }}
                    />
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

      {/* Action sheet (long-press) */}
      {actionItem && (
        <ActionSheet
          item={actionItem}
          categoryName={cat?.name}
          onClose={() => setActionItem(null)}
          onRemove={handleActionRemove}
          onRate={actionItem.type === 'video' ? handleActionRate : undefined}
        />
      )}

      {/* Confirm delete modal */}
      {confirmRemove && (
        <ConfirmModal
          title="Remove from category?"
          message={`Remove "${confirmRemove.label}" from this category? The item will remain in your library.`}
          confirmLabel="Remove"
          onConfirm={confirmRemove.onConfirm}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
    </div>
  )
}
