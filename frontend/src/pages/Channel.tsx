import { useEffect, useState, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import VideoCard from '../components/VideoCard'
import RatingControl from '../components/RatingControl'
import type { ChannelInfo, VideoRating, Attribute, AttributeScores, CategoryRef, TagInfo } from '../types'
import CategoryPicker from '../components/CategoryPicker'
import TagPicker from '../components/TagPicker'
import { catApi } from '../lib/api'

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
    <div className="border border-border rounded-app mt-2">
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
  const pageRef = useRef(1)

  const isTopicChannel = /- topic$/i.test(channel?.author ?? '')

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
            <button type="button" className="secondary self-start" onClick={handleBack}>
              ← Back
            </button>
            {channel.authorBanners?.length && channel.authorBanners[0]?.url && (
              <img src={channel.authorBanners[0].url} alt="" className="w-full h-[180px] object-cover rounded-app" />
            )}
            <div className="flex items-center gap-4 py-2">
              {channel.authorThumbnails?.length && (
                <img src={channel.authorThumbnails.at(-1)!.url} alt={channel.author} className="w-16 h-16 rounded-full" />
              )}
              <div>
                <h1 className="text-xl font-bold">{channel.author}</h1>
                <span className="text-[13px] text-text-2">{channel.subCount?.toLocaleString()} subscribers</span>
              </div>
              <div className="ml-auto flex items-center gap-2">
                {channelId && (
                  <ChannelRatingButtons channelId={channelId} channelName={channel.author || ''} />
                )}
                <button
                  className={`px-5 py-1.5 text-[13px] font-semibold rounded-full ${isSubscribed ? 'bg-bg-3 text-text-2 hover:bg-border hover:text-text' : 'border border-accent bg-transparent text-accent hover:bg-accent hover:text-white'}`}
                  onClick={toggleSubscribe}
                  disabled={subLoading}
                >
                  {isSubscribed ? 'Subscribed' : 'Subscribe'}
                </button>
              </div>
              {channelId && (
                <ChannelAttributePanel channelId={channelId} channelName={channel.author || ''} />
              )}
              {channelId && (
                <div className="mt-2 flex flex-col gap-2">
                  <div className="flex items-center gap-2 text-[12px]">
                    <span className="text-text-2 flex-shrink-0">Category:</span>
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
                  <div className="flex items-start gap-2 text-[12px]">
                    <span className="text-text-2 flex-shrink-0 mt-1.5">Tags:</span>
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
                      className="flex-1"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {isTopicChannel ? (
            <div className="mt-4 flex items-center gap-3 rounded-[14px] border border-border bg-bg-2/80 px-4 py-3">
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
                const videos = [...(channel.videos || [])].sort((a, b) => (b.published ?? 0) - (a.published ?? 0))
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
                        <VideoCard key={v.videoId} video={v} onPlay={() => navigate(`/watch?v=${v.videoId}`)} />
                      ))}
                    </div>
                  </details>
                ))
              })()}
            </div>
          ) : (
            <div className="video-grid mt-4">
              {(channel.videos || []).map((v) => (
                <VideoCard key={v.videoId} video={v} onPlay={() => navigate(`/watch?v=${v.videoId}`)} />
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
