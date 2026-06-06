import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useQueueStore } from '../stores/queue'
import VideoCard from '../components/VideoCard'
import CardActions from '../components/CardActions'
import type { ExploreResult, Playlist, Subscription } from '../types'

type SubscriptionItem = Subscription

// ── Types ──────────────────────────────────────────────────────

type SeedType = 'video' | 'playlist' | 'channel'

interface MixSeed {
  type: SeedType
  id: string
  name: string
}

interface Mix {
  id: string
  name: string
  seeds: MixSeed[]
  createdAt: string
  lastGeneratedAt?: string
}

// ── Persistence ────────────────────────────────────────────────

const MIXES_KEY = 'ytfront_mixes'

function loadMixes(): Mix[] {
  try {
    return JSON.parse(localStorage.getItem(MIXES_KEY) || '[]')
  } catch {
    return []
  }
}

function saveMixes(mixes: Mix[]) {
  localStorage.setItem(MIXES_KEY, JSON.stringify(mixes))
}

function newId() {
  return `mix-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

// ── Seed picker ────────────────────────────────────────────────

function SeedPicker({ seeds, onChange }: { seeds: MixSeed[]; onChange: (next: MixSeed[]) => void }) {
  const [query, setQuery] = useState('')
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [channels, setChannels] = useState<SubscriptionItem[]>([])
  const [searching, setSearching] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    api.localPlaylists().then(setPlaylists).catch(() => {})
    api.localSubscriptions().then(setChannels).catch(() => {})
  }, [])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!query.trim()) { setSearching(false); return }
    setSearching(true)
    debounceRef.current = setTimeout(() => setSearching(false), 300)
  }, [query])

  const q = query.trim().toLowerCase()

  const filteredPlaylists = q ? playlists.filter((p) => p.title.toLowerCase().includes(q)) : playlists
  const filteredChannels = q ? channels.filter((c) => (c.channel_name || c.channel_id || '').toLowerCase().includes(q)) : channels

  function hasSeed(type: SeedType, id: string) {
    return seeds.some((s) => s.type === type && s.id === id)
  }

  function toggle(seed: MixSeed) {
    if (hasSeed(seed.type, seed.id)) {
      onChange(seeds.filter((s) => !(s.type === seed.type && s.id === seed.id)))
    } else {
      onChange([...seeds, seed])
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        className="w-full rounded-card border border-border bg-bg-2 px-3 py-2 text-[13px] outline-none placeholder:text-text-2 focus:border-accent/40"
        placeholder="Search playlists or channels…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {/* Selected seeds */}
      {seeds.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {seeds.map((s) => (
            <span
              key={`${s.type}:${s.id}`}
              className="flex items-center gap-1.5 rounded-full border border-accent/35 bg-accent/12 px-2.5 py-0.5 text-[11px] text-accent"
            >
              {s.name}
              <button
                type="button"
                className="border-0 bg-transparent p-0 text-accent/60 hover:text-accent"
                onClick={() => toggle(s)}
              >×</button>
            </span>
          ))}
        </div>
      )}

      {!searching && (
        <div className="flex flex-col gap-2 max-h-64 overflow-y-auto pr-1">
          {filteredPlaylists.length > 0 && (
            <div>
              <p className="mb-1 text-[10px] uppercase tracking-[0.16em] text-text-2">Playlists</p>
              {filteredPlaylists.slice(0, 20).map((p) => {
                const active = hasSeed('playlist', String(p.id))
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`w-full flex items-center gap-2 rounded-control px-2 py-1.5 text-left text-[12px] transition-colors ${active ? 'bg-accent/15 text-accent' : 'hover:bg-bg-3 text-text'}`}
                    onClick={() => toggle({ type: 'playlist', id: String(p.id), name: p.title })}
                  >
                    <span className={`h-3.5 w-3.5 flex-shrink-0 rounded-full border ${active ? 'border-accent bg-accent' : 'border-border'}`} />
                    <span className="flex-1 truncate">{p.title}</span>
                    {p.video_count != null && <span className="text-[10px] text-text-2">{p.video_count}</span>}
                  </button>
                )
              })}
            </div>
          )}

          {filteredChannels.length > 0 && (
            <div>
              <p className="mb-1 text-[10px] uppercase tracking-[0.16em] text-text-2">Channels</p>
              {filteredChannels.slice(0, 20).map((c) => {
                const id = c.channel_id
                const name = c.channel_name || c.channel_id
                const active = hasSeed('channel', id)
                return (
                  <button
                    key={id}
                    type="button"
                    className={`w-full flex items-center gap-2 rounded-control px-2 py-1.5 text-left text-[12px] transition-colors ${active ? 'bg-accent/15 text-accent' : 'hover:bg-bg-3 text-text'}`}
                    onClick={() => toggle({ type: 'channel', id, name })}
                  >
                    {c.thumbnail ? (
                      <img src={c.thumbnail} className="h-5 w-5 flex-shrink-0 rounded-full object-cover" alt="" loading="lazy" />
                    ) : (
                      <span className={`h-3.5 w-3.5 flex-shrink-0 rounded-full border ${active ? 'border-accent bg-accent' : 'border-border'}`} />
                    )}
                    <span className="flex-1 truncate">{name}</span>
                  </button>
                )
              })}
            </div>
          )}

          {filteredPlaylists.length === 0 && filteredChannels.length === 0 && (
            <p className="text-[12px] text-text-2">No results{q ? ` for "${query}"` : ''}.</p>
          )}
        </div>
      )}
    </div>
  )
}

// ── Create/edit dialog ─────────────────────────────────────────

function MixDialog({ existing, onSave, onClose }: {
  existing?: Mix
  onSave: (mix: Mix) => void
  onClose: () => void
}) {
  const [name, setName] = useState(existing?.name ?? '')
  const [seeds, setSeeds] = useState<MixSeed[]>(existing?.seeds ?? [])

  function handleSave() {
    if (!name.trim()) return
    onSave({
      id: existing?.id ?? newId(),
      name: name.trim(),
      seeds,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      lastGeneratedAt: existing?.lastGeneratedAt,
    })
  }

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md mx-4 rounded-sheet border border-border bg-bg-2/98 p-5 shadow-[0_24px_60px_rgba(0,0,0,0.5)]">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-text">{existing ? 'Edit mix' : 'New mix'}</h2>
          <button type="button" className="border-0 bg-transparent p-1 text-text-2 hover:text-text" onClick={onClose}>×</button>
        </div>

        <div className="mb-4">
          <label className="mb-1.5 block text-[11px] uppercase tracking-[0.16em] text-text-2">Name</label>
          <input
            autoFocus
            className="w-full rounded-card border border-border bg-bg-2 px-3 py-2 text-[13px] outline-none placeholder:text-text-2 focus:border-accent/40"
            placeholder="e.g. Weekend chill, Metal focus…"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSave()}
          />
        </div>

        <div className="mb-5">
          <label className="mb-1.5 block text-[11px] uppercase tracking-[0.16em] text-text-2">Seeds ({seeds.length} selected)</label>
          <SeedPicker seeds={seeds} onChange={setSeeds} />
        </div>

        <div className="flex gap-2 justify-end">
          <button type="button" className="secondary px-4 py-2 text-[12px]" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="rounded-full bg-accent px-4 py-2 text-[12px] font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
            disabled={!name.trim()}
            onClick={handleSave}
          >
            {existing ? 'Save' : 'Create mix'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Mix card ───────────────────────────────────────────────────

function MixCard({ mix, onEdit, onDelete }: { mix: Mix; onEdit: () => void; onDelete: () => void }) {
  const navigate = useNavigate()
  return (
    <div
      className="group flex cursor-pointer flex-col gap-2 rounded-panel border border-border bg-bg-2/80 p-4 transition-colors hover:border-accent/30"
      onClick={() => navigate(`/music/mixes/${mix.id}`)}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[14px] font-semibold text-text">{mix.name}</p>
          <p className="mt-0.5 text-[11px] text-text-2">{mix.seeds.length} seed{mix.seeds.length !== 1 ? 's' : ''}</p>
        </div>
        <div className="hidden flex-shrink-0 items-center gap-1 group-hover:flex">
          <button
            type="button"
            className="rounded-full border border-border px-2.5 py-1 text-[10px] text-text-2 hover:border-accent/35 hover:text-text"
            onClick={(e) => { e.stopPropagation(); onEdit() }}
          >Edit</button>
          <button
            type="button"
            className="rounded-full border border-border px-2.5 py-1 text-[10px] text-text-2 hover:border-red-400/40 hover:text-red-400"
            onClick={(e) => { e.stopPropagation(); onDelete() }}
          >Delete</button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        {mix.seeds.slice(0, 5).map((s) => (
          <span key={`${s.type}:${s.id}`} className="rounded-full bg-bg-3 px-2 py-0.5 text-[10px] text-text-2">
            {s.name}
          </span>
        ))}
        {mix.seeds.length > 5 && (
          <span className="rounded-full bg-bg-3 px-2 py-0.5 text-[10px] text-text-2">+{mix.seeds.length - 5}</span>
        )}
      </div>
      {mix.lastGeneratedAt && (
        <p className="text-[10px] text-text-2">Last generated {new Date(mix.lastGeneratedAt).toLocaleDateString()}</p>
      )}
    </div>
  )
}

// ── Mix list page ──────────────────────────────────────────────

export function MixesListPage() {
  const [mixes, setMixes] = useState<Mix[]>(loadMixes)
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<Mix | null>(null)

  function handleSave(mix: Mix) {
    setMixes((prev) => {
      const idx = prev.findIndex((m) => m.id === mix.id)
      const next = idx >= 0 ? prev.map((m, i) => i === idx ? mix : m) : [...prev, mix]
      saveMixes(next)
      return next
    })
    setShowCreate(false)
    setEditing(null)
  }

  function handleDelete(id: string) {
    if (!confirm('Delete this mix?')) return
    setMixes((prev) => {
      const next = prev.filter((m) => m.id !== id)
      saveMixes(next)
      return next
    })
  }

  return (
    <div className="page-container">
      {(showCreate || editing) && (
        <MixDialog
          existing={editing ?? undefined}
          onSave={handleSave}
          onClose={() => { setShowCreate(false); setEditing(null) }}
        />
      )}

      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-[1.15rem] font-semibold tracking-[-0.02em] text-text">Mixes</h1>
          <p className="mt-0.5 text-[12px] text-text-2">Named seed collections that generate recommendations on demand</p>
        </div>
        <button
          type="button"
          className="rounded-full bg-accent px-4 py-2 text-[12px] font-medium text-on-accent hover:opacity-90"
          onClick={() => setShowCreate(true)}
        >
          + New mix
        </button>
      </div>

      {mixes.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-sheet border border-dashed border-border py-16 text-center">
          <p className="text-[14px] font-medium text-text">No mixes yet</p>
          <p className="max-w-sm text-[12px] text-text-2">Create a mix by selecting playlists or channels as seeds. Each mix generates a fresh set of recommendations via explore.</p>
          <button
            type="button"
            className="mt-2 rounded-full bg-accent px-5 py-2.5 text-[13px] font-medium text-on-accent hover:opacity-90"
            onClick={() => setShowCreate(true)}
          >
            Create your first mix
          </button>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {mixes.map((mix) => (
            <MixCard
              key={mix.id}
              mix={mix}
              onEdit={() => setEditing(mix)}
              onDelete={() => handleDelete(mix.id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// ── Mix detail / play page ─────────────────────────────────────

export default function MixDetailPage() {
  const { mixId } = useParams<{ mixId: string }>()
  const navigate = useNavigate()
  const playQueue = useQueueStore((s) => s.playQueue)
  const [mix, setMix] = useState<Mix | null>(null)
  const [results, setResults] = useState<ExploreResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    const all = loadMixes()
    const found = all.find((m) => m.id === mixId) ?? null
    setMix(found)
  }, [mixId])

  async function generate(m: Mix) {
    if (!m.seeds.length) return
    setLoading(true)
    setError(null)
    try {
      const data = await api.explore(
        m.seeds.map((s) => ({ type: s.type, id: s.id })),
        60,
      ) as ExploreResult[]
      setResults(Array.isArray(data) ? data : [])
      // Persist last generated timestamp
      const all = loadMixes()
      const updated = all.map((x) => x.id === m.id ? { ...x, lastGeneratedAt: new Date().toISOString() } : x)
      saveMixes(updated)
      setMix((prev) => prev ? { ...prev, lastGeneratedAt: new Date().toISOString() } : prev)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate mix')
    } finally {
      setLoading(false)
    }
  }

  function handleSave(updated: Mix) {
    const all = loadMixes()
    const next = all.map((m) => m.id === updated.id ? updated : m)
    saveMixes(next)
    setMix(updated)
    setEditing(false)
    setResults([]) // reset results after edit
  }

  function playAll() {
    if (!results.length) return
    const queue = results.map((r) => ({
      videoId: r.video_id,
      title: r.title,
      thumbnail: r.thumbnail,
      duration: r.duration,
      author: r.author,
    }))
    playQueue(queue, 0, null)
    navigate(`/watch?v=${encodeURIComponent(results[0].video_id)}`)
  }

  if (!mix) {
    return (
      <div className="page-container">
        <Link to="/music/mixes" className="text-[12px] text-text-2 hover:text-text">← Back to Mixes</Link>
        <p className="mt-4 text-[13px] text-text-2">Mix not found.</p>
      </div>
    )
  }

  return (
    <div className="page-container">
      {editing && (
        <MixDialog existing={mix} onSave={handleSave} onClose={() => setEditing(false)} />
      )}

      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <Link to="/music/mixes" className="text-[11px] text-text-2 hover:text-text">← Mixes</Link>
          <h1 className="mt-1 text-[1.1rem] font-semibold tracking-[-0.02em] text-text">{mix.name}</h1>
          <div className="mt-1 flex flex-wrap gap-1">
            {mix.seeds.map((s) => (
              <span key={`${s.type}:${s.id}`} className="rounded-full bg-bg-3 px-2 py-0.5 text-[10px] text-text-2">
                {s.name}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-shrink-0 gap-2">
          <button
            type="button"
            className="rounded-full border border-border px-3 py-1.5 text-[11px] text-text-2 hover:border-accent/35 hover:text-text"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
          {results.length > 0 && (
            <button
              type="button"
              className="rounded-full border border-border px-3 py-1.5 text-[11px] text-text-2 hover:border-accent/35 hover:text-text"
              onClick={playAll}
            >
              Play all
            </button>
          )}
          <button
            type="button"
            className="rounded-full bg-accent px-4 py-1.5 text-[11px] font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
            disabled={loading || !mix.seeds.length}
            onClick={() => generate(mix)}
          >
            {loading ? 'Building…' : results.length > 0 ? 'Regenerate' : 'Generate'}
          </button>
        </div>
      </div>

      {error && <div className="error-box mb-4">{error}</div>}

      {results.length === 0 && !loading && !error && (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="text-[13px] text-text-2">Hit Generate to build recommendations from your seeds.</p>
        </div>
      )}

      {results.length > 0 && (
        <>
          <p className="mb-3 text-[11px] text-text-2">{results.length} recommendations</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
            {results.map((r) => (
              <VideoCard
                key={r.video_id}
                video={{
                  videoId: r.video_id,
                  title: r.title,
                  author: r.author,
                  authorId: r.author_id,
                  lengthSeconds: r.duration,
                  videoThumbnails: r.thumbnail ? [{ url: r.thumbnail, quality: 'high' }] : [],
                }}
                actionBar={<CardActions video={{ videoId: r.video_id, title: r.title, thumbnail: r.thumbnail ?? undefined, duration: r.duration ?? undefined, author: r.author ?? undefined, authorId: r.author_id ?? undefined }} />}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
