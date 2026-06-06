import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { api } from '../lib/api'
import type { MusicStatsResponse } from '../types'
import { EmptyState, SectionCard, SectionTitle } from './PageChrome'

function fmtCompactCount(value?: number) {
  if (value == null || !Number.isFinite(value)) return '0'
  return new Intl.NumberFormat().format(value)
}

function listenLabel(value?: number) {
  if (!value || !Number.isFinite(value)) return '0 plays'
  return `${fmtCompactCount(value)} play${value === 1 ? '' : 's'}`
}

function playedOnLabel(value?: number) {
  if (!value || !Number.isFinite(value)) return 'Recently'
  return new Date(value * 1000).toLocaleDateString()
}

function StatsCard({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <SectionCard className="overflow-hidden">
      <SectionTitle
        eyebrow="Collections"
        title={title}
        description={description}
      />
      <div className="mt-4">{children}</div>
    </SectionCard>
  )
}

export default function CollectionStatsTab() {
  const navigate = useNavigate()
  const [stats, setStats] = useState<MusicStatsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    api.musicStats(6)
      .then((data) => {
        if (!cancelled) setStats(data)
      })
      .catch((nextError: Error) => {
        if (!cancelled) setError(nextError.message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="grid gap-4">
      <SectionCard className="overflow-hidden">
        <SectionTitle
          eyebrow="Collections"
          title="Stats"
          description="Recent listening patterns, favorite tracks, artists, albums, and a quick set of related picks."
          actions={stats?.recent_seed ? (
            <button
              type="button"
              className="rounded-full border border-border bg-bg-3/70 px-3 py-1.5 text-[12px] font-medium text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text"
              onClick={() => navigate(`/watch?v=${stats.recent_seed?.video_id}`)}
            >
              Open latest seed
            </button>
          ) : null}
        />

        {loading && !stats ? (
          <div className="spinner-sm mt-4">Loading listening stats…</div>
        ) : error && !stats ? (
          <p className="mt-4 rounded-panel border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[12px] text-rose-200">
            {error}
          </p>
        ) : !stats ? (
          <EmptyState
            title="No listening stats yet"
            description="Play a few songs and this tab will start surfacing patterns."
            className="mt-4 min-h-0 py-10"
          />
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="rounded-full border border-border bg-bg-3/70 px-3 py-1 text-[11px] text-text-2">
              {fmtCompactCount(stats.top_tracks.length)} tracked songs
            </span>
            <span className="rounded-full border border-border bg-bg-3/70 px-3 py-1 text-[11px] text-text-2">
              {fmtCompactCount(stats.top_artists.length)} artists
            </span>
            <span className="rounded-full border border-border bg-bg-3/70 px-3 py-1 text-[11px] text-text-2">
              {fmtCompactCount(stats.top_albums.length)} albums
            </span>
            <span className="rounded-full border border-border bg-bg-3/70 px-3 py-1 text-[11px] text-text-2">
              {fmtCompactCount(stats.similar_tracks.length)} recommendations
            </span>
          </div>
        )}
      </SectionCard>

      {stats ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <StatsCard
            title="Seed And Picks"
            description="The last strong listening signal and a compact row of similar tracks."
          >
            <div className="grid gap-3">
              {stats.recent_seed ? (
                <button
                  type="button"
                  className="flex items-center gap-3 rounded-sheet border border-border bg-bg-2/70 px-3 py-3 text-left transition-colors duration-200 hover:border-accent/35 hover:bg-bg-3/75"
                  onClick={() => navigate(`/watch?v=${stats.recent_seed?.video_id}`)}
                >
                  {stats.recent_seed.thumbnail ? (
                    <img
                      src={stats.recent_seed.thumbnail}
                      alt=""
                      className="h-14 w-14 flex-shrink-0 rounded-panel object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-panel bg-bg-3 text-2xl text-text-2">♪</div>
                  )}
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-[0.16em] text-text-2">Latest seed</p>
                    <p className="mt-1 truncate text-[13px] font-semibold text-text">{stats.recent_seed.track}</p>
                    <p className="mt-1 truncate text-[11px] text-text-2">
                      {[stats.recent_seed.artist, stats.recent_seed.album].filter(Boolean).join(' · ') || 'Unknown artist'}
                    </p>
                    <p className="mt-1 text-[10px] text-accent">{listenLabel(stats.recent_seed.listens)}</p>
                  </div>
                </button>
              ) : (
                <p className="text-[12px] text-text-2">No seed track yet.</p>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                {stats.similar_tracks.length > 0 ? stats.similar_tracks.slice(0, 6).map((item) => (
                  <button
                    key={item.video_id ? `${item.video_id}-${item.track}` : `${item.track}-${item.artist}`}
                    type="button"
                    className="flex items-center gap-3 rounded-panel border border-border bg-bg-2/60 px-3 py-2.5 text-left transition-colors duration-200 hover:border-accent/35 hover:bg-bg-3/75"
                    onClick={() => {
                      if (item.video_id) {
                        navigate(`/watch?v=${item.video_id}`)
                      } else {
                        const q = `${item.track} ${item.artist || ''}`.trim()
                        window.location.href = `/music?q=${encodeURIComponent(q)}`
                      }
                    }}
                  >
                    {item.thumbnail ? (
                      <img src={item.thumbnail} alt="" className="h-12 w-12 flex-shrink-0 rounded-card object-cover" loading="lazy" />
                    ) : (
                      <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-card bg-bg-3 text-xl text-text-2">♫</div>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-medium text-text">{item.track}</p>
                      <p className="mt-0.5 truncate text-[11px] text-text-2">
                        {[item.artist, item.album].filter(Boolean).join(' · ') || item.author || 'Recommendation'}
                      </p>
                      <p className="mt-1 truncate text-[10px] uppercase tracking-[0.14em] text-accent">{item.source}</p>
                    </div>
                  </button>
                )) : (
                  <p className="text-[12px] text-text-2">Play more songs and recommendations will show up here.</p>
                )}
              </div>
            </div>
          </StatsCard>

          <StatsCard
            title="Top Tracks"
            description="The songs that keep coming back."
          >
            <div className="grid gap-2">
              {stats.top_tracks.length > 0 ? stats.top_tracks.map((item) => (
                <button
                  key={`${item.video_id}-${item.track}`}
                  type="button"
                  className="flex items-center gap-3 rounded-panel border border-border bg-bg-2/60 px-3 py-2.5 text-left transition-colors duration-200 hover:border-accent/35 hover:bg-bg-3/75"
                  onClick={() => navigate(`/watch?v=${item.video_id}`)}
                >
                  {item.thumbnail ? (
                    <img src={item.thumbnail} alt="" className="h-12 w-12 flex-shrink-0 rounded-card object-cover" loading="lazy" />
                  ) : (
                    <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-card bg-bg-3 text-xl text-text-2">♫</div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[12px] font-medium text-text">{item.track}</p>
                    <p className="mt-0.5 truncate text-[11px] text-text-2">{[item.artist, item.album].filter(Boolean).join(' · ') || 'Unknown artist'}</p>
                    <p className="mt-1 text-[10px] text-accent">{listenLabel(item.listens)} · {playedOnLabel(item.last_played)}</p>
                  </div>
                </button>
              )) : (
                <p className="text-[12px] text-text-2">No track stats yet.</p>
              )}
            </div>
          </StatsCard>

          <StatsCard
            title="Top Artists"
            description="The artists getting the most repeat plays."
          >
            <div className="grid gap-2">
              {stats.top_artists.length > 0 ? stats.top_artists.map((item) => (
                <button
                  key={item.artist}
                  type="button"
                  className="rounded-panel border border-border bg-bg-2/60 px-3 py-2.5 text-left transition-colors duration-200 hover:border-accent/35 hover:bg-bg-3/75"
                  onClick={() => { window.location.href = `/music?q=${encodeURIComponent(item.artist)}` }}
                >
                  <p className="truncate text-[12px] font-medium text-text">{item.artist}</p>
                  <p className="mt-0.5 text-[11px] text-text-2">{listenLabel(item.listens)} · {fmtCompactCount(item.track_count)} tracks</p>
                  <p className="mt-1 text-[10px] text-accent">{playedOnLabel(item.last_played)}</p>
                </button>
              )) : (
                <p className="text-[12px] text-text-2">No artist stats yet.</p>
              )}
            </div>
          </StatsCard>

          <StatsCard
            title="Top Albums"
            description="Albums that are carrying the most listens."
          >
            <div className="grid gap-2">
              {stats.top_albums.length > 0 ? stats.top_albums.map((item) => (
                <button
                  key={item.album_key}
                  type="button"
                  className="flex items-center gap-3 rounded-panel border border-border bg-bg-2/60 px-3 py-2.5 text-left transition-colors duration-200 hover:border-accent/35 hover:bg-bg-3/75"
                  onClick={() => { window.location.href = `/music?q=${encodeURIComponent([item.artist, item.title].filter(Boolean).join(' '))}` }}
                >
                  {item.thumbnail ? (
                    <img src={item.thumbnail} alt="" className="h-12 w-12 flex-shrink-0 rounded-card object-cover" loading="lazy" />
                  ) : (
                    <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-card bg-bg-3 text-xl text-text-2">♫</div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-[12px] font-medium text-text">{item.title}</p>
                    <p className="mt-0.5 truncate text-[11px] text-text-2">{item.artist || 'Unknown artist'}</p>
                    <p className="mt-1 text-[10px] text-accent">{listenLabel(item.listens)} · {fmtCompactCount(item.track_count)} tracks</p>
                  </div>
                </button>
              )) : (
                <p className="text-[12px] text-text-2">No album stats yet.</p>
              )}
            </div>
          </StatsCard>
        </div>
      ) : null}
    </div>
  )
}
