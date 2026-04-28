import React, { startTransition, useDeferredValue, useEffect, useMemo, useState, useRef } from 'react'
import { useCategoryPanel } from '../stores/categoryPanel'
import { useNavigate, Link, useLocation, type Location } from 'react-router-dom'
import { api, catApi } from '../lib/api'
import {
  FEED_BATCH_COUNT,
  FEED_BATCH_SIZE,
  commitVisibleFeedBatch,
  getCachedFeedBatch,
  getNextFeedBatchSlot,
  refreshFeedBatch,
  rememberFeedBatchPreferences,
  takeReadyFeedBatch,
  warmFeedBatches,
  markFeedBatchesDirty,
} from '../lib/feedBatchCache'
import { useQueueStore } from '../stores/queue'
import { CrawlerInlineStatus } from '../components/CollectionTools'
import VideoCard from '../components/VideoCard'
import RatingControl from '../components/RatingControl'
import VideoOrganizerButton from '../components/VideoOrganizerButton'
import WatchLaterButton, { WATCH_LATER_CATEGORY_NAME } from '../components/WatchLaterButton'
import type { ContinueWatchingItem, FeedItem, InvidiousVideo, WeightRule, FeedFilter, WhyResponse, CategoryNode, Playlist, Subscription, HistoryItem, ExploreResult, VideoRating } from '../types'
import { EmptyState, SectionCard, SectionTitle, SegmentedBar } from '../components/PageChrome'

/** Same footprint as `VideoCard` `actionIconButtonClass` (h-8) so the feed action row aligns. */
const feedActionButtonClass = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 text-[13px] font-semibold leading-none text-text-2 transition-colors duration-200 hover:bg-bg-3/80 hover:text-text'

// Auto-refresh: recompute + reload feed every 30 minutes if idle
const AUTO_REFRESH_INTERVAL_MS = 30 * 60 * 1000
const AUTO_REFRESH_IDLE_MS = 30 * 1000
/** Poll subscription carousel: reloads merged feed from the API (server fills `channel_stats` via Invidious + per-channel YouTube RSS). Set `VITE_SUBSCRIPTION_FEED_POLL_MINUTES` (default 5). */
const SUBSCRIPTION_FEED_POLL_MS = (() => {
  const raw = import.meta.env.VITE_SUBSCRIPTION_FEED_POLL_MINUTES as string | undefined
  const minutes = raw != null && String(raw).trim() !== '' ? Number(raw) : 5
  if (!Number.isFinite(minutes) || minutes <= 0) return 5 * 60 * 1000
  return Math.max(1, minutes) * 60 * 1000
})()
// Hide watched videos from feed for this many days
const WATCHED_HIDE_DAYS = 7

const FAKE_WATCHED_STORAGE_KEY = 'ytfront_feed_fake_watched_v1'

function loadFakeWatchedIdsFromStorage(): Set<string> {
  try {
    const raw = localStorage.getItem(FAKE_WATCHED_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0))
  } catch {
    return new Set()
  }
}

/** Weighted-random selection of seeds from history items based on rating.
 *  Rating 9 → 90% weight, rating 1 → 10%, unrated → weight 0.1 baseline.
 *  Returns at most maxSeeds items.
 */
function weightedRandomSeeds(items: HistoryItem[], maxSeeds = 12): ExploreSeed[] {
  const candidates = items
    .filter((item) => item.rating == null || item.rating >= 2)
    .map((item) => ({
      item,
      weight: item.rating != null ? item.rating / 10 : 0.1,
    }))

  const selected: ExploreSeed[] = []
  const pool = [...candidates]

  while (selected.length < maxSeeds && pool.length > 0) {
    const total = pool.reduce((sum, c) => sum + c.weight, 0)
    let r = Math.random() * total
    let idx = 0
    for (let i = 0; i < pool.length; i++) {
      r -= pool[i].weight
      if (r <= 0) { idx = i; break }
    }
    const chosen = pool.splice(idx, 1)[0]
    selected.push({ type: 'video', id: chosen.item.video_id, label: chosen.item.title || chosen.item.video_id })
  }
  return selected
}

function toVideoCard(item: FeedItem): InvidiousVideo {
  const published = item.published_at ?? item.added_at
  return {
    videoId: item.video_id,
    title: item.title,
    videoThumbnails: [{ url: `https://i.ytimg.com/vi/${item.video_id}/hqdefault.jpg` }],
    lengthSeconds: item.duration,
    published,
    author: item.author,
    authorId: item.author_id,
  }
}

function ThumbUpIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[14px] w-[14px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 10v12" />
      <path d="M15.5 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.41-.59l5.72-5.71a1 1 0 0 1 1.7.71v3.17a2 2 0 0 1-.09.6Z" />
    </svg>
  )
}

function ThumbDownIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[14px] w-[14px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 14V2" />
      <path d="M8.5 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.41.59l-5.72 5.71a1 1 0 0 1-1.7-.71v-3.17a2 2 0 0 1 .09-.6Z" />
    </svg>
  )
}

type FeedDislikeReason = 'already_watched' | 'too_much_channel' | 'not_interesting' | 'its_music'

const DISLIKE_REASON_LABELS: Record<FeedDislikeReason, string> = {
  already_watched: "I've already watched it",
  too_much_channel: 'Too much of this channel on my feed',
  not_interesting: "This video isn't interesting",
  its_music: "It's music",
}

function DislikeReasonPanel({
  item,
  selectedCategory,
  onCancel,
  onSubmitted,
  onMarkFakeWatched,
}: {
  item: FeedItem
  selectedCategory: string | null
  onCancel: () => void
  onSubmitted: () => void
  onMarkFakeWatched: () => void
}) {
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(reason: FeedDislikeReason) {
    if (sending) return
    setSending(true)
    setError(null)
    try {
      await api.setFeedFeedback(
        item.video_id,
        selectedCategory ?? '',
        -1,
        item.author_id ?? undefined,
        reason,
      )
      const { rating } = await api.getRating(item.video_id)
      if (rating == null) {
        await api.setRating(item.video_id, 4 as VideoRating)
      }
      if (reason === 'already_watched') {
        onMarkFakeWatched()
      }
      onSubmitted()
    } catch (e) {
      console.error(e)
      setError('Could not save feedback')
    } finally {
      setSending(false)
    }
  }

  return (
    <article className="rounded-[18px] border border-border/80 bg-bg-2 p-3 shadow-sm">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-text-2">Why dismiss this?</p>
      <p className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug text-text">{item.title}</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {(Object.entries(DISLIKE_REASON_LABELS) as [FeedDislikeReason, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            disabled={sending}
            onClick={() => submit(key)}
            className="rounded-[12px] border border-border/80 bg-bg-3/60 px-3 py-2.5 text-left text-[12px] font-medium text-text transition-colors hover:border-accent/30 hover:bg-bg-3 disabled:opacity-50"
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          disabled={sending}
          onClick={onCancel}
          className="rounded-full px-3 py-1.5 text-[12px] text-text-2 transition-colors hover:bg-bg-3 hover:text-text disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
      {error ? <p className="mt-2 text-[11px] text-red-400/95">{error}</p> : null}
    </article>
  )
}

function FeedbackButtons({ videoId, category, authorId, onFeedbackChange, showUndoWhenNegative = false, onDislikeIntent }: {
  videoId: string
  category: string
  authorId?: string | null
  onFeedbackChange?: (feedback: number | null) => void
  showUndoWhenNegative?: boolean
  /** When set, thumbs-down opens the reason flow instead of applying feedback immediately. */
  onDislikeIntent?: () => void
}) {
  const [feedback, setFeedback] = useState<number | null>(null)
  const [feedbackCategory, setFeedbackCategory] = useState(category)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false

    api.getFeedFeedback(videoId, category).then((response) => {
      if (cancelled) return
      setFeedback(response.feedback)
      setFeedbackCategory(response.category ?? category)
      onFeedbackChange?.(response.feedback)
    }).catch(() => {})

    return () => {
      cancelled = true
    }
  }, [videoId, category])

  async function handleFeedback(value: number) {
    if (loading) return
    setLoading(true)
    const prevFeedback = feedback
    const prevFeedbackCategory = feedbackCategory
    try {
      if (feedback === value) {
        setFeedback(null)
        setFeedbackCategory(category)
        onFeedbackChange?.(null)
        await api.removeFeedFeedback(videoId, feedbackCategory)
      } else {
        setFeedback(value)
        setFeedbackCategory(category)
        onFeedbackChange?.(value)
        await api.setFeedFeedback(videoId, category, value, authorId ?? undefined)
      }
    } catch (e) {
      setFeedback(prevFeedback)
      setFeedbackCategory(prevFeedbackCategory)
      onFeedbackChange?.(prevFeedback)
      console.error('Feedback error:', e)
    } finally {
      setLoading(false)
    }
  }

  const feedbackButtonClass = (value: 1 | -1) => {
    const active = feedback === value
    const oppositeActive = feedback != null && feedback !== value

    if (active) {
      return value === 1
        ? 'border-emerald-500/35 bg-emerald-500/14 text-emerald-200'
        : 'border-red-500/35 bg-red-500/14 text-red-200'
    }

    return `${oppositeActive ? 'opacity-45 ' : ''}border-border bg-bg-3/70 text-text-2 hover:border-accent/35 hover:text-text`
  }

  return (
    <div className="flex flex-nowrap items-center gap-1">
      <button
        type="button"
        onClick={() => handleFeedback(1)}
        disabled={loading}
        title={feedback === 1 ? 'Remove positive feedback' : 'Good recommendation'}
        aria-label={feedback === 1 ? 'Remove positive feedback' : 'Mark as good recommendation'}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 transition-colors duration-200 ${feedbackButtonClass(1)}`}
      >
        <ThumbUpIcon />
      </button>
      <button
        type="button"
        onClick={() => (onDislikeIntent ? onDislikeIntent() : handleFeedback(-1))}
        disabled={loading}
        title={feedback === -1 ? 'Remove negative feedback' : 'Bad recommendation'}
        aria-label={feedback === -1 ? 'Remove negative feedback' : 'Mark as bad recommendation'}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 transition-colors duration-200 ${feedbackButtonClass(-1)}`}
      >
        <ThumbDownIcon />
      </button>
      {showUndoWhenNegative && feedback === -1 ? (
        <button
          type="button"
          onClick={() => handleFeedback(-1)}
          disabled={loading}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 text-[15px] text-text-2 transition-colors duration-200 hover:bg-bg-3/80 hover:text-text"
          title="Undo"
          aria-label="Undo thumbs down"
        >
          ↺
        </button>
      ) : null}
    </div>
  )
}

