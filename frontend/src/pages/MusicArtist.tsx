import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { EmptyState } from '../components/PageChrome'
import AlbumStarRating from '../components/AlbumStarRating'
import { api } from '../lib/api'
import { effectiveAlbumRuntimeSeconds, formatMusicCompactCount, formatMusicDuration, musicAlbumPath, musicArtistPath } from '../lib/musicNavigation'
import { MUSIC_AUTO_FOLLOW_MIN_RATING } from '../lib/musicFollow'
import { startRadioFromSeed } from '../lib/startRadio'
import type { FollowedArtist, MusicAlbumGroup, MusicArtistDetailResponse, MusicArtistMatch } from '../types'

function sourceBadgeLabel(value?: string) {
  if (!value) return ''
  return value[0].toUpperCase() + value.slice(1)
}

/** Best album art when the catalog has no artist photo: library listens, then rating, then popularity signals. */
function pickArtistAvatarAlbumCover(albums: MusicAlbumGroup[]): string | undefined {
  const withCover = albums.filter((a) => (a.cover_art || '').trim())
  if (!withCover.length) return undefined

  const sorted = [...withCover].sort((a, b) => {
    const lib = (b.library_score ?? 0) - (a.library_score ?? 0)
    if (Math.abs(lib) > 1e-9) return lib

    const rat = (b.rating ?? 0) - (a.rating ?? 0)
    if (rat !== 0) return rat

    const yt = (b.youtube_popularity ?? 0) - (a.youtube_popularity ?? 0)
    if (yt !== 0) return yt

    const pv = (b.primary_video_view_count ?? 0) - (a.primary_video_view_count ?? 0)
    if (pv !== 0) return pv

    const pop = (b.popularity_score ?? 0) - (a.popularity_score ?? 0)
    if (Math.abs(pop) > 1e-9) return pop

    return (b.default_score ?? 0) - (a.default_score ?? 0)
  })

  return sorted[0]?.cover_art?.trim() || undefined
}

function bandcampSearchUrl(query: string) {
  return `https://bandcamp.com/search?q=${encodeURIComponent(query)}`
}

function artistMerchSearchUrl(artistName: string) {
  return bandcampSearchUrl(`${artistName} merch`)
}

function ArtistMerchCartIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M9 22a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm10 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM1 1h3l2.7 13.4a1 1 0 0 0 1 .8h10.2a1 1 0 0 0 1-.78L23 6H6"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Bandcamp “B” mark (same path as `MusicAlbum` / player). */
function BandcampIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M0 18.75 7.437 5.25H24l-7.438 13.5z" />
    </svg>
  )
}

const ARTIST_MERCH_ICON_BTN =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/18 text-white/90 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white'

function formatCheckedAt(value?: number) {
  if (!value || !Number.isFinite(value)) return ''
  return new Date(value * 1000).toLocaleString()
}

function ArtistCard({ artist }: { artist: MusicArtistMatch }) {
  const navigate = useNavigate()

  return (
    <button
      type="button"
      className="group flex w-full flex-col items-start border border-border bg-bg-2/88 p-4 text-left shadow-[0_12px_28px_rgba(0,0,0,0.18)] transition-colors hover:border-accent/35"
      onClick={() => navigate(musicArtistPath(artist.name))}
    >
      <div className="relative h-24 w-24 overflow-hidden rounded-full border border-white/10 bg-bg-3 shadow-[0_14px_28px_rgba(0,0,0,0.24)]">
        {artist.image ? (
          <img src={artist.image} alt={artist.name} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-3xl text-text-2">♪</div>
        )}
      </div>
      <p className="mt-4 line-clamp-2 text-[15px] font-semibold leading-[1.3] text-text">{artist.name}</p>
      <p className="mt-1 text-[11px] text-text-2">Artist</p>
      <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] text-text-2">
        {artist.source ? <span className="rounded-full border border-border px-2 py-0.5">{sourceBadgeLabel(artist.source)}</span> : null}
        {artist.popularity ? <span className="rounded-full border border-border px-2 py-0.5">{formatMusicCompactCount(artist.popularity)} listeners</span> : null}
      </div>
    </button>
  )
}

const BTN = 'rounded-full border border-border bg-bg-3/70 px-2.5 py-1 text-[11px] font-medium text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text'

function formatViewCount(n?: number) {
  if (!n) return null
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M views`
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K views`
  return `${n} views`
}

