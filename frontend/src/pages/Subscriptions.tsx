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
import { EmptyState, PageHero, SectionCard, SectionTitle } from '../components/PageChrome'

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

// ─── Custom dropdown ──────────────────────────────────────────────────────────

interface DropdownOption { value: string; label: string }

function Dropdown({ label, options, value, onChange }: {
  label?: string
  options: DropdownOption[]
  value: string
  onChange: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  const current = options.find((o) => o.value === value)

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-full bg-bg-3 hover:bg-border transition-colors border border-transparent hover:border-border"
      >
        {label && <span className="text-text-2 mr-0.5">{label}</span>}
        <span className="text-text font-medium">{current?.label ?? 'Select'}</span>
        <svg className="w-3 h-3 text-text-2 ml-0.5" viewBox="0 0 12 12" fill="currentColor">
          <path d={open ? 'M2 8l4-4 4 4' : 'M2 4l4 4 4-4'} stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && (
        <div className="absolute top-full mt-1.5 left-0 z-50 bg-bg-2 border border-border rounded-xl shadow-2xl min-w-[160px] py-1.5 overflow-hidden">
          {options.map((o) => (
            <button
              key={o.value}
              onClick={() => { onChange(o.value); setOpen(false) }}
              className={`w-full text-left px-3 py-1.5 text-[12px] transition-colors ${
                value === o.value ? 'text-accent bg-accent/10 font-medium' : 'text-text hover:bg-bg-3'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Star rating widget ───────────────────────────────────────────────────────

function ChannelStarRating({ channelId, channelName, initialRating, onChange }: {
  channelId: string
  channelName: string
  initialRating?: number | null
  onChange?: (r: number | null) => void
}) {
  const [rating, setRating] = useState<number | null>(initialRating ?? null)
  const [hover, setHover] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  // 5 stars → ratings 2,4,6,8,10
  const displayStars = hover ?? (rating != null ? Math.round(rating / 2) : 0)

  async function handleClick(star: number) {
    if (saving) return
    const newRating = star * 2
    setSaving(true)
    try {
      if (rating === newRating) {
        await api.removeChannelRating(channelId)
        setRating(null)
        onChange?.(null)
      } else {
        await api.setChannelRating(channelId, newRating, channelName)
        setRating(newRating)
        onChange?.(newRating)
      }
    } finally { setSaving(false) }
  }

  return (
    <div className="flex items-center gap-0.5" onMouseLeave={() => setHover(null)}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          onMouseEnter={() => setHover(star)}
          onClick={() => handleClick(star)}
          disabled={saving}
          title={`${star * 2}/10`}
          className={`border-0 bg-transparent p-0 w-5 h-5 flex items-center justify-center text-[16px] leading-none transition-all duration-100 hover:scale-125 hover:bg-transparent hover:border-transparent hover:text-inherit ${
            star <= displayStars ? 'text-yellow-400' : 'text-text-2/30 hover:text-yellow-300/50'
          }`}
        >
          ★
        </button>
      ))}
      {rating != null && (
        <span className="text-[10px] text-text-2 ml-1 tabular-nums">{rating}/10</span>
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
  const [collapsed, setCollapsed] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)

  const sortedVideos = [...ch.recent_videos].sort((a, b) => {
    if (videoSort === 'popular') return (b.view_count || 0) - (a.view_count || 0)
    return (b.published || 0) - (a.published || 0)
  })

  const pm = PATTERN_META[ch.pattern ?? 'unknown']
  const notCached = !ch.fetched_at
  const hasVideos = ch.recent_videos.length > 0

  return (
    <div className="border border-border rounded-xl bg-bg-2 overflow-hidden transition-shadow hover:shadow-md hover:shadow-black/20">
      {/* Header */}
      <div
        className="flex items-center gap-3 px-3.5 py-3 cursor-pointer select-none"
        onClick={() => setCollapsed((c) => !c)}
      >
        {/* Avatar */}
        <Link
          to={`/channel/${ch.channel_id}`}
          className="flex-shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {ch.thumbnail ? (
            <img
              loading="lazy"
              src={ch.thumbnail}
              alt=""
              className="w-11 h-11 rounded-full object-cover ring-2 ring-border hover:ring-accent transition-all"
            />
          ) : (
            <div className="w-11 h-11 rounded-full bg-gradient-to-br from-bg-3 to-border flex items-center justify-center text-base font-bold text-text-2">
              {ch.channel_name?.[0] || '?'}
            </div>
          )}
        </Link>

        {/* Content */}
        <div className="flex-1 min-w-0">
          {/* Top row: name + badges */}
          <div className="flex items-center gap-1.5 flex-wrap mb-1">
            <Link
              to={`/channel/${ch.channel_id}`}
              className="text-[13px] font-semibold hover:text-accent truncate"
              onClick={(e) => e.stopPropagation()}
            >
              {ch.channel_name}
            </Link>
            {ch.category_name && (
              <span className="text-[9px] bg-blue-500/15 text-blue-400 px-1.5 py-0.5 rounded-full border border-blue-500/25 shrink-0">
                {ch.category_name}
              </span>
            )}
            {ch.pattern && (
              <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-medium shrink-0 ${pm.color}`}>
                {pm.label}
              </span>
            )}
            {notCached && (
              <span className="text-[9px] text-text-2 italic shrink-0">not scanned</span>
            )}
          </div>

          {/* Star rating */}
          <div className="flex items-center gap-3 flex-wrap" onClick={(e) => e.stopPropagation()}>
            <ChannelStarRating
              channelId={ch.channel_id}
              channelName={ch.channel_name}
              initialRating={ch.rating}
            />
            {/* Stats inline */}
            <div className="flex items-center gap-2 text-[11px] text-text-2">
              {ch.sub_count != null && <span>{fmtNum(ch.sub_count)} subs</span>}
              {ch.last_upload_at && (
                <span className="text-text-2">· <span className="text-text">{timeAgo(ch.last_upload_at)}</span></span>
              )}
              {ch.avg_interval_days && (
                <span className="text-text-2">· <span className="text-text">{fmtInterval(ch.avg_interval_days)}</span></span>
              )}
            </div>
          </div>

          {/* Themes */}
          {ch.themes.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-1">
              {ch.themes.map((t) => (
                <span key={t} className="text-[9px] bg-bg-3 text-text-2 px-1.5 py-0.5 rounded-full">{t}</span>
              ))}
            </div>
          )}
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1.5 flex-shrink-0 ml-1" onClick={(e) => e.stopPropagation()}>
          <span onClick={(e) => e.stopPropagation()}>
            <ChannelCategoryBadge channelId={ch.channel_id} />
          </span>
          <button
            className="text-[11px] px-3 py-1.5 bg-transparent border border-red-500/25 text-red-400/60 rounded-full hover:border-red-400/60 hover:text-red-400 hover:bg-red-500/8 transition-all duration-150"
            onClick={() => onUnsubscribe(ch.channel_id)}
          >
            Unsubscribe
          </button>
        </div>
      </div>

      {/* Video strip */}
      {!collapsed && hasVideos && (
        <div className="border-t border-border/60 px-3.5 pb-3 pt-2.5 bg-bg-3/20">
          <div className="flex items-center gap-2 mb-2">
            {(['newest', 'popular'] as VideoSort[]).map((s) => (
              <button
                key={s}
                onClick={() => setVideoSort(s)}
                className={`text-[10px] px-2.5 py-0.5 rounded-full transition-colors ${
                  videoSort === s ? 'bg-accent text-on-accent' : 'bg-bg-3 text-text-2 hover:text-text'
                }`}
              >
                {s === 'newest' ? 'Newest' : 'Popular'}
              </button>
            ))}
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
                className="flex-shrink-0 w-[136px]"
                onClick={(e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); navigate(`/watch?v=${v.video_id}`) } }}
              >
                <div className="relative aspect-video rounded-lg overflow-hidden bg-bg-3 mb-1 hover:opacity-80 transition-opacity">
                  {v.thumbnail ? (
                    <img src={v.thumbnail} alt="" className="w-full h-full object-cover" loading="lazy" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-text-2 text-xl">▶</div>
                  )}
                  {v.my_rating != null && (
                    <span className="absolute top-0.5 left-0.5 bg-black/70 text-[9px] px-1 rounded text-yellow-400 font-bold">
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

      {!collapsed && !hasVideos && ch.fetched_at && (
        <p className="border-t border-border/60 px-3.5 py-2 text-[11px] text-text-2 italic bg-bg-3/20">No recent videos found.</p>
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
  const [analyzeOpen, setAnalyzeOpen] = useState(false)
  // Filters
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [pattern, setPattern] = useState<UploadPattern | ''>('')
  const [hideRated, setHideRated] = useState(false)
  const [hideCategorized, setHideCategorized] = useState(false)
  const [sort, setSort] = useState('rating_date')
  const [perPage, setPerPage] = useState(50)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function loadPage(p: number, s = search, pat = pattern, hr = hideRated, so = sort, hc = hideCategorized, pp = perPage) {
    setLoading(true)
    setError(null)
    api.browseChannels({ page: p, per_page: pp, search: s, pattern: pat || undefined, hide_rated: hr, sort: so, hide_categorized: hc })
      .then((d) => { setData(d); setPage(p) })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    loadPage(1)
    api.browseChannelsSummary().then(setSummary).catch(() => {})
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
    loadPage(1, search, pattern, hideRated, s, hideCategorized, perPage)
  }

  function handlePerPage(pp: number) {
    setPerPage(pp)
    loadPage(1, search, pattern, hideRated, sort, hideCategorized, pp)
  }

  function handleUnsub(channelId: string) {
    onUnsubscribe(channelId)
    setData((prev) => prev ? { ...prev, items: prev.items.filter((c) => c.channel_id !== channelId), total: prev.total - 1 } : null)
  }

  const uncached = summary ? summary.total - summary.cached : null

  // Build cadence dropdown options from summary
  const cadenceOptions: DropdownOption[] = [
    { value: '', label: 'All cadences' },
    ...ALL_PATTERNS
      .filter((p) => summary ? (summary.patterns[p] ?? 0) > 0 : true)
      .map((p) => ({
        value: p,
        label: summary
          ? `${PATTERN_META[p].label} (${summary.patterns[p] ?? 0})`
          : PATTERN_META[p].label,
      })),
  ]

  const sortOptions: DropdownOption[] = [
    { value: 'rating_date', label: 'Rating + Date' },
    { value: 'last_upload', label: 'Last upload' },
    { value: 'rating', label: 'Rating' },
    { value: 'name', label: 'A – Z' },
    { value: 'video_count', label: 'Video count' },
  ]

  const perPageOptions: DropdownOption[] = [
    { value: '20', label: '20 / page' },
    { value: '50', label: '50 / page' },
    { value: '100', label: '100 / page' },
  ]

  return (
    <div>
      {/* Collapsible analyze section */}
      <div className="border border-border rounded-xl mb-4 overflow-hidden">
        <button
          className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-bg-3/60 transition-colors text-left"
          onClick={() => setAnalyzeOpen((v) => !v)}
        >
          <span className="flex items-center gap-2.5">
            <span className="text-[10px] uppercase tracking-widest text-text-2 font-medium">Analyze</span>
            <span className="text-[13px] font-medium text-text">Channel Autoscan</span>
            {summary && (
              <span className="text-[11px] text-text-2">
                {summary.cached}/{summary.total} scanned
                {uncached != null && uncached > 0 && (
                  <span className="text-orange-400"> · {uncached} pending</span>
                )}
              </span>
            )}
          </span>
          <svg className="w-3.5 h-3.5 text-text-2 transition-transform duration-200" style={{ transform: analyzeOpen ? 'rotate(180deg)' : 'rotate(0deg)' }} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 4l4 4 4-4"/>
          </svg>
        </button>
        {analyzeOpen && (
          <div className="border-t border-border">
            <ChannelAutoscanPanel />
          </div>
        )}
      </div>

      {/* Filter bar */}
      <div className="flex gap-2 mb-4 flex-wrap items-center">
        <div className="relative flex-1 min-w-[180px]">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => handleSearchInput(e.target.value)}
            placeholder={`Search ${subs.length} channels…`}
            className="w-full text-[13px] pr-8"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => handleSearchInput('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 h-5 w-5 border-0 bg-transparent p-0 flex items-center justify-center text-text-2/60 hover:text-text hover:border-transparent hover:bg-transparent rounded-full text-[14px] leading-none"
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>

        <Dropdown
          label="Order:"
          options={sortOptions}
          value={sort}
          onChange={handleSort}
        />

        <Dropdown
          options={cadenceOptions}
          value={pattern}
          onChange={(v) => handlePattern(v as UploadPattern | '')}
        />

        <Dropdown
          options={perPageOptions}
          value={String(perPage)}
          onChange={(v) => handlePerPage(Number(v))}
        />

        {/* Hide filters as icon toggle buttons */}
        <div className="flex items-center gap-1.5 ml-auto">
          <button
            onClick={() => handleHideRated(!hideRated)}
            title={hideRated ? 'Show rated channels' : 'Hide rated channels'}
            className={`flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-full border transition-colors ${
              hideRated
                ? 'border-accent bg-accent/10 text-accent'
                : 'border-border text-text-2 hover:text-text hover:border-border'
            }`}
          >
            <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              {hideRated ? (
                <><path d="M1 1l10 10M4.5 4.7A2 2 0 0 0 7.3 7.5"/><path d="M2 3.5C1 4.3 1 6 6 6c.5 0 1 0 1.5-.1M10 8.5C11 7.7 11 6 6 6c-.5 0-1 0-1.5.1"/></>
              ) : (
                <><circle cx="6" cy="6" r="2"/><path d="M1 6c1-2.5 2.7-4 5-4s4 1.5 5 4c-1 2.5-2.7 4-5 4S2 8.5 1 6z"/></>
              )}
            </svg>
            <span>★ Rated</span>
          </button>

          <button
            onClick={() => handleHideCategorized(!hideCategorized)}
            title={hideCategorized ? 'Show categorized channels' : 'Hide categorized channels'}
            className={`flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-full border transition-colors ${
              hideCategorized
                ? 'border-accent bg-accent/10 text-accent'
                : 'border-border text-text-2 hover:text-text hover:border-border'
            }`}
          >
            <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              {hideCategorized ? (
                <><path d="M1 1l10 10"/><path d="M4 2h5.5a1 1 0 0 1 1 1v5.5M2 4v6a1 1 0 0 0 1 1h6"/></>
              ) : (
                <><path d="M2 4a1 1 0 0 1 1-1h2l1.5 1.5H9a1 1 0 0 1 1 1V9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4z"/></>
              )}
            </svg>
            <span>Categorized</span>
          </button>
        </div>
      </div>

      {loading && <div className="spinner">Loading…</div>}
      {error && <div className="error-box">{error}</div>}

      {!loading && data && data.items.length === 0 && (
        <p className="text-text-2 mt-4">No channels match your filters.</p>
      )}

      {data && data.items.length > 0 && (
        <>
          <div className="text-[11px] text-text-2 mb-3">{data.total} channels</div>
          <div className="flex flex-col gap-2.5">
            {data.items.map((ch) => (
              <ChannelCard key={ch.channel_id} ch={ch} onUnsubscribe={handleUnsub} />
            ))}
          </div>

          {/* Pagination */}
          {data.total > perPage && (
            <div className="flex items-center gap-2 justify-center mt-6">
              <button
                disabled={page <= 1}
                onClick={() => loadPage(page - 1)}
                className="disabled:opacity-40"
              >
                ← Prev
              </button>
              <span className="text-[12px] text-text-2">
                Page {page} / {Math.ceil(data.total / perPage)}
              </span>
              <button
                disabled={page >= Math.ceil(data.total / perPage)}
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
