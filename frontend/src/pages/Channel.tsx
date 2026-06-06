import { useEffect, useLayoutEffect, useState, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import VideoCard from '../components/VideoCard'
import CardActions from '../components/CardActions'
import RatingControl from '../components/RatingControl'
import type { ChannelInfo, VideoRating, Attribute, AttributeScores, CategoryRef, TagInfo, InvidiousVideo } from '../types'
import CategoryPicker from '../components/CategoryPicker'
import TagPicker from '../components/TagPicker'
import { catApi } from '../lib/api'

type SortOrder = 'default' | 'newest' | 'oldest' | 'popular'

/** Same overflow-menu action bar the feed uses (Watch Later / Organize / ⋯ Queue·Next·Rating). */
function channelActionBar(v: InvidiousVideo) {
  return (
    <CardActions
      video={{
        videoId: v.videoId,
        title: v.title,
        thumbnail: v.videoThumbnails?.[0]?.url,
        duration: v.lengthSeconds,
        author: v.author,
        authorId: v.authorId,
      }}
    />
  )
}

function ChannelRatingButtons({ channelId, channelName }: { channelId: string; channelName: string }) {
  const [rating, setRating] = useState<VideoRating | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.getChannelRating(channelId).then((r) => setRating(r.rating)).catch(() => {})
  }, [channelId])

  async function handleRate(n: number) {
    if (loading) return
    setLoading(true)
    try {
      if (rating === n) {
        await api.removeChannelRating(channelId)
        setRating(null)
      } else {
        await api.setChannelRating(channelId, n, channelName)
        setRating(n)
      }
    } catch (e) {
      console.error('Channel rating error:', e)
    } finally {
      setLoading(false)
    }
  }

  return (
    <RatingControl
      rating={rating ?? null}
      loading={loading}
      onChange={(value) => { void handleRate(value) }}
      title={rating != null ? `Channel rated ${rating}/10` : 'Rate this channel'}
      direction="down"
      variant="icon"
    />
  )
}

