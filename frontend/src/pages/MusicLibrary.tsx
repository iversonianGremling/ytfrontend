import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { useMusicPanel } from '../stores/musicPanel'
import { formatMusicDuration, formatMusicReleaseDate, musicAlbumLookupPath, musicArtistPath } from '../lib/musicNavigation'
import { usePlayerStore } from '../stores/player'
import { useQueueStore } from '../stores/queue'
import type {
  FollowedArtist,
  MusicJob,
  MusicLibraryItem,
  MusicTopAlbumStat,
  MusicTopArtistStat,
  Playlist,
  QueueItem,
} from '../types'

type Tab = 'artists' | 'albums' | 'songs' | 'playlists'

function fmt(seconds?: number) {
  return formatMusicDuration(seconds ?? 0)
}

function ArtistCard({
  artist,
  onSelect,
}: {
  artist: FollowedArtist | MusicTopArtistStat
  onSelect?: (name: string) => void
}) {
  const navigate = useNavigate()
  const name = 'artist_name' in artist ? artist.artist_name : artist.artist
  // Prefer a real resolved photo; never fall back to a YouTube (/vi/) thumbnail.
  const rawThumb = 'thumbnail' in artist ? artist.thumbnail : undefined
  const image = ('image' in artist && artist.image)
    ? artist.image
    : (rawThumb && !rawThumb.includes('/vi/') ? rawThumb : undefined)
  const libraryMeta =
    'track_count' in artist && 'listens' in artist && !('created_at' in artist)
      ? `${artist.listens} plays · ${artist.track_count} tracks`
      : null
  return (
    <button
      type="button"
      className="group flex flex-col items-center gap-3 rounded-sheet border border-border bg-bg-2/88 p-4 text-center transition-colors hover:border-accent/35"
      onClick={() => onSelect ? onSelect(name) : navigate(musicArtistPath(name))}
    >
      <div className="h-20 w-20 overflow-hidden rounded-full border border-white/10 bg-bg-3">
        {image ? (
          <img src={image} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-3xl text-text-2">♪</div>
        )}
      </div>
      <div className="min-w-0 w-full">
        <p className="truncate text-[13px] font-semibold text-text">{name}</p>
        {libraryMeta ? (
          <p className="mt-0.5 truncate text-[11px] text-text-2">{libraryMeta}</p>
        ) : null}
        {'last_release_title' in artist && artist.last_release_title ? (
          <p className="mt-0.5 truncate text-[11px] text-text-2">{artist.last_release_title}</p>
        ) : null}
        {'last_release_date' in artist && artist.last_release_date ? (
          <p className="mt-0.5 text-[10px] text-text-2">{formatMusicReleaseDate(artist.last_release_date)}</p>
        ) : null}
      </div>
    </button>
  )
}

function AlbumCard({ album }: { album: MusicTopAlbumStat }) {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="group flex flex-col overflow-hidden rounded-panel border border-border bg-bg-2/88 text-left transition-colors hover:border-accent/35"
      onClick={() => navigate(musicAlbumLookupPath(album.title, album.artist))}
    >
      <div className="relative aspect-square overflow-hidden bg-bg-3">
        {(() => {
          // Real cover only — no YouTube (/vi/) thumbnails.
          const cover = album.cover_art
            || (album.thumbnail && !album.thumbnail.includes('/vi/') ? album.thumbnail : undefined)
          return cover ? (
            <img src={cover} alt={album.title} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">♫</div>
          )
        })()}
      </div>
      <div className="flex flex-col gap-1 p-2.5">
        <p className="line-clamp-2 text-[13px] font-semibold leading-[1.3] text-text">{album.title}</p>
        {album.artist ? (
          <p className="truncate text-[11px] text-text-2">{album.artist}</p>
        ) : null}
        <div className="mt-0.5 flex gap-1 text-[10px] text-text-2">
          <span className="rounded-full border border-border px-1.5 py-0.5">{album.listens} plays</span>
          {album.track_count > 0 ? <span className="rounded-full border border-border px-1.5 py-0.5">{album.track_count} tracks</span> : null}
        </div>
      </div>
    </button>
  )
}

