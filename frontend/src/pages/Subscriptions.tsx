import { useEffect, useState, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useCategoryPanel } from '../stores/categoryPanel'
import CategoryToggle from '../components/CategoryToggle'
import { ChannelAutoscanPanel } from '../components/CollectionTools'
import { api } from '../lib/api'
import type {
  Subscription,
  ChannelStat, ChannelBrowsePage, ChannelStatsSummary, UploadPattern,
} from '../types'
import { EmptyState, PageHero, SectionCard, SegmentedBar, SectionTitle } from '../components/PageChrome'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function timeAgo(ts: number | undefined | null): string {
  if (!ts) return '—'
  const diff = Math.floor(Date.now() / 1000 - ts)
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`
  if (diff < 86400 * 30) return `${Math.floor(diff / (86400 * 7))}w ago`
  if (diff < 86400 * 365) return `${Math.floor(diff / (86400 * 30))}mo ago`
  return `${Math.floor(diff / (86400 * 365))}y ago`
}

function fmtInterval(days: number | undefined | null): string {
  if (!days) return ''
  if (days < 1.5) return '~daily'
  if (days < 8) return `~${Math.round(days)}d`
  if (days < 35) return `~${Math.round(days / 7)}w`
  if (days < 365) return `~${Math.round(days / 30)}mo`
  return `~${Math.round(days / 365)}y`
}

function fmtNum(n: number | undefined | null): string {
  if (!n) return ''
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K'
  return String(n)
}

const PATTERN_META: Record<UploadPattern, { label: string; color: string }> = {
  inactive:  { label: 'Inactive',   color: 'bg-gray-600/30 text-gray-400' },
  bursty:    { label: 'Bursty',     color: 'bg-purple-600/30 text-purple-300' },
  daily:     { label: 'Daily',      color: 'bg-green-600/30 text-green-300' },
  frequent:  { label: 'Frequent',   color: 'bg-green-500/30 text-green-300' },
  weekly:    { label: 'Weekly',     color: 'bg-blue-600/30 text-blue-300' },
  biweekly:  { label: 'Biweekly',   color: 'bg-blue-500/30 text-blue-300' },
  monthly:   { label: 'Monthly',    color: 'bg-yellow-600/30 text-yellow-300' },
  sporadic:  { label: 'Sporadic',   color: 'bg-orange-600/30 text-orange-300' },
  rare:      { label: 'Rare',       color: 'bg-red-600/30 text-red-400' },
  unknown:   { label: 'Unknown',    color: 'bg-bg-3 text-text-2' },
}

const ALL_PATTERNS: UploadPattern[] = [
  'inactive','bursty','daily','frequent','weekly','biweekly','monthly','sporadic','rare','unknown'
]

// ─── Channel card rating widget ───────────────────────────────────────────────

function ChannelRating({ channelId, channelName, initialRating, onChange }: {
  channelId: string
  channelName: string
  initialRating?: number | null
  onChange?: (r: number | null) => void
}) {
  const [rating, setRating] = useState<number | null>(initialRating ?? null)
  const [hover, setHover] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  async function handleRate(n: number) {
    if (saving) return
    setSaving(true)
    try {
      if (rating === n) {
        await api.removeChannelRating(channelId)
        setRating(null)
        onChange?.(null)
      } else {
        await api.setChannelRating(channelId, n, channelName)
        setRating(n)
        onChange?.(n)
      }
    } finally { setSaving(false) }
  }

  const display = hover ?? rating ?? 0
  return (
    <div className="flex items-center gap-0.5" onMouseLeave={() => setHover(null)}>
      {[1,2,3,4,5,6,7,8,9,10].map((n) => (
        <button
          key={n}
          onMouseEnter={() => setHover(n)}
          onClick={() => handleRate(n)}
          disabled={saving}
          title={n === 1 ? 'Block' : `${n}/10`}
          className={`w-3 h-3 rounded-sm transition-colors ${
            n <= display
              ? n === 1 ? 'bg-red-600' : n <= 4 ? 'bg-orange-500' : n <= 6 ? 'bg-yellow-500' : 'bg-accent'
              : 'bg-bg-3 hover:bg-border'
          }`}
        />
      ))}
      {rating != null && (
        <span className="text-[10px] text-text-2 ml-0.5">{rating}/10</span>
      )}
    </div>
  )
}


function ChannelCategoryBadge({ channelId }: { channelId: string }) {
  const { selected, channelIds } = useCategoryPanel()
  if (!selected) return null
  const inCat = channelIds.has(channelId)
  return (
    <span className="flex items-center gap-1">
      {inCat && (
        <span className="text-[9px] bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded-full border border-blue-500/30" title={`In "${selected.path}"`}>
          {selected.name}
        </span>
      )}
      <CategoryToggle channelId={channelId} channelOnly />
    </span>
  )
}

// ─── Individual channel card ──────────────────────────────────────────────────

type VideoSort = 'newest' | 'popular'

function ChannelCard({ ch, onUnsubscribe }: {
  ch: ChannelStat
  onUnsubscribe: (id: string) => void
}) {
  const navigate = useNavigate()
  const [videoSort, setVideoSort] = useState<VideoSort>('newest')
  const [rating, setRating] = useState<number | null>(ch.rating ?? null)
  const [refreshing, setRefreshing] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const sortedVideos = [...ch.recent_videos].sort((a, b) => {
    if (videoSort === 'popular') return (b.view_count || 0) - (a.view_count || 0)
    return (b.published || 0) - (a.published || 0)
  })

  const pm = PATTERN_META[ch.pattern ?? 'unknown']

  async function handleRefresh() {
    setRefreshing(true)
    try { await api.refreshOneChannelStats(ch.channel_id) } finally { setRefreshing(false) }
  }

  const notCached = !ch.fetched_at

  return (
    <div className="border border-border rounded-app bg-bg-2 overflow-hidden">
      {/* Header */}
      <div className="flex items-start gap-3 px-3 pt-3 pb-2">
        {/* Avatar */}
        <Link to={`/channel/${ch.channel_id}`} className="flex-shrink-0">
          {ch.thumbnail ? (
            <img src={ch.thumbnail} alt="" className="w-12 h-12 rounded-full object-cover" />
          ) : (
            <div className="w-12 h-12 rounded-full bg-bg-3 flex items-center justify-center text-lg font-semibold text-text-2">
              {ch.channel_name?.[0] || '?'}
            </div>
          )}
        </Link>

        {/* Name + rating + meta */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <Link to={`/channel/${ch.channel_id}`} className="text-[14px] font-semibold hover:text-accent truncate">
              {ch.channel_name}
            </Link>
            {ch.category_name && (
              <span className="text-[9px] bg-blue-500/20 text-blue-400 px-1.5 py-0.5 rounded-full border border-blue-500/30 shrink-0" title={`Category: ${ch.category_name}`}>
                {ch.category_name}
              </span>
            )}
            <ChannelCategoryBadge channelId={ch.channel_id} />
            <ChannelRating
              channelId={ch.channel_id}
              channelName={ch.channel_name}
              initialRating={ch.rating}
              onChange={setRating}
            />
          </div>

          {/* Stats row */}
          <div className="flex items-center gap-2 flex-wrap text-[11px] text-text-2">
            {ch.sub_count != null && <span>{fmtNum(ch.sub_count)} subs</span>}
            {ch.video_count != null && <span>{fmtNum(ch.video_count)} videos</span>}
            {ch.last_upload_at && (
              <span>Last: <span className="text-text">{timeAgo(ch.last_upload_at)}</span></span>
            )}
            {ch.avg_interval_days && (
              <span>Cadence: <span className="text-text">{fmtInterval(ch.avg_interval_days)}</span></span>
            )}
          </div>

          {/* Pattern badge + themes */}
          <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
            {ch.pattern && (
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${pm.color}`}>
                {pm.label}
              </span>
            )}
            {ch.themes.map((t) => (
              <span key={t} className="text-[10px] bg-bg-3 text-text-2 px-1.5 py-0.5 rounded-full">{t}</span>
            ))}
            {notCached && (
              <span className="text-[10px] text-text-2 italic">Not scanned yet</span>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-1 items-end flex-shrink-0">
          <button
            className="text-[11px] px-2 py-0.5 bg-transparent border border-border rounded hover:bg-bg-3"
            onClick={handleRefresh}
            disabled={refreshing}
            title="Re-scan this channel"
          >
            {refreshing ? '↻' : '↻'} Scan
          </button>
          <button
            className="text-[11px] px-2 py-0.5 bg-transparent border border-border rounded hover:bg-[#2a1010] hover:border-[#5a2020] hover:text-[#ff8888]"
            onClick={() => onUnsubscribe(ch.channel_id)}
          >
            Unsub
          </button>
        </div>
      </div>

      {/* Video row */}
      {ch.recent_videos.length > 0 && (
        <div className="px-3 pb-3">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[11px] text-text-2">Videos:</span>
            {(['newest', 'popular'] as VideoSort[]).map((s) => (
              <button
                key={s}
                onClick={() => setVideoSort(s)}
                className={`text-[10px] px-2 py-0.5 rounded-full transition-colors ${
                  videoSort === s ? 'bg-accent text-white' : 'bg-bg-3 text-text-2 hover:text-text'
                }`}
              >
                {s === 'newest' ? 'Newest' : 'Popular'}
              </button>
            ))}
            {videoSort === 'popular' && (
              <button
                onClick={() => setVideoSort('newest')}
                className="text-[10px] px-2 py-0.5 rounded-full bg-bg-3 text-text-2 hover:text-text"
              >
                My rating
              </button>
            )}
          </div>
          <div
            ref={scrollRef}
            className="flex gap-2 overflow-x-auto pb-1"
            style={{ scrollbarWidth: 'thin' }}
          >
            {sortedVideos.map((v) => (
              <a
                key={v.video_id}
                href={`/watch?v=${v.video_id}`}
                className="flex-shrink-0 w-[140px]"
                onClick={(e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); navigate(`/watch?v=${v.video_id}`) } }}
              >
                <div className="relative aspect-video rounded overflow-hidden bg-bg-3 mb-1 hover:opacity-80 transition-opacity">
                  {v.thumbnail ? (
                    <img src={v.thumbnail} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-text-2 text-xl">▶</div>
                  )}
                  {v.my_rating != null && (
                    <span className="absolute top-0.5 left-0.5 bg-black/70 text-[9px] px-1 rounded text-accent font-bold">
                      ★{v.my_rating}
                    </span>
                  )}
                  {v.view_count != null && (
                    <span className="absolute bottom-0.5 right-0.5 bg-black/70 text-[9px] px-1 rounded text-white">
                      {fmtNum(v.view_count)}
                    </span>
                  )}
                  {v.published && (
                    <span className="absolute bottom-0.5 left-0.5 bg-black/70 text-[9px] px-1 rounded text-white">
                      {timeAgo(v.published)}
                    </span>
                  )}
                </div>
                <p className="text-[11px] leading-tight line-clamp-2 text-text-2 hover:text-text">{v.title}</p>
              </a>
            ))}
          </div>
        </div>
      )}

      {ch.recent_videos.length === 0 && ch.fetched_at && (
        <p className="px-3 pb-3 text-[11px] text-text-2 italic">No recent videos found.</p>
      )}
    </div>
  )
}