function ChannelAttributePanel({ channelId, channelName }: { channelId: string; channelName: string }) {
  const [attrs, setAttrs] = useState<Attribute[]>([])
  const [scores, setScores] = useState<AttributeScores>({})
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    api.getAttributes().then(setAttrs).catch(() => {})
    api.getChannelAttributes(channelId).then(setScores).catch(() => {})
  }, [open, channelId])

  async function handleScore(attr: string, raw: string) {
    const val = parseFloat(raw)
    if (isNaN(val)) return
    setSaving(attr)
    try {
      if (val <= 0) {
        await api.deleteChannelAttribute(channelId, attr)
        setScores(prev => { const n = {...prev}; delete n[attr]; return n })
      } else {
        await api.setChannelAttribute(channelId, attr, Math.min(10, val), channelName)
        setScores(prev => ({ ...prev, [attr]: Math.min(10, val) }))
      }
    } finally {
      setSaving(null)
    }
  }

  if (attrs.length === 0 && !open) return null

  return (
    <div className="border border-border rounded-panel mt-2">
      <button
        className="w-full flex items-center justify-between px-3 py-1.5 text-[12px] text-text-2 hover:text-text"
        onClick={() => setOpen(v => !v)}
      >
        <span>Attribute scores</span>
        <span className="text-xs">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          {attrs.length === 0 && (
            <p className="text-[12px] text-text-2">No attributes defined. Add some in the Feed page.</p>
          )}
          {attrs.map(a => (
            <div key={a.name} className="flex items-center gap-2 mt-2">
              <span className="text-[12px] w-24 truncate" title={a.description || a.name}>{a.name}</span>
              <input
                type="number" min="0" max="10" step="0.5"
                value={scores[a.name] ?? ''}
                onChange={e => handleScore(a.name, e.target.value)}
                placeholder="0–10"
                disabled={saving === a.name}
                className="text-xs bg-bg-2 border border-border rounded px-2 py-0.5 w-16"
              />
              {scores[a.name] != null && (
                <div className="flex-1 h-1.5 bg-bg-3 rounded-full overflow-hidden">
                  <div className="h-full bg-accent rounded-full" style={{ width: `${(scores[a.name] / 10) * 100}%` }} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const SORT_LABELS: Record<SortOrder, string> = {
  default: 'Default',
  newest: 'Newest',
  oldest: 'Oldest',
  popular: 'Most viewed',
}

function ChevronLeft() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}

function BellIcon({ filled }: { filled: boolean }) {
  return filled ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  )
}

export default function Channel() {
  const navigate = useNavigate()
  const { id: channelId } = useParams<{ id: string }>()

  const [channel, setChannel] = useState<ChannelInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isSubscribed, setIsSubscribed] = useState(false)
  const [subLoading, setSubLoading] = useState(false)
  const [channelCategory, setChannelCategory] = useState<CategoryRef | null>(null)
  const [channelTags, setChannelTags] = useState<TagInfo[]>([])
  const [groupByAlbum, setGroupByAlbum] = useState(false)
  const [sortOrder, setSortOrder] = useState<SortOrder>('default')
  const pageRef = useRef(1)

  // Category+Tags dropdown panel
  const [organOpen, setOrganOpen] = useState(false)
  const organRootRef = useRef<HTMLDivElement>(null)
  const organPanelRef = useRef<HTMLDivElement>(null)
  const [organPanelStyle, setOrganPanelStyle] = useState<{ top: number; left: number } | null>(null)

  // Sort dropdown
  const [sortOpen, setSortOpen] = useState(false)
  const sortRootRef = useRef<HTMLDivElement>(null)
  const sortPanelRef = useRef<HTMLDivElement>(null)
  const [sortPanelStyle, setSortPanelStyle] = useState<{ top: number; left: number } | null>(null)

  const isTopicChannel = /- topic$/i.test(channel?.author ?? '')
  const hasBanner = !!(channel?.authorBanners?.length && channel.authorBanners[0]?.url)

  useEffect(() => {
    if (!channelId) return
    let cancelled = false
    pageRef.current = 1

    setLoading(true)
    setError(null)
    api.channel(channelId)
      .then((data) => {
        if (cancelled) return
        setChannel(data)
        api.checkSubscription(channelId)
          .then((r) => !cancelled && setIsSubscribed(r.subscribed))
          .catch(() => {})
        catApi.channelAssignment(channelId)
          .then(a => { if (!cancelled) { setChannelCategory(a.category); setChannelTags(a.tags) } })
          .catch(() => {})
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false))

    return () => { cancelled = true }
  }, [channelId])

  // Close both dropdowns on outside click
  useEffect(() => {
    if (!organOpen && !sortOpen) return
    function onPointer(e: MouseEvent) {
      const t = e.target as Node
      if (organRootRef.current?.contains(t) || organPanelRef.current?.contains(t)) return
      if (sortRootRef.current?.contains(t) || sortPanelRef.current?.contains(t)) return
      setOrganOpen(false)
      setSortOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    return () => document.removeEventListener('mousedown', onPointer)
  }, [organOpen, sortOpen])

  // Position organizer panel
  useLayoutEffect(() => {
    if (!organOpen) { setOrganPanelStyle(null); return }
    function update() {
      const root = organRootRef.current
      const panel = organPanelRef.current
      if (!root || !panel) return
      const r = root.getBoundingClientRect()
      const p = panel.getBoundingClientRect()
      const vw = window.innerWidth
      let left = r.left
      left = Math.max(16, Math.min(left, vw - 16 - p.width))
      const top = r.bottom + 6
      setOrganPanelStyle({ top, left })
    }
    update()
    const ro = organPanelRef.current ? new ResizeObserver(update) : null
    if (organPanelRef.current && ro) ro.observe(organPanelRef.current)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [organOpen])

  // Position sort panel
  useLayoutEffect(() => {
    if (!sortOpen) { setSortPanelStyle(null); return }
    function update() {
      const root = sortRootRef.current
      const panel = sortPanelRef.current
      if (!root || !panel) return
      const r = root.getBoundingClientRect()
      const p = panel.getBoundingClientRect()
      const vw = window.innerWidth
      let left = r.left
      left = Math.max(16, Math.min(left, vw - 16 - p.width))
      const top = r.bottom + 6
      setSortPanelStyle({ top, left })
    }
    update()
    const ro = sortPanelRef.current ? new ResizeObserver(update) : null
    if (sortPanelRef.current && ro) ro.observe(sortPanelRef.current)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [sortOpen])

  const sortedVideos = useMemo(() => {
    const vids = [...(channel?.videos || [])]
    if (sortOrder === 'newest') return vids.sort((a, b) => (b.published ?? 0) - (a.published ?? 0))
    if (sortOrder === 'oldest') return vids.sort((a, b) => (a.published ?? 0) - (b.published ?? 0))
    if (sortOrder === 'popular') return vids.sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0))
    return vids
  }, [channel?.videos, sortOrder])

  async function loadMore() {
    if (!channelId || !channel) return
    pageRef.current++
    try {
      const more = await api.channel(channelId, pageRef.current)
      setChannel((prev) => prev ? { ...prev, videos: [...(prev.videos || []), ...(more.videos || [])] } : prev)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load more')
    }
  }

  async function toggleSubscribe() {
    if (!channelId) return
    setSubLoading(true)
    try {
      if (isSubscribed) {
        await api.unsubscribe(channelId)
        setIsSubscribed(false)
      } else {
        const thumb = channel?.authorThumbnails?.at(-1)?.url || ''
        await api.subscribe(channelId, channel?.author || channelId, thumb)
        setIsSubscribed(true)
      }
    } catch (e) {
      console.error(e)
    } finally {
      setSubLoading(false)
    }
  }

  function handleBack() {
    const historyState = typeof window !== 'undefined'
      ? (window.history.state as { idx?: number } | null)
      : null

    if (typeof historyState?.idx === 'number' && historyState.idx > 0) {
      navigate(-1)
      return
    }

    navigate('/feed')
  }

  return (
    <div className="page-container">
      {loading && <div className="spinner">Loading...</div>}
      {error && <div className="error-box">{error}</div>}

      {channel && (
        <>
          <div className="flex flex-col gap-3">
            {/* Banner with floating back chevron */}
            {hasBanner ? (
              <div className="relative">
                <img
                  src={channel.authorBanners![0].url}
                  alt=""
                  className="w-full h-[120px] sm:h-[180px] object-cover object-center rounded-panel"
                />
                <button
                  type="button"
                  onClick={handleBack}
                  aria-label="Back"
                  className="ghost absolute top-3 left-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm hover:bg-black/70"
                >
                  <ChevronLeft />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleBack}
                aria-label="Back"
                className="ghost self-start flex h-9 w-9 items-center justify-center rounded-full bg-bg-3/80 text-text-2 hover:text-text"
              >
                <ChevronLeft />
              </button>
            )}

            {/* Avatar + name row */}
            <div className="flex items-center gap-3">
              {channel.authorThumbnails?.length && (
                <img
                  src={channel.authorThumbnails.at(-1)!.url}
                  alt={channel.author}
                  className="w-14 h-14 sm:w-16 sm:h-16 rounded-full flex-shrink-0"
                />
              )}
              <div className="min-w-0 flex-1">
                <h1 className="text-lg sm:text-xl font-bold truncate">{channel.author}</h1>
                <span className="text-[13px] text-text-2">{channel.subCount?.toLocaleString()} subscribers</span>
              </div>
            </div>

            {/* Attribute panel */}
            {channelId && (
              <ChannelAttributePanel channelId={channelId} channelName={channel.author || ''} />
            )}

            {/* Category + Tags + action icons */}
            {channelId && (
              <div className="flex items-center gap-2">
                {/* Single combined Category & Tags trigger */}
                <div ref={organRootRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setOrganOpen((v) => !v)}
                    aria-expanded={organOpen}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border/70 bg-bg-3/50 px-3 text-[12px] text-text transition-colors hover:border-accent/40 hover:bg-bg-3"
                  >
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-text-2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 4h12M4 8h8M6 12h4" />
                    </svg>
                    <span className="max-w-[140px] truncate">
                      {channelCategory ? channelCategory.name : 'Category & Tags'}
                      {channelTags.length > 0 ? ` · ${channelTags.length} tag${channelTags.length === 1 ? '' : 's'}` : ''}
                    </span>
                    <svg viewBox="0 0 16 16" className={`h-3 w-3 shrink-0 text-text-2 transition-transform ${organOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m4 6 4 4 4-4" />
                    </svg>
                  </button>
                  {organOpen ? createPortal(
                    <div
                      ref={organPanelRef}
                      className="fixed z-[200] w-[min(300px,calc(100vw-2rem))] rounded-panel border border-border bg-bg-2/97 p-3 shadow-[0_16px_40px_rgba(0,0,0,0.36)] backdrop-blur-xl"
                      style={organPanelStyle
                        ? { top: organPanelStyle.top, left: organPanelStyle.left }
                        : { top: 0, left: 0, visibility: 'hidden' }}
                    >
                      <div className="flex flex-col gap-3">
                        <div className="flex flex-col gap-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-text-2">Category</span>
                          <CategoryPicker
                            value={channelCategory}
                            onChange={async (cat) => {
                              if (cat) {
                                const r = await catApi.setChannelCategory(channelId, cat.id)
                                setChannelCategory(r.category)
                              } else {
                                await catApi.removeChannelCategory(channelId)
                                setChannelCategory(null)
                              }
                            }}
                            placeholder="Assign channel category…"
                          />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-text-2">Tags</span>
                          <TagPicker
                            tags={channelTags}
                            onChange={async (newTags) => {
                              const added = newTags.find(t => !channelTags.find(e => e.id === t.id))
                              const removed = channelTags.find(t => !newTags.find(e => e.id === t.id))
                              if (added) {
                                const r = await catApi.addChannelTag(channelId, added.id)
                                setChannelTags(r.tags)
                              } else if (removed) {
                                await catApi.removeChannelTag(channelId, removed.id)
                                setChannelTags(prev => prev.filter(t => t.id !== removed.id))
                              }
                            }}
                            contextCategoryId={channelCategory?.id}
                            contextChannelId={channelId}
                            placeholder="Add channel tag…"
                          />
                        </div>
                      </div>
                    </div>,
                    document.body,
                  ) : null}
                </div>
                {/* Sort dropdown — same row */}
                {(channel.videos?.length ?? 0) > 0 && (
                  <div ref={sortRootRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setSortOpen((v) => !v)}
                      aria-expanded={sortOpen}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border/70 bg-bg-3/50 px-3 text-[12px] text-text transition-colors hover:border-accent/40 hover:bg-bg-3"
                    >
                      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-text-2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2 4h12M5 8h6M8 12h0" strokeLinecap="round" />
                      </svg>
                      <span>{SORT_LABELS[sortOrder]}</span>
                      <svg viewBox="0 0 16 16" className={`h-3 w-3 shrink-0 text-text-2 transition-transform ${sortOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m4 6 4 4 4-4" />
                      </svg>
                    </button>
                    {sortOpen ? createPortal(
                      <div
                        ref={sortPanelRef}
                        className="fixed z-[200] min-w-[140px] rounded-panel border border-border bg-bg-2/97 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.36)] backdrop-blur-xl"
                        style={sortPanelStyle
                          ? { top: sortPanelStyle.top, left: sortPanelStyle.left }
                          : { top: 0, left: 0, visibility: 'hidden' }}
                      >
                        {(Object.keys(SORT_LABELS) as SortOrder[]).map(opt => (
                          <button
                            key={opt}
                            type="button"
                            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-bg-3/60 ${sortOrder === opt ? 'text-accent' : 'text-text'}`}
                            onClick={() => { setSortOrder(opt); setSortOpen(false) }}
                          >
                            {sortOrder === opt && (
                              <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M3 8l3.5 3.5L13 4.5" />
                              </svg>
                            )}
                            {sortOrder !== opt && <span className="h-3 w-3 shrink-0" />}
                            {SORT_LABELS[opt]}
                          </button>
                        ))}
                      </div>,
                      document.body,
                    ) : null}
                  </div>
                )}
                {/* Rating star + subscribe — pushed right */}
                <div className="flex items-center gap-1 ml-auto">
                  <ChannelRatingButtons channelId={channelId} channelName={channel.author || ''} />
                  <button
                    type="button"
                    onClick={toggleSubscribe}
                    disabled={subLoading}
                    title={isSubscribed ? 'Unsubscribe' : 'Subscribe'}
                    aria-label={isSubscribed ? 'Unsubscribe' : 'Subscribe'}
                    className={`ghost flex h-8 w-8 items-center justify-center rounded-full transition-colors ${isSubscribed ? 'text-accent hover:text-text-2' : 'text-text-2 hover:text-accent'} ${subLoading ? 'opacity-50' : ''}`}
                  >
                    <BellIcon filled={isSubscribed} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {isTopicChannel ? (
            <div className="mt-4 flex items-center gap-3 rounded-panel border border-border bg-bg-2/80 px-4 py-3">
              <span className="text-[12px] text-text-2">Auto-generated Topic channel — individual tracks from YouTube Music.</span>
              <button
                type="button"
                className={`ml-auto flex-shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${groupByAlbum ? 'border-accent/35 bg-accent/12 text-accent' : 'border-border bg-bg-3/70 text-text-2 hover:border-accent/35 hover:text-text'}`}
                onClick={() => setGroupByAlbum((v) => !v)}
              >
                {groupByAlbum ? 'Ungroup' : 'Group by upload date'}
              </button>
            </div>
          ) : null}

          {isTopicChannel && groupByAlbum ? (
            <div className="mt-4 space-y-6">
              {(() => {
                const videos = [...sortedVideos].sort((a, b) => (b.published ?? 0) - (a.published ?? 0))
                const groups: { label: string; videos: typeof videos }[] = []
                let current: typeof videos = []
                let groupStart = 0

                for (let i = 0; i < videos.length; i++) {
                  const pub = videos[i].published ?? 0
                  if (current.length === 0) {
                    current.push(videos[i])
                    groupStart = pub
                  } else if (Math.abs(groupStart - pub) <= 7 * 86400) {
                    current.push(videos[i])
                  } else {
                    const oldest = current[current.length - 1].published ?? groupStart
                    const label = groupStart === oldest
                      ? new Date(groupStart * 1000).toLocaleDateString()
                      : `${new Date(oldest * 1000).toLocaleDateString()} – ${new Date(groupStart * 1000).toLocaleDateString()}`
                    groups.push({ label, videos: current })
                    current = [videos[i]]
                    groupStart = pub
                  }
                }
                if (current.length > 0) {
                  const oldest = current[current.length - 1].published ?? groupStart
                  const label = groupStart === oldest
                    ? new Date(groupStart * 1000).toLocaleDateString()
                    : `${new Date(oldest * 1000).toLocaleDateString()} – ${new Date(groupStart * 1000).toLocaleDateString()}`
                  groups.push({ label, videos: current })
                }

                return groups.map((g, gi) => (
                  <details key={gi} open={gi === 0}>
                    <summary className="mb-3 cursor-pointer list-none text-[12px] font-semibold text-text-2 hover:text-text">
                      {g.label} <span className="font-normal">({g.videos.length} tracks)</span>
                    </summary>
                    <div className="video-grid">
                      {g.videos.map((v) => (
                        <VideoCard key={v.videoId} video={v} onPlay={() => navigate(`/watch?v=${v.videoId}`)} actionBar={channelActionBar(v)} />
                      ))}
                    </div>
                  </details>
                ))
              })()}
            </div>
          ) : (
            <div className="video-grid mt-4">
              {sortedVideos.map((v) => (
                <VideoCard key={v.videoId} video={v} onPlay={() => navigate(`/watch?v=${v.videoId}`)} actionBar={channelActionBar(v)} />
              ))}
            </div>
          )}

          {(channel.videos?.length ?? 0) > 0 && (
            <div className="text-center mt-6">
              <button onClick={loadMore}>Load more</button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
