import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import type { Playlist, Subscription, HistoryItem, ExploreResult } from '../types'
import { SectionCard, SectionTitle } from '../components/PageChrome'

type SeedType = 'video' | 'playlist' | 'channel'
interface Seed { type: SeedType; id: string; label: string }

function fmtScore(s: number) {
  if (s < 0.0001) return (s * 1e6).toFixed(1) + 'μ'
  if (s < 0.01) return (s * 1000).toFixed(2) + 'm'
  return (s * 100).toFixed(3) + '%'
}

function duration(s?: number) {
  if (!s) return ''
  const m = Math.floor(s / 60), sec = s % 60
  return `${m}:${sec.toString().padStart(2, '0')}`
}

function SeedChip({ seed, onRemove }: { seed: Seed; onRemove: () => void }) {
  const icon = seed.type === 'video' ? '▶' : seed.type === 'playlist' ? '☰' : '📡'
  return (
    <span className="inline-flex items-center gap-1 text-[11px] bg-bg-3 border border-border px-2 py-0.5 rounded-full">
      <span className="text-text-2">{icon}</span>
      <span className="max-w-[140px] truncate">{seed.label}</span>
      <button onClick={onRemove} className="ghost text-text-2 hover:text-text ml-0.5">✕</button>
    </span>
  )
}

type Tab = 'videos' | 'playlists' | 'channels'

