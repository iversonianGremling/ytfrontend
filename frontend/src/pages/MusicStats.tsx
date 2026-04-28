import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { formatMusicDuration, musicAlbumLookupPath, musicArtistPath } from '../lib/musicNavigation'
import { usePlayerStore } from '../stores/player'
import type { MusicStatsResponse, MusicTopTrackStat, MusicTopArtistStat, MusicTopAlbumStat } from '../types'

function fmtDate(ts?: number) {
  if (!ts) return ''
  return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function fmtTime(ts?: number) {
  if (!ts) return ''
  return new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function TrackRow({ track, rank, max }: { track: MusicTopTrackStat; rank: number; max: number }) {
  const navigate = useNavigate()
  const activatePlayer = usePlayerStore((s) => s.activatePlayer)
  const barWidth = max > 0 ? Math.round((track.listens / max) * 100) : 0

  return (
    <div className="group flex items-center gap-3 border-b border-border/50 px-4 py-3 last:border-0 hover:bg-bg-3/40">
      <span className="w-6 flex-shrink-0 text-right text-[12px] font-medium text-text-2">{rank}</span>
      {track.thumbnail ? (
        <img src={track.thumbnail} alt="" className="h-10 w-10 flex-shrink-0 rounded-[8px] object-cover" loading="lazy" />
      ) : (
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[8px] bg-bg-3 text-xl text-text-2">♪</div>
      )}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className="block w-full border-0 bg-transparent p-0 text-left"
          onClick={() => activatePlayer(track.video_id, {
            title: track.track,
            track: track.track,
            artist: track.artist,
            album: track.album,
            thumbnail: track.thumbnail,
            mediaKind: 'music',
            preferClientNowPlaying: true,
          })}
        >
          <p className="truncate text-[14px] font-medium text-text hover:underline">{track.track}</p>
        </button>
        <div className="flex flex-wrap gap-x-2 text-[11px] text-text-2">
          {track.artist ? (
            <button
              type="button"
              className="border-0 bg-transparent p-0 text-[11px] text-text-2 hover:text-text hover:underline"
              onClick={() => navigate(musicArtistPath(track.artist!))}
            >
              {track.artist}
            </button>
          ) : null}
          {track.album ? (
            <button
              type="button"
              className="border-0 bg-transparent p-0 text-[11px] text-text-2 hover:text-text hover:underline"
              onClick={() => navigate(musicAlbumLookupPath(track.album, track.artist))}
            >
              {track.album}
            </button>
          ) : null}
        </div>
        {/* Bar chart */}
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-bg-3">
          <div className="h-full rounded-full bg-accent/70" style={{ width: `${barWidth}%` }} />
        </div>
      </div>
      <div className="flex-shrink-0 text-right">
        <p className="text-[13px] font-semibold text-text">{track.listens}</p>
        <p className="text-[10px] text-text-2">plays</p>
      </div>
    </div>
  )
}

function ArtistRow({ artist, rank, max }: { artist: MusicTopArtistStat; rank: number; max: number }) {
  const navigate = useNavigate()
  const barWidth = max > 0 ? Math.round((artist.listens / max) * 100) : 0
  return (
    <div
      className="flex cursor-pointer items-center gap-3 border-b border-border/50 px-4 py-3 last:border-0 hover:bg-bg-3/40"
      onClick={() => navigate(musicArtistPath(artist.artist))}
    >
      <span className="w-6 flex-shrink-0 text-right text-[12px] font-medium text-text-2">{rank}</span>
      <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-bg-3 text-lg text-text-2">♪</div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-medium text-text hover:underline">{artist.artist}</p>
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-bg-3">
          <div className="h-full rounded-full bg-accent/70" style={{ width: `${barWidth}%` }} />
        </div>
      </div>
      <div className="flex-shrink-0 text-right">
        <p className="text-[13px] font-semibold text-text">{artist.listens}</p>
        <p className="text-[10px] text-text-2">plays · {artist.track_count} tracks</p>
      </div>
    </div>
  )
}

function AlbumRow({ album, rank, max }: { album: MusicTopAlbumStat; rank: number; max: number }) {
  const navigate = useNavigate()
  const barWidth = max > 0 ? Math.round((album.listens / max) * 100) : 0
  return (
    <div
      className="flex cursor-pointer items-center gap-3 border-b border-border/50 px-4 py-3 last:border-0 hover:bg-bg-3/40"
      onClick={() => navigate(musicAlbumLookupPath(album.title, album.artist))}
    >
      <span className="w-6 flex-shrink-0 text-right text-[12px] font-medium text-text-2">{rank}</span>
      {album.thumbnail ? (
        <img src={album.thumbnail} alt="" className="h-10 w-10 flex-shrink-0 rounded-[8px] object-cover" loading="lazy" />
      ) : (
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[8px] bg-bg-3 text-xl text-text-2">♫</div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-medium text-text hover:underline">{album.title}</p>
        {album.artist ? <p className="truncate text-[11px] text-text-2">{album.artist}</p> : null}
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-bg-3">
          <div className="h-full rounded-full bg-accent/70" style={{ width: `${barWidth}%` }} />
        </div>
      </div>
      <div className="flex-shrink-0 text-right">
        <p className="text-[13px] font-semibold text-text">{album.listens}</p>
        <p className="text-[10px] text-text-2">plays · {album.track_count} tracks</p>
      </div>
    </div>
  )
}

export default function MusicStats() {
  const navigate = useNavigate()
  const activatePlayer = usePlayerStore((s) => s.activatePlayer)
  const [stats, setStats] = useState<MusicStatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeSection, setActiveSection] = useState<'tracks' | 'artists' | 'albums'>('tracks')

  useEffect(() => {
    setLoading(true)
    api.musicStats(50)
      .then((data) => setStats(data))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load stats'))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="page-container"><div className="spinner">Loading statistics…</div></div>
  if (error) return <div className="page-container"><div className="error-box">{error}</div></div>
  if (!stats) return null

  const maxTrackListens = stats.top_tracks.reduce((m, t) => Math.max(m, t.listens), 0)
  const maxArtistListens = stats.top_artists.reduce((m, a) => Math.max(m, a.listens), 0)
  const maxAlbumListens = stats.top_albums.reduce((m, a) => Math.max(m, a.listens), 0)

  const totalPlays = stats.top_tracks.reduce((s, t) => s + t.listens, 0)
  const totalArtists = stats.top_artists.length
  const totalAlbums = stats.top_albums.length

  const tabClass = (active: boolean) => active
    ? 'rounded-[12px] border border-border/80 bg-bg-3 px-4 py-2 text-[13px] font-semibold text-text shadow-[0_10px_24px_rgba(0,0,0,0.18)]'
    : 'rounded-[12px] border border-transparent bg-transparent px-4 py-2 text-[13px] font-semibold text-text-2 hover:border-border/70 hover:bg-bg-3/70 hover:text-text'

  return (
    <div className="page-container">
      <div className="mb-6">
        <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-text">Statistics</h1>
        <p className="mt-1 text-[12px] text-text-2">Your listening history and top music.</p>
      </div>

      {/* Summary stats */}
      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {[
          { label: 'Total plays tracked', value: totalPlays.toLocaleString() },
          { label: 'Artists played', value: totalArtists.toLocaleString() },
          { label: 'Albums played', value: totalAlbums.toLocaleString() },
          stats.recent_seed
            ? { label: 'Last listened', value: stats.recent_seed.track, sub: fmtTime(stats.recent_seed.last_played) }
            : null,
        ].filter(Boolean).map((item) => (
          <div key={item!.label} className="rounded-[18px] border border-border bg-bg-2/82 p-4">
            <p className="text-[10px] uppercase tracking-[0.16em] text-text-2">{item!.label}</p>
            <p className="mt-1 truncate text-[20px] font-semibold tracking-[-0.02em] text-text">{item!.value}</p>
            {item!.sub ? <p className="mt-0.5 text-[11px] text-text-2">{item!.sub}</p> : null}
          </div>
        ))}
      </div>

      {/* Recent seed + recommendations */}
      {stats.recent_seed ? (
        <section className="mb-8">
          <h2 className="mb-3 text-[18px] font-semibold tracking-[-0.02em] text-text">Last Signal Track</h2>
          <div
            className="flex cursor-pointer items-center gap-4 rounded-[18px] border border-border bg-bg-2/82 p-4 transition-colors hover:border-accent/35"
            onClick={() => activatePlayer(stats.recent_seed!.video_id, {
              title: stats.recent_seed!.track,
              track: stats.recent_seed!.track,
              artist: stats.recent_seed!.artist,
              album: stats.recent_seed!.album,
              thumbnail: stats.recent_seed!.thumbnail,
              mediaKind: 'music',
              preferClientNowPlaying: true,
            })}
          >
            {stats.recent_seed.thumbnail ? (
              <img src={stats.recent_seed.thumbnail} alt="" className="h-16 w-16 flex-shrink-0 rounded-[12px] object-cover" />
            ) : (
              <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-[12px] bg-bg-3 text-3xl text-text-2">♪</div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[16px] font-semibold text-text">{stats.recent_seed.track}</p>
              {stats.recent_seed.artist ? (
                <button
                  type="button"
                  className="border-0 bg-transparent p-0 text-[13px] text-text-2 hover:text-text hover:underline"
                  onClick={(e) => { e.stopPropagation(); navigate(musicArtistPath(stats.recent_seed!.artist!)) }}
                >
                  {stats.recent_seed.artist}
                </button>
              ) : null}
              <p className="mt-1 text-[11px] text-text-2">
                {stats.recent_seed.listens} plays · last played {fmtTime(stats.recent_seed.last_played)}
              </p>
            </div>
          </div>
          {stats.similar_tracks.length > 0 ? (
            <div className="mt-3">
              <p className="mb-2 text-[12px] text-text-2">Recommendations based on this track</p>
              <div className="flex flex-wrap gap-2">
                {stats.similar_tracks.slice(0, 8).map((rec) => (
                  <button
                    key={rec.video_id ? rec.video_id : `${rec.track}-${rec.artist}`}
                    type="button"
                    className="flex items-center gap-2 rounded-full border border-border bg-bg-2/88 px-3 py-1.5 text-[12px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
                    onClick={() => {
                      if (rec.video_id) {
                        activatePlayer(rec.video_id, {
                          title: rec.track || rec.title,
                          track: rec.track || rec.title,
                          artist: rec.artist,
                          album: rec.album,
                          thumbnail: rec.thumbnail,
                          mediaKind: 'music',
                          preferClientNowPlaying: true,
                        })
                      } else {
                        const q = `${rec.track} ${rec.artist || ''}`.trim()
                        navigate(`/music?q=${encodeURIComponent(q)}`)
                      }
                    }}
                  >
                    {rec.thumbnail ? <img src={rec.thumbnail} alt="" className="h-5 w-5 rounded-full object-cover" /> : null}
                    <span className="truncate max-w-[140px]">{rec.track || rec.title}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Top lists */}
      <div className="mb-4 flex items-center gap-1 rounded-[18px] border border-border/80 bg-bg-2/80 p-1 w-fit">
        {([['tracks', 'Top Tracks'], ['artists', 'Top Artists'], ['albums', 'Top Albums']] as const).map(([id, label]) => (
          <button key={id} type="button" className={tabClass(activeSection === id)} onClick={() => setActiveSection(id)}>
            {label}
          </button>
        ))}
      </div>

      {activeSection === 'tracks' ? (
        <section className="overflow-hidden rounded-[18px] border border-border bg-bg-2/82">
          {stats.top_tracks.length === 0 ? (
            <p className="p-6 text-[14px] text-text-2">No track play history yet.</p>
          ) : stats.top_tracks.map((t, i) => (
            <TrackRow key={t.video_id} track={t} rank={i + 1} max={maxTrackListens} />
          ))}
        </section>
      ) : null}

      {activeSection === 'artists' ? (
        <section className="overflow-hidden rounded-[18px] border border-border bg-bg-2/82">
          {stats.top_artists.length === 0 ? (
            <p className="p-6 text-[14px] text-text-2">No artist play history yet.</p>
          ) : stats.top_artists.map((a, i) => (
            <ArtistRow key={a.artist} artist={a} rank={i + 1} max={maxArtistListens} />
          ))}
        </section>
      ) : null}

      {activeSection === 'albums' ? (
        <section className="overflow-hidden rounded-[18px] border border-border bg-bg-2/82">
          {stats.top_albums.length === 0 ? (
            <p className="p-6 text-[14px] text-text-2">No album play history yet.</p>
          ) : stats.top_albums.map((a, i) => (
            <AlbumRow key={a.album_key} album={a} rank={i + 1} max={maxAlbumListens} />
          ))}
        </section>
      ) : null}
    </div>
  )
}