function FeedRatingButton({ videoId }: { videoId: string }) {
  const [rating, setRating] = useState<VideoRating | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.getRating(videoId).then((response) => {
      if (!cancelled) setRating(response.rating)
    }).catch(() => {})

    return () => {
      cancelled = true
    }
  }, [videoId])

  async function handleRate(nextRating: number) {
    if (loading) return
    setLoading(true)
    try {
      const resolvedRating = rating === nextRating ? null : nextRating as VideoRating
      if (resolvedRating == null) {
        await api.removeRating(videoId)
      } else {
        await api.setRating(videoId, resolvedRating)
      }
      setRating(resolvedRating)
    } catch (error) {
      console.error('Failed to update feed rating:', error)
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

const RULE_TYPES = ['keyword', 'genre', 'category', 'attribute', 'channel_id'] as const
type RuleType = typeof RULE_TYPES[number]

function WeightRulesPanel() {
  const [rules, setRules] = useState<WeightRule[]>([])
  const [open, setOpen] = useState(false)
  const [ruleType, setRuleType] = useState<RuleType>('keyword')
  const [matchValue, setMatchValue] = useState('')
  const [multiplier, setMultiplier] = useState('2.0')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) api.getWeightRules().then(setRules).catch(() => {})
  }, [open])

  async function addRule() {
    const m = parseFloat(multiplier)
    if (!matchValue.trim() || isNaN(m) || m <= 0) return
    setSaving(true)
    try {
      await api.addWeightRule(ruleType, matchValue.trim().toLowerCase(), m)
      await api.recomputeFeed()
      setRules(await api.getWeightRules())
      setMatchValue('')
    } finally {
      setSaving(false)
    }
  }

  async function removeRule(id: number) {
    await api.deleteWeightRule(id)
    await api.recomputeFeed()
    setRules(await api.getWeightRules())
  }

  return (
    <div className="surface-panel mb-4">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-[13px] text-text-2 hover:text-text"
        onClick={() => setOpen(v => !v)}
      >
        <span>Tune recommendations</span>
        <span className="text-xs">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 flex flex-col gap-3">
          {/* Existing rules */}
          {rules.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {rules.map(r => (
                <span key={r.id} className="flex items-center gap-1 text-[11px] bg-bg-3 px-2 py-0.5 rounded-full">
                  <span className="text-text-2">{r.rule_type}:</span>
                  <span>{r.match_value}</span>
                  <span className="text-accent">×{r.multiplier}</span>
                  <button onClick={() => removeRule(r.id)} className="text-text-2 hover:text-red-400 ml-0.5">✕</button>
                </span>
              ))}
            </div>
          )}
          {rules.length === 0 && <p className="text-[12px] text-text-2">No rules yet. Add one to boost specific content.</p>}
          {/* Add form */}
          <div className="flex gap-2 flex-wrap items-end">
            <select
              value={ruleType}
              onChange={e => setRuleType(e.target.value as RuleType)}
              className="text-xs bg-bg-2 border border-border rounded px-2 py-1"
            >
              {RULE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <input
              value={matchValue}
              onChange={e => setMatchValue(e.target.value)}
              placeholder={ruleType === 'keyword' ? 'e.g. metal' : ruleType === 'attribute' ? 'e.g. sleeping' : 'value'}
              className="text-xs bg-bg-2 border border-border rounded px-2 py-1 flex-1 min-w-[120px]"
            />
            <span className="text-xs text-text-2">×</span>
            <input
              value={multiplier}
              onChange={e => setMultiplier(e.target.value)}
              type="number" step="0.5" min="0.1"
              className="text-xs bg-bg-2 border border-border rounded px-2 py-1 w-16"
            />
            <button
              onClick={addRule}
              disabled={saving || !matchValue.trim()}
              className="text-xs px-3 py-1 bg-accent text-white rounded disabled:opacity-50"
            >
              Add
            </button>
          </div>
          <p className="text-[11px] text-text-2">
            Boosts videos matching the rule in PPR scoring. <em>keyword: metal ×5</em> = metal-tagged videos are 5× stronger seeds.
            <br />For <em>attribute</em>: final boost = multiplier × (your score / 10).
          </p>
        </div>
      )}
    </div>
  )
}

const FILTER_TYPES = ['keyword', 'channel_name', 'channel_id'] as const
type FilterType = typeof FILTER_TYPES[number]
const FILTER_LABELS: Record<FilterType, string> = {
  keyword: 'title keyword',
  channel_name: 'channel name',
  channel_id: 'channel ID',
}

type SeedType = 'video' | 'playlist' | 'channel'
type PickerMode = 'exclude' | 'mix'
type PickerScope = 'all' | 'videos' | 'playlists' | 'channels'

interface ExploreSeed {
  type: SeedType
  id: string
  label: string
  subtitle?: string
}

interface LocalExclude {
  type: 'video' | 'playlist'
  id: string
  label: string
  subtitle?: string
  videoIds?: string[]
  loading?: boolean
}

interface SearchSuggestion {
  kind: 'keyword' | SeedType
  id: string
  label: string
  subtitle?: string
  filterType?: FilterType
  matchValue?: string
}

const PICKER_SCOPE_LABELS: Record<PickerScope, string> = {
  all: 'All',
  videos: 'Videos',
  playlists: 'Playlists',
  channels: 'Channels',
}

