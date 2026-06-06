import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { filterVideoModePlaylists } from '../lib/modeContentFilter'
import { useSearchModeStore } from '../stores/searchMode'
import type { Playlist, PlaylistVideo } from '../types'

interface AddToPlaylistProps {
  video: Partial<PlaylistVideo> & { video_id: string }
  onClose: () => void
}

export default function AddToPlaylist({ video, onClose }: AddToPlaylistProps) {
  const isMusicMode = useSearchModeStore((s) => s.mode === 'music')
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [query, setQuery] = useState('')
  const [statusByPlaylist, setStatusByPlaylist] = useState<Record<number, 'added' | 'exists'>>({})
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    api.localPlaylists()
      .then((items) => {
        setPlaylists(isMusicMode ? items : filterVideoModePlaylists(items))
      })
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [isMusicMode])

  async function addTo(playlistId: number) {
    setErr(null)
    try {
      const result = await api.addToPlaylist(playlistId, video)
      setStatusByPlaylist((current) => ({
        ...current,
        [playlistId]: result.added ? 'added' : 'exists',
      }))
      if (result.added) {
        setPlaylists((current) => current.map((playlist) => (
          playlist.id === playlistId
            ? { ...playlist, video_count: playlist.video_count + 1 }
            : playlist
        )))
      }
    } catch (e: any) {
      setErr(e.message ?? 'Failed to add')
    }
  }

  const filteredPlaylists = playlists.filter((playlist) => playlist.title.toLowerCase().includes(query.trim().toLowerCase()))

  async function createAndAdd(e: FormEvent) {
    e.preventDefault()
    if (!newTitle.trim()) return
    const title = newTitle.trim()
    try {
      const pl = await api.createPlaylist(title)
      const result = await api.addToPlaylist(pl.id, video)
      setStatusByPlaylist((current) => ({
        ...current,
        [pl.id]: result.added ? 'added' : 'exists',
      }))
      setPlaylists((current) => [
        ...current,
        {
          id: pl.id,
          title: pl.title ?? title,
          video_count: result.added ? 1 : 0,
        },
      ])
      setNewTitle('')
      setShowCreate(false)
    } catch (e: any) {
      setErr(e.message ?? 'Failed to create')
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-[300]"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-bg-2 border border-border rounded-lg w-[360px] max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="text-[15px] font-semibold">Add to playlist</h3>
          <button className="bg-transparent text-xl px-1.5 py-0.5 text-text-2 hover:text-text" onClick={onClose}>
            &times;
          </button>
        </div>

        <div className="px-4 py-3 overflow-y-auto">
          {err && <p className="text-red-400 text-[12px] px-4 pt-2">{err}</p>}
          {loading ? (
            <div className="spinner-sm">Loading…</div>
          ) : (
            <>
              {playlists.length === 0 && !showCreate && (
                <p className="text-text-2 text-[13px] mb-3">No playlists yet.</p>
              )}

              {!showCreate && playlists.length > 0 && (
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search playlists"
                  autoFocus
                  className="mb-3 w-full text-[13px]"
                />
              )}

              {playlists.length > 0 && filteredPlaylists.length === 0 && query.trim() && (
                <p className="text-text-2 text-[13px] mb-3">No playlists match your search.</p>
              )}

              <div className="flex flex-col gap-0.5 mb-3">
                {filteredPlaylists.map((pl) => {
                  const status = statusByPlaylist[pl.id]
                  const disabled = status != null
                  return (
                  <button
                    key={pl.id}
                    className={`flex items-center justify-start gap-2 px-2.5 py-2 rounded-panel bg-bg-3 text-left w-full text-[13px] hover:bg-border disabled:opacity-60 ${disabled ? 'opacity-60' : ''}`}
                    onClick={() => addTo(pl.id)}
                    disabled={disabled}
                  >
                    <span className="flex-1 font-medium">{pl.title}</span>
                    <span className="text-[11px] text-text-2">{pl.video_count} videos</span>
                    {status === 'added' && <span className="text-green-500 font-bold">Added</span>}
                    {status === 'exists' && <span className="text-text-2 font-medium">Already there</span>}
                  </button>
                  )
                })}
              </div>

              {showCreate ? (
                <form className="flex gap-2" onSubmit={createAndAdd}>
                  <input
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="New playlist name"
                    autoFocus
                    className="flex-1 text-[13px]"
                  />
                  <button type="submit" className="btn-primary">Create & add</button>
                </form>
              ) : (
                <button
                  className="w-full py-2 text-[13px] bg-transparent border border-dashed border-border hover:bg-bg-3"
                  onClick={() => setShowCreate(true)}
                >
                  + Create new playlist
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
