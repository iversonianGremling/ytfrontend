import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import {
  api,
  musicCatApi,
  type MusicCategoryCatalog,
  type MusicCategoryKind,
  type MusicCategoryRec,
  type MusicCategoryTag,
} from '../lib/api'
import { useQueueStore } from '../stores/queue'
import { activateQueueItem } from '../lib/queueNav'
import type { QueueItem } from '../types'

function toQueueItem(r: MusicCategoryRec): QueueItem {
  return {
    videoId: r.video_id,
    title: r.title || r.video_id,
    thumbnail: r.thumbnail,
    duration: r.duration,
    author: r.author,
    track: r.title || undefined,
    artist: r.artist || undefined,
  }
}

// Covers come from Deezer/iTunes (resolved server-side), never YouTube image
// hosts — so when one hasn't resolved yet we show a placeholder, not a /vi/ thumb.
function coverUrl(r: MusicCategoryRec): string | undefined {
  return r.thumbnail || undefined
}

export default function MusicCategories() {
  const { kind: routeKind, id: routeId } = useParams<{ kind: string; id: string }>()
  const navigate = useNavigate()
  const [catalog, setCatalog] = useState<MusicCategoryCatalog | null>(null)
  const [catalogErr, setCatalogErr] = useState(false)
  const [recs, setRecs] = useState<MusicCategoryRec[]>([])
  const [status, setStatus] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const playQueue = useQueueStore((s) => s.playQueue)
  const setRadioActive = useQueueStore((s) => s.setRadioActive)

  const kind = (routeKind === 'group' ? 'group' : 'tag') as MusicCategoryKind
  const refId = routeId ? Number(routeId) : null

  // Load the category catalog once.
  useEffect(() => {
    musicCatApi.catalog().then(setCatalog).catch(() => setCatalogErr(true))
  }, [])

  const selectedName = useMemo(() => {
    if (!catalog || refId == null) return ''
    if (kind === 'group') return catalog.groups.find((g) => g.id === refId)?.name ?? `Group ${refId}`
    return catalog.tags.find((t) => t.id === refId)?.name ?? `Tag ${refId}`
  }, [catalog, kind, refId])

  const stopPoll = () => { if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null } }

  const loadRecs = useCallback((k: MusicCategoryKind, id: number, attempt = 0) => {
    stopPoll()
    if (attempt === 0) { setLoading(true); setRecs([]); setStatus('') }
    musicCatApi.recommendations(k, id).then((res) => {
      setStatus(res.status)
      setRecs(res.items)
      setLoading(false)
      // Keep polling while the worker is still computing (bounded).
      if ((res.status === 'computing' || res.status === 'pending' || res.status === 'running') && attempt < 20) {
        pollRef.current = setTimeout(() => loadRecs(k, id, attempt + 1), 4000)
      }
    }).catch(() => { setLoading(false); setStatus('error') })
  }, [])

  useEffect(() => {
    if (refId == null) { setRecs([]); setStatus(''); return }
    loadRecs(kind, refId)
    return stopPoll
  }, [kind, refId, loadRecs])

  function selectCategory(k: MusicCategoryKind, id: number) {
    navigate(`/music/categories/${k}/${id}`)
  }

  function playAll(startIndex = 0) {
    if (!recs.length) return
    const q = recs.map(toQueueItem)
    setRadioActive(false)
    playQueue(q, startIndex, null)
    activateQueueItem(q[startIndex])
  }

  async function startRadio() {
    if (!recs.length) return
    // Seed radio from the first few category tracks; the in-library radio keeps
    // it genre-coherent (no cross-genre bleed).
    const seeds = recs.slice(0, 4).map((r) => ({
      video_id: r.video_id,
      track: r.title,
      artist: r.artist,
    }))
    try {
      const tracks = await api.radio(seeds, { limit: 40 })
      if (!tracks.length) { playAll(); return }
      const q: QueueItem[] = tracks.map((t) => ({
        videoId: t.video_id,
        title: t.title,
        thumbnail: t.thumbnail ?? undefined,
        duration: t.duration ?? undefined,
        author: t.author ?? undefined,
        track: t.track ?? undefined,
        artist: t.artist ?? undefined,
      }))
      playQueue(q, 0, null)
      setRadioActive(true)
      activateQueueItem(q[0])
    } catch {
      playAll()
    }
  }

  async function recompute() {
    if (refId == null) return
    setStatus('computing')
    setRecs([])
    try { await musicCatApi.recompute(kind, refId) } catch { /* keep polling */ }
    loadRecs(kind, refId)
  }

  // Group the tags under their group for the picker.
  const tagsByGroup = useMemo(() => {
    const map = new Map<number | null, MusicCategoryTag[]>()
    if (!catalog) return map
    for (const t of catalog.tags) {
      if (!t.track_count) continue
      const g = t.group_id ?? null
      if (!map.has(g)) map.set(g, [])
      map.get(g)!.push(t)
    }
    for (const list of map.values()) list.sort((a, b) => b.track_count - a.track_count)
    return map
  }, [catalog])

  return (
    <div className="flex min-h-[calc(100vh-62px)] flex-col gap-4 px-4 py-4 md:flex-row">
      {/* Category picker */}
      <aside className="w-full shrink-0 md:w-72">
        <h1 className="mb-1 text-[22px] font-semibold tracking-[-0.02em] text-text">Categories</h1>
        <p className="mb-3 text-[12px] text-text-2">Recommendations per tag &amp; group — fresh discovery plus your library.</p>
        {catalogErr && <p className="text-[12px] text-red-400">Couldn’t load categories.</p>}
        {!catalog && !catalogErr && <p className="text-[12px] text-text-2">Loading…</p>}
        {catalog && (
          <div className="space-y-3">
            {catalog.groups.map((g) => {
              const tags = tagsByGroup.get(g.id) ?? []
              if (!tags.length && !catalog.tags.some((t) => t.group_id === g.id)) return null
              const active = kind === 'group' && refId === g.id
              return (
                <div key={g.id}>
                  <button
                    type="button"
                    onClick={() => selectCategory('group', g.id)}
                    className={[
                      'mb-1 flex w-full items-center justify-between rounded-control px-2 py-1.5 text-left text-[13px] font-semibold transition-colors border-none',
                      active ? 'bg-accent/15 text-accent' : 'text-text hover:bg-bg-3',
                    ].join(' ')}
                  >
                    <span className="truncate">{g.name}</span>
                    <span className="ml-2 shrink-0 text-[10px] text-text-2">group</span>
                  </button>
                  <div className="flex flex-wrap gap-1">
                    {tags.map((t) => {
                      const tActive = kind === 'tag' && refId === t.id
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => selectCategory('tag', t.id)}
                          className={[
                            'rounded-full px-2 py-0.5 text-[11px] transition-colors border-none',
                            tActive ? 'bg-accent text-on-accent hover:text-on-accent' : 'bg-bg-3 text-text-2 hover:text-text',
                          ].join(' ')}
                          title={`${t.track_count} tracks`}
                        >
                          {t.name}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </aside>

      {/* Recommendations */}
      <section className="min-w-0 flex-1">
        {refId == null ? (
          <div className="flex h-full items-center justify-center rounded-card border border-border/60 bg-bg-2/40 p-8 text-center">
            <p className="text-[13px] text-text-2">Pick a tag or group to see recommendations.</p>
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="mr-auto min-w-0 truncate text-[20px] font-semibold text-text">{selectedName}</h2>
              <button type="button" onClick={() => playAll()} disabled={!recs.length}
                className="rounded-full bg-accent px-3 py-1.5 text-[12px] font-medium text-on-accent hover:text-on-accent disabled:opacity-50">▶ Play all</button>
              <button type="button" onClick={startRadio} disabled={!recs.length}
                className="rounded-full border border-border px-3 py-1.5 text-[12px] text-text hover:bg-bg-3 disabled:opacity-50">📻 Start radio</button>
              <button type="button" onClick={recompute}
                className="rounded-full border border-border px-3 py-1.5 text-[12px] text-text-2 hover:text-text">↻ Refresh</button>
            </div>

            {loading && !recs.length && <p className="text-[13px] text-text-2">Loading…</p>}
            {!loading && !recs.length && (status === 'computing' || status === 'pending' || status === 'running') && (
              <p className="text-[13px] text-text-2">Building recommendations… this can take a moment (discovering new music).</p>
            )}
            {!loading && !recs.length && status === 'ready' && (
              <p className="text-[13px] text-text-2">No recommendations yet for this category.</p>
            )}
            {status === 'error' && <p className="text-[13px] text-red-400">Something went wrong loading recommendations.</p>}

            {recs.length > 0 && (
              <ul className="divide-y divide-border/40 overflow-hidden rounded-card border border-border/50 bg-bg-2/40">
                {recs.map((r, i) => (
                  <li key={r.video_id}>
                    <button
                      type="button"
                      onClick={() => playAll(i)}
                      className="flex w-full items-center gap-3 px-2.5 py-2 text-left transition-colors hover:bg-bg-3"
                    >
                      <span className="relative shrink-0">
                        {coverUrl(r) ? (
                          <img src={coverUrl(r)} alt="" loading="lazy"
                            className="h-11 w-11 rounded-control object-cover" />
                        ) : (
                          <span className="flex h-11 w-11 items-center justify-center rounded-control bg-bg-3 text-text-2/50" aria-hidden>
                            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor"><path d="M9 17V5l10-2v12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/><circle cx="7" cy="17" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.6"/><circle cx="17" cy="15" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-text">{r.title || r.video_id}</span>
                        <span className="block truncate text-[11px] text-text-2">{r.artist || r.author || ''}</span>
                      </span>
                      {r.external ? (
                        <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] text-accent" title="Discovered outside your library">new</span>
                      ) : (
                        <span className="shrink-0 rounded-full bg-bg-3 px-2 py-0.5 text-[10px] text-text-2" title="From your library">library</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  )
}