function SmallPill({
  children,
  onRemove,
  tone = 'neutral',
}: {
  children: React.ReactNode
  onRemove: () => void
  tone?: 'neutral' | 'accent' | 'danger'
}) {
  const toneClass =
    tone === 'accent'
      ? 'border-accent/35 bg-accent/10 text-accent'
      : tone === 'danger'
        ? 'border-red-500/20 bg-red-500/10 text-red-200'
        : 'border-border bg-bg-3 text-text-2'

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[10px] ${toneClass}`}>
      <span className="max-w-[140px] truncate">{children}</span>
      <button type="button" onClick={onRemove} className="leading-none opacity-80 hover:opacity-100">✕</button>
    </span>
  )
}

function FiltersPanel({
  videos,
  filters,
  onAddFilter,
  onRemoveFilter,
  seeds,
  onAddSeed,
  onRemoveSeed,
  localExcludes,
  onAddLocalExclude,
  onRemoveLocalExclude,
  onCreateMix,
  onPlayMix,
  mixLoading,
  hasMix,
  initialPickerMode,
}: {
  videos: FeedItem[]
  filters: FeedFilter[]
  onAddFilter: (filterType: FilterType, matchValue: string) => Promise<void>
  onRemoveFilter: (id: number) => Promise<void>
  seeds: ExploreSeed[]
  onAddSeed: (seed: ExploreSeed) => void
  onRemoveSeed: (id: string) => void
  localExcludes: LocalExclude[]
  onAddLocalExclude: (exclude: Omit<LocalExclude, 'videoIds' | 'loading'>) => Promise<void>
  onRemoveLocalExclude: (id: string) => void
  onCreateMix: () => Promise<void>
  onPlayMix: () => void
  mixLoading: boolean
  hasMix: boolean
  initialPickerMode: PickerMode
}) {
  const [pickerMode, setPickerMode] = useState<PickerMode>(initialPickerMode)
  const [pickerScope, setPickerScope] = useState<PickerScope>('all')
  const [pickerQuery, setPickerQuery] = useState('')
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [channels, setChannels] = useState<Subscription[]>([])
  const [sourceLoading, setSourceLoading] = useState(false)
  const [pickerPending, setPickerPending] = useState(false)
  const deferredQuery = useDeferredValue(pickerQuery.trim())

  useEffect(() => {
    setPickerMode(initialPickerMode)
  }, [initialPickerMode])

  useEffect(() => {
    let cancelled = false
    setSourceLoading(true)
    Promise.all([
      api.getHistory(200).catch(() => [] as HistoryItem[]),
      api.localPlaylists().catch(() => [] as Playlist[]),
      api.localSubscriptions().catch(() => [] as Subscription[]),
    ])
      .then(([historyData, playlistData, channelData]) => {
        if (cancelled) return
        startTransition(() => {
          setHistory(historyData)
          setPlaylists(playlistData)
          setChannels(channelData)
        })
      })
      .finally(() => {
        if (!cancelled) setSourceLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const normalizedQuery = deferredQuery.toLowerCase()
  const filterKeys = new Set(filters.map((filter) => `${filter.filter_type}:${filter.match_value.toLowerCase()}`))
  const seedKeys = new Set(seeds.map((seed) => `${seed.type}:${seed.id}`))
  const localExcludeKeys = new Set(localExcludes.map((exclude) => `${exclude.type}:${exclude.id}`))

  const suggestions: SearchSuggestion[] = []

  function pushSuggestion(next: SearchSuggestion) {
    const key = `${next.kind}:${next.id}:${next.matchValue ?? ''}`
    if (suggestions.some((item) => `${item.kind}:${item.id}:${item.matchValue ?? ''}` === key)) return
    suggestions.push(next)
  }

  if (normalizedQuery) {
    if (pickerMode === 'exclude') {
      if ((pickerScope === 'all' || pickerScope === 'channels') && /^UC[A-Za-z0-9_-]{6,}$/.test(deferredQuery) && !filterKeys.has(`channel_id:${normalizedQuery}`)) {
        pushSuggestion({
          kind: 'channel',
          id: deferredQuery,
          label: `Block channel ${deferredQuery}`,
          filterType: 'channel_id',
          matchValue: deferredQuery,
        })
      }

      if (pickerScope === 'channels' && !filterKeys.has(`channel_name:${normalizedQuery}`)) {
        pushSuggestion({
          kind: 'channel',
          id: normalizedQuery,
          label: `Block channel name "${deferredQuery}"`,
          filterType: 'channel_name',
          matchValue: deferredQuery,
        })
      }

      if (pickerScope === 'all' && !filterKeys.has(`keyword:${normalizedQuery}`)) {
        pushSuggestion({
          kind: 'keyword',
          id: normalizedQuery,
          label: `Block keyword "${deferredQuery}"`,
          filterType: 'keyword',
          matchValue: deferredQuery,
        })
      }
    }

    if (pickerScope === 'all' || pickerScope === 'playlists') {
      for (const playlist of playlists) {
        if (!playlist.title.toLowerCase().includes(normalizedQuery)) continue
        const playlistKey = `playlist:${playlist.id}`
        if (pickerMode === 'mix' && seedKeys.has(playlistKey)) continue
        if (pickerMode === 'exclude' && localExcludeKeys.has(playlistKey)) continue
        pushSuggestion({
          kind: 'playlist',
          id: String(playlist.id),
          label: playlist.title,
          subtitle: `${playlist.video_count} videos`,
        })
        if (suggestions.length >= 8) break
      }
    }

    if (suggestions.length < 8 && (pickerScope === 'all' || pickerScope === 'channels')) {
      const seenChannels = new Set<string>()
      const allChannels = [
        ...channels.map((channel) => ({ id: channel.channel_id, label: channel.channel_name })),
        ...videos.map((video) => ({ id: video.author_id ?? '', label: video.author ?? '' })),
        ...history.map((video) => ({ id: video.author_id ?? '', label: video.author ?? '' })),
      ]

      for (const channel of allChannels) {
        const key = channel.id || channel.label.toLowerCase()
        if (!channel.label || seenChannels.has(key)) continue
        seenChannels.add(key)
        if (!channel.label.toLowerCase().includes(normalizedQuery) && !(channel.id || '').toLowerCase().includes(normalizedQuery)) continue
        if (pickerMode === 'mix' && !channel.id) continue
        if (pickerMode === 'mix' && seedKeys.has(`channel:${channel.id}`)) continue
        if (pickerMode === 'exclude' && channel.id && filterKeys.has(`channel_id:${channel.id.toLowerCase()}`)) continue
        pushSuggestion({
          kind: 'channel',
          id: channel.id || channel.label.toLowerCase(),
          label: channel.label,
          filterType: channel.id ? 'channel_id' : 'channel_name',
          matchValue: channel.id || channel.label,
        })
        if (suggestions.length >= 8) break
      }
    }

    if (suggestions.length < 8 && (pickerScope === 'all' || pickerScope === 'videos')) {
      const seenVideos = new Set<string>()
      const allVideos = [
        ...videos.map((video) => ({
          id: video.video_id,
          label: video.title,
          subtitle: video.author || '',
        })),
        ...history.map((video) => ({
          id: video.video_id,
          label: video.title,
          subtitle: video.author || '',
        })),
      ]

      for (const video of allVideos) {
        if (seenVideos.has(video.id)) continue
        seenVideos.add(video.id)
        const haystack = `${video.label} ${video.subtitle}`.toLowerCase()
        if (!haystack.includes(normalizedQuery)) continue
        const videoKey = `video:${video.id}`
        if (pickerMode === 'mix' && seedKeys.has(videoKey)) continue
        if (pickerMode === 'exclude' && localExcludeKeys.has(videoKey)) continue
        pushSuggestion({
          kind: 'video',
          id: video.id,
          label: video.label,
          subtitle: video.subtitle,
        })
        if (suggestions.length >= 8) break
      }
    }
  }

  async function handleSuggestionSelect(suggestion: SearchSuggestion) {
    setPickerPending(true)
    try {
      if (pickerMode === 'mix') {
        if (suggestion.kind === 'keyword') return
        onAddSeed({
          type: suggestion.kind,
          id: suggestion.id,
          label: suggestion.label,
          subtitle: suggestion.subtitle,
        })
      } else if (suggestion.kind === 'keyword' || suggestion.kind === 'channel') {
        if (!suggestion.filterType || !suggestion.matchValue) return
        await onAddFilter(suggestion.filterType, suggestion.matchValue)
      } else {
        await onAddLocalExclude({
          type: suggestion.kind,
          id: suggestion.id,
          label: suggestion.label,
          subtitle: suggestion.subtitle,
        })
      }
      setPickerQuery('')
    } finally {
      setPickerPending(false)
    }
  }

  async function handlePickerSubmit() {
    if (!pickerQuery.trim()) return
    const target = suggestions[0]
    if (target) {
      await handleSuggestionSelect(target)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-9 items-center rounded-full border border-border bg-bg-3/50 p-0.5">
          {(['exclude', 'mix'] as PickerMode[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setPickerMode(value)}
              className={`rounded-full px-3 py-1 text-[11px] transition-colors ${
                pickerMode === value
                  ? value === 'mix' ? 'bg-accent text-white' : 'bg-red-700 text-white'
                  : 'text-text-2 hover:text-text'
              }`}
            >
              {value === 'exclude' ? 'Exclude' : 'Mix'}
            </button>
          ))}
        </div>

        <div className="relative min-w-[220px] flex-1">
          <div className="flex h-9 items-center gap-2 rounded-full border border-border bg-bg-2 px-3">
            <span className={`text-[12px] ${pickerMode === 'mix' ? 'text-accent' : 'text-red-300'}`}>
              {pickerMode === 'mix' ? '◎' : '−'}
            </span>
            <input
              value={pickerQuery}
              onChange={(event) => setPickerQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void handlePickerSubmit()
                }
              }}
              placeholder={
                pickerMode === 'mix'
                  ? 'Add videos, playlists, or channels for a mix'
                  : 'Block keywords, videos, playlists, or channels'
              }
              className="min-w-0 flex-1 border-none bg-transparent px-0 py-0 text-[12px] shadow-none focus:ring-0"
            />
            {(pickerPending || sourceLoading) ? (
              <span className="h-3 w-3 rounded-full border-2 border-text-2/20 border-t-accent animate-spin" />
            ) : null}
            <button
              type="button"
              onClick={() => void handlePickerSubmit()}
              disabled={!pickerQuery.trim() || pickerPending}
              className="rounded-full border border-border px-2.5 py-1 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text disabled:opacity-50"
            >
              Add
            </button>
          </div>

          {pickerQuery.trim() && suggestions.length > 0 ? (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-[220] overflow-hidden rounded-[14px] border border-border bg-bg-2 shadow-lg">
              {suggestions.map((suggestion) => (
                <button
                  key={`${suggestion.kind}:${suggestion.id}:${suggestion.matchValue ?? ''}`}
                  type="button"
                  onClick={() => void handleSuggestionSelect(suggestion)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] transition-colors hover:bg-bg-3"
                >
                  <span className="text-text-2">
                    {suggestion.kind === 'playlist' ? '☰' : suggestion.kind === 'channel' ? '📡' : suggestion.kind === 'video' ? '▶' : '⌕'}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{suggestion.label}</span>
                  {suggestion.subtitle ? (
                    <span className="shrink-0 truncate text-[10px] text-text-2">{suggestion.subtitle}</span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1 md:ml-auto">
          {(['all', 'videos', 'playlists', 'channels'] as PickerScope[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setPickerScope(value)}
              className={`rounded-full border px-2 py-1 text-[10px] transition-colors ${
                pickerScope === value
                  ? 'border-accent/35 bg-accent/10 text-accent'
                  : 'border-border text-text-2 hover:text-text'
              }`}
            >
              {PICKER_SCOPE_LABELS[value]}
            </button>
          ))}
        </div>
      </div>

      {filters.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {filters.map((filter) => (
            <SmallPill key={filter.id} tone="danger" onRemove={() => void onRemoveFilter(filter.id)}>
              {FILTER_LABELS[filter.filter_type]}: {filter.match_value}
            </SmallPill>
          ))}
        </div>
      ) : null}

      {localExcludes.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {localExcludes.map((exclude) => (
            <SmallPill key={`${exclude.type}:${exclude.id}`} tone="danger" onRemove={() => onRemoveLocalExclude(exclude.id)}>
              {exclude.label}{exclude.loading ? '…' : ''}
            </SmallPill>
          ))}
        </div>
      ) : null}

      {seeds.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {seeds.map((seed) => (
            <SmallPill key={`${seed.type}:${seed.id}`} tone="accent" onRemove={() => onRemoveSeed(seed.id)}>
              {seed.label}
            </SmallPill>
          ))}
        </div>
      ) : null}

      {pickerMode === 'mix' && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            title="Pick seeds from your rated history, weighted by rating (higher rated = more likely to be picked)"
            className="rounded-full border border-border bg-bg-3/70 px-3 py-1.5 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
            onClick={() => {
              const autoSeeds = weightedRandomSeeds(history)
              autoSeeds.forEach((s) => onAddSeed(s))
            }}
          >
            Auto-seed from ratings
          </button>
        </div>
      )}

      {seeds.length > 0 || hasMix ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onCreateMix()}
            disabled={!seeds.length || mixLoading}
            className="rounded-full bg-accent px-3 py-1.5 text-[11px] text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {mixLoading ? 'Building…' : 'Build mix'}
          </button>
          {hasMix ? (
            <button
              type="button"
              onClick={onPlayMix}
              className="rounded-full border border-border px-3 py-1.5 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
            >
              Play mix
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function WhySourceRating({ videoId, initialRating }: { videoId: string; initialRating?: number | null }) {
  const [rating, setRating] = useState<number | null>(initialRating ?? null)
  const [saving, setSaving] = useState(false)

  async function handleRate(n: number) {
    if (saving) return
    setSaving(true)
    try {
      if (rating === n) {
        await api.removeRating(videoId)
        setRating(null)
      } else {
        await api.setRating(videoId, n)
        setRating(n)
      }
    } catch (e) {
      console.error(e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="mt-1 flex flex-wrap items-center gap-1"
      title={rating != null ? `Rated ${rating}/10` : 'Rate to influence future recommendations'}
    >
      {[1,2,3,4,5,6,7,8,9,10].map((n) => (
        <button
          key={n}
          onClick={() => handleRate(n)}
          disabled={saving}
          title={n === 1 ? 'Block' : `${n}/10`}
          className={`h-4 w-4 rounded-[4px] transition-colors ${
            rating != null && n <= rating
              ? n === 1 ? 'bg-red-600' : n <= 4 ? 'bg-orange-500' : n <= 6 ? 'bg-yellow-500' : 'bg-accent'
              : 'bg-bg-3 hover:bg-border'
          }`}
        />
      ))}
      {rating != null && <span className="ml-1 text-[10px] text-text-2">{rating}/10</span>}
    </div>
  )
}

function WhyPanel({ videoId, onClose }: { videoId: string; onClose: () => void }) {
  const [data, setData] = useState<WhyResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  useEffect(() => {
    api.explainFeed(videoId)
      .then(setData)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [videoId])

  return (
    <div
      className="absolute inset-0 z-20 rounded-[22px] bg-black/72 backdrop-blur-[2px]"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`why-panel-title-${videoId}`}
        className="absolute inset-2 flex flex-col overflow-hidden rounded-[20px] border border-border bg-[rgba(8,12,22,0.98)] shadow-[0_24px_60px_rgba(0,0,0,0.42)] sm:inset-3"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border/80 px-3.5 py-3 sm:px-4 sm:py-3.5">
          <div className="min-w-0">
            <h3 id={`why-panel-title-${videoId}`} className="text-[14px] font-semibold text-text sm:text-[15px]">Why this showed up</h3>
            <p className="mt-1 text-[10px] leading-4 text-text-2 sm:text-[11px]">
              {loading ? 'Loading explanation…' : error ? 'Could not load explanation.' : 'Signals and source videos behind this recommendation.'}
            </p>
          </div>
          <button
            type="button"
            className="rounded-full border border-border px-2.5 py-1 text-[10px] text-text-2 transition-colors hover:border-accent/35 hover:text-text sm:px-3 sm:py-1.5 sm:text-[11px]"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-3.5 py-3 sm:px-4 sm:py-4">
          {loading ? (
            <div className="flex min-h-28 items-center justify-center text-[12px] italic text-text-2">Loading explanation…</div>
          ) : error ? (
            <div className="rounded-[18px] border border-red-500/20 bg-red-500/10 px-4 py-3 text-[12px] text-red-300">{error}</div>
          ) : !data ? null : (
            <div className="flex flex-col gap-3 text-[12px]">
              {data.sources.length > 0 ? (
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-text-2">Reached via</span>
                    <span className="text-[10px] text-text-2">{data.sources.length} source{data.sources.length === 1 ? '' : 's'}</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {data.sources.map((src) => (
                      <div
                        key={src.video_id}
                        className="rounded-[16px] border border-border/80 bg-bg-2/80 px-3 py-2.5"
                      >
                        <div className="flex flex-col gap-1">
                          <Link
                            to={`/watch?v=${src.video_id}`}
                            className="break-words text-[12px] font-medium leading-5 text-text hover:underline sm:text-[13px]"
                            onClick={onClose}
                          >
                            {src.title}
                          </Link>
                          {src.author ? <span className="text-[11px] text-text-2">{src.author}</span> : null}
                          {src.factors.length > 0 ? (
                            <span className="break-words text-[10px] leading-4 text-accent sm:text-[11px] sm:leading-5">{src.factors.join(' · ')}</span>
                          ) : null}
                          <WhySourceRating videoId={src.video_id} initialRating={src.rating} />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ) : (
                <div className="rounded-[16px] border border-border/80 bg-bg-2/80 px-4 py-3 text-[12px] italic text-text-2">
                  No direct sources found in graph.
                </div>
              )}

              {data.top_weight_rules.length > 0 ? (
                <section className="flex flex-col gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-text-2">Active boosts</span>
                  <div className="flex flex-col gap-2">
                    {data.top_weight_rules.map((r, i) => (
                      <div
                        key={i}
                        className="rounded-[14px] border border-border/80 bg-bg-2/70 px-3 py-2 text-[10px] leading-5 text-text-2 sm:text-[11px]"
                      >
                        <span className="font-medium text-text">{r.rule_type}</span>: "{r.match_value}" ×{r.multiplier}
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function FeedVideoCard({ item, whyOpen, onWhy, selectedCategory, onPlay, onMarkFakeWatched, markedWatchedLocally }: {
  item: FeedItem
  whyOpen: boolean
  onWhy: () => void
  selectedCategory: string | null
  onPlay: () => void
  onMarkFakeWatched: () => void
  markedWatchedLocally?: boolean
}) {
  const [isMinimized, setIsMinimized] = useState(false)
  const [pickingDislikeReason, setPickingDislikeReason] = useState(false)

  function handleFeedbackChange(nextFeedback: number | null) {
    setIsMinimized(nextFeedback === -1)
    if (nextFeedback !== -1) {
      setPickingDislikeReason(false)
    }
  }

  if (pickingDislikeReason) {
    return (
      <div className={`relative flex flex-col gap-1 ${whyOpen ? 'z-20' : ''}`}>
        <DislikeReasonPanel
          item={item}
          selectedCategory={selectedCategory}
          onCancel={() => setPickingDislikeReason(false)}
          onSubmitted={() => {
            setPickingDislikeReason(false)
            setIsMinimized(true)
          }}
          onMarkFakeWatched={onMarkFakeWatched}
        />
        {whyOpen && <WhyPanel videoId={item.video_id} onClose={onWhy} />}
      </div>
    )
  }

  if (isMinimized) {
    return (
      <div className={`relative flex flex-col gap-1 ${whyOpen ? 'z-20' : ''}`}>
        <article className="rounded-[18px] border border-red-500/20 bg-red-500/5 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <Link
                to={`/watch?v=${item.video_id}`}
                className="line-clamp-1 text-[12px] font-semibold text-text hover:text-text"
              >
                {item.title}
              </Link>
              <p className="mt-0.5 text-[11px] text-text-2">
                Minimized after thumbs-down. Undo to restore it.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                className={`${feedActionButtonClass} ${
                  whyOpen ? 'bg-accent/12 text-accent' : ''
                }`}
                onClick={onWhy}
                title="Why this showed up"
                aria-label="Why this showed up"
              >
                ?
              </button>
              <FeedbackButtons
                videoId={item.video_id}
                category={selectedCategory ?? ''}
                authorId={item.author_id}
                onFeedbackChange={handleFeedbackChange}
                showUndoWhenNegative
              />
            </div>
          </div>
        </article>
        {whyOpen && <WhyPanel videoId={item.video_id} onClose={onWhy} />}
      </div>
    )
  }

  return (
    <div className={`relative flex flex-col gap-1 ${whyOpen ? 'z-20' : ''}`}>
      <VideoCard
        video={toVideoCard(item)}
        onPlay={onPlay}
        actionStyle="icon"
        metaSecondary="published"
        markedWatchedLocally={markedWatchedLocally}
        actions={(
          <>
            <WatchLaterButton videoId={item.video_id} />
            <VideoOrganizerButton
              iconOnly
              video={{
                video_id: item.video_id,
                title: item.title,
                thumbnail: item.thumbnail ?? undefined,
                duration: item.duration ?? undefined,
                author: item.author ?? undefined,
                author_id: item.author_id ?? undefined,
              }}
              buttonClassName="h-8 w-8 shrink-0 rounded-full border-0 bg-transparent p-0 text-text-2 hover:bg-bg-3/80 hover:text-text"
            />
            <FeedRatingButton videoId={item.video_id} />
            <button
              type="button"
              className={`${feedActionButtonClass} ${
                whyOpen ? 'bg-accent/12 text-accent' : ''
              }`}
              onClick={onWhy}
              title="Why this showed up"
              aria-label="Why this showed up"
            >
              ?
            </button>
            <FeedbackButtons
              videoId={item.video_id}
              category={selectedCategory ?? ''}
              authorId={item.author_id}
              onFeedbackChange={handleFeedbackChange}
              onDislikeIntent={() => setPickingDislikeReason(true)}
            />
          </>
        )}
      />
      {whyOpen && <WhyPanel videoId={item.video_id} onClose={onWhy} />}
    </div>
  )
}

function CategoryPanel({ selected, onSelect, onTreeChange }: {
  selected: string | null
  onSelect: (cat: string | null) => void
  onTreeChange: () => void
}) {
  const [tree, setTree] = useState<CategoryNode[]>([])
  const [open, setOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newParent, setNewParent] = useState('')
  const [allPaths, setAllPaths] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  function reload() {
    api.getCategoryTree().then(setTree).catch(() => {})
    api.getCategories().then(setAllPaths).catch(() => {})
  }

  useEffect(() => { if (open) reload() }, [open])

  async function handleAdd() {
    if (!newName.trim()) return
    setSaving(true)
    try {
      await api.addCategory(newName.trim(), newParent, '')
      setNewName('')
      setNewParent('')
      reload()
      onTreeChange()
    } finally { setSaving(false) }
  }

  async function handleDelete(path: string) {
    await api.removeCategory(path)
    if (selected === path || selected?.startsWith(path + '/')) onSelect(null)
    reload()
    onTreeChange()
  }

  function renderNode(node: CategoryNode, depth = 0): React.ReactNode {
    const isSelected = selected === node.path || selected?.startsWith(node.path + '/')
    return (
      <div key={node.path} style={{ paddingLeft: depth * 12 }}>
        <div className="flex items-center gap-1 py-0.5 group">
          <button
            className={`flex-1 text-left text-[12px] px-2 py-0.5 rounded transition-colors ${
              selected === node.path ? 'bg-accent text-white' :
              isSelected ? 'bg-accent/20 text-accent' :
              'text-text-2 hover:text-text hover:bg-bg-3'
            }`}
            onClick={() => onSelect(selected === node.path ? null : node.path)}
          >
            {depth > 0 && <span className="text-text-2 mr-1">└</span>}
            {node.name}
          </button>
          <button
            className="opacity-0 group-hover:opacity-100 text-[10px] text-text-2 hover:text-red-400 px-1"
            title="Delete"
            onClick={() => handleDelete(node.path)}
          >✕</button>
        </div>
        {node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    )
  }

  return (
    <div className="surface-panel mb-3">
      <button
        className="w-full flex items-center justify-between px-3 py-2 text-[13px] text-text-2 hover:text-text"
        onClick={() => setOpen(v => !v)}
      >
        <span>Categories {selected ? <span className="text-accent">· {selected}</span> : ''}</span>
        <span className="text-xs">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 flex flex-col gap-2">
          <div className="flex flex-col gap-0.5 max-h-48 overflow-y-auto">
            <button
              className={`text-left text-[12px] px-2 py-0.5 rounded transition-colors ${selected === null ? 'bg-accent text-white' : 'text-text-2 hover:text-text hover:bg-bg-3'}`}
              onClick={() => onSelect(null)}
            >All</button>
            {tree.map((node) => renderNode(node))}
          </div>
          <div className="flex gap-2 mt-1">
            <input
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="New category name"
              className="flex-1 text-xs bg-bg-2 border border-border rounded px-2 py-1"
              onKeyDown={e => e.key === 'Enter' && handleAdd()}
            />
            <select
              value={newParent}
              onChange={e => setNewParent(e.target.value)}
              className="text-xs bg-bg-2 border border-border rounded px-1 py-1"
            >
              <option value="">— top level —</option>
              {allPaths.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <button
              className="btn-primary text-xs px-2 py-1"
              onClick={handleAdd}
              disabled={saving || !newName.trim()}
            >Add</button>
          </div>
          <p className="text-[10px] text-text-2">
            Categories are used as feed filters and can be boosted in "Tune recommendations".
            Assign a video to a category on its watch page.
          </p>
        </div>
      )}
    </div>
  )
}


function fmt(s: number): string {
  if (!s || !isFinite(s)) return '0:00'
  s = Math.floor(s)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}

function timeAgoCompact(ts: number | undefined): string {
  if (!ts) return ''
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - ts))
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`
  if (diff < 86400 * 30) return `${Math.floor(diff / (86400 * 7))}w ago`
  if (diff < 86400 * 365) return `${Math.floor(diff / (86400 * 30))}mo ago`
  return `${Math.floor(diff / (86400 * 365))}y ago`
}