function SeedPicker({ seeds, onAdd, onRemove }: {
  seeds: Seed[]
  onAdd: (s: Seed) => void
  onRemove: (id: string) => void
}) {
  const [tab, setTab] = useState<Tab>('playlists')
  const [query, setQuery] = useState('')
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [channels, setChannels] = useState<Subscription[]>([])
  const [loadedTab, setLoadedTab] = useState<Tab | null>(null)

  const seedIds = new Set(seeds.map(s => s.id))

  useEffect(() => {
    if (loadedTab === tab) return
    setLoadedTab(tab)
    if (tab === 'videos') api.getHistory(200).then(setHistory).catch(() => {})
    if (tab === 'playlists') api.localPlaylists().then(setPlaylists).catch(() => {})
    if (tab === 'channels') api.localSubscriptions().then(setChannels).catch(() => {})
  }, [tab, loadedTab])

  const q = query.toLowerCase()

  return (
    <div className="border border-border rounded bg-bg-2 p-3 flex flex-col gap-2">
      <div className="flex gap-2 text-[12px]">
        {(['playlists', 'videos', 'channels'] as Tab[]).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-2.5 py-0.5 rounded border transition-colors ${tab === t ? 'bg-accent text-bg border-accent' : 'border-border text-text-2 hover:text-text'}`}
          >{t}</button>
        ))}
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Filter..."
          className="ml-auto bg-bg-3 border border-border rounded px-2 py-0.5 text-[11px] w-36 focus:outline-none focus:border-accent"
        />
      </div>

      <div className="max-h-56 overflow-y-auto flex flex-col gap-0.5">
        {tab === 'playlists' && playlists
          .filter(p => !q || p.title.toLowerCase().includes(q))
          .map(p => (
            <button
              key={p.id}
              disabled={seedIds.has(String(p.id))}
              onClick={() => onAdd({ type: 'playlist', id: String(p.id), label: p.title })}
              className={`text-left text-[12px] px-2 py-1 rounded transition-colors flex items-center gap-2 ${
                seedIds.has(String(p.id)) ? 'text-text-2 bg-bg-3 cursor-default' : 'hover:bg-bg-3 text-text'
              }`}
            >
              <span className="text-text-2 text-[10px]">☰</span>
              <span className="truncate">{p.title}</span>
              {seedIds.has(String(p.id)) && <span className="ml-auto text-accent text-[10px]">✓</span>}
            </button>
          ))}

        {tab === 'videos' && history
          .filter(h => !q || h.title.toLowerCase().includes(q) || (h.author || '').toLowerCase().includes(q))
          .map(h => (
            <button
              key={h.video_id}
              disabled={seedIds.has(h.video_id)}
              onClick={() => onAdd({ type: 'video', id: h.video_id, label: h.title })}
              className={`text-left text-[12px] px-2 py-1 rounded transition-colors flex items-center gap-2 ${
                seedIds.has(h.video_id) ? 'text-text-2 bg-bg-3 cursor-default' : 'hover:bg-bg-3 text-text'
              }`}
            >
              <span className="text-text-2 text-[10px]">▶</span>
              <span className="truncate flex-1">{h.title}</span>
              <span className="text-text-2 text-[10px] shrink-0">{h.author}</span>
              {seedIds.has(h.video_id) && <span className="text-accent text-[10px]">✓</span>}
            </button>
          ))}

        {tab === 'channels' && channels
          .filter(c => !q || c.channel_name.toLowerCase().includes(q))
          .map(c => (
            <button
              key={c.channel_id}
              disabled={seedIds.has(c.channel_id)}
              onClick={() => onAdd({ type: 'channel', id: c.channel_id, label: c.channel_name })}
              className={`text-left text-[12px] px-2 py-1 rounded transition-colors flex items-center gap-2 ${
                seedIds.has(c.channel_id) ? 'text-text-2 bg-bg-3 cursor-default' : 'hover:bg-bg-3 text-text'
              }`}
            >
              <span className="text-text-2 text-[10px]">📡</span>
              <span className="truncate">{c.channel_name}</span>
              {seedIds.has(c.channel_id) && <span className="ml-auto text-accent text-[10px]">✓</span>}
            </button>
          ))}
      </div>
    </div>
  )
}

function SaveModal({ results, onSave, onClose }: {
  results: ExploreResult[]
  onSave: (name: string, ids: string[]) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [topN, setTopN] = useState(20)
  const [saving, setSaving] = useState(false)

  async function handleSave() {
    if (!name.trim()) return
    setSaving(true)
    try {
      await onSave(name.trim(), results.slice(0, topN).map(r => r.video_id))
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-bg-2 border border-border rounded p-5 w-80 flex flex-col gap-3" onClick={e => e.stopPropagation()}>
        <h3 className="font-semibold text-sm">Save as category</h3>
        <input
          autoFocus
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSave()}
          placeholder="Category name…"
          className="bg-bg-3 border border-border rounded px-3 py-1.5 text-sm focus:outline-none focus:border-accent"
        />
        <div className="flex items-center gap-2 text-[12px] text-text-2">
          <span>Tag top</span>
          <input
            type="number" min={1} max={results.length} value={topN}
            onChange={e => setTopN(Number(e.target.value))}
            className="w-16 bg-bg-3 border border-border rounded px-2 py-0.5 text-center focus:outline-none focus:border-accent"
          />
          <span>of {results.length} results</span>
        </div>
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="text-[12px] px-3 py-1 border border-border rounded hover:bg-bg-3">Cancel</button>
          <button
            onClick={handleSave}
            disabled={saving || !name.trim()}
            className="text-[12px] px-3 py-1 bg-accent text-bg rounded hover:opacity-90 disabled:opacity-50"
          >Save</button>
        </div>
      </div>
    </div>
  )
}

interface ExploreProps {
  embedded?: boolean
}

export default function Explore({ embedded = false }: ExploreProps) {
  const navigate = useNavigate()
  const [seeds, setSeeds] = useState<Seed[]>([])
  const [results, setResults] = useState<ExploreResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showSave, setShowSave] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)

  const addSeed = useCallback((s: Seed) => {
    setSeeds(prev => prev.find(x => x.id === s.id) ? prev : [...prev, s])
  }, [])

  const removeSeed = useCallback((id: string) => {
    setSeeds(prev => prev.filter(s => s.id !== id))
  }, [])

  async function generate() {
    if (!seeds.length) return
    setLoading(true)
    setError(null)
    setResults([])
    try {
      const data = await api.explore(seeds.map(s => ({ type: s.type, id: s.id })), 60)
      setResults(data)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function saveCategory(name: string, ids: string[]) {
    await api.exploreSaveCategory(name, ids)
    setSavedMsg(`Saved "${name}" with ${ids.length} videos`)
    setTimeout(() => setSavedMsg(null), 4000)
  }

  const maxScore = results[0]?.score ?? 1

  const content = (
    <>
      {!embedded ? (
        <SectionCard>
          <SectionTitle title="Explore" />
        </SectionCard>
      ) : null}

      <SectionCard className={embedded ? '' : 'mt-4'}>
        <SectionTitle title="Seeds" />
        <div className="mt-4">
          <SeedPicker seeds={seeds} onAdd={addSeed} onRemove={removeSeed} />
        </div>

        {seeds.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {seeds.map(s => (
              <SeedChip key={s.id} seed={s} onRemove={() => removeSeed(s.id)} />
            ))}
          </div>
        )}

        <div className="mt-4 flex items-center gap-3">
          <button
            onClick={generate}
            disabled={!seeds.length || loading}
            className="btn-primary px-4 py-2 text-sm disabled:opacity-40"
          >
            {loading ? 'Generating…' : 'Generate'}
          </button>
          {results.length > 0 && (
            <button
              onClick={() => setShowSave(true)}
              className="secondary px-4 py-2 text-sm"
            >
              Save as category
            </button>
          )}
          {savedMsg && <span className="text-[12px] text-accent">{savedMsg}</span>}
        </div>

        {error && <div className="error-box mt-3">{error}</div>}
      </SectionCard>

      {results.length > 0 && (
        <SectionCard className="mt-4">
          <SectionTitle title="Results" />
          <div className="mt-4 flex flex-col gap-1">
          <p className="text-[11px] text-text-2 mb-1">{results.length} recommendations ranked by relevance</p>
          {results.map((r, i) => (
            <div
              key={r.video_id}
              className="flex items-center gap-3 p-2 rounded hover:bg-bg-2 cursor-pointer group"
              onClick={() => navigate(`/watch?v=${r.video_id}`)}
            >
              <span className="text-[11px] text-text-2 w-5 text-right shrink-0">{i + 1}</span>
              {r.thumbnail && (
                <img src={r.thumbnail} alt="" className="w-20 h-[45px] object-cover rounded shrink-0 bg-bg-3" loading="lazy" />
              )}
              <div className="flex-1 min-w-0">
                <p className="text-[13px] leading-snug truncate group-hover:text-accent">
                  {r.title || <span className="text-text-2 italic">Pending crawl — {r.video_id}</span>}
                </p>
                <p className="text-[11px] text-text-2 truncate">{r.author}{r.duration ? ` · ${duration(r.duration)}` : ''}</p>
              </div>
              <div className="shrink-0 flex flex-col items-end gap-0.5">
                <div
                  className="h-1.5 rounded-full bg-accent opacity-70"
                  style={{ width: `${Math.round((r.score / maxScore) * 64)}px`, minWidth: '4px' }}
                />
                <span className="text-[10px] text-text-2">{fmtScore(r.score)}</span>
              </div>
            </div>
          ))}
          </div>
        </SectionCard>
      )}

      {showSave && (
        <SaveModal
          results={results}
          onSave={saveCategory}
          onClose={() => setShowSave(false)}
        />
      )}
    </>
  )

  return embedded ? content : <div className="page-container max-w-3xl">{content}</div>
}