function jobStatusLabel(job: MusicJob | undefined) {
  if (!job) return null
  if (job.status === 'pending' || job.status === 'running') {
    const pct = job.total > 0 ? Math.round((job.processed / job.total) * 100) : 0
    return job.status === 'running' ? `Indexing ${pct}%` : 'Queued'
  }
  if (job.status === 'done') return 'Indexed'
  if (job.status === 'failed') return 'Failed'
  return job.status
}

function PlaylistLibraryCard({
  pl,
  job,
  onOpenSongs,
}: {
  pl: Playlist
  job: MusicJob | undefined
  onOpenSongs: () => void
}) {
  const navigate = useNavigate()
  const status = jobStatusLabel(job)

  return (
    <article className="group flex flex-col overflow-hidden rounded-panel border border-border bg-bg-2/88 text-left transition-colors hover:border-accent/35">
      <button
        type="button"
        className="flex flex-col text-left"
        onClick={() => navigate(`/playlists?id=${pl.id}`)}
      >
        <div className="relative aspect-square overflow-hidden bg-bg-3">
          {pl.first_thumb ? (
            <img src={pl.first_thumb} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">▦</div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/72 via-black/12 to-transparent" />
        </div>
        <div className="flex flex-col gap-1 p-2.5">
          <p className="line-clamp-2 text-[13px] font-semibold leading-[1.3] text-text">{pl.title}</p>
          <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] text-text-2">
            <span className="rounded-full border border-border px-1.5 py-0.5">{pl.video_count} videos</span>
            {status ? (
              <span
                className={`rounded-full border px-1.5 py-0.5 ${
                  job?.status === 'failed'
                    ? 'border-red-500/40 text-red-400'
                    : job?.status === 'done'
                      ? 'border-emerald-500/35 text-emerald-400'
                      : 'border-amber-500/35 text-amber-300'
                }`}
              >
                {status}
              </span>
            ) : (
              <span className="rounded-full border border-border/60 px-1.5 py-0.5 text-text-2/90">Not indexed</span>
            )}
          </div>
        </div>
      </button>
      <div className="flex flex-wrap gap-1.5 border-t border-border/70 px-2.5 py-2">
        <button
          type="button"
          className="rounded-full border border-border bg-bg-3/70 px-2.5 py-1 text-[11px] font-medium text-text-2 transition-colors hover:border-accent/35 hover:text-text"
          onClick={(e) => {
            e.stopPropagation()
            onOpenSongs()
          }}
        >
          Songs in library
        </button>
        <button
          type="button"
          className="rounded-full border border-border bg-bg-3/70 px-2.5 py-1 text-[11px] font-medium text-text-2 transition-colors hover:border-accent/35 hover:text-text"
          onClick={(e) => {
            e.stopPropagation()
            navigate(`/playlists?id=${pl.id}`)
          }}
        >
          Open playlist
        </button>
      </div>
    </article>
  )
}

const STAR_PATH = 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z'

function StarRatingInline({ rating, busy, onChange }: { rating: number | null; busy?: boolean; onChange: (v: number | null) => void }) {
  const uid = useId()
  const [hovered, setHovered] = useState<number | null>(null)
  const display = hovered ?? rating ?? 0
  return (
    <div className="flex items-center gap-0.5" onMouseLeave={() => setHovered(null)}>
      {[1, 2, 3, 4, 5].map((star) => {
        const halfVal = star * 2 - 1
        const fullVal = star * 2
        const clipId = `${uid}-s${star}`
        const fillPx = display >= fullVal ? 24 : display >= halfVal ? 12 : 0
        return (
          <div key={star} className="relative h-7 w-7 cursor-pointer" onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setHovered((e.clientX - rect.left) < rect.width / 2 ? halfVal : fullVal)
          }}>
            <svg viewBox="0 0 24 24" className="pointer-events-none h-full w-full text-amber-400" aria-hidden="true">
              <defs><clipPath id={clipId}><rect x="0" y="0" width={fillPx} height="24" /></clipPath></defs>
              <path d={STAR_PATH} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" opacity="0.25" />
              {fillPx > 0 && <path d={STAR_PATH} fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" clipPath={`url(#${clipId})`} />}
            </svg>
            <button type="button" disabled={busy} className="absolute inset-y-0 left-0 w-1/2 opacity-0" onClick={() => onChange(halfVal)} tabIndex={-1} />
            <button type="button" disabled={busy} className="absolute inset-y-0 right-0 w-1/2 opacity-0" onClick={() => onChange(fullVal)} tabIndex={-1} />
          </div>
        )
      })}
      {rating != null && (
        <button type="button" disabled={busy} className="ml-1 text-[10px] text-text-2/50 hover:text-text-2 disabled:opacity-40" onClick={() => onChange(null)} title="Clear rating">✕</button>
      )}
    </div>
  )
}