// ─── Browse tab ──────────────────────────────────────────────────────────────

function BrowseTab({ subs, onUnsubscribe }: {
  subs: Subscription[]
  onUnsubscribe: (id: string) => void
}) {
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ChannelBrowsePage | null>(null)
  const [summary, setSummary] = useState<ChannelStatsSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Filters
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [pattern, setPattern] = useState<UploadPattern | ''>('')
  const [hideRated, setHideRated] = useState(false)
  const [hideCategorized, setHideCategorized] = useState(false)
  const [sort, setSort] = useState('name')
  const PER_PAGE = 20
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function loadPage(p: number, s = search, pat = pattern, hr = hideRated, so = sort, hc = hideCategorized) {
    setLoading(true)
    setError(null)
    api.browseChannels({ page: p, per_page: PER_PAGE, search: s, pattern: pat || undefined, hide_rated: hr, sort: so, hide_categorized: hc })
      .then((d) => { setData(d); setPage(p) })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }

  function loadSummary() {
    api.browseChannelsSummary().then(setSummary).catch(() => {})
  }

  useEffect(() => {
    loadPage(1)
    loadSummary()
  }, [])

  function handleSearchInput(val: string) {
    setSearchInput(val)
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => {
      setSearch(val)
      loadPage(1, val, pattern, hideRated, sort, hideCategorized)
    }, 400)
  }

  function handlePattern(p: UploadPattern | '') {
    setPattern(p)
    loadPage(1, search, p, hideRated, sort, hideCategorized)
  }

  function handleHideRated(v: boolean) {
    setHideRated(v)
    loadPage(1, search, pattern, v, sort, hideCategorized)
  }

  function handleHideCategorized(v: boolean) {
    setHideCategorized(v)
    loadPage(1, search, pattern, hideRated, sort, v)
  }

  function handleSort(s: string) {
    setSort(s)
    loadPage(1, search, pattern, hideRated, s, hideCategorized)
  }

  function handleUnsub(channelId: string) {
    onUnsubscribe(channelId)
    setData((prev) => prev ? { ...prev, items: prev.items.filter((c) => c.channel_id !== channelId), total: prev.total - 1 } : null)
  }

  const uncached = summary ? summary.total - summary.cached : null

  return (
    <div>
      <ChannelAutoscanPanel className="mb-4" />
      {/* Summary bar */}
      {summary && (
        <div className="flex items-center gap-3 mb-3 flex-wrap">
          <span className="text-[12px] text-text-2">
            {summary.cached}/{summary.total} channels scanned
            {uncached != null && uncached > 0 && (
              <span className="text-orange-400"> · {uncached} pending</span>
            )}
          </span>
        </div>
      )}

      {/* Pattern breakdown chips (from summary) */}
      {summary && Object.keys(summary.patterns).length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          <button
            onClick={() => handlePattern('')}
            className={`text-[10px] px-2 py-0.5 rounded-full transition-colors ${!pattern ? 'bg-accent text-white' : 'bg-bg-3 text-text-2 hover:text-text'}`}
          >
            All ({summary.total})
          </button>
          {ALL_PATTERNS.filter((p) => summary.patterns[p] > 0).map((p) => {
            const pm = PATTERN_META[p]
            return (
              <button
                key={p}
                onClick={() => handlePattern(p === pattern ? '' : p)}
                className={`text-[10px] px-2 py-0.5 rounded-full transition-colors ${pattern === p ? 'ring-1 ring-accent ' + pm.color : pm.color + ' opacity-70 hover:opacity-100'}`}
              >
                {pm.label} ({summary.patterns[p]})
              </button>
            )
          })}
          {summary.patterns['uncached'] > 0 && (
            <span className="text-[10px] text-text-2 px-2 py-0.5">
              {summary.patterns['uncached']} not yet scanned
            </span>
          )}
        </div>
      )}

      {/* Filter bar */}
      <div className="flex gap-2 mb-4 flex-wrap items-center">
        <input
          type="search"
          value={searchInput}
          onChange={(e) => handleSearchInput(e.target.value)}
          placeholder={`Search ${subs.length} channels…`}
          className="flex-1 min-w-[180px] text-[13px]"
        />
        <label className="flex items-center gap-1.5 text-[12px] text-text-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={hideRated}
            onChange={(e) => handleHideRated(e.target.checked)}
            className="accent-accent"
          />
          Hide rated
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-text-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={hideCategorized}
            onChange={(e) => handleHideCategorized(e.target.checked)}
            className="accent-accent"
          />
          Hide categorized
        </label>
        <span className="text-[12px] text-text-2">Sort:</span>
        {[
          { v: 'name', l: 'A–Z' },
          { v: 'last_upload', l: 'Last upload' },
          { v: 'rating', l: 'My rating' },
          { v: 'video_count', l: 'Videos' },
        ].map(({ v, l }) => (
          <button
            key={v}
            onClick={() => handleSort(v)}
            className={`text-[11px] px-2.5 py-1 rounded-full transition-colors ${sort === v ? 'bg-accent text-white' : 'bg-bg-3 text-text-2 hover:text-text'}`}
          >
            {l}
          </button>
        ))}
      </div>

      {loading && <div className="spinner">Loading…</div>}
      {error && <div className="error-box">{error}</div>}

      {!loading && data && data.items.length === 0 && (
        <p className="text-text-2 mt-4">No channels match your filters.</p>
      )}

      {data && data.items.length > 0 && (
        <>
          <div className="text-[11px] text-text-2 mb-3">{data.total} channels</div>
          <div className="flex flex-col gap-3">
            {data.items.map((ch) => (
              <ChannelCard key={ch.channel_id} ch={ch} onUnsubscribe={handleUnsub} />
            ))}
          </div>

          {/* Pagination */}
          {data.total > PER_PAGE && (
            <div className="flex items-center gap-2 justify-center mt-6">
              <button
                disabled={page <= 1}
                onClick={() => loadPage(page - 1)}
                className="disabled:opacity-40"
              >
                ← Prev
              </button>
              <span className="text-[12px] text-text-2">
                Page {page} / {Math.ceil(data.total / PER_PAGE)}
              </span>
              <button
                disabled={page >= Math.ceil(data.total / PER_PAGE)}
                onClick={() => loadPage(page + 1)}
                className="disabled:opacity-40"
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ─── Main page ───────────────────────────────────────────────────────────────

interface SubscriptionsProps {
  embedded?: boolean
}

export default function Subscriptions({ embedded = false }: SubscriptionsProps) {
  const [subs, setSubs] = useState<Subscription[]>([])
  const [loadingSubs, setLoadingSubs] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setLoadingSubs(true)
    api.localSubscriptions()
      .then(setSubs)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoadingSubs(false))
  }, [])

  async function handleUnsubscribe(channelId: string) {
    await api.unsubscribe(channelId)
    setSubs((prev) => prev.filter((s) => s.channel_id !== channelId))
  }

  const content = (
    <>
      {!embedded ? (
        <PageHero
          title="Subscriptions"
          description="Browse and rescan subscribed channels here. Latest uploads in Feed now respect your channel ratings and upload cadence."
          stats={[
            {
              label: 'Subscribed',
              value: loadingSubs ? '…' : subs.length,
            },
            {
              label: 'Surface',
              value: 'Browse',
              tone: 'accent',
            },
          ]}
        />
      ) : null}

      {error && <div className="error-box">{error}</div>}

      {loadingSubs ? <div className="spinner">Loading…</div> : null}

      {!loadingSubs && subs.length === 0 ? (
        <EmptyState
          title="No subscriptions yet"
          description="Subscribe from a channel or watch page. Latest uploads will show up in Feed."
          className={embedded ? '' : 'mt-6'}
        />
      ) : null}

      {!loadingSubs && subs.length > 0 ? (
        <>
          {!embedded ? (
            <SectionCard className="mt-6">
              <SectionTitle
                title="Browse"
                description="Manage subscriptions, rescan channel metadata, and filter by upload cadence."
              />
            </SectionCard>
          ) : null}
          <div className={embedded ? '' : 'mt-4'}>
            <BrowseTab subs={subs} onUnsubscribe={handleUnsubscribe} />
          </div>
        </>
      ) : null}
    </>
  )

  return embedded ? content : <div className="page-container">{content}</div>
}
