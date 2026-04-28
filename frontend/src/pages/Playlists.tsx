import { useDeferredValue, useEffect, useState, useMemo, type FormEvent } from 'react'
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom'
import { api } from '../lib/api'
import VideoCard from '../components/VideoCard'
import { useQueueStore } from '../stores/queue'
import type { Playlist, PlaylistDetail, PlaylistVideo, InvidiousVideo, QueueItem, MusicJob } from '../types'
import { useCategoryPanel } from '../stores/categoryPanel'
import { useSearchModeStore } from '../stores/searchMode'
import { catApi } from '../lib/api'
import { filterVideoModePlaylists, isMusicLabeledName } from '../lib/modeContentFilter'
import { EmptyState, PageHero, SectionCard, SectionTitle, SegmentedBar } from '../components/PageChrome'

type PlaylistSort = 'position' | 'title' | 'channel' | 'duration' | 'added'

type CategoryResult = {
  ok?: boolean
  category: string
  keywords?: string[]
  dominant_authors?: string[]
  videos_assigned?: number
  boost?: number
}

function CreateCategoryModal({ playlistId, playlistTitle, onClose, onDone }: {
  playlistId: number
  playlistTitle: string
  onClose: () => void
  onDone: (result: CategoryResult) => void
}) {
  const [name, setName] = useState(playlistTitle)
  const [boost, setBoost] = useState('2.0')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const result = await api.playlistCreateCategory(playlistId, {
        category_name: name.trim(),
        boost: parseFloat(boost) || 2.0,
      })
      onDone(result)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[300]"
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-bg-2 border border-border rounded-lg w-[400px] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="text-[15px] font-semibold">Create category from playlist</h3>
          <button className="bg-transparent text-xl px-1.5 py-0.5 text-text-2 hover:text-text" onClick={onClose}>&times;</button>
        </div>
        <form className="px-4 py-4 flex flex-col gap-3" onSubmit={handleSubmit}>
          <div className="flex flex-col gap-1">
            <label className="text-[12px] text-text-2">Category name</label>
            <input value={name} onChange={e => setName(e.target.value)} className="text-[13px]" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[12px] text-text-2">Feed boost multiplier</label>
            <input type="number" min="1" max="10" step="0.5" value={boost} onChange={e => setBoost(e.target.value)} className="text-[13px] w-24" />
            <p className="text-[11px] text-text-2">Videos in this category will be ranked ×{boost} higher in your feed.</p>
          </div>
          {error && <p className="text-[12px] text-red-400">{error}</p>}
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={onClose} className="text-[13px]">Cancel</button>
            <button type="submit" className="btn-primary text-[13px]" disabled={loading || !name.trim()}>
              {loading ? 'Creating…' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function CategoryResultModal({ result, onClose }: { result: CategoryResult; onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[300]"
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-bg-2 border border-border rounded-lg w-[420px] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="text-[15px] font-semibold">Category created</h3>
          <button className="bg-transparent text-xl px-1.5 py-0.5 text-text-2 hover:text-text" onClick={onClose}>&times;</button>
        </div>
        <div className="px-4 py-4 flex flex-col gap-3 text-[13px]">
          <div>
            <span className="text-text-2 text-[11px] uppercase tracking-wide">Category</span>
            <p className="font-semibold text-accent mt-0.5">{result.category}</p>
          </div>
          <div>
            <span className="text-text-2 text-[11px] uppercase tracking-wide">Assigned</span>
            <p className="mt-0.5">{result.videos_assigned} videos assigned to this category</p>
          </div>
          {(result.keywords?.length ?? 0) > 0 && (
            <div>
              <span className="text-text-2 text-[11px] uppercase tracking-wide">Extracted keywords</span>
              <div className="flex flex-wrap gap-1 mt-1">
                {(result.keywords ?? []).map(kw => (
                  <span key={kw} className="text-[11px] bg-bg-3 px-2 py-0.5 rounded-full">{kw}</span>
                ))}
              </div>
            </div>
          )}
          {(result.dominant_authors?.length ?? 0) > 0 && (
            <div>
              <span className="text-text-2 text-[11px] uppercase tracking-wide">Dominant channels</span>
              <div className="flex flex-wrap gap-1 mt-1">
                {(result.dominant_authors ?? []).map(a => (
                  <span key={a} className="text-[11px] bg-bg-3 px-2 py-0.5 rounded-full">{a}</span>
                ))}
              </div>
            </div>
          )}
          <p className="text-[11px] text-text-2">
            A feed boost of ×{result.boost} has been added. Your recommendation feed will now surface similar content.
            You can adjust this multiplier in "Tune recommendations" on the Feed page.
          </p>
          <button className="btn-primary self-end" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  )
}

interface PlaylistsProps {
  embedded?: boolean
}

export default function Playlists({ embedded = false }: PlaylistsProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const playlistId = searchParams.get('id') ? parseInt(searchParams.get('id')!) : null

  const playQueue = useQueueStore((s) => s.playQueue)
  const isMusicMode = useSearchModeStore((s) => s.mode === 'music')

  const PAGE_SIZE = 100

  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [overlapMap, setOverlapMap] = useState<Record<number, {overlap: number; total: number}>>({})
  const [musicJobs, setMusicJobs] = useState<MusicJob[]>([])
  const [submittingMusic, setSubmittingMusic] = useState<Set<number>>(new Set())
  const panelSelected = useCategoryPanel(s => s.selected)
  const [active, setActive] = useState<PlaylistDetail | null>(null)
  const [videosOffset, setVideosOffset] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [categoryResult, setCategoryResult] = useState<CategoryResult | null>(null)
  const [sort, setSort] = useState<PlaylistSort>('position')
  const [playlistFilter, setPlaylistFilter] = useState('')
  const deferredPlaylistFilter = useDeferredValue(playlistFilter)

  // Refresh on every navigation (location.key changes on each navigate())
  useEffect(() => {
    if (playlistId) {
      loadPlaylist(playlistId)
    } else {
      loadPlaylists()
    }
    api.musicJobs().then(setMusicJobs).catch(() => {})
  }, [playlistId, location.key, isMusicMode])

  useEffect(() => {
    if (!panelSelected || isMusicLabeledName(panelSelected.path) || isMusicLabeledName(panelSelected.name)) { setOverlapMap({}); return }
    catApi.playlistOverlap(panelSelected.id).then(items => {
      const m: Record<number, {overlap: number; total: number}> = {}
      filterVideoModePlaylists(items).forEach(i => { m[i.id] = { overlap: i.overlap_count, total: i.total_count } })
      setOverlapMap(m)
    }).catch(() => {})
  }, [panelSelected])

  async function loadPlaylists() {
    setLoading(true)
    setError(null)
    setActive(null)
    try {
      const items = await api.localPlaylists()
      setPlaylists(isMusicMode ? items : filterVideoModePlaylists(items))
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed')
    } finally {
      setLoading(false)
    }
  }

  async function loadPlaylist(id: number) {
    setLoading(true)
    setError(null)
    setVideosOffset(0)
    try {
      const pl = await api.localPlaylist(id, PAGE_SIZE, 0)
      setActive(pl)
      setVideosOffset(PAGE_SIZE)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed')
    } finally {
      setLoading(false)
    }
  }

  async function loadMoreVideos() {
    if (!active) return
    setLoadingMore(true)
    try {
      const pl = await api.localPlaylist(active.id, PAGE_SIZE, videosOffset)
      setActive((prev) => prev ? { ...prev, videos: [...prev.videos, ...pl.videos] } : null)
      setVideosOffset((prev) => prev + PAGE_SIZE)
    } catch (e) {
      console.error(e)
    } finally {
      setLoadingMore(false)
    }
  }

  async function toggleMusicJob(pl: Playlist) {
    const existing = musicJobs.find(j => j.playlist_id === pl.id && (j.status === 'pending' || j.status === 'running'))
    if (existing) return // already running
    setSubmittingMusic(prev => new Set(prev).add(pl.id))
    try {
      const job = await api.submitMusicJob(pl.id)
      const full = await api.musicJob(job.id)
      setMusicJobs(prev => [full, ...prev.filter(j => j.playlist_id !== pl.id)])
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : 'Failed to queue')
    } finally {
      setSubmittingMusic(prev => { const s = new Set(prev); s.delete(pl.id); return s })
    }
  }

  async function createPlaylist(e: FormEvent) {
    e.preventDefault()
    if (!newTitle.trim()) return
    await api.createPlaylist(newTitle.trim())
    setNewTitle('')
    setShowCreateForm(false)
    await loadPlaylists()
  }

  async function deletePlaylist(id: number) {
    if (!confirm('Delete this playlist?')) return
    await api.deletePlaylist(id)
    if (active?.id === id) {
      setActive(null)
      navigate('/playlists')
    }
    await loadPlaylists()
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault()
    if (!editTitle.trim() || editingId == null) return
    await api.updatePlaylist(editingId, editTitle.trim())
    setEditingId(null)
    setEditTitle('')
    await loadPlaylists()
  }

  async function removeVideo(videoId: string) {
    if (!active) return
    await api.removeFromPlaylist(active.id, videoId)
    await loadPlaylist(active.id)
  }

  function playAll() {
    if (!active?.videos?.length) return
    const items: QueueItem[] = active.videos.map((v) => ({
      videoId: v.video_id,
      title: v.title,
      thumbnail: v.thumbnail,
      duration: v.duration,
      author: v.author,
    }))
    playQueue(items, 0)
  }

  const sortedVideos = useMemo((): PlaylistVideo[] => {
    if (!active?.videos) return []
    const vids = [...active.videos]
    switch (sort) {
      case 'title': return vids.sort((a, b) => a.title.localeCompare(b.title))
      case 'channel': return vids.sort((a, b) => (a.author || '').localeCompare(b.author || ''))
      case 'duration': return vids.sort((a, b) => (b.duration || 0) - (a.duration || 0))
      case 'added': return vids.sort((a, b) => (b.added_at || 0) - (a.added_at || 0))
      default: return vids  // 'position' — original order
    }
  }, [active?.videos, sort])

  const SORT_LABELS: Record<PlaylistSort, string> = {
    position: 'Order',
    title: 'Title',
    channel: 'Channel',
    duration: 'Duration',
    added: 'Date added',
  }

  const visiblePlaylists = useMemo(() => {
    const query = deferredPlaylistFilter.trim().toLowerCase()
    if (!query) return playlists
    return playlists.filter((playlist) => {
      const title = playlist.title.toLowerCase()
      const description = (playlist.description || '').toLowerCase()
      return title.includes(query) || description.includes(query)
    })
  }, [playlists, deferredPlaylistFilter])

  const playlistSearchField = (
    <div className="group flex h-11 w-full min-w-0 items-center gap-2 rounded-[18px] border border-border/80 bg-bg-2 px-3 transition-colors duration-200 focus-within:border-accent/45">
      <span className="text-base leading-none text-text-2 transition-colors duration-200 group-focus-within:text-accent">
        ⌕
      </span>
      <input
        value={playlistFilter}
        onChange={(e) => setPlaylistFilter(e.target.value)}
        placeholder="Filter playlists"
        type="search"
        className="min-w-0 flex-1 border-none bg-transparent px-0 py-0 text-[14px] shadow-none focus:ring-0"
        aria-label="Filter playlists"
      />
      {playlistFilter ? (
        <button
          type="button"
          className="h-7 w-7 rounded-full border border-transparent bg-transparent px-0 py-0 text-base leading-none text-text-2 hover:border-border hover:text-text"
          onClick={() => setPlaylistFilter('')}
          aria-label="Clear playlist filter"
          title="Clear playlist filter"
        >
          ×
        </button>
      ) : null}
    </div>
  )

  // Playlist detail view
  if (active) {
    const detailContent = (
      <>
        {!embedded ? (
          <PageHero
            title={active.title}
            description={active.description || undefined}
            actions={
              <>
                <button type="button" className="secondary" onClick={() => navigate('/playlists')}>
                  All playlists
                </button>
                {(active.videos?.length ?? 0) > 0 ? (
                  <button type="button" className="btn-primary" onClick={playAll}>
                    ▶ Play all
                  </button>
                ) : null}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setShowCategoryModal(true)}
                  title="Analyse this playlist and create a recommendation category from it"
                >
                  ✦ Create category
                </button>
                <button type="button" className="secondary" onClick={() => deletePlaylist(active.id)}>
                  Delete
                </button>
              </>
            }
            stats={[
              {
                label: 'Videos',
                value: active.video_count,
              },
              {
                label: 'Sort',
                value: SORT_LABELS[sort],
                tone: 'accent',
              },
            ]}
          />
        ) : (
          <SectionCard>
            <SectionTitle
              title={active.title}
              description={active.description || undefined}
              actions={
                <>
                  <button type="button" className="secondary" onClick={() => navigate('/playlists')}>
                    Back
                  </button>
                  {(active.videos?.length ?? 0) > 0 ? (
                    <button type="button" className="btn-primary" onClick={playAll}>
                      ▶ Play all
                    </button>
                  ) : null}
                </>
              }
            />
          </SectionCard>
        )}

        {(active.videos?.length ?? 0) > 1 && (
          <SectionCard className={embedded ? 'mt-4' : 'mt-6'}>
            <SectionTitle title="Sort" />
            <div className="mt-3">
              <SegmentedBar
                value={sort}
                onChange={setSort}
                options={(Object.keys(SORT_LABELS) as PlaylistSort[]).map((key) => ({
                  id: key,
                  label: SORT_LABELS[key],
                }))}
              />
            </div>
          </SectionCard>
        )}

        {loading && <div className="spinner">Loading...</div>}

        {!loading && (active.videos?.length ?? 0) === 0 && (
          <EmptyState
            title="This playlist is empty"
            description="Add videos from watch pages or the feed."
            className="mt-6"
          />
        )}

        {(active.videos?.length ?? 0) > 0 && (
          <div className={`flex flex-col gap-2 ${embedded ? 'mt-4' : 'mt-6'}`}>
            {sortedVideos.map((v, i) => (
              <div key={v.video_id} className="flex items-center gap-3 rounded-[24px] border border-border/70 bg-bg-2/72 px-3 py-3 hover:border-accent/25">
                <span className="min-w-[24px] text-right text-[13px] text-text-2">{i + 1}</span>
                <Link to={`/watch?v=${v.video_id}`} className="flex-shrink-0">
                  {v.thumbnail ? (
                    <img src={v.thumbnail} alt="" className="block h-[72px] w-[128px] rounded-[16px] object-cover" />
                  ) : (
                    <div className="flex h-[72px] w-[128px] items-center justify-center rounded-[16px] bg-bg-3 text-xl text-text-2">
                      &#9654;
                    </div>
                  )}
                </Link>
                <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <Link to={`/watch?v=${v.video_id}`} className="text-[13px] font-medium truncate hover:text-accent">
                    {v.title}
                  </Link>
                  {v.author && <span className="text-xs text-text-2">{v.author}</span>}
                </div>
                <button
                  className="bg-transparent text-text-2 px-2 py-1 text-sm flex-shrink-0 hover:text-[#ff6666]"
                  onClick={() => removeVideo(v.video_id)}
                  title="Remove"
                >
                  &#10005;
                </button>
              </div>
            ))}
          </div>
        )}

        {active && (active.videos?.length ?? 0) < active.video_count && (
          <div className="mt-4 flex justify-center">
            <button className="btn-primary" onClick={loadMoreVideos} disabled={loadingMore}>
              {loadingMore ? 'Loading...' : `Load more (${active.video_count - (active.videos?.length ?? 0)} remaining)`}
            </button>
          </div>
        )}

        {showCategoryModal && (
          <CreateCategoryModal
            playlistId={active.id}
            playlistTitle={active.title}
            onClose={() => setShowCategoryModal(false)}
            onDone={(result) => { setShowCategoryModal(false); setCategoryResult(result) }}
          />
        )}
        {categoryResult && (
          <CategoryResultModal result={categoryResult} onClose={() => setCategoryResult(null)} />
        )}
      </>
    )

    return embedded ? detailContent : <div className="page-container">{detailContent}</div>
  }

  // Playlist list view
  const listContent = (
    <>
      {!embedded ? (
        <PageHero
          title={playlistSearchField}
          titleContainerClassName="w-full md:max-w-none md:flex-1"
          titleClassName="w-full"
          actions={
            <button className="btn-primary" onClick={() => setShowCreateForm((v) => !v)}>
              {showCreateForm ? 'Cancel' : '+ New playlist'}
            </button>
          }
          stats={[
            {
              label: playlistFilter.trim() ? 'Showing' : 'Playlists',
              value: playlistFilter.trim() ? `${visiblePlaylists.length}/${playlists.length}` : playlists.length,
            },
            {
              label: 'Music jobs',
              value: musicJobs.filter((job) => job.status === 'running' || job.status === 'pending').length,
              tone: 'accent',
            },
          ]}
        />
      ) : (
        <SectionCard>
          <SectionTitle
            title={playlistSearchField}
            titleContainerClassName="w-full md:flex-1"
            titleClassName="w-full"
            actions={
              <button className="btn-primary" onClick={() => setShowCreateForm((v) => !v)}>
                {showCreateForm ? 'Cancel' : '+ New playlist'}
              </button>
            }
          />
        </SectionCard>
      )}

      {showCreateForm && (
        <SectionCard className={embedded ? 'mt-4' : 'mt-6'}>
          <SectionTitle title="New playlist" />
          <form className="mt-3 flex gap-2" onSubmit={createPlaylist}>
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Playlist name" autoFocus className="flex-1" />
          <button type="submit" className="btn-primary">Create</button>
          </form>
        </SectionCard>
      )}

      {loading && <div className="spinner">Loading...</div>}
      {error && <div className="error-box">{error}</div>}

      {!loading && !error && playlists.length === 0 && (
        <EmptyState
          title="No playlists yet"
          description="Create one to save a queue."
          className="mt-6"
        />
      )}

      {playlists.length > 0 && visiblePlaylists.length === 0 && (
        <EmptyState
          title="No matching playlists"
          description={`No playlists match "${playlistFilter.trim()}".`}
          className="mt-6"
        />
      )}

      {visiblePlaylists.length > 0 && (
        <div className={`video-grid ${embedded ? 'mt-4' : 'mt-6'}`}>
          {visiblePlaylists.map((pl) => (
            <div key={pl.id} className="flex flex-col gap-2">
              <div
                className="relative aspect-video cursor-pointer overflow-hidden rounded-[22px] border border-border/70 bg-bg-3"
                onClick={() => navigate(`/playlists?id=${pl.id}`)}
              >
                {pl.first_thumb ? (
                  <img src={pl.first_thumb} alt={pl.title} className="w-full h-full object-cover" />
                ) : (
                  <div className="flex items-center justify-center h-full text-[32px] text-text-2">&#9654;</div>
                )}
                <span className="absolute bottom-1 right-1 bg-black/80 text-white text-[11px] px-1.5 py-px rounded-[3px]">
                  {pl.video_count} videos
                </span>
                {overlapMap[pl.id] && (
                  <span className="absolute top-1 left-1 bg-accent/90 text-white text-[10px] px-1.5 py-px rounded-[3px]" title={`${overlapMap[pl.id].overlap} of ${overlapMap[pl.id].total} videos in "${panelSelected?.name}"`}>
                    {overlapMap[pl.id].overlap}/{overlapMap[pl.id].total}
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1">
                {editingId === pl.id ? (
                  <form className="flex gap-1" onSubmit={saveEdit}>
                    <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className="flex-1 text-[13px] px-1.5 py-0.5" />
                    <button type="submit">Save</button>
                  </form>
                ) : (
                  <>
                    <span
                      className="text-[13px] font-semibold cursor-pointer hover:text-accent"
                      onClick={() => navigate(`/playlists?id=${pl.id}`)}
                    >
                      {pl.title}
                    </span>
                    <div className="flex gap-1 flex-wrap">
                      <button
                        className="text-[11px] px-2 py-0.5 bg-transparent border border-border hover:bg-bg-3"
                        onClick={() => { setEditingId(pl.id); setEditTitle(pl.title) }}
                      >
                        Edit
                      </button>
                      <button
                        className="text-[11px] px-2 py-0.5 bg-transparent border border-border hover:bg-bg-3"
                        onClick={() => deletePlaylist(pl.id)}
                      >
                        Delete
                      </button>
                      {(() => {
                        const job = musicJobs.find(j => j.playlist_id === pl.id)
                        const running = job?.status === 'running'
                        const pending = job?.status === 'pending'
                        const done = job?.status === 'done'
                        const failed = job?.status === 'failed'
                        const busy = submittingMusic.has(pl.id) || running || pending
                        const queuePos = pending ? musicJobs.filter(j => j.status === 'pending').findIndex(j => j.playlist_id === pl.id) + 1 : null
                        return (
                          <button
                            className={`text-[11px] px-2 py-0.5 border transition-colors ${(done || failed) ? 'border-accent/60 text-accent bg-accent/10' : busy ? 'border-border text-text-2 opacity-60' : 'border-border text-text-2 hover:border-accent/50 hover:text-accent'}`}
                            onClick={() => (done || failed) ? toggleMusicJob(pl) : !busy && toggleMusicJob(pl)}
                            disabled={busy}
                            title={running ? `Processing… ${job!.processed}/${job!.total}` : pending ? `Queued (#${queuePos})` : done ? `Done — click to reanalyze` : failed ? 'Failed — click to retry' : 'Get music recommendations'}
                          >
                            {running ? `♪ ${job!.processed}/${job!.total}` : pending ? `♪ #${queuePos}` : (done || failed) ? '♪ Reanalyze' : '♪ Music recs'}
                          </button>
                        )
                      })()}
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )

  return embedded ? listContent : <div className="page-container">{listContent}</div>
}