function formatCompactViews(n?: number): string {
  if (!n) return ''
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B views`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M views`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K views`
  return `${n} views`
}

function CompactVideoStripCard({ video }: { video: InvidiousVideo }) {
  const thumb =
    video.videoThumbnails?.find((candidate) => candidate.quality === 'high')?.url
    || video.videoThumbnails?.find((candidate) => candidate.quality === 'medium')?.url
    || video.videoThumbnails?.[0]?.url

  return (
    <Link
      to={`/watch?v=${video.videoId}`}
      className="group block w-40 flex-shrink-0"
    >
      <div className="relative overflow-hidden rounded-[12px] bg-bg-3">
        {thumb ? (
          <img
            src={thumb}
            alt={video.title}
            loading="lazy"
            className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center text-2xl text-text-2">
            ▶
          </div>
        )}
        {video.lengthSeconds != null ? (
          <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {fmt(video.lengthSeconds)}
          </span>
        ) : null}
      </div>

      <p className="mt-1.5 line-clamp-2 text-[11px] leading-tight text-text">
        {video.title}
      </p>
      {video.author ? (
        <p className="mt-0.5 truncate text-[10px] text-text-2">
          {video.author}
        </p>
      ) : null}
      <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-text-2">
        {video.published ? <span>{timeAgoCompact(video.published)}</span> : null}
        {video.viewCount != null ? <span>{formatCompactViews(video.viewCount)}</span> : null}
      </div>
    </Link>
  )
}

type WatchLaterCarouselVideo = {
  video_id: string
  title?: string
  thumbnail?: string
  author?: string
}

type FeedSpotlightTab = 'continue' | 'watchLater' | 'subscriptions'

function isVideoContinueItem(item: ContinueWatchingItem): item is ContinueWatchingItem & {
  kind?: 'video'
  video_id: string
  title?: string
  thumbnail?: string
  duration?: number
  author?: string
  position: number
} {
  return !('playlist_id' in item)
}

function FeedSpotlightSection({
  visibleSubscriptionVideos,
  subscriptionLoading,
  subscriptionRefreshing,
  subscriptionError,
  subscriptionVideosUnfiltered,
  onRefreshSubscriptions,
}: {
  visibleSubscriptionVideos: InvidiousVideo[]
  subscriptionLoading: boolean
  subscriptionRefreshing: boolean
  subscriptionError: string | null
  subscriptionVideosUnfiltered: InvidiousVideo[]
  onRefreshSubscriptions?: () => void
}) {
  const navigate = useNavigate()
  const [tab, setTab] = useState<FeedSpotlightTab>('continue')

  const [continueItems, setContinueItems] = useState<ContinueWatchingItem[]>([])
  const [watchLaterVideos, setWatchLaterVideos] = useState<WatchLaterCarouselVideo[]>([])

  useEffect(() => {
    api.continueWatching(20).then(setContinueItems).catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const results = await catApi.search(WATCH_LATER_CATEGORY_NAME, 25)
        const exact = results.find(
          (c) => c.name.trim().toLowerCase() === WATCH_LATER_CATEGORY_NAME.toLowerCase(),
        )
        if (!exact) {
          if (!cancelled) setWatchLaterVideos([])
          return
        }
        const raw = await catApi.videos(exact.id, true, 20, 0)
        if (cancelled) return
        const list = (raw as WatchLaterCarouselVideo[]).filter((v) => typeof v?.video_id === 'string')
        setWatchLaterVideos(list)
      } catch {
        if (!cancelled) setWatchLaterVideos([])
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [])

  function removeContinueItem(e: React.MouseEvent, item: ContinueWatchingItem) {
    e.preventDefault()
    e.stopPropagation()
    if (item.kind === 'video' || !('playlist_id' in item)) {
      api.deleteProgress(item.video_id).catch(() => {})
      setContinueItems((prev) => prev.filter((i) => !('video_id' in i && i.video_id === item.video_id)))
      return
    }
    api.deletePlaylistProgress(item.playlist_id).catch(() => {})
    setContinueItems((prev) =>
      prev.filter((i) => !('playlist_id' in i && i.playlist_id === item.playlist_id)),
    )
  }

  return (
    <SectionCard className="mb-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedBar
          value={tab}
          onChange={setTab}
          variant="tabs"
          equalWidth
          className="w-full min-w-0 sm:max-w-2xl"
          options={[
            { id: 'continue', label: 'Continue watching' },
            { id: 'watchLater', label: 'Watch Later' },
            { id: 'subscriptions', label: 'Subscriptions' },
          ]}
        />
        {tab === 'subscriptions' ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              title="Re-fetch recent uploads from Invidious/RSS for stale channels (same as per-channel refresh on the subscriptions page)"
              onClick={() => onRefreshSubscriptions?.()}
              disabled={!onRefreshSubscriptions || subscriptionLoading}
              className="rounded-full border border-border px-3 py-1 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
            >
              {subscriptionRefreshing ? 'Refreshing…' : 'Refresh uploads'}
            </button>
            <Link
              to="/subscriptions"
              className="rounded-full border border-border px-3 py-1 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
            >
              Browse subscriptions
            </Link>
          </div>
        ) : null}
      </div>

      <div className="mt-4">
        {tab === 'continue' ? (
          continueItems.length === 0 ? (
            <EmptyState
              title="Nothing in progress"
              description="Resume videos or playlists you have started from their watch pages."
              className="border-none bg-transparent py-6"
            />
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-2" style={{ scrollbarWidth: 'thin' }}>
              {continueItems.map((item) => {
                if (isVideoContinueItem(item)) {
                  const pct = item.duration ? Math.min(100, (item.position / item.duration) * 100) : 0
                  const remaining = item.duration ? item.duration - item.position : null
                  const thumb = item.thumbnail || `https://i.ytimg.com/vi/${item.video_id}/hqdefault.jpg`
                  return (
                    <div
                      key={item.video_id}
                      className="group relative w-40 flex-shrink-0 cursor-pointer"
                      onClick={() => navigate(`/watch?v=${item.video_id}`)}
                    >
                      <div className="relative overflow-hidden rounded">
                        <img src={thumb} alt={item.title || ''} className="aspect-video w-full object-cover" loading="lazy" />
                        <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                          <div className="h-full bg-red-500" style={{ width: `${pct}%` }} />
                        </div>
                        <button
                          type="button"
                          className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-[10px] text-white opacity-0 transition-opacity hover:bg-black group-hover:opacity-100"
                          onClick={(e) => removeContinueItem(e, item)}
                          title="Remove"
                        >
                          ✕
                        </button>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-tight text-text">{item.title || item.video_id}</p>
                      {item.author ? <p className="truncate text-[10px] text-text-2">{item.author}</p> : null}
                      <p className="mt-0.5 text-[10px] text-accent">
                        {remaining !== null ? `${fmt(remaining)} left` : `Resume at ${fmt(item.position)}`}
                      </p>
                    </div>
                  )
                }

                const pct = item.total_items
                  ? Math.min(
                      100,
                      (((item.queue_index ?? 0)
                        + (item.current_video_duration && item.current_video_duration > 0
                          ? item.current_video_position / item.current_video_duration
                          : 0))
                        / item.total_items)
                        * 100,
                    )
                  : 0
                const remaining = item.current_video_duration
                  ? item.current_video_duration - item.current_video_position
                  : null
                const thumb =
                  item.thumbnail
                  || item.current_video_thumbnail
                  || (item.current_video_id ? `https://i.ytimg.com/vi/${item.current_video_id}/hqdefault.jpg` : '')
                return (
                  <div
                    key={item.playlist_id}
                    className="group relative w-40 flex-shrink-0 cursor-pointer"
                    onClick={() => navigate(`/playlist/${item.playlist_id}?resume=1`)}
                  >
                    <div className="relative overflow-hidden rounded">
                      <img src={thumb} alt={item.title || ''} className="aspect-video w-full object-cover" loading="lazy" />
                      <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                        <div className="h-full bg-red-500" style={{ width: `${pct}%` }} />
                      </div>
                      <button
                        type="button"
                        className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-[10px] text-white opacity-0 transition-opacity hover:bg-black group-hover:opacity-100"
                        onClick={(e) => removeContinueItem(e, item)}
                        title="Remove"
                      >
                        ✕
                      </button>
                      <span className="absolute left-1.5 top-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-medium text-white">
                        {item.kind === 'album' ? 'Album' : 'Playlist'}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-tight text-text">{item.title || item.playlist_id}</p>
                    {(item.author || item.current_video_title) && (
                      <p className="truncate text-[10px] text-text-2">{item.author || item.current_video_title}</p>
                    )}
                    <p className="mt-0.5 text-[10px] text-accent">
                      {item.total_items
                        ? `Track ${Math.min((item.queue_index ?? 0) + 1, item.total_items)}/${item.total_items}`
                        : 'Resume'}
                      {remaining !== null ? ` · ${fmt(remaining)} left` : ''}
                    </p>
                  </div>
                )
              })}
            </div>
          )
        ) : null}

        {tab === 'watchLater' ? (
          watchLaterVideos.length === 0 ? (
            <EmptyState
              title="Nothing in Watch Later"
              description='Save videos with the clock icon on a watch page, or add them in Categories under "Watch Later".'
              className="border-none bg-transparent py-6"
            />
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-2" style={{ scrollbarWidth: 'thin' }}>
              {watchLaterVideos.map((v) => {
                const thumb = v.thumbnail || `https://i.ytimg.com/vi/${v.video_id}/hqdefault.jpg`
                return (
                  <div
                    key={v.video_id}
                    className="relative w-40 flex-shrink-0 cursor-pointer"
                    onClick={() => navigate(`/watch?v=${v.video_id}`)}
                  >
                    <div className="relative overflow-hidden rounded">
                      <img src={thumb} alt={v.title || ''} className="aspect-video w-full object-cover" loading="lazy" />
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-tight text-text">{v.title || v.video_id}</p>
                    {v.author ? <p className="truncate text-[10px] text-text-2">{v.author}</p> : null}
                  </div>
                )
              })}
            </div>
          )
        ) : null}

        {tab === 'subscriptions' ? (
          <>
            {subscriptionLoading ? <div className="spinner">Loading…</div> : null}
            {subscriptionError ? <div className="error-box">{subscriptionError}</div> : null}
            {!subscriptionLoading && !subscriptionError && visibleSubscriptionVideos.length === 0 ? (
              <EmptyState
                title={
                  subscriptionVideosUnfiltered.length === 0
                    ? 'No subscription uploads yet'
                    : 'Subscription uploads are fully filtered out'
                }
                description={
                  subscriptionVideosUnfiltered.length === 0
                    ? 'Refresh channel stats from the full subscriptions page if this looks stale.'
                    : 'Your current feed blocks removed every recent subscription upload.'
                }
                className="border-none bg-transparent py-6"
              />
            ) : null}
            {visibleSubscriptionVideos.length > 0 ? (
              <div className="flex gap-3 overflow-x-auto pb-2" style={{ scrollbarWidth: 'thin' }}>
                {visibleSubscriptionVideos.map((video) => (
                  <CompactVideoStripCard key={video.videoId} video={video} />
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </SectionCard>
  )
}

interface FeedProps {
  initialMode?: 'feed' | 'explore'
  /** Real browser location from App. When a watch overlay is open, Routes still match the background URL; this stays aligned with the visible address bar. */
  actualLocation?: Location
}

type FeedSort = 'score' | 'date' | 'title' | 'channel' | 'duration'

const FEED_SORT_LABELS: Record<FeedSort, string> = {
  score: 'Relevance',
  date: 'Newest',
  channel: 'Channel',
  title: 'Title',
  duration: 'Duration',
}

function matchesBlockedValue(value: string | undefined, blockedValues: string[]) {
  if (!value) return false
  const normalized = value.toLowerCase()
  return blockedValues.some((blocked) => normalized.includes(blocked))
}

function isBlockedItem(
  item: { video_id: string; title?: string; author?: string; author_id?: string },
  filters: FeedFilter[],
  localExcludes: LocalExclude[],
) {
  const keywordFilters = filters
    .filter((filter) => filter.filter_type === 'keyword')
    .map((filter) => filter.match_value.toLowerCase())
  const channelNameFilters = filters
    .filter((filter) => filter.filter_type === 'channel_name')
    .map((filter) => filter.match_value.toLowerCase())
  const channelIdFilters = new Set(
    filters
      .filter((filter) => filter.filter_type === 'channel_id')
      .map((filter) => filter.match_value.toLowerCase())
  )
  const blockedVideoIds = new Set(localExcludes.filter((exclude) => exclude.type === 'video').map((exclude) => exclude.id))
  const blockedPlaylistVideoIds = new Set(
    localExcludes
      .filter((exclude) => exclude.type === 'playlist')
      .flatMap((exclude) => exclude.videoIds ?? [])
  )

  if (matchesBlockedValue(item.title, keywordFilters)) return true
  if (matchesBlockedValue(item.author, channelNameFilters)) return true
  if (item.author_id && channelIdFilters.has(item.author_id.toLowerCase())) return true
  if (blockedVideoIds.has(item.video_id)) return true
  if (blockedPlaylistVideoIds.has(item.video_id)) return true

  return false
}

function filterFeedItems(items: FeedItem[], filters: FeedFilter[], localExcludes: LocalExclude[]) {
  return items.filter((item) => !isBlockedItem(item, filters, localExcludes))
}

function filterExploreResults(items: ExploreResult[], filters: FeedFilter[], localExcludes: LocalExclude[]) {
  return items.filter((item) => !isBlockedItem({
    video_id: item.video_id,
    title: item.title,
    author: item.author,
    author_id: item.author_id,
  }, filters, localExcludes))
}

function filterSubscriptionVideos(items: InvidiousVideo[], filters: FeedFilter[], localExcludes: LocalExclude[]) {
  return items.filter((item) => !isBlockedItem({
    video_id: item.videoId,
    title: item.title,
    author: item.author,
    author_id: item.authorId,
  }, filters, localExcludes))
}

export default function Feed({ initialMode = 'feed', actualLocation }: FeedProps) {
  const navigate = useNavigate()
  const routeLocation = useLocation()
  const syncLocation = actualLocation ?? routeLocation
  const playQueue = useQueueStore((state) => state.playQueue)
  const [videos, setVideos] = useState<FeedItem[]>([])
  const [subscriptionVideos, setSubscriptionVideos] = useState<InvidiousVideo[]>([])
  const [subscriptionLoading, setSubscriptionLoading] = useState(false)
  const [subscriptionRefreshing, setSubscriptionRefreshing] = useState(false)
  const [subscriptionError, setSubscriptionError] = useState<string | null>(null)
  const [filters, setFilters] = useState<FeedFilter[]>([])
  const [seeds, setSeeds] = useState<ExploreSeed[]>([])
  const [localExcludes, setLocalExcludes] = useState<LocalExclude[]>([])
  const [mixResults, setMixResults] = useState<ExploreResult[]>([])
  const [mixLoading, setMixLoading] = useState(false)
  const [mixError, setMixError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)
  const offsetRef = useRef(0)
  const visibleBatchSlotRef = useRef<number | null>(null)
  const feedRequestRef = useRef(0)
  const panelSelected = useCategoryPanel(s => s.selected)
  const panelFilter = useCategoryPanel(s => s.filterActive)
  const effectiveCategory = (panelFilter && panelSelected) ? panelSelected.path : null
  const [sort, setSort] = useState<FeedSort>('score')
  const [controlsOpen, setControlsOpen] = useState(initialMode === 'explore')
  const [whyVideoId, setWhyVideoId] = useState<string | null>(null)
  const initialPickerMode: PickerMode = initialMode === 'explore' ? 'mix' : 'exclude'

  // Hide-watched feature (history + client “already watched” marks)
  const [watchedIds, setWatchedIds] = useState<Set<string>>(new Set())
  const [fakeWatchedIds, setFakeWatchedIds] = useState<Set<string>>(loadFakeWatchedIdsFromStorage)
  const [showWatched, setShowWatched] = useState(false)

  const hiddenAsWatchedIds = useMemo(() => {
    const merged = new Set(watchedIds)
    fakeWatchedIds.forEach((id) => merged.add(id))
    return merged
  }, [watchedIds, fakeWatchedIds])

  useEffect(() => {
    try {
      localStorage.setItem(FAKE_WATCHED_STORAGE_KEY, JSON.stringify([...fakeWatchedIds]))
    } catch {
      /* ignore quota / private mode */
    }
  }, [fakeWatchedIds])

  function markFakeWatched(videoId: string) {
    setFakeWatchedIds((prev) => {
      if (prev.has(videoId)) return prev
      const next = new Set(prev)
      next.add(videoId)
      return next
    })
  }
  const [isRefreshing, setIsRefreshing] = useState(false)
  const lastScrollRef = useRef(Date.now())
  const autoRefreshTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastFeedNavigationKeyRef = useRef<string | null>(null)

  useEffect(() => {
    setControlsOpen(initialMode === 'explore')
  }, [initialMode])

  useEffect(() => {
    api.getFeedFilters().then(setFilters).catch(() => {})
  }, [])

  // Fetch recent watch history to filter out already-watched videos
  useEffect(() => {
    api.getHistory(500, 0, '', '', false, 'watched_at').then((items) => {
      const cutoff = Date.now() / 1000 - WATCHED_HIDE_DAYS * 86400
      setWatchedIds(new Set(items.filter((h) => h.watched_at >= cutoff).map((h) => h.video_id)))
    }).catch(() => {})
  }, [])

  // Auto-refresh: recompute + reload after AUTO_REFRESH_INTERVAL_MS if idle
  useEffect(() => {
    function onScroll() { lastScrollRef.current = Date.now() }
    window.addEventListener('scroll', onScroll, { passive: true })

    async function tryRefresh() {
      if (Date.now() - lastScrollRef.current < AUTO_REFRESH_IDLE_MS) return
      setIsRefreshing(true)
      try {
        await api.recomputeFeed()
        await reloadFeed()
      } catch { /* silent */ } finally {
        setIsRefreshing(false)
      }
    }

    autoRefreshTimerRef.current = setInterval(() => { void tryRefresh() }, AUTO_REFRESH_INTERVAL_MS)

    function onVisibility() {
      if (document.visibilityState === 'visible') void tryRefresh()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('visibilitychange', onVisibility)
      if (autoRefreshTimerRef.current) clearInterval(autoRefreshTimerRef.current)
    }
  }, [effectiveCategory, sort])

  useEffect(() => {
    rememberFeedBatchPreferences(effectiveCategory, sort)
  }, [effectiveCategory, sort])

  useEffect(() => {
    let cancelled = false

    setSubscriptionLoading(true)
    setSubscriptionError(null)
    api.subscriptionFeed(12, 0)
      .then((data) => {
        if (cancelled) return
        startTransition(() => {
          setSubscriptionVideos(data.videos)
        })
      })
      .catch((e: Error) => {
        if (!cancelled) setSubscriptionError(e.message)
      })
      .finally(() => {
        if (!cancelled) setSubscriptionLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [syncLocation.key, syncLocation.pathname])

  // Periodically refetch subscription strip (silent — no loading spinner). Server-side worker refreshes stale channels with Invidious + RSS on SUBSCRIPTION_STATS_REFRESH_INTERVAL_SEC.
  useEffect(() => {
    let cancelled = false

    function poll() {
      if (document.visibilityState !== 'visible') return
      api.subscriptionFeed(12, 0)
        .then((data) => {
          if (!cancelled) {
            startTransition(() => {
              setSubscriptionVideos(data.videos)
            })
          }
        })
        .catch(() => {})
    }

    const id = window.setInterval(poll, SUBSCRIPTION_FEED_POLL_MS)
    function onVisibility() {
      if (document.visibilityState === 'visible') poll()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [syncLocation.key, syncLocation.pathname])

  async function refreshSubscriptionSpotlight() {
    setSubscriptionRefreshing(true)
    setSubscriptionLoading(true)
    setSubscriptionError(null)
    try {
      await api.refreshSubscriptionStatsBatch(40)
      const data = await api.subscriptionFeed(12, 0)
      startTransition(() => {
        setSubscriptionVideos(data.videos)
      })
    } catch (e: unknown) {
      setSubscriptionError(e instanceof Error ? e.message : 'Refresh failed')
    } finally {
      setSubscriptionLoading(false)
      setSubscriptionRefreshing(false)
    }
  }

  async function reloadFeed() {
    const requestId = ++feedRequestRef.current
    setLoading(true)
    setError(null)
    offsetRef.current = 0
    visibleBatchSlotRef.current = null

    const cached = takeReadyFeedBatch(effectiveCategory, sort)
    if (cached) {
      if (requestId !== feedRequestRef.current) return
      startTransition(() => {
        setVideos(cached.items)
      })
      visibleBatchSlotRef.current = cached.slot
      offsetRef.current = cached.offset + cached.items.length
      setHasMore(cached.items.length >= FEED_BATCH_SIZE)
      setLoading(false)
      void warmFeedBatches(effectiveCategory, sort, { excludeSlots: [cached.slot] })
      return
    }

    const slot = getNextFeedBatchSlot(effectiveCategory, sort)

    try {
      const batch = await refreshFeedBatch(effectiveCategory, sort, slot)
      if (requestId !== feedRequestRef.current) return
      startTransition(() => {
        setVideos(batch.items)
      })
      visibleBatchSlotRef.current = batch.slot
      offsetRef.current = batch.offset + batch.items.length
      setHasMore(batch.items.length >= FEED_BATCH_SIZE)
      commitVisibleFeedBatch(effectiveCategory, sort, batch.slot)
      void warmFeedBatches(effectiveCategory, sort, { excludeSlots: [batch.slot] })
    } catch (e) {
      if (requestId !== feedRequestRef.current) return
      setError(e instanceof Error ? e.message : 'Failed to load feed')
    } finally {
      if (requestId === feedRequestRef.current) {
        setLoading(false)
      }
    }
  }

  // Fetch feed when category/sort changes, or when real navigation changes (e.g. closing watch overlay).
  useEffect(() => {
    if (lastFeedNavigationKeyRef.current !== syncLocation.key) {
      lastFeedNavigationKeyRef.current = syncLocation.key
      markFeedBatchesDirty()
    }
    void reloadFeed()
  }, [effectiveCategory, sort, syncLocation.key])

  async function refreshFilters() {
    const nextFilters = await api.getFeedFilters()
    setFilters(nextFilters)
  }

  async function addPersistentFilter(filterType: FilterType, matchValue: string) {
    await api.addFeedFilter(filterType, matchValue.trim())
    await refreshFilters()
    await reloadFeed()
  }

  async function removePersistentFilter(id: number) {
    await api.deleteFeedFilter(id)
    await refreshFilters()
    await reloadFeed()
  }

  function addSeed(seed: ExploreSeed) {
    setSeeds((prev) => prev.some((item) => item.type === seed.type && item.id === seed.id) ? prev : [...prev, seed])
    setMixResults([])
    setMixError(null)
  }

  function removeSeed(id: string) {
    setSeeds((prev) => prev.filter((item) => item.id !== id))
    setMixResults([])
    setMixError(null)
  }

  async function addLocalExclude(exclude: Omit<LocalExclude, 'videoIds' | 'loading'>) {
    if (localExcludes.some((item) => item.type === exclude.type && item.id === exclude.id)) return

    if (exclude.type === 'video') {
      setLocalExcludes((prev) => [...prev, exclude])
      return
    }

    setLocalExcludes((prev) => [...prev, { ...exclude, loading: true }])
    try {
      const playlist = await api.localPlaylist(Number(exclude.id), 1000, 0)
      setLocalExcludes((prev) =>
        prev.map((item) => item.type === exclude.type && item.id === exclude.id
          ? { ...item, loading: false, videoIds: playlist.videos.map((video) => video.video_id) }
          : item
        )
      )
    } catch {
      setLocalExcludes((prev) =>
        prev.map((item) => item.type === exclude.type && item.id === exclude.id
          ? { ...item, loading: false }
          : item
        )
      )
    }
  }

  function removeLocalExclude(id: string) {
    setLocalExcludes((prev) => prev.filter((item) => item.id !== id))
  }

  async function createMix() {
    if (!seeds.length) return
    setMixLoading(true)
    setMixError(null)
    try {
      const data = await api.explore(seeds.map((seed) => ({ type: seed.type, id: seed.id })), 60) as ExploreResult[]
      setMixResults(Array.isArray(data) ? data : [])
    } catch (e) {
      setMixError(e instanceof Error ? e.message : 'Failed to create mix')
      setMixResults([])
    } finally {
      setMixLoading(false)
    }
  }

  async function loadMore() {
    try {
      const nextSlot = Math.floor(offsetRef.current / FEED_BATCH_SIZE)
      const nextBatch = offsetRef.current % FEED_BATCH_SIZE === 0 && nextSlot < FEED_BATCH_COUNT
        ? getCachedFeedBatch(effectiveCategory, sort, nextSlot)
        : null
      const more = nextBatch
        ? nextBatch.items
        : await api.localFeed(FEED_BATCH_SIZE, offsetRef.current, effectiveCategory ?? undefined, sort)
      setVideos((prev) => [...prev, ...more])
      offsetRef.current += more.length
      setHasMore(more.length >= FEED_BATCH_SIZE)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed')
    }
  }

  const visibleVideos = filterFeedItems(videos, filters, localExcludes)
    .filter((item) => showWatched || !hiddenAsWatchedIds.has(item.video_id))
  const visibleSubscriptionVideos = filterSubscriptionVideos(subscriptionVideos, filters, localExcludes)
  const filteredMixResults = filterExploreResults(mixResults, filters, localExcludes)
  const filterBadgeCount = filters.length + localExcludes.length + seeds.length
  function playMix() {
    if (filteredMixResults.length === 0) return
    const queue = filteredMixResults.map((item) => ({
      videoId: item.video_id,
      title: item.title,
      thumbnail: item.thumbnail,
      duration: item.duration,
      author: item.author,
    }))
    playQueue(queue, 0, null)
    navigate(`/watch?v=${encodeURIComponent(filteredMixResults[0].video_id)}`)
  }

  return (
    <div className="page-container">
      <div>
        <CrawlerInlineStatus className="mb-3" />

        <FeedSpotlightSection
          visibleSubscriptionVideos={visibleSubscriptionVideos}
          subscriptionLoading={subscriptionLoading}
          subscriptionRefreshing={subscriptionRefreshing}
          subscriptionError={subscriptionError}
          subscriptionVideosUnfiltered={subscriptionVideos}
          onRefreshSubscriptions={refreshSubscriptionSpotlight}
        />

        {mixError ? <div className="error-box">{mixError}</div> : null}

        {filteredMixResults.length > 0 ? (
          <SectionCard className="mb-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-2">
              <span>{filteredMixResults.length} mix picks</span>
              <button
                type="button"
                className="rounded-full border border-border px-3 py-1 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
                onClick={playMix}
              >
                Play mix
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {filteredMixResults.slice(0, 20).map((item, index) => (
                <button
                  key={item.video_id}
                  type="button"
                  className="flex items-center gap-3 rounded-[12px] px-2 py-2 text-left transition-colors hover:bg-bg-2"
                  onClick={() => navigate(`/watch?v=${item.video_id}`)}
                >
                  <span className="w-4 shrink-0 text-right text-[10px] text-text-2">{index + 1}</span>
                  {item.thumbnail ? (
                    <img src={item.thumbnail} alt="" className="h-[42px] w-[74px] shrink-0 rounded object-cover bg-bg-3" />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px]">{item.title}</p>
                    <p className="truncate text-[10px] text-text-2">{item.author}{item.duration ? ` · ${fmt(item.duration)}` : ''}</p>
                  </div>
                  <span className="shrink-0 text-[10px] text-accent">{Math.round(item.score * 1000) / 10}%</span>
                </button>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {loading && <div className="spinner">Loading...</div>}
        {error && <div className="error-box">{error}</div>}

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[0.98rem] font-semibold tracking-[-0.02em] text-text">
            Recommendations
          </h2>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-2">
            {isRefreshing && (
              <span className="text-[10px] text-text-2 animate-pulse">Refreshing…</span>
            )}
            <button
              type="button"
              title={showWatched ? 'Hide recently watched' : 'Show recently watched'}
              className={`h-8 rounded-md border px-2.5 text-[11px] font-medium transition-colors hover:border-accent/35 hover:text-text ${showWatched ? 'border-accent/40 bg-accent/10 text-accent' : 'border-border bg-bg-3/70 text-text-2'}`}
              onClick={() => setShowWatched((v) => !v)}
            >
              {showWatched ? 'Showing watched' : 'Hide watched'}
            </button>
            <label className="flex items-center gap-2">
              <span>Sort</span>
              <div className="relative">
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as FeedSort)}
                  className="h-8 appearance-none rounded-md border border-border bg-bg-3/70 px-2.5 pr-7 text-[11px] font-medium text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text focus:border-accent/35 focus:outline-none focus:ring-0"
                  aria-label="Order feed by"
                >
                  {(Object.keys(FEED_SORT_LABELS) as FeedSort[]).map((value) => (
                    <option key={value} value={value}>
                      {FEED_SORT_LABELS[value]}
                    </option>
                  ))}
                </select>
                <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[10px] text-text-2">
                  ▾
                </span>
              </div>
            </label>

            <button
              type="button"
              className="h-8 rounded-md border border-border bg-bg-3/70 px-2.5 text-[11px] font-medium text-text-2 transition-colors hover:border-accent/35 hover:text-text"
              onClick={() => setControlsOpen((value) => !value)}
            >
              Filters
              {filterBadgeCount > 0 ? ` ${filterBadgeCount}` : ''}
              {controlsOpen ? ' ▲' : ' ▼'}
            </button>
          </div>
        </div>

        {controlsOpen ? (
          <div className="relative z-[180] mb-4 border border-border/70 bg-bg-2/35 px-3 py-2.5">
            <FiltersPanel
              videos={videos}
              filters={filters}
              onAddFilter={addPersistentFilter}
              onRemoveFilter={removePersistentFilter}
              seeds={seeds}
              onAddSeed={addSeed}
              onRemoveSeed={removeSeed}
              localExcludes={localExcludes}
              onAddLocalExclude={addLocalExclude}
              onRemoveLocalExclude={removeLocalExclude}
              onCreateMix={createMix}
              onPlayMix={playMix}
              mixLoading={mixLoading}
              hasMix={filteredMixResults.length > 0}
              initialPickerMode={initialPickerMode}
            />
          </div>
        ) : null}

        {!loading && !error && visibleVideos.length === 0 && (
          <EmptyState
            title={effectiveCategory ? `No recommendations in "${effectiveCategory}" yet` : 'No feed items yet'}
            description={
              effectiveCategory
                ? 'Try another category or clear the filter.'
                : 'Watch or rate a few videos to seed the feed.'
            }
          />
        )}

        {visibleVideos.length > 0 && (
          <>
            <div className="video-grid">
              {visibleVideos.map((item, i) => (
                <FeedVideoCard
                  key={`${item.video_id}-${i}`}
                  item={item}
                  whyOpen={whyVideoId === item.video_id}
                  onWhy={() => setWhyVideoId(whyVideoId === item.video_id ? null : item.video_id)}
                  selectedCategory={effectiveCategory}
                  onPlay={() => navigate(`/watch?v=${item.video_id}`)}
                  onMarkFakeWatched={() => markFakeWatched(item.video_id)}
                  markedWatchedLocally={fakeWatchedIds.has(item.video_id)}
                />
              ))}
            </div>
            {hasMore && (
              <div className="mt-6 text-center">
                <button onClick={loadMore}>Load more</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