function RatingCell({ videoId, initialRating, onRated }: { videoId: string; initialRating: number | null; onRated?: (r: number | null) => void }) {
  const [open, setOpen] = useState(false)
  const [rating, setRating] = useState(initialRating)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  async function handleChange(v: number | null) {
    setBusy(true)
    try {
      if (v == null) { await api.removeRating(videoId) } else { await api.setRating(videoId, v) }
      setRating(v)
      onRated?.(v)
      setOpen(false)
    } finally { setBusy(false) }
  }

  return (
    <div ref={ref} className="relative flex shrink-0 justify-end">
      <button
        type="button"
        title={rating != null ? `Rated ${rating}/10 — click to change` : 'Rate this track'}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }}
        className="inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-full border border-border/70 bg-bg-3/50 px-2.5 text-[12px] font-semibold tabular-nums text-text transition-colors hover:border-accent/40 hover:bg-bg-3"
      >
        {rating != null ? <span className="text-text">{rating}</span> : <span className="text-text-2/40">—</span>}
      </button>
      {open && (
        <div className="absolute bottom-full right-0 z-50 mb-1.5 rounded-card border border-border/80 bg-bg-2 px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.32)]">
          <StarRatingInline rating={rating} busy={busy} onChange={(v) => void handleChange(v)} />
        </div>
      )}
    </div>
  )
}