function AlbumCard({
  album,
  ratingBusy = false,
  onRate,
}: {
  album: MusicAlbumGroup
  ratingBusy?: boolean
  onRate: (album: MusicAlbumGroup, value: number) => void
}) {
  const navigate = useNavigate()
  const bandcampAlbumUrl = (album.bandcamp_url || '').trim()
  const bandcampPrimary = Boolean(album.primary_target_kind === 'bandcamp' && bandcampAlbumUrl)
  const canOpenPlaylist = Boolean(album.primary_playlist_id)
  const canOpenVideo = Boolean(album.primary_video_id)

  function handlePlay(e: React.MouseEvent) {
    e.stopPropagation()
    if (bandcampPrimary && bandcampAlbumUrl) {
      window.open(bandcampAlbumUrl, '_blank', 'noopener,noreferrer')
    } else {
      navigate(musicAlbumPath(album))
    }
  }

  const typeLabel = bandcampPrimary
    ? 'Bandcamp release'
    : album.primary_target_kind === 'video'
      ? 'Full album video'
      : album.primary_target_kind === 'playlist'
        ? 'YT stream'
        : 'Album'

  const sourceLabel = album.source_count && album.source_count > 1
    ? `${album.source_count} sources`
    : (album.sources?.join(' · ') || album.source || null)
  const viewCountLabel = formatViewCount(album.primary_video_view_count)
  const runtimeSec = effectiveAlbumRuntimeSeconds(album)

  return (
    <article
      className="group flex w-full cursor-pointer flex-col overflow-visible border border-border bg-bg-2/88 text-left transition-colors hover:border-accent/35"
      onClick={() => navigate(musicAlbumPath(album))}
    >
      <div className="relative aspect-square overflow-hidden bg-bg-3">
        {album.cover_art ? (
          <img src={album.cover_art} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">♫</div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/72 via-black/12 to-transparent" />
        <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
          {typeLabel}
        </span>
        {/* Play button overlay on hover */}
        <button
          type="button"
          title="Play"
          className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full border-0 bg-black/70 text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100 hover:bg-black/90"
          onClick={handlePlay}
        >
          <span className="ml-0.5 text-[11px]">▶</span>
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <p className="line-clamp-2 text-[13px] font-semibold leading-[1.3] text-text">{album.title}</p>
        {album.version_label ? (
          <p className="text-[11px] text-text-2">{album.version_label}</p>
        ) : null}
        <p className="text-[11px] text-text-2">{album.artist || 'Unknown artist'}</p>
        <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] text-text-2">
          {album.year ? <span className="rounded-full border border-border px-1.5 py-0.5">{album.year}</span> : null}
          {album.track_count ? <span className="rounded-full border border-border px-1.5 py-0.5">{album.track_count} tr</span> : null}
          {runtimeSec != null ? <span className="rounded-full border border-border px-1.5 py-0.5">{formatMusicDuration(runtimeSec)}</span> : null}
          {sourceLabel ? <span className="rounded-full border border-border px-1.5 py-0.5">{sourceLabel}</span> : null}
          {viewCountLabel ? <span className="rounded-full border border-border px-1.5 py-0.5">{viewCountLabel}</span> : null}
        </div>
      </div>

      <div
        className="flex items-center justify-between gap-2 border-t border-border/70 px-2.5 py-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap gap-1.5">
          {/* Only show secondary stream/video buttons when they're not the primary play target */}
          {canOpenPlaylist && bandcampPrimary ? (
            <button type="button" className={BTN} onClick={() => navigate(musicAlbumPath(album))}>
              YT stream
            </button>
          ) : null}
          {canOpenVideo && bandcampPrimary ? (
            <button type="button" className={BTN} onClick={() => navigate(musicAlbumPath(album))}>
              Video
            </button>
          ) : null}
          {bandcampAlbumUrl && !bandcampPrimary ? (
            <a href={bandcampAlbumUrl} target="_blank" rel="noopener noreferrer" className={BTN} onClick={(e) => e.stopPropagation()}>
              Bandcamp
            </a>
          ) : null}
        </div>
        <AlbumStarRating
          rating={album.rating ?? null}
          loading={ratingBusy}
          onChange={(value) => onRate(album, value)}
          size="sm"
          className={`z-20 flex-shrink-0 ${ratingBusy ? 'opacity-60' : ''}`}
        />
      </div>
    </article>
  )
}

export default function MusicArtist() {
  const navigate = useNavigate()
  const { artistName = '' } = useParams()
  const [data, setData] = useState<MusicArtistDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [followedArtist, setFollowedArtist] = useState<FollowedArtist | null>(null)
  const [followBusy, setFollowBusy] = useState(false)
  const [artistRadioBusy, setArtistRadioBusy] = useState(false)
  const [followCheckBusy, setFollowCheckBusy] = useState(false)
  const [albumRatingBusy, setAlbumRatingBusy] = useState<Record<string, boolean>>({})
  const [albumSort, setAlbumSort] = useState<'year-asc' | 'year-desc' | 'title' | 'rating'>('year-desc')
  const [autoFollowToast, setAutoFollowToast] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const name = artistName.trim()
    if (!name) {
      setData(null)
      setError('Artist name is missing.')
      setLoading(false)
      return
    }

    setLoading(true)
    setError('')

    api.musicArtistDetail(name)
      .then((next) => {
        if (cancelled) return
        setData(next)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setData(null)
        setError(err instanceof Error ? err.message : 'Failed to load artist page')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [artistName])

  const artist = data?.artist
  const latestReleaseTitle = followedArtist?.last_release_title || ''
  const avatarAlbumCover = useMemo(
    () => pickArtistAvatarAlbumCover(data?.albums ?? []),
    [data?.albums],
  )

  useEffect(() => {
    if (!artist?.name) {
      setFollowedArtist(null)
      return
    }

    let cancelled = false
    api.musicArtistFollowState(artist.name)
      .then((result) => {
        if (!cancelled) setFollowedArtist(result.artist)
      })
      .catch(() => {
        if (!cancelled) setFollowedArtist(null)
      })

    return () => {
      cancelled = true
    }
  }, [artist?.name])

  async function handleStartRadio() {
    if (!artist || artistRadioBusy) return
    setArtistRadioBusy(true)
    try {
      await startRadioFromSeed({ artist: artist.name })
    } finally {
      setArtistRadioBusy(false)
    }
  }

  async function refreshFollowState(targetName: string) {
    const result = await api.musicArtistFollowState(targetName)
    setFollowedArtist(result.artist)
  }

  async function handleFollowToggle() {
    if (!artist || followBusy) return
    setFollowBusy(true)
    try {
      if (followedArtist) {
        await api.unfollowMusicArtist(artist.name)
        setFollowedArtist(null)
      } else {
        const result = await api.followMusicArtist(artist.name, {
          name: artist.name,
          image: artist.image,
          source: artist.source,
          spotify_artist_id: artist.spotify_artist_id,
          deezer_artist_id: artist.deezer_artist_id,
          itunes_artist_id: artist.itunes_artist_id,
        })
        setFollowedArtist(result.artist)
      }
    } finally {
      setFollowBusy(false)
    }
  }

  async function handleCheckReleases() {
    if (!artist?.name || !followedArtist || followCheckBusy) return
    setFollowCheckBusy(true)
    try {
      await api.checkFollowedMusicArtists()
      await refreshFollowState(artist.name)
    } finally {
      setFollowCheckBusy(false)
    }
  }

  async function handleAlbumRating(album: MusicAlbumGroup, value: number) {
    if (albumRatingBusy[album.album_key]) return

    setAlbumRatingBusy((current) => ({ ...current, [album.album_key]: true }))
    try {
      if (album.rating === value) {
        await api.removeAlbumRating(album.album_key)
      } else {
        await api.setAlbumRating(album.album_key, {
          rating: value,
          album_title: album.title,
          album_artist: album.artist,
          cover_art: album.cover_art,
          source: album.source,
          playlist_id: album.primary_playlist_id,
          playlist_title: album.primary_playlist_title,
        })
      }

      const newRating = album.rating === value ? null : value
      setData((current) => {
        if (!current) return current
        return {
          ...current,
          albums: current.albums.map((item) => (
            item.album_key === album.album_key
              ? { ...item, rating: newRating }
              : item
          )),
        }
      })

      // Auto-follow: if rated >= threshold and not already following, follow the artist
      if (newRating != null && newRating >= MUSIC_AUTO_FOLLOW_MIN_RATING && !followedArtist && artist?.name) {
        try {
          const result = await api.followMusicArtist(artist.name, {
            name: artist.name,
            image: artist.image,
            source: artist.source,
            spotify_artist_id: artist.spotify_artist_id,
            deezer_artist_id: artist.deezer_artist_id,
            itunes_artist_id: artist.itunes_artist_id,
          })
          setFollowedArtist(result.artist)
          setAutoFollowToast(`Auto-followed ${artist.name}`)
          setTimeout(() => setAutoFollowToast(null), 3000)
        } catch {
          // Auto-follow is best-effort — ignore errors
        }
      }
    } catch (err) {
      console.error('Album rating error:', err)
    } finally {
      setAlbumRatingBusy((current) => {
        const next = { ...current }
        delete next[album.album_key]
        return next
      })
    }
  }

  return (
    <div className="page-container">
      {autoFollowToast && (
        <div className="fixed bottom-6 left-1/2 z-[999] -translate-x-1/2 rounded-full border border-emerald-400/30 bg-bg-2/92 px-4 py-2 text-[13px] font-medium text-emerald-300 shadow-lg backdrop-blur-sm">
          {autoFollowToast}
        </div>
      )}
      {loading && !data ? <div className="spinner">Loading artist…</div> : null}
      {error ? <div className="error-box">{error}</div> : null}

      {!loading && !artist ? (
        <EmptyState
          title="Artist not available"
          description="Try searching again from the music page."
          className="mt-6 min-h-[30vh]"
        />
      ) : null}

      {artist ? (
        <>
          <section className="relative -mx-3 overflow-hidden border-x-0 border-y border-border sm:-mx-4 lg:-mx-5 bg-[linear-gradient(180deg,rgba(44,120,79,0.96),rgba(15,21,34,0.98)_58%,rgba(9,12,20,1))] shadow-[0_22px_56px_rgba(0,0,0,0.26)]">
            <button
              type="button"
              className="absolute left-3 top-3 z-20 border-0 bg-transparent p-1.5 text-white/75 shadow-[0_1px_12px_rgba(0,0,0,0.35)] transition-colors hover:text-white"
              onClick={() => navigate(-1)}
              aria-label="Go back"
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15,18 9,12 15,6" />
              </svg>
            </button>
            <div className="absolute inset-x-0 top-0 h-40 bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.22),transparent_45%)]" />
            <div className="relative flex flex-col gap-5 p-5 pt-12 md:flex-row md:items-end md:gap-6 md:p-7 md:pt-14">
              <div className="relative h-36 w-36 flex-shrink-0 overflow-hidden rounded-full border border-white/10 bg-black/20 shadow-[0_24px_48px_rgba(0,0,0,0.3)] md:h-44 md:w-44">
                {artist.image ? (
                  <img src={artist.image} alt={artist.name} className="h-full w-full object-cover" loading="lazy" />
                ) : avatarAlbumCover ? (
                  <img src={avatarAlbumCover} alt="" className="h-full w-full object-cover" loading="lazy" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-5xl text-white/70">♪</div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-white/72">Artist</p>
                <h1 className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-white sm:text-5xl">{artist.name}</h1>
                <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-white/72">
                  {artist.source ? <span className="rounded-full border border-white/15 bg-black/18 px-2.5 py-1">{sourceBadgeLabel(artist.source)}</span> : null}
                  {artist.album_count ? <span className="rounded-full border border-white/15 bg-black/18 px-2.5 py-1">{artist.album_count} releases</span> : null}
                  {artist.popularity ? <span className="rounded-full border border-white/15 bg-black/18 px-2.5 py-1">{formatMusicCompactCount(artist.popularity)} listeners</span> : null}
                  {artist.match_confidence != null ? <span className="rounded-full border border-white/15 bg-black/18 px-2.5 py-1">{Math.round(artist.match_confidence * 100)}% match</span> : null}
                </div>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button
                    type="button"
                    className="flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-[12px] font-semibold text-on-accent transition-colors hover:bg-accent-hover hover:text-on-accent hover:brightness-100 disabled:opacity-50"
                    onClick={() => { void handleStartRadio() }}
                    disabled={artistRadioBusy}
                    title={`Start an endless radio from ${artist.name}`}
                  >
                    <svg viewBox="0 0 24 24" className="h-[15px] w-[15px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M7.76 16.24a6 6 0 0 1 0-8.48M16.24 7.76a6 6 0 0 1 0 8.48M4.93 19.07a10 10 0 0 1 0-14.14M19.07 4.93a10 10 0 0 1 0 14.14" />
                      <circle cx="12" cy="12" r="2" />
                    </svg>
                    {artistRadioBusy ? 'Starting' : 'Start radio'}
                  </button>
                  <button
                    type="button"
                    className={`rounded-full px-4 py-2 text-[12px] font-semibold transition-colors ${
                      followedArtist
                        ? 'border border-white/18 bg-black/24 text-white/92 hover:border-white/32 hover:text-white'
                        : 'border border-accent bg-transparent text-accent hover:bg-accent hover:text-on-accent'
                    }`}
                    onClick={() => {
                      void handleFollowToggle()
                    }}
                    disabled={followBusy}
                  >
                    {followBusy ? 'Saving…' : followedArtist ? 'Following' : 'Follow artist'}
                  </button>
                  <button
                    type="button"
                    className="rounded-full border border-white/15 bg-black/18 px-4 py-2 text-[12px] font-semibold text-white/90 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white"
                    onClick={() => navigate(`/music?q=${encodeURIComponent(artist.name)}`)}
                  >
                    Open Music Search
                  </button>
                  {followedArtist ? (
                    <button
                      type="button"
                      className="rounded-full border border-white/15 bg-black/18 px-4 py-2 text-[12px] font-semibold text-white/90 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white"
                      onClick={() => {
                        void handleCheckReleases()
                      }}
                      disabled={followCheckBusy}
                    >
                      {followCheckBusy ? 'Checking…' : 'Check releases'}
                    </button>
                  ) : null}
                  <a
                    href={bandcampSearchUrl(artist.name)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={ARTIST_MERCH_ICON_BTN}
                    title="Search on Bandcamp"
                    aria-label="Search on Bandcamp"
                  >
                    <BandcampIcon />
                  </a>
                  <a
                    href={artistMerchSearchUrl(artist.name)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={ARTIST_MERCH_ICON_BTN}
                    title="Artist merch"
                    aria-label="Artist merch or store"
                  >
                    <ArtistMerchCartIcon />
                  </a>
                </div>
                {followedArtist ? (
                  <div className="mt-5 rounded-sheet border border-white/12 bg-black/20 px-4 py-3 text-[12px] text-white/78 shadow-[0_14px_34px_rgba(0,0,0,0.18)]">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/48">Release radar</p>
                    <p className="mt-1 text-[14px] font-semibold text-white">
                      {latestReleaseTitle || 'Waiting for the first tracked release'}
                    </p>
                    <p className="mt-1 text-[11px] text-white/62">
                      {followedArtist.last_release_date ? `${followedArtist.last_release_date}` : 'No release date yet'}
                      {followedArtist.last_release_source ? ` · via ${sourceBadgeLabel(followedArtist.last_release_source)}` : ''}
                      {followedArtist.last_checked_at ? ` · checked ${formatCheckedAt(followedArtist.last_checked_at)}` : ''}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          <section className="mt-8">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-text">Discography</h2>
              <select
                value={albumSort}
                onChange={(e) => setAlbumSort(e.target.value as typeof albumSort)}
                className="text-[12px] bg-bg-2 border border-border rounded px-2 py-1"
              >
                <option value="year-desc">Year ↓</option>
                <option value="year-asc">Year ↑</option>
                <option value="title">Title A–Z</option>
                <option value="rating">Rating</option>
              </select>
            </div>
            {data.albums.length > 0 ? (
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
                {[...data.albums]
                  .sort((a, b) => {
                    if (albumSort === 'year-asc') return parseInt(a.year || '0') - parseInt(b.year || '0')
                    if (albumSort === 'year-desc') return parseInt(b.year || '0') - parseInt(a.year || '0')
                    if (albumSort === 'title') return (a.title || '').localeCompare(b.title || '')
                    if (albumSort === 'rating') return (b.rating ?? -1) - (a.rating ?? -1)
                    return 0
                  })
                  .map((album) => (
                  <AlbumCard
                    key={album.album_key}
                    album={album}
                    ratingBusy={Boolean(albumRatingBusy[album.album_key])}
                    onRate={handleAlbumRating}
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                title="No releases found yet"
                description="The artist match exists, but no album shelf could be assembled from the current metadata sources."
                className="mt-2 min-h-[18vh]"
              />
            )}
          </section>

          <section className="mt-9">
            <div className="mb-4">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-text">Fans Also Like</h2>
              <p className="mt-1 text-[12px] text-text-2">Related artists resolved from the same music metadata graph.</p>
            </div>
            {data.related_artists.length > 0 ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
                {data.related_artists.map((related) => (
                  <ArtistCard key={related.name} artist={related} />
                ))}
              </div>
            ) : (
              <EmptyState
                title="No related artists yet"
                description="This artist matched, but the upstream metadata did not return usable related-artist recommendations."
                className="mt-2 min-h-[18vh]"
              />
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}
