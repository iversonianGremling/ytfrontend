import { useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  type ClassifyQueueItem,
  type ClassifyLabel,
  type ClassifyVocab,
  type ClassifyBulkStatus,
} from '../lib/api'

type Scope = 'rated' | 'all'
const DECADES = ['1950s', '1960s', '1970s', '1980s', '1990s', '2000s', '2010s', '2020s']

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

interface Draft {
  genres: ClassifyLabel[]
  moods: ClassifyLabel[]
  decade: string
  year: number | null
  cover: string | null
}

function label(name: string, vocab: string[]): ClassifyLabel {
  const existing = vocab.some((v) => norm(v) === norm(name))
  return { name: name.trim(), existing, confidence: existing ? 0.9 : 0.6 }
}

/** A genre/mood pill that can be removed; "new" (non-vocab) labels are flagged. */
function Pill({ item, onRemove }: { item: ClassifyLabel; onRemove: () => void }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${
        item.existing
          ? 'border-accent/35 bg-accent/12 text-accent'
          : 'border-amber-400/45 bg-amber-400/10 text-amber-300'
      }`}
      title={item.existing ? 'Existing category' : 'New category — will be created on apply'}
    >
      {!item.existing && <span className="text-[9px] font-bold uppercase tracking-wider opacity-80">new</span>}
      {item.name}
      <button
        type="button"
        onClick={onRemove}
        className="ml-0.5 rounded-full px-0.5 text-current/70 hover:text-current"
        aria-label={`Remove ${item.name}`}
      >
        ×
      </button>
    </span>
  )
}

/** Add-a-label input with datalist autocomplete from the existing vocabulary. */
function AddLabel({
  placeholder,
  vocab,
  listId,
  onAdd,
}: {
  placeholder: string
  vocab: string[]
  listId: string
  onAdd: (name: string) => void
}) {
  const [value, setValue] = useState('')
  function commit() {
    const v = value.trim()
    if (v) onAdd(v)
    setValue('')
  }
  return (
    <>
      <input
        list={listId}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } }}
        onBlur={commit}
        placeholder={placeholder}
        className="h-7 w-28 rounded-full border border-border bg-bg-3/60 px-2.5 text-[12px] text-text placeholder:text-text-2/60 focus:border-accent/50 focus:outline-none"
      />
      <datalist id={listId}>
        {vocab.map((v) => <option key={v} value={v} />)}
      </datalist>
    </>
  )
}

function AlbumCard({
  item,
  vocab,
  onApplied,
}: {
  item: ClassifyQueueItem
  vocab: ClassifyVocab
  onApplied: (key: string, draft: Draft) => void
}) {
  const [draft, setDraft] = useState<Draft | null>(() => {
    if (item.classification) {
      return {
        genres: item.classification.genres.map((g) => label(g, vocab.genres)),
        moods: item.classification.moods.map((m) => label(m, vocab.moods)),
        decade: item.classification.decade || '',
        year: item.classification.year,
        cover: item.cover_art || null,
      }
    }
    if (item.suggestion) {
      return {
        genres: item.suggestion.genres,
        moods: item.suggestion.moods,
        decade: item.suggestion.decade || '',
        year: item.suggestion.year,
        cover: item.suggestion.cover_art || item.cover_art || null,
      }
    }
    return null
  })
  // Adopt a suggestion that arrives later (e.g. from a "Suggest all" run) when
  // the user hasn't started a draft for this card yet.
  useEffect(() => {
    const s = item.suggestion
    if (!s) return
    setDraft((prev) => prev ?? {
      genres: s.genres, moods: s.moods, decade: s.decade || '',
      year: s.year, cover: s.cover_art || item.cover_art || null,
    })
  }, [item.suggestion]) // eslint-disable-line react-hooks/exhaustive-deps
  const [suggesting, setSuggesting] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')
  const cover = draft?.cover || item.cover_art || ''

  async function suggest(refresh = false) {
    setSuggesting(true)
    setError('')
    try {
      const res = await api.classifySuggest({
        album_key: item.album_key, artist: item.artist, album: item.album, refresh,
      })
      setDraft((prev) => ({
        genres: res.genres.length ? res.genres : (prev?.genres ?? []),
        moods: res.moods.length ? res.moods : (prev?.moods ?? []),
        decade: res.decade || prev?.decade || '',
        year: res.year ?? prev?.year ?? null,
        cover: res.cover_art || prev?.cover || item.cover_art || null,
      }))
    } catch {
      setError('Suggestion failed — the model may be busy. Try again.')
    } finally {
      setSuggesting(false)
    }
  }

  async function apply() {
    if (!draft) return
    setApplying(true)
    setError('')
    try {
      await api.classifyApply({
        album_key: item.album_key,
        artist: item.artist,
        album: item.album,
        genres: draft.genres.map((g) => g.name),
        moods: draft.moods.map((m) => m.name),
        decade: draft.decade || null,
        year: draft.year,
        cover_art: draft.cover,
      })
      onApplied(item.album_key, draft)
    } catch {
      setError('Could not save. Try again.')
    } finally {
      setApplying(false)
    }
  }

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...(d as Draft), ...patch }))
  const addGenre = (name: string) =>
    setDraft((d) => {
      const base = d ?? { genres: [], moods: [], decade: '', year: item.classification?.year ?? null, cover: cover || null }
      if (base.genres.some((g) => norm(g.name) === norm(name))) return base
      return { ...base, genres: [...base.genres, label(name, vocab.genres)] }
    })
  const addMood = (name: string) =>
    setDraft((d) => {
      const base = d ?? { genres: [], moods: [], decade: '', year: item.classification?.year ?? null, cover: cover || null }
      if (base.moods.some((m) => norm(m.name) === norm(name))) return base
      return { ...base, moods: [...base.moods, label(name, vocab.moods)] }
    })

  return (
    <div className={`flex gap-3 rounded-panel border p-3 transition-colors ${
      item.classified ? 'border-border/60 bg-bg-2/50' : 'border-border bg-bg-2'
    }`}>
      <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-card bg-bg-3">
        {cover ? (
          <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-3xl text-text-2/40">♫</div>
        )}
        {item.rating != null && (
          <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            {item.rating}/10
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold text-text">{item.album || '(untitled)'}</p>
            <p className="truncate text-[12px] text-text-2">{item.artist || 'Unknown artist'}</p>
          </div>
          {item.classified && (
            <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
              classified
            </span>
          )}
        </div>

        {!draft ? (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => suggest(false)}
              disabled={suggesting}
              className="inline-flex items-center gap-2 rounded-full bg-accent px-3.5 py-1.5 text-[12px] font-semibold text-on-accent hover:opacity-90 disabled:opacity-60"
            >
              {suggesting ? 'Analyzing…' : '✨ Suggest genre / mood'}
            </button>
            {suggesting && <span className="ml-2 text-[11px] text-text-2">first run can take ~15s</span>}
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 w-12 shrink-0 text-[11px] font-medium uppercase tracking-wide text-text-2">Genre</span>
              {draft.genres.map((g, i) => (
                <Pill key={g.name + i} item={g} onRemove={() => update({ genres: draft.genres.filter((_, j) => j !== i) })} />
              ))}
              <AddLabel placeholder="+ add" vocab={vocab.genres} listId={`g-${item.album_key}`} onAdd={addGenre} />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 w-12 shrink-0 text-[11px] font-medium uppercase tracking-wide text-text-2">Mood</span>
              {draft.moods.map((m, i) => (
                <Pill key={m.name + i} item={m} onRemove={() => update({ moods: draft.moods.filter((_, j) => j !== i) })} />
              ))}
              <AddLabel placeholder="+ add" vocab={vocab.moods} listId={`m-${item.album_key}`} onAdd={addMood} />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 w-12 shrink-0 text-[11px] font-medium uppercase tracking-wide text-text-2">Decade</span>
              <input
                list="decade-options"
                value={draft.decade}
                onChange={(e) => update({ decade: e.target.value })}
                placeholder="—"
                className="h-7 w-24 rounded-full border border-border bg-bg-3/60 px-2.5 text-[12px] text-text focus:border-accent/50 focus:outline-none"
              />
              {draft.year && <span className="text-[11px] text-text-2">({draft.year})</span>}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={apply}
                disabled={applying}
                className="rounded-full bg-accent px-4 py-1.5 text-[12px] font-semibold text-on-accent hover:opacity-90 disabled:opacity-60"
              >
                {applying ? 'Saving…' : item.classified ? 'Update' : 'Apply'}
              </button>
              <button
                type="button"
                onClick={() => suggest(true)}
                disabled={suggesting}
                className="rounded-full border border-border px-3 py-1.5 text-[12px] text-text-2 hover:text-text disabled:opacity-60"
              >
                {suggesting ? '…' : 'Re-suggest'}
              </button>
            </div>
          </div>
        )}
        {error && <p className="mt-1.5 text-[11px] text-red-400">{error}</p>}
      </div>
    </div>
  )
}

export default function MusicClassify() {
  const [scope, setScope] = useState<Scope>('rated')
  const [items, setItems] = useState<ClassifyQueueItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [vocab, setVocab] = useState<ClassifyVocab>({ genres: [], moods: [] })
  const [search, setSearch] = useState('')
  const [filterGenre, setFilterGenre] = useState('')
  const [filterDecade, setFilterDecade] = useState('')
  const [bulk, setBulk] = useState<ClassifyBulkStatus | null>(null)
  const reqRef = useRef(0)
  const itemsRef = useRef<ClassifyQueueItem[]>([])
  const scopeRef = useRef<Scope>('rated')
  const PER_PAGE = 60
  itemsRef.current = items
  scopeRef.current = scope

  useEffect(() => { api.classifyVocab().then(setVocab).catch(() => {}) }, [])

  // Resume the progress UI if a bulk run is already in flight (e.g. started in
  // another tab, or survived a reload).
  useEffect(() => {
    api.classifySuggestAllStatus().then((st) => { if (st.running) setBulk(st) }).catch(() => {})
  }, [])

  function refreshLoaded() {
    const count = Math.min(200, Math.max(PER_PAGE, itemsRef.current.length))
    const token = ++reqRef.current
    api.classifyQueue(scopeRef.current, 1, count).then((res) => {
      if (token !== reqRef.current) return
      setItems(res.items)
      setTotal(res.total)
    }).catch(() => {})
  }

  async function startBulk() {
    try {
      const st = await api.classifySuggestAll(scope)
      setBulk(st)
    } catch { /* ignore */ }
  }

  async function stopBulk() {
    try { setBulk(await api.classifySuggestAllStop()) } catch { /* ignore */ }
  }

  // While a bulk run is active, poll progress and periodically refresh the list
  // so cards pick up freshly-cached suggestions.
  useEffect(() => {
    if (!bulk?.running) return
    let active = true
    let ticks = 0
    const id = window.setInterval(async () => {
      const st = await api.classifySuggestAllStatus().catch(() => null)
      if (!active || !st) return
      setBulk(st)
      ticks += 1
      if (ticks % 4 === 0) refreshLoaded()
      if (!st.running) { refreshLoaded(); active = false; window.clearInterval(id) }
    }, 3000)
    return () => { active = false; window.clearInterval(id) }
  }, [bulk?.running]) // eslint-disable-line react-hooks/exhaustive-deps

  function load(nextScope: Scope, nextPage: number, replace: boolean) {
    const token = ++reqRef.current
    setLoading(true)
    api.classifyQueue(nextScope, nextPage, PER_PAGE)
      .then((res) => {
        if (token !== reqRef.current) return
        setTotal(res.total)
        setItems((prev) => (replace ? res.items : [...prev, ...res.items]))
        setPage(nextPage)
      })
      .catch(() => {})
      .finally(() => { if (token === reqRef.current) setLoading(false) })
  }

  useEffect(() => { load(scope, 1, true) /* eslint-disable-next-line */ }, [scope])

  function onApplied(key: string, draft: Draft) {
    setItems((prev) => prev.map((it) => it.album_key === key ? {
      ...it,
      classified: true,
      classification: {
        genres: draft.genres.map((g) => g.name),
        moods: draft.moods.map((m) => m.name),
        decade: draft.decade || null,
        year: draft.year,
      },
    } : it))
    // Newly-created labels become part of the vocabulary for later cards.
    setVocab((v) => ({
      genres: [...new Set([...v.genres, ...draft.genres.map((g) => g.name)])],
      moods: [...new Set([...v.moods, ...draft.moods.map((m) => m.name)])],
    }))
  }

  const classifiedCount = useMemo(() => items.filter((i) => i.classified).length, [items])
  const decadeOptions = useMemo(
    () => [...new Set(items.map((i) => i.classification?.decade).filter(Boolean) as string[])].sort(),
    [items],
  )

  const visible = useMemo(() => items.filter((it) => {
    if (search && !(`${it.album} ${it.artist}`.toLowerCase().includes(search.toLowerCase()))) return false
    if (filterGenre && !(it.classification?.genres || []).some((g) => norm(g) === norm(filterGenre))) return false
    if (filterDecade && it.classification?.decade !== filterDecade) return false
    return true
  }), [items, search, filterGenre, filterDecade])

  return (
    <div className="page-container py-5">
      <datalist id="decade-options">{DECADES.map((d) => <option key={d} value={d} />)}</datalist>

      <header className="mb-4">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-text">Classify ratings</h1>
        <p className="mt-1 text-[13px] text-text-2">
          Sort your rated music into genres, moods and decades. Suggestions come from music
          databases, normalized against your existing tags by a local model — you confirm each one.
        </p>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-full border border-border">
          {(['rated', 'all'] as Scope[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setScope(s)}
              className={`px-3.5 py-1.5 text-[12px] font-medium capitalize transition-colors ${
                scope === s ? 'bg-accent text-on-accent' : 'bg-transparent text-text-2 hover:text-text'
              }`}
            >
              {s === 'rated' ? 'Rated' : 'All library'}
            </button>
          ))}
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search album or artist…"
          className="h-8 w-52 rounded-full border border-border bg-bg-3/60 px-3 text-[12px] text-text placeholder:text-text-2/60 focus:border-accent/50 focus:outline-none"
        />
        <select
          value={filterGenre}
          onChange={(e) => setFilterGenre(e.target.value)}
          className="h-8 rounded-full border border-border bg-bg-3/60 px-3 text-[12px] text-text focus:outline-none"
        >
          <option value="">All genres</option>
          {vocab.genres.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        {decadeOptions.length > 0 && (
          <select
            value={filterDecade}
            onChange={(e) => setFilterDecade(e.target.value)}
            className="h-8 rounded-full border border-border bg-bg-3/60 px-3 text-[12px] text-text focus:outline-none"
          >
            <option value="">All decades</option>
            {decadeOptions.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[12px] text-text-2">{classifiedCount} classified · {total} total</span>
          {bulk?.running ? (
            <button
              type="button"
              onClick={stopBulk}
              className="rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-[12px] font-medium text-amber-300 hover:bg-amber-400/20"
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={startBulk}
              className="rounded-full border border-accent/40 bg-accent/10 px-3.5 py-1.5 text-[12px] font-semibold text-accent hover:bg-accent/20"
              title="Suggest genre/mood for every not-yet-suggested album in the background"
            >
              ✨ Suggest all
            </button>
          )}
        </div>
      </div>

      {bulk?.running && (
        <div className="mb-4 rounded-panel border border-accent/30 bg-accent/[0.06] px-3.5 py-3">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-text">
              Suggesting in the background… {bulk.done}/{bulk.total || '…'}
              {bulk.errors > 0 && <span className="text-amber-400"> · {bulk.errors} skipped</span>}
            </span>
            <span className="truncate pl-3 text-text-2">{bulk.current}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-bg-3">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-500"
              style={{ width: `${bulk.total ? Math.round((bulk.done / bulk.total) * 100) : 3}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-text-2">
            Runs server-side (~15s each) — you can leave this page; suggestions are saved as they finish.
          </p>
        </div>
      )}

      <div className="grid gap-2.5 lg:grid-cols-2">
        {visible.map((it) => (
          <AlbumCard key={it.album_key} item={it} vocab={vocab} onApplied={onApplied} />
        ))}
      </div>

      {visible.length === 0 && !loading && (
        <p className="py-10 text-center text-[13px] text-text-2">No albums match.</p>
      )}

      {items.length < total && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={() => load(scope, page + 1, false)}
            disabled={loading}
            className="rounded-full border border-border px-5 py-2 text-[13px] text-text-2 hover:text-text disabled:opacity-60"
          >
            {loading ? 'Loading…' : `Load more (${items.length}/${total})`}
          </button>
        </div>
      )}
    </div>
  )
}