function SongRow({ item, onDelete, onRated }: { item: MusicLibraryItem; onDelete?: (item: MusicLibraryItem) => void; onRated?: (videoId: string, r: number | null) => void }) {
  const activatePlayer = usePlayerStore((s) => s.activatePlayer)
  const playQueue = useQueueStore((s) => s.playQueue)
  const addToQueue = useQueueStore((s) => s.addToQueue)
  const playNext = useQueueStore((s) => s.playNext)
  const [deleting, setDeleting] = useState(false)

  async function handleDelete(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation()
    if (deleting) return
    setDeleting(true)
    try {
      await api.deleteMusicLibraryItem(item.video_id)
      onDelete?.(item)
    } catch {
      setDeleting(false)
    }
  }

  const title = item.track || item.title || 'Unknown track'
  const artist = item.artist || item.author || ''
  const creator = artist || 'Unknown artist'
  const queueItem: QueueItem = {
    videoId: item.video_id,
    title,
    thumbnail: item.thumbnail,
    duration: item.duration,
    author: artist,
  }
  const artistPath = artist ? musicArtistPath(artist) : ''
  const albumPath = item.album && artist ? musicAlbumLookupPath(item.album, artist) : ''

  const rating = item.effective_rating ?? item.video_rating ?? null

  function handlePlay() {
    activatePlayer(item.video_id, {
      title,
      thumbnail: item.thumbnail,
      mediaKind: 'music',
      artist: artist || undefined,
      duration: item.duration,
      preferClientNowPlaying: true,
    })
    playQueue([queueItem], 0)
  }

  const actionBtn =
    'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-bg-3/70 text-text-2 transition-colors hover:border-accent/35 hover:text-text'

  return (
    <div
      className="group flex cursor-pointer items-center gap-2 border-b border-border/50 px-2 py-2 last:border-0 transition-colors hover:bg-bg-3/40 sm:gap-3 sm:px-4 sm:py-2.5"
      role="button"
      tabIndex={0}
      aria-label={title}
      onClick={handlePlay}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handlePlay() } }}
    >
      <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-control border border-border/60 bg-bg-3">
        {item.thumbnail ? (
          <img src={item.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-lg text-text-2/40" aria-hidden="true">♪</div>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-snug text-text sm:text-[14px]">{title}</p>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
          {artistPath ? (
            <Link
              to={artistPath}
              className="truncate text-[12px] text-text-2 transition-colors hover:text-text hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {creator}
            </Link>
          ) : (
            <span className="truncate text-[12px] text-text-2">{creator}</span>
          )}
        </div>
      </div>

      <div className="hidden w-[140px] shrink-0 pl-2 md:block lg:w-[180px]">
        {albumPath && item.album ? (
          <Link
            to={albumPath}
            className="block truncate text-[13px] text-text-2 transition-colors hover:text-text hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {item.album}
          </Link>
        ) : item.album ? (
          <span className="block truncate text-[13px] text-text-2/60">{item.album}</span>
        ) : (
          <span className="text-[13px] text-text-2/25">—</span>
        )}
      </div>

      <div className="hidden sm:block" onClick={(e) => e.stopPropagation()}>
        <RatingCell videoId={item.video_id} initialRating={rating} onRated={(r) => onRated?.(item.video_id, r)} />
      </div>

      <span className="w-10 shrink-0 text-right text-[12px] tabular-nums text-text-2/60">
        {item.duration ? fmt(item.duration) : ''}
      </span>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2" onClick={(e) => e.stopPropagation()}>
        <button type="button" title="Add to queue" className={actionBtn} onClick={() => addToQueue(queueItem)}>
          <svg viewBox="0 0 20 20" fill="none" className="h-5 w-5" aria-hidden="true" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M3 5h10M3 9h7M3 13h5M15 9v6M12 12h6" />
          </svg>
        </button>
        <button type="button" title="Play next" className={actionBtn} onClick={() => playNext(queueItem)}>
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
            <path d="M4.5 4.5l7.5 5.5-7.5 5.5V4.5z" />
            <path d="M15 4.5v11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          </svg>
        </button>
        {onDelete ? (
          <button
            type="button"
            title="Remove from library"
            disabled={deleting}
            className={`${actionBtn} hover:border-red-500/40 hover:text-red-400 disabled:opacity-50`}
            onClick={handleDelete}
          >
            <svg viewBox="0 0 20 20" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 4h8M4.5 4h11M8 4V2.5h4V4M5.5 4l1 11.5a1 1 0 001 .9h5a1 1 0 001-.9l1-11.5" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
  )
}

function latestJobForPlaylist(jobs: MusicJob[], playlistId: number): MusicJob | undefined {
  const forPl = jobs.filter((j) => j.playlist_id === playlistId)
  if (forPl.length === 0) return undefined
  return forPl.reduce((a, b) => (a.created_at >= b.created_at ? a : b))
}

export default function MusicLibrary() {
  const [tab, setTab] = useState<Tab>('songs')
  const [artistSort, setArtistSort] = useState<'name' | 'recent' | 'tracks' | 'plays'>('tracks')
  const [albumSort, setAlbumSort] = useState<'name' | 'listens' | 'recent' | 'tracks'>('listens')
  const [songSort, setSongSort] = useState<'added' | 'artist' | 'album' | 'plays' | 'rating'>('added')
  const [playlistSort, setPlaylistSort] = useState<'title' | 'videos'>('title')
  const selectedTagId = useMusicPanel((s) => s.selectedTagId)
  const setSelectedTagId = useMusicPanel((s) => s.setSelectedTagId)
  const [playlistFilterId, setPlaylistFilterId] = useState<number | null>(null)
  const [playlistFilterTitle, setPlaylistFilterTitle] = useState<string | null>(null)
  const [artistFilter, setArtistFilter] = useState<string | null>(null)

  const [artistSearchInput, setArtistSearchInput] = useState('')
  const [debouncedArtistSearch, setDebouncedArtistSearch] = useState('')
  const [albumSearchInput, setAlbumSearchInput] = useState('')
  const [debouncedAlbumSearch, setDebouncedAlbumSearch] = useState('')
  const [songSearchInput, setSongSearchInput] = useState('')
  const [debouncedSongSearch, setDebouncedSongSearch] = useState('')

  const [artists, setArtists] = useState<MusicTopArtistStat[]>([])
  const [albums, setAlbums] = useState<MusicTopAlbumStat[]>([])
  const [songs, setSongs] = useState<MusicLibraryItem[]>([])
  const [songsTotal, setSongsTotal] = useState(0)
  const [songsPage, setSongsPage] = useState(1)
  const [localPlaylists, setLocalPlaylists] = useState<Playlist[]>([])
  const [musicJobs, setMusicJobs] = useState<MusicJob[]>([])

  const [artistsLoading, setArtistsLoading] = useState(false)
  const [albumsLoading, setAlbumsLoading] = useState(false)
  const [playlistsLoading, setPlaylistsLoading] = useState(false)
  const [songsLoading, setSongsLoading] = useState(false)
  const [songsLoadingMore, setSongsLoadingMore] = useState(false)
  const [error, setError] = useState('')

  const PER_PAGE = 50

  useEffect(() => {
    const t = setTimeout(() => setDebouncedArtistSearch(artistSearchInput), 320)
    return () => clearTimeout(t)
  }, [artistSearchInput])

  useEffect(() => {
    const t = setTimeout(() => setDebouncedAlbumSearch(albumSearchInput), 320)
    return () => clearTimeout(t)
  }, [albumSearchInput])

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSongSearch(songSearchInput), 320)
    return () => clearTimeout(t)
  }, [songSearchInput])

  const artistSortApi = useMemo((): 'name' | 'tracks' | 'plays' | 'recent' => {
    if (artistSort === 'name') return 'name'
    if (artistSort === 'recent') return 'recent'
    if (artistSort === 'plays') return 'plays'
    return 'tracks'
  }, [artistSort])

  const albumSortApi = useMemo((): 'name' | 'tracks' | 'plays' | 'recent' => {
    if (albumSort === 'name') return 'name'
    if (albumSort === 'recent') return 'recent'
    if (albumSort === 'listens') return 'plays'
    return 'tracks'
  }, [albumSort])

  const songSortApi = useMemo((): 'rating' | 'added' | 'artist' | 'album' | 'plays' => {
    const m: Record<typeof songSort, 'rating' | 'added' | 'artist' | 'album' | 'plays'> = {
      added: 'added',
      artist: 'artist',
      album: 'album',
      plays: 'plays',
      rating: 'rating',
    }
    return m[songSort]
  }, [songSort])


  const loadArtists = useCallback(async () => {
    setArtistsLoading(true)
    try {
      const data = await api.musicLibraryArtists({
        q: debouncedArtistSearch.trim() || undefined,
        tag_id: selectedTagId ?? undefined,
        include_descendants: true,
        sort: artistSortApi,
        limit: 400,
      })
      setArtists(data.artists ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load artists')
    } finally {
      setArtistsLoading(false)
    }
  }, [debouncedArtistSearch, selectedTagId, artistSortApi])

  const loadAlbums = useCallback(async () => {
    setAlbumsLoading(true)
    try {
      const data = await api.musicLibraryAlbums({
        q: debouncedAlbumSearch.trim() || undefined,
        tag_id: selectedTagId ?? undefined,
        include_descendants: true,
        sort: albumSortApi,
        limit: 400,
      })
      setAlbums(data.albums ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load albums')
    } finally {
      setAlbumsLoading(false)
    }
  }, [debouncedAlbumSearch, selectedTagId, albumSortApi])

  const loadSongs = useCallback(async (
    page: number,
    tagId: number | null,
    plId: number | null,
    search: string,
    sort: 'rating' | 'added' | 'artist' | 'album' | 'plays',
  ) => {
    if (page === 1) setSongsLoading(true)
    else setSongsLoadingMore(true)
    try {
      const data = await api.musicLibrary({
        page,
        per_page: PER_PAGE,
        sort,
        ...(search.trim() ? { q: search.trim() } : {}),
        ...(plId != null
          ? { playlist_id: plId }
          : tagId != null
            ? { tag_id: tagId, include_descendants: true }
            : {}),
      })
      if (page === 1) setSongs(data.items)
      else setSongs((prev) => [...prev, ...data.items])
      setSongsTotal(data.total)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load songs')
    } finally {
      setSongsLoading(false)
      setSongsLoadingMore(false)
    }
  }, [])

  const loadPlaylistsTab = useCallback(async () => {
    setPlaylistsLoading(true)
    try {
      const [pls, jobs] = await Promise.all([
        api.localPlaylists(selectedTagId ?? undefined),
        api.musicJobs(),
      ])
      setLocalPlaylists(pls ?? [])
      setMusicJobs(jobs ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load playlists')
    } finally {
      setPlaylistsLoading(false)
    }
  }, [selectedTagId])

  // When a tag is selected from the sidebar, jump to Songs so the user sees filtered content immediately
  useEffect(() => {
    if (selectedTagId != null) {
      setTab('songs')
      setArtistFilter(null)
      setPlaylistFilterId(null)
      setPlaylistFilterTitle(null)
    }
  }, [selectedTagId])

  useEffect(() => {
    if (tab !== 'artists') return
    void loadArtists()
  }, [tab, loadArtists])

  useEffect(() => {
    if (tab !== 'albums') return
    void loadAlbums()
  }, [tab, loadAlbums])

  useEffect(() => {
    if (tab !== 'playlists') return
    void loadPlaylistsTab()
  }, [tab, loadPlaylistsTab])

  useEffect(() => {
    if (tab !== 'songs') return
    setSongsPage(1)
    const effectiveSearch = artistFilter ?? debouncedSongSearch
    void loadSongs(1, selectedTagId, playlistFilterId, effectiveSearch, songSortApi)
  }, [tab, loadSongs, selectedTagId, playlistFilterId, debouncedSongSearch, songSortApi, artistFilter])

  function clearPlaylistFilter() {
    setPlaylistFilterId(null)
    setPlaylistFilterTitle(null)
    setSongsPage(1)
  }

  function clearArtistFilter() {
    setArtistFilter(null)
    setSongsPage(1)
  }

  function loadMoreSongs() {
    const next = songsPage + 1
    setSongsPage(next)
    const effectiveSearch = artistFilter ?? debouncedSongSearch
    void loadSongs(next, selectedTagId, playlistFilterId, effectiveSearch, songSortApi)
  }

  const sortedPlaylists = [...localPlaylists].sort((a, b) => {
    if (playlistSort === 'videos') return b.video_count - a.video_count
    return a.title.localeCompare(b.title)
  })

  const playlistFilterDisplayTitle =
    playlistFilterId == null
      ? null
      : (playlistFilterTitle
        || localPlaylists.find((p) => p.id === playlistFilterId)?.title
        || 'Playlist')

  const tabClass = (active: boolean) => active
    ? 'rounded-card border border-border/80 bg-bg-3 px-4 py-2 text-[13px] font-semibold text-text shadow-[0_10px_24px_rgba(0,0,0,0.18)]'
    : 'rounded-card border border-transparent bg-transparent px-4 py-2 text-[13px] font-semibold text-text-2 hover:border-border/70 hover:bg-bg-3/70 hover:text-text'

  return (
    <div className="page-container">
      <div className="mb-6 flex items-center gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-text">Library</h1>
          <p className="mt-1 text-[12px] text-text-2">Your saved artists, albums, songs, and local playlists.</p>
        </div>
      </div>

      {error ? <div className="error-box mb-4">{error}</div> : null}

      {/* Tab bar */}
      <div className="mb-6 flex items-center gap-1 rounded-panel border border-border/80 bg-bg-2/80 p-1 w-fit">
        {(['artists', 'albums', 'songs', 'playlists'] as Tab[]).map((t) => (
          <button key={t} type="button" className={tabClass(tab === t)} onClick={() => setTab(t)}>
            {t === 'playlists' ? 'Playlists' : t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {/* Artists tab */}
      {tab === 'artists' ? (
        <div>
          <div className="mb-1 flex items-center gap-2">
            <input
              type="search"
              value={artistSearchInput}
              onChange={(e) => setArtistSearchInput(e.target.value)}
              placeholder="Search artists…"
              className="min-w-0 flex-1 rounded-card border border-border bg-bg-2 px-3 py-1.5 text-[13px] text-text placeholder:text-text-2/70"
              aria-label="Search artists in library"
            />
            <select
              value={artistSort}
              onChange={(e) => setArtistSort(e.target.value as typeof artistSort)}
              className="shrink-0 rounded border border-border bg-bg-2 px-2 py-1.5 text-[12px]"
            >
              <option value="tracks">Most tracks</option>
              <option value="plays">Most plays</option>
              <option value="recent">Recent activity</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
          <p className="mb-3 px-1 text-[11px] text-text-2/60">
            {artists.length} artist{artists.length === 1 ? '' : 's'}{selectedTagId != null ? ' · tag filter' : ''}
          </p>
          {artistsLoading ? (
            <div className="spinner">Loading artists…</div>
          ) : artists.length === 0 ? (
            <div className="text-[14px] text-text-2">
              No artists found{debouncedArtistSearch ? ' for this search' : ''}. Save tracks with artist metadata to see them here.
            </div>
          ) : (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
              {artists.map((a) => (
                <ArtistCard
                  key={a.artist_key ?? a.artist}
                  artist={a}
                  onSelect={(name) => {
                    setArtistFilter(name)
                    setSongSearchInput('')
                    setPlaylistFilterId(null)
                    setPlaylistFilterTitle(null)
                    setSongsPage(1)
                    setTab('songs')
                  }}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Albums tab */}
      {tab === 'albums' ? (
        <div>
          <div className="mb-1 flex items-center gap-2">
            <input
              type="search"
              value={albumSearchInput}
              onChange={(e) => setAlbumSearchInput(e.target.value)}
              placeholder="Search albums…"
              className="min-w-0 flex-1 rounded-card border border-border bg-bg-2 px-3 py-1.5 text-[13px] text-text placeholder:text-text-2/70"
              aria-label="Search albums in library"
            />
            <select
              value={albumSort}
              onChange={(e) => setAlbumSort(e.target.value as typeof albumSort)}
              className="shrink-0 rounded border border-border bg-bg-2 px-2 py-1.5 text-[12px]"
            >
              <option value="listens">Most plays</option>
              <option value="tracks">Most tracks</option>
              <option value="recent">Recent activity</option>
              <option value="name">Title A–Z</option>
            </select>
          </div>
          <p className="mb-3 px-1 text-[11px] text-text-2/60">
            {albums.length} album{albums.length === 1 ? '' : 's'}{selectedTagId != null ? ' · tag filter' : ''}
          </p>
          {albumsLoading ? (
            <div className="spinner">Loading albums…</div>
          ) : albums.length === 0 ? (
            <div className="text-[14px] text-text-2">
              No albums found{debouncedAlbumSearch ? ' for this search' : ''}. Tracks need album metadata to appear here.
            </div>
          ) : (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
              {albums.map((a) => <AlbumCard key={a.album_key} album={a} />)}
            </div>
          )}
        </div>
      ) : null}

      {/* Playlists tab */}
      {tab === 'playlists' ? (
        <div>
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="text-[13px] text-text-2">
              {localPlaylists.length} local playlist{localPlaylists.length === 1 ? '' : 's'}
              {selectedTagId != null ? <span className="ml-1 text-[11px] text-text-2/60">· tag filter</span> : null}
            </p>
            <select
              value={playlistSort}
              onChange={(e) => setPlaylistSort(e.target.value as typeof playlistSort)}
              className="rounded border border-border bg-bg-2 px-2 py-1 text-[12px]"
            >
              <option value="title">Title A–Z</option>
              <option value="videos">Most videos</option>
            </select>
          </div>
          {playlistsLoading ? (
            <div className="spinner">Loading playlists…</div>
          ) : sortedPlaylists.length === 0 ? (
            <div className="text-[14px] text-text-2">
              {selectedTagId != null
                ? 'No playlists found in this folder/tag.'
                : 'No local playlists yet. Create one under Library → Collections → Playlists, then run “Process for music library” to index tracks.'}
            </div>
          ) : (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
              {sortedPlaylists.map((pl) => (
                <PlaylistLibraryCard
                  key={pl.id}
                  pl={pl}
                  job={latestJobForPlaylist(musicJobs, pl.id)}
                  onOpenSongs={() => {
                    setSelectedTagId(null)
                    setPlaylistFilterTitle(pl.title)
                    setPlaylistFilterId(pl.id)
                    setSongsPage(1)
                    setTab('songs')
                  }}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Songs tab */}
      {tab === 'songs' ? (
        <div>
          {/* Songs list */}
          <div className="min-h-0 min-w-0 flex-1">
            {artistFilter != null ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-panel border border-accent/25 bg-accent/8 px-3 py-2 text-[12px] text-text">
                <span>Songs by <span className="font-semibold">{artistFilter}</span></span>
                <button type="button" className="rounded-full border border-border bg-bg-2 px-2.5 py-0.5 text-[11px] font-medium text-text-2 hover:text-text" onClick={clearArtistFilter}>
                  Clear filter
                </button>
              </div>
            ) : null}
            {playlistFilterId != null ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-panel border border-accent/25 bg-accent/8 px-3 py-2 text-[12px] text-text">
                <span>
                  Library tracks from playlist: <span className="font-semibold text-text">{playlistFilterDisplayTitle}</span>
                </span>
                <button type="button" className="rounded-full border border-border bg-bg-2 px-2.5 py-0.5 text-[11px] font-medium text-text-2 hover:text-text" onClick={clearPlaylistFilter}>
                  Clear filter
                </button>
              </div>
            ) : null}
            <div className="mb-1 flex items-center gap-2">
                {artistFilter == null && (
                  <input
                    type="search"
                    value={songSearchInput}
                    onChange={(e) => setSongSearchInput(e.target.value)}
                    placeholder="Search title, artist, album…"
                    className="min-w-0 flex-1 rounded-card border border-border bg-bg-2 px-3 py-1.5 text-[13px] text-text placeholder:text-text-2/70"
                    aria-label="Search songs in library"
                  />
                )}
                <select
                  value={songSort}
                  onChange={(e) => setSongSort(e.target.value as typeof songSort)}
                  className="shrink-0 rounded border border-border bg-bg-2 px-2 py-1.5 text-[12px]"
                >
                  <option value="added">Date added</option>
                  <option value="rating">Rating</option>
                  <option value="plays">Plays</option>
                  <option value="artist">Artist A–Z</option>
                  <option value="album">Album A–Z</option>
                </select>
            </div>
            <p className="mb-3 px-1 text-[11px] text-text-2/60">
              {songsTotal > 0 ? `${songs.length} of ${songsTotal}` : songs.length} song{(songsTotal || songs.length) === 1 ? '' : 's'}{selectedTagId != null ? ' · tag filter' : ''}{artistFilter ? ` · ${artistFilter}` : ''}
            </p>
            {songsLoading ? (
              <div className="spinner">Loading songs…</div>
            ) : songs.length === 0 ? (
              <div className="text-[14px] text-text-2">
                No songs in library{selectedTagId != null ? ' with this tag' : ''}
                {debouncedSongSearch.trim() ? ' for this search' : ''}.
              </div>
            ) : (
              <div className="max-h-[min(72vh,720px)] overflow-y-auto overscroll-y-contain rounded-panel border border-border bg-bg-2/82">
                {songs.map((item) => (
                  <SongRow
                    key={item.id}
                    item={item}
                    onDelete={(deleted) => {
                      setSongs((prev) => prev.filter((s) => s.id !== deleted.id))
                      setSongsTotal((t) => t - 1)
                    }}
                    onRated={(vid, r) => {
                      setSongs((prev) => prev.map((s) => s.video_id === vid ? { ...s, video_rating: r, effective_rating: r } : s))
                    }}
                  />
                ))}
              </div>
            )}
            {songs.length < songsTotal ? (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  className="secondary px-4 py-2 text-[13px]"
                  onClick={loadMoreSongs}
                  disabled={songsLoadingMore}
                >
                  {songsLoadingMore ? 'Loading…' : `Load more (${songsTotal - songs.length} remaining)`}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
