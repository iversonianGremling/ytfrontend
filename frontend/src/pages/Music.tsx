import { useEffect, useState, useRef, useCallback, useId, useMemo } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { autoFollowArtistAfterAlbumRating, MUSIC_AUTO_FOLLOW_MIN_RATING } from '../lib/musicFollow'
import { musicAlbumLookupPath, musicAlbumPath, musicArtistPath } from '../lib/musicNavigation'
import RatingControl from '../components/RatingControl'
import VideoOrganizerButton from '../components/VideoOrganizerButton'
import { useQueueStore } from '../stores/queue'
import { usePlayerStore } from '../stores/player'
import { useMusicPanel } from '../stores/musicPanel'
import type {
  InvidiousVideo,
  MusicAlbumGroup,
  MusicArtistMatch,
  MusicSearchResult,
  MusicLibraryItem,
  MusicPlaylistResult,
  MusicTrackMatch,
  MusicTagGroup,
  MusicTagNode,
  MusicTagsResponse,
  MusicTopAlbumStat,
  MusicTopArtistStat,
  QueueItem,
  QueueSource,
  VideoRating,
  FollowedArtist,
  ArtistReleaseEvent,
} from '../types'
import { EmptyState } from '../components/PageChrome'
import MusicTagOrganizerModal from '../components/MusicTagOrganizerModal'

function MusicBadge({ result }: { result: MusicSearchResult }) {
  const searchMatch = result.search_match
  if (searchMatch && searchMatch.score >= 0.68) {
    const label = searchMatch.track
      ? `${searchMatch.track}${searchMatch.artist ? ' — ' + searchMatch.artist : ''}`
      : searchMatch.artist || 'Best match'
    const suffix = searchMatch.score >= 0.92 ? ' (exact)' : searchMatch.score >= 0.8 ? ' (strong)' : ' (match)'
    return (
      <div className="mt-1 inline-flex max-w-full items-center gap-1 rounded-full border border-accent/40 bg-accent/18 px-2 py-0.5 text-[11px] text-accent">
        <span className="flex-shrink-0">♫</span>
        <span className="truncate">{label}{suffix}</span>
      </div>
    )
  }

  const m = result.music
  if (!m || !m.is_music) return null
  const label = m.track ? `${m.track}${m.artist ? ' — ' + m.artist : ''}` : m.album ?? 'Music'
  const suffix = m.confidence < 0.5 ? ' (possible)' : m.confidence < 0.7 ? ' (likely)' : ''
  const cls = m.confidence >= 0.9
    ? 'bg-accent/20 text-accent border-accent/40'
    : m.confidence >= 0.5
    ? 'bg-bg-3 text-text-2 border-border'
    : 'bg-transparent text-text-2 border-border border-dashed'
  return (
    <div className={`mt-1 inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border ${cls} max-w-full`}>
      <span className="flex-shrink-0">♪</span>
      <span className="truncate">{label}{suffix}</span>
    </div>
  )
}

function fmtCompactCount(value?: number) {
  if (value == null || !Number.isFinite(value)) return ''
  return new Intl.NumberFormat().format(value)
}

function fmtUpdated(value?: number) {
  if (!value || !Number.isFinite(value)) return ''
  return new Date(value * 1000).toLocaleDateString()
}

function fmtReleaseDate(value?: string) {
  if (!value) return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^\d{4}$/.test(trimmed)) return trimmed
  if (/^\d{4}-\d{2}$/.test(trimmed)) {
    const [year, month] = trimmed.split('-').map(Number)
    return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 1)))
  }
  // Full date or ISO datetime — extract YYYY-MM-DD and format
  const dateMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (dateMatch) {
    const [, y, m, d] = dateMatch.map(Number)
    return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y, m - 1, d)))
  }
  return trimmed
}

function releaseYear(value?: string) {
  if (!value) return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  const yearMatch = trimmed.match(/^(\d{4})/)
  return yearMatch ? yearMatch[1] : ''
}

type AlbumOrder = 'match' | 'chronological' | 'latest' | 'popularity' | 'library'

const ALBUM_ORDER_OPTIONS: { id: AlbumOrder; label: string }[] = [
  { id: 'match', label: 'Best match' },
  { id: 'chronological', label: 'Chronological' },
  { id: 'latest', label: 'Latest' },
  { id: 'popularity', label: 'Popularity' },
  { id: 'library', label: 'Library fit' },
]

function mergeAlbumGroups(current: MusicAlbumGroup[], incoming: MusicAlbumGroup[]) {
  const merged = new Map<string, MusicAlbumGroup>()
  for (const item of current) merged.set(item.album_key, item)
  for (const item of incoming) {
    const existing = merged.get(item.album_key)
    if (!existing) {
      merged.set(item.album_key, item)
      continue
    }
    const variants = new Map<string, MusicPlaylistResult>()
    for (const variant of existing.variants) variants.set(variant.playlistId, variant)
    for (const variant of item.variants) variants.set(variant.playlistId, variant)
    merged.set(item.album_key, {
      ...existing,
      ...item,
      variants: [...variants.values()],
      rating: item.rating ?? existing.rating ?? null,
      youtube_popularity: Math.max(existing.youtube_popularity ?? 0, item.youtube_popularity ?? 0),
      default_score: Math.max(existing.default_score ?? 0, item.default_score ?? 0),
      popularity_score: Math.max(existing.popularity_score ?? 0, item.popularity_score ?? 0),
      library_score: Math.max(existing.library_score ?? 0, item.library_score ?? 0),
      bandcamp_url: item.bandcamp_url || existing.bandcamp_url,
      bandcamp_embed_url: item.bandcamp_embed_url || existing.bandcamp_embed_url,
      primary_target_kind: item.primary_target_kind ?? existing.primary_target_kind,
      primary_playlist_id: item.primary_playlist_id ?? existing.primary_playlist_id,
      primary_playlist_title: item.primary_playlist_title ?? existing.primary_playlist_title,
      primary_video_id: item.primary_video_id ?? existing.primary_video_id,
      primary_video_title: item.primary_video_title ?? existing.primary_video_title,
      primary_video_author: item.primary_video_author ?? existing.primary_video_author,
      primary_video_thumbnail: item.primary_video_thumbnail ?? existing.primary_video_thumbnail,
      primary_video_duration: item.primary_video_duration ?? existing.primary_video_duration,
      primary_video_view_count: item.primary_video_view_count ?? existing.primary_video_view_count,
      primary_video_published: item.primary_video_published ?? existing.primary_video_published,
      primary_video_is_full_album: item.primary_video_is_full_album ?? existing.primary_video_is_full_album,
    })
  }
  return [...merged.values()]
}

function orderAlbumGroups(items: MusicAlbumGroup[], order: AlbumOrder) {
  return [...items].sort((left, right) => {
    if (order === 'chronological') return (left.chronological_key ?? 999999) - (right.chronological_key ?? 999999)
    if (order === 'latest') return (right.chronological_key ?? 0) - (left.chronological_key ?? 0)
    if (order === 'popularity') return (right.popularity_score ?? 0) - (left.popularity_score ?? 0)
    if (order === 'library') return (right.library_score ?? 0) - (left.library_score ?? 0)
    return (right.default_score ?? 0) - (left.default_score ?? 0)
  })
}

function variantPillLabel(playlist: MusicPlaylistResult, index: number) {
  return playlist.album?.version_label || (index === 0 ? 'Primary' : `Version ${index + 1}`)
}

const musicRailClass = 'flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 pr-2 [scrollbar-color:rgba(148,163,184,0.7)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/25 [&::-webkit-scrollbar-thumb:hover]:bg-white/40'

function scrollSearchRail(node: HTMLDivElement | null, direction: 'left' | 'right') {
  if (!node) return
  const amount = Math.max(node.clientWidth * 0.82, 260)
  node.scrollBy({
    left: direction === 'left' ? -amount : amount,
    behavior: 'smooth',
  })
}

function SearchRailControls({
  label,
  onPrev,
  onNext,
}: {
  label: string
  onPrev: () => void
  onNext: () => void
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-text-2">Scroll</span>
      <button
        type="button"
        className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-bg-2/80 text-sm text-text-2 transition-colors hover:border-accent/35 hover:text-text"
        onClick={onPrev}
        aria-label={`Scroll ${label} left`}
      >
        ←
      </button>
      <button
        type="button"
        className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-bg-2/80 text-sm text-text-2 transition-colors hover:border-accent/35 hover:text-text"
        onClick={onNext}
        aria-label={`Scroll ${label} right`}
      >
        →
      </button>
    </div>
  )
}

function MusicArtistHero({ artist }: { artist: MusicArtistMatch }) {
  const navigate = useNavigate()
  const sourceLabel = artist.source ? artist.source[0].toUpperCase() + artist.source.slice(1) : 'Music API'

  return (
    <section className="mb-6 overflow-hidden border border-border bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.14),transparent_42%),linear-gradient(140deg,rgba(43,116,78,0.92),rgba(11,16,28,0.98)_62%)]">
      <div className="flex flex-col gap-4 p-4 md:flex-row md:items-center md:gap-6 md:p-5">
        <div className="relative h-28 w-28 flex-shrink-0 overflow-hidden border border-white/10 bg-bg-3 md:h-36 md:w-36">
          {artist.image ? (
            <img src={artist.image} alt={artist.name} className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">♪</div>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.22em] text-text-2">Artist match</p>
          <h2 className="mt-1 text-2xl font-semibold text-text">{artist.name}</h2>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-text-2">
            <span className="rounded-full border border-border px-2.5 py-1">{sourceLabel}</span>
            {artist.album_count ? <span className="rounded-full border border-border px-2.5 py-1">{artist.album_count} albums</span> : null}
            {artist.match_confidence != null ? (
              <span className="rounded-full border border-border px-2.5 py-1">
                {Math.round(artist.match_confidence * 100)}% artist match
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="btn-primary mt-4 rounded-full px-4 py-2 text-[12px] font-semibold transition-transform duration-200 hover:scale-[1.02]"
            onClick={() => navigate(musicArtistPath(artist.name))}
          >
            View Artist Page
          </button>
        </div>
      </div>
    </section>
  )
}

function sourceBadgeLabel(value?: string) {
  if (!value) return ''
  return value[0].toUpperCase() + value.slice(1)
}

function trackMatchServices(match: MusicTrackMatch) {
  const raw = match.sources?.length ? match.sources : match.source ? [match.source] : []
  const labels = [...new Set(raw.map((s) => sourceBadgeLabel(s)).filter(Boolean))]
  return labels
}

function FollowedArtistCard({ artist }: { artist: FollowedArtist }) {
  const navigate = useNavigate()

  return (
    <button
      type="button"
      className="group flex w-full flex-col items-start overflow-hidden border border-border bg-bg-2/88 p-4 text-left shadow-[0_10px_28px_rgba(0,0,0,0.16)] transition-colors hover:border-accent/35"
      onClick={() => navigate(musicArtistPath(artist.artist_name))}
    >
      <div className="relative h-20 w-20 overflow-hidden rounded-full border border-white/10 bg-bg-3 shadow-[0_14px_28px_rgba(0,0,0,0.22)]">
        {artist.image ? (
          <img src={artist.image} alt={artist.artist_name} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-3xl text-text-2">♪</div>
        )}
      </div>
      <p className="mt-4 line-clamp-2 text-[15px] font-semibold leading-[1.3] text-text">{artist.artist_name}</p>
      <p className="mt-1 line-clamp-2 min-h-[2.7em] text-[11px] leading-[1.35] text-text-2">
        {artist.last_release_title || 'Following for release alerts'}
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] text-text-2">
        {artist.last_release_source ? <span className="rounded-full border border-border px-2 py-0.5">{sourceBadgeLabel(artist.last_release_source)}</span> : null}
      </div>
    </button>
  )
}

function ReleaseRadarCard({ release }: { release: ArtistReleaseEvent }) {
  const navigate = useNavigate()
  const albumUrl = musicAlbumLookupPath(release.title, release.artist_name)

  return (
    <article className="group overflow-hidden border border-border bg-bg-2/88 shadow-[0_10px_28px_rgba(0,0,0,0.16)] transition-colors hover:border-accent/35">
      <button
        type="button"
        className="flex w-full items-start gap-3 p-4 text-left"
        onClick={() => {
          if (albumUrl) navigate(albumUrl)
          else navigate(musicArtistPath(release.artist_name))
        }}
      >
        <div className="relative h-20 w-20 flex-shrink-0 overflow-hidden rounded-[18px] bg-bg-3">
          {release.cover_art ? (
            <img src={release.cover_art} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-3xl text-text-2">♫</div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent">New release</p>
          <p className="mt-1 line-clamp-2 text-[15px] font-semibold leading-[1.3] text-text">{release.title}</p>
          <p className="mt-1 truncate text-[11px] text-text-2">{release.artist_name}</p>
          <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] text-text-2">
            {release.release_date ? <span className="rounded-full border border-border px-2 py-0.5">{fmtReleaseDate(release.release_date)}</span> : null}
            {release.source ? <span className="rounded-full border border-border px-2 py-0.5">{sourceBadgeLabel(release.source)}</span> : null}
          </div>
        </div>
      </button>
    </article>
  )
}

function MusicTrackCard({ match }: { match: MusicTrackMatch }) {
  const navigate = useNavigate()
  const playerVideoId = usePlayerStore((s) => s.videoId)
  const playerActive = usePlayerStore((s) => s.active)
  const setMusicNowPlayingOpen = usePlayerStore((s) => s.setMusicNowPlayingOpen)
  const addToQueue = useQueueStore((state) => state.addToQueue)
  const playNext = useQueueStore((state) => state.playNext)
  const canPlay = Boolean(match.matched_video_id)
  const artistPath = match.artist ? musicArtistPath(match.artist) : ''
  const albumPath = match.album ? musicAlbumLookupPath(match.album, match.artist) : ''
  const queueItem: QueueItem | null = canPlay
    ? {
        videoId: match.matched_video_id!,
        title: match.matched_video_title || match.track,
        thumbnail: match.matched_video_thumbnail || match.cover_art,
        duration: match.matched_video_duration,
        author: match.matched_video_author || match.artist,
      }
    : null

  const [rating, setRating] = useState<VideoRating | null>(match.rating ?? null)
  const [ratingLoading, setRatingLoading] = useState(false)

  useEffect(() => {
    setRating(match.rating ?? null)
  }, [match.matched_video_id, match.rating])

  async function handleTrackRate(nextRating: number) {
    if (!match.matched_video_id || ratingLoading) return
    setRatingLoading(true)
    try {
      const resolved = rating === nextRating ? null : (nextRating as VideoRating)
      if (resolved == null) {
        await api.removeRating(match.matched_video_id)
      } else {
        await api.setRating(match.matched_video_id, resolved)
      }
      setRating(resolved)
    } catch (error) {
      console.error('Failed to update track search rating:', error)
    } finally {
      setRatingLoading(false)
    }
  }

  const durationSeconds = match.matched_video_duration ?? match.duration
  const durationLabel = durationSeconds ? formatDuration(durationSeconds) : ''
  const yearLabel = releaseYear(match.release_date) || (match.release_date ? fmtReleaseDate(match.release_date) : '')
  const serviceLabels = trackMatchServices(match)
  const albumLine = match.album || match.matched_video_title || ''
  const catalogGenres = match.catalog_genres ?? []
  const libGenre = (match.library_genre || '').trim()
  const showLibGenre =
    Boolean(libGenre) && !catalogGenres.some((g) => g.toLowerCase() === libGenre.toLowerCase())
  const tagItems = match.tags ?? []
  const playlistItems = match.playlists ?? []
  const hasCatalogRow = catalogGenres.length > 0 || showLibGenre || tagItems.length > 0 || playlistItems.length > 0
  const hasStatsRow =
    match.match_score != null ||
    match.matched_video_view_count != null ||
    (match.source_count != null && match.source_count > 1) ||
    canPlay

  function openThisTrackVideo() {
    if (!match.matched_video_id) return
    if (playerActive && playerVideoId === match.matched_video_id) {
      setMusicNowPlayingOpen(true)
      return
    }
    navigate(`/watch?v=${match.matched_video_id}`)
  }

  return (
    <article
      className="group flex items-center gap-2.5 border border-border bg-bg-2/88 px-2.5 py-2 shadow-[0_4px_14px_rgba(0,0,0,0.1)] transition-colors hover:border-accent/28 sm:gap-3 sm:px-3 sm:py-2.5"
      aria-label={`${match.track}${match.artist ? ` by ${match.artist}` : ''}`}
    >
      {/* Play / search button */}
      {queueItem ? (
        <button
          type="button"
          title="Play"
          className={musicRowIconBtn}
          onClick={() => navigate(`/watch?v=${match.matched_video_id}`)}
        >
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-[16px] w-[16px] sm:h-[18px] sm:w-[18px]" aria-hidden="true">
            <path d="M5.5 4.5l10 5.5-10 5.5V4.5z" />
          </svg>
        </button>
      ) : (
        <button
          type="button"
          title="Search for this track"
          className={musicRowIconBtn}
          onClick={() => navigate(`/music?q=${encodeURIComponent(`${match.track} ${match.artist || ''}`.trim())}`)}
        >
          <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden="true" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="8.5" cy="8.5" r="5" />
            <path d="M13 13l3.5 3.5" />
          </svg>
        </button>
      )}

      {/* Thumbnail */}
      <button
        type="button"
        disabled={!canPlay}
        className={`relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px] bg-bg-3 sm:h-11 sm:w-11 ${canPlay ? 'cursor-pointer' : 'cursor-default opacity-80'}`}
        onClick={() => { if (match.matched_video_id) navigate(`/watch?v=${match.matched_video_id}`) }}
        aria-label={canPlay ? `Open video for ${match.track}` : 'No playable match'}
      >
        {match.cover_art ? (
          <img src={match.cover_art} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]" loading="lazy"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />
        ) : null}
        <div className="absolute inset-0 flex items-center justify-center text-xl text-text-2" aria-hidden="true">♪</div>
      </button>

      {/* Info */}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <p className="min-w-0 truncate text-[13px] font-semibold leading-tight text-text">{match.track}</p>
          {durationLabel ? <span className="shrink-0 tabular-nums text-[11px] text-text-2/70">{durationLabel}</span> : null}
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-text-2">
          {artistPath ? (
            <Link to={artistPath} className={`${musicSubtleLinkClass} !min-h-0 py-0`} onClick={(e) => e.stopPropagation()}>
              {match.artist || match.matched_video_author || 'Unknown artist'}
            </Link>
          ) : (
            <span>{match.artist || match.matched_video_author || 'Unknown artist'}</span>
          )}
          {yearLabel ? <span className="text-text-2/60">{yearLabel}</span> : null}
          {albumLine ? (
            albumPath ? (
              <Link to={albumPath} className={`${musicSubtleLinkClass} !min-h-0 py-0`} onClick={(e) => e.stopPropagation()}>
                {albumLine}
              </Link>
            ) : (
              <span className="text-text-2/60">{albumLine}</span>
            )
          ) : null}
          {match.match_score != null ? (
            <span className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">{Math.round(match.match_score * 100)}% match</span>
          ) : null}
          {match.matched_video_view_count != null ? (
            <span className="text-text-2/60">{fmtCompactCount(match.matched_video_view_count)} views</span>
          ) : null}
          {match.source_count != null && match.source_count > 1 ? (
            <span className="text-text-2/60">{match.source_count} catalogs</span>
          ) : null}
          {catalogGenres.map((g) => (
            <span key={g} className="rounded-full border border-border px-2 py-0.5 text-[10px] text-text">{g}</span>
          ))}
          {showLibGenre ? (
            <span className="rounded-full border border-accent/25 bg-accent/8 px-2 py-0.5 text-[10px] text-accent" title="From your music library">
              {libGenre}
            </span>
          ) : null}
          {tagItems.map((t) => (
            <span key={t.id} className="rounded-full border border-border/90 px-2 py-0.5 text-[10px]">{t.name}</span>
          ))}
          {playlistItems.map((pl) => (
            <Link
              key={pl.id}
              to={`/playlist/${pl.id}`}
              className="max-w-[200px] truncate text-[10px] text-accent underline decoration-accent/35 underline-offset-2 hover:decoration-accent sm:max-w-[260px]"
              onClick={(e) => e.stopPropagation()}
            >
              {pl.title}
            </Link>
          ))}
          {canPlay ? (
            <RatingControl
              rating={rating}
              loading={ratingLoading}
              onChange={handleTrackRate}
              title={rating != null ? `Rated ${rating}/10` : 'Rate this match'}
              size="sm"
              variant="icon"
              className="shrink-0"
            />
          ) : null}
        </div>
      </div>

      {/* Overflow menu */}
      {queueItem ? (
        <MusicRowOverflowMenu title="Queue and library">
          {(close) => (
            <>
              <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { addToQueue(queueItem); close() }}>
                <QueueIcon /><span>Add to queue</span>
              </button>
              <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { playNext(queueItem); close() }}>
                <NextIcon /><span>Play next</span>
              </button>
              <div className="border-t border-border/60 px-2 py-2">
                <VideoOrganizerButton
                  video={{
                    video_id: match.matched_video_id!,
                    title: match.matched_video_title || match.track,
                    thumbnail: match.matched_video_thumbnail || match.cover_art,
                    duration: match.matched_video_duration,
                    author: match.matched_video_author || match.artist,
                    author_id: undefined,
                  }}
                  buttonClassName="w-full justify-start rounded-[12px] border-transparent bg-transparent px-2 py-2 hover:bg-bg-3/80"
                  onPanelOpen={close}
                />
              </div>
            </>
          )}
        </MusicRowOverflowMenu>
      ) : null}
    </article>
  )
}

function MusicAlbumCard({
  group,
  ratingBusy = false,
  onRate,
}: {
  group: MusicAlbumGroup
  ratingBusy?: boolean
  onRate: (group: MusicAlbumGroup, value: number) => void
}) {
  const navigate = useNavigate()
  const primary = group.variants.find((item) => item.playlistId === group.primary_playlist_id) || group.variants[0]
  const cover = group.cover_art || primary?.album?.cover_art || primary?.playlistThumbnail || group.primary_video_thumbnail
  const coverLabel = group.cover_art_origin === 'metadata' ? 'Metadata cover' : 'YT thumbnail'
  const targetKind = group.primary_target_kind || 'playlist'
  const bandcampAlbumUrl = (group.bandcamp_url || '').trim()
  const targetPill = targetKind === 'bandcamp'
    ? 'Bandcamp release'
    : targetKind === 'video'
    ? 'Full album video'
    : targetKind === 'metadata'
    ? 'Metadata match'
    : 'YT playlist'
  const targetMeta = targetKind === 'video'
    ? [
        group.primary_video_duration ? formatDuration(group.primary_video_duration) : '',
        group.primary_video_view_count != null ? `${fmtCompactCount(group.primary_video_view_count)} views` : '',
      ].filter(Boolean).join(' · ')
    : targetKind === 'bandcamp'
    ? ''
    : targetKind === 'metadata'
    ? 'Metadata release page with external sources and any matched fallback streams.'
    : ''

  function openGroup() {
    navigate(musicAlbumPath(group))
  }

  return (
    <article
      className="group relative flex min-w-[220px] max-w-[220px] snap-start flex-col overflow-visible border border-border bg-[linear-gradient(180deg,rgba(255,255,255,0.03),rgba(255,255,255,0.01))] shadow-[0_10px_26px_rgba(0,0,0,0.22)] transition-colors hover:border-accent/35 sm:min-w-[240px] sm:max-w-[240px]"
    >
      <button
        type="button"
        className="cursor-pointer bg-transparent p-0 text-left"
        onClick={openGroup}
      >
        <div className="relative aspect-square overflow-hidden bg-bg-3">
          {cover ? (
            <img
              src={cover}
              alt=""
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              loading="lazy"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">♫</div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
          <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
            {coverLabel}
          </span>
          <span className="absolute right-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white">
            {targetPill}
          </span>
          {group.track_count != null && (
            <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {group.track_count} tracks
          </span>
          )}
        </div>
      </button>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div>
          <h3 className="text-[13px] font-semibold leading-[1.35] text-text line-clamp-2">
            <Link to={musicAlbumPath(group)} className={musicInlineLinkClass}>
              {group.title}
            </Link>
          </h3>
          <p className="mt-1 truncate text-[11px] text-text-2">
            {group.artist ? (
              <Link to={musicArtistPath(group.artist)} className={musicSubtleLinkClass}>
                {group.artist}
              </Link>
            ) : (
              'Unknown artist'
            )}
          </p>
        </div>
        <div className="flex flex-1 flex-col gap-2 p-3">
          <div className="flex flex-wrap gap-1 text-[10px] text-text-2">
            {group.year && <span className="rounded-full border border-border px-2 py-0.5">{group.year}</span>}
            {(group.library_score ?? 0) > 0 && <span className="rounded-full border border-border px-2 py-0.5">Library {Math.round(group.library_score ?? 0)}</span>}
            {(group.variants?.length ?? 0) > 1 && <span className="rounded-full border border-border px-2 py-0.5">{group.variants.length} versions</span>}
            {group.rating != null && <span className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-accent">Rated {group.rating}/10</span>}
          </div>
          {targetMeta ? <p className="text-[10px] leading-[1.35] text-text-2">{targetMeta}</p> : null}
          {group.cover_art_note && (
            <p className="text-[10px] leading-[1.35] text-text-2 line-clamp-2">{group.cover_art_note}</p>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border/70 px-3 py-3">
        <RatingControl
          rating={group.rating ?? null}
          loading={ratingBusy}
          onChange={(value) => onRate(group, value)}
          title={group.rating != null ? `Album rated ${group.rating}/10` : 'Rate this album'}
          size="sm"
          direction="up"
          variant="icon"
          className="z-30 flex-shrink-0"
        />
        <div className="flex flex-wrap justify-end gap-1.5">
          {bandcampAlbumUrl ? (
            <a
              href={bandcampAlbumUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`rounded-full border px-2 py-0.5 text-[10px] ${
                targetKind === 'bandcamp'
                  ? 'border-accent/35 bg-accent/12 text-accent'
                  : 'border-border text-text-2 hover:text-text hover:border-accent/30'
              }`}
              onClick={(event) => event.stopPropagation()}
            >
              Bandcamp
            </a>
          ) : null}
          {group.variants.length > 0 ? (
            <>
          {group.variants.slice(0, 3).map((variant, index) => (
            <button
              key={variant.playlistId}
              type="button"
              className={`max-w-full truncate rounded-full border px-2 py-0.5 text-[10px] ${variant.playlistId === group.primary_playlist_id ? 'border-accent/35 bg-accent/12 text-accent' : 'border-border text-text-2 hover:text-text hover:border-accent/30'}`}
              title={variant.title}
              onClick={() => navigate(`/playlist/${variant.playlistId}`)}
            >
              {variantPillLabel(variant, index)}
            </button>
          ))}
          {group.variants.length > 3 && (
            <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-text-2">
              +{group.variants.length - 3} more
            </span>
          )}
            </>
          ) : null}
        </div>
      </div>
    </article>
  )
}

function MusicPlaylistCard({ playlist }: { playlist: MusicPlaylistResult }) {
  const navigate = useNavigate()
  const album = playlist.album
  const cover = album?.cover_art || playlist.playlistThumbnail
  const title = album?.title || playlist.title
  const artist = album?.artist || playlist.author || 'Unknown artist'
  const albumPath = album ? musicAlbumPath(album) : ''
  const artistPath = album?.artist ? musicArtistPath(album.artist) : ''
  const coverLabel = album?.cover_art_origin === 'metadata' ? 'Metadata cover' : 'YT thumbnail'
  const releaseLabel = fmtReleaseDate(album?.release_date || album?.year)
  const bandcampPrimary = Boolean(album?.primary_target_kind === 'bandcamp' && album?.bandcamp_url)

  return (
    <article
      className="group min-w-[240px] max-w-[240px] snap-start overflow-hidden rounded-[18px] border border-border bg-bg-2 shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition-colors hover:border-accent/30 hover:bg-bg-3/60 cursor-pointer sm:min-w-[272px] sm:max-w-[272px]"
      onClick={() => navigate(album ? musicAlbumPath(album) : `/playlist/${playlist.playlistId}`)}
    >
      <div className="relative aspect-square overflow-hidden bg-bg-3">
        {cover ? (
          <img
            src={cover}
            alt=""
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">♫</div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent" />
        <span className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-medium ${
          album ? (bandcampPrimary ? 'bg-[#1db954] text-black' : 'bg-accent text-white') : 'bg-zinc-900/80 text-zinc-100'
        }`}>
          {album ? (bandcampPrimary ? 'Bandcamp release' : 'Album') : 'Playlist'}
        </span>
        {album?.cover_art && (
          <span className="absolute left-2 bottom-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {coverLabel}
          </span>
        )}
        {playlist.videoCount != null && (
          <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {playlist.videoCount} tracks
          </span>
        )}
      </div>
      <div className="p-3">
        <h3 className="text-[13px] font-semibold leading-[1.35] text-text max-h-[2.7em] overflow-hidden">
          {albumPath ? (
            <Link to={albumPath} className={musicInlineLinkClass} onClick={(event) => event.stopPropagation()}>
              {title}
            </Link>
          ) : (
            title
          )}
        </h3>
        <p className="mt-1 truncate text-[11px] text-text-2">
          {artistPath ? (
            <Link to={artistPath} className={musicSubtleLinkClass} onClick={(event) => event.stopPropagation()}>
              {artist}
            </Link>
          ) : (
            artist
          )}
        </p>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-text-2">
          {releaseLabel && <span>Released {releaseLabel}</span>}
          {!album && playlist.updated && <span>Updated {fmtUpdated(playlist.updated)}</span>}
          {playlist.viewCount != null && <span>{fmtCompactCount(playlist.viewCount)} views</span>}
          {album?.source && <span>{bandcampPrimary ? 'Bandcamp first' : album.matched ? `via ${album.source}` : 'YouTube match'}</span>}
          {album?.version_label && <span>{album.version_label}</span>}
        </div>
        {playlist.description && (
          <p className="mt-2 text-[11px] leading-[1.4] text-text-2 max-h-[3.6em] overflow-hidden">
            {playlist.description}
          </p>
        )}
        {album?.rating != null && (
          <p className="mt-2 text-[11px] text-accent">Rated {album.rating}/10</p>
        )}
      </div>
    </article>
  )
}

type LibraryMode = 'seed' | 'recommended'

type SourceFilter = {
  id: string
  label: string
}

type PlaylistFilter = {
  id: number
  label: string
}

type TagSortOrder = 'alpha' | 'songs' | 'subtags'

type TagBrowseRow = {
  key: string
  label: string
  emptyLabel: string
  parentId: number | null
  selectedTagId: number | null
  tags: MusicTagNode[]
}

type TagCreateTarget = {
  groupId: number
  parentId: number | null
  rowKey: string
}

const TAG_SORT_OPTIONS: { id: TagSortOrder; label: string }[] = [
  { id: 'alpha', label: 'A-Z' },
  { id: 'songs', label: 'Most songs' },
  { id: 'subtags', label: 'Most tags' },
]

function findTagNode(tags: MusicTagNode[], targetId: number): MusicTagNode | null {
  for (const tag of tags) {
    if (tag.id === targetId) return tag
    const child = findTagNode(tag.children, targetId)
    if (child) return child
  }
  return null
}

function findTagTrail(
  tags: MusicTagNode[],
  targetId: number,
  trail: MusicTagNode[] = [],
): MusicTagNode[] | null {
  for (const tag of tags) {
    const nextTrail = [...trail, tag]
    if (tag.id === targetId) return nextTrail
    const childTrail = findTagTrail(tag.children, targetId, nextTrail)
    if (childTrail) return childTrail
  }
  return null
}

function buildTagRows(tags: MusicTagNode[], trail: MusicTagNode[]): TagBrowseRow[] {
  const rows: TagBrowseRow[] = [
    {
      key: 'root',
      label: 'Tags',
      emptyLabel: 'No tags in this metatag yet.',
      parentId: null,
      selectedTagId: trail[0]?.id ?? null,
      tags,
    },
  ]
  for (let index = 0; index < trail.length; index += 1) {
    const tag = trail[index]
    rows.push({
      key: `children-${tag.id}`,
      label: `Inside ${tag.name}`,
      emptyLabel: `Nothing inside ${tag.name} yet.`,
      parentId: tag.id,
      selectedTagId: trail[index + 1]?.id ?? null,
      tags: tag.children,
    })
  }
  return rows
}

function rootTagsForGroup(tags: MusicTagNode[], groupId: number) {
  return tags.filter((tag) => tag.group_id === groupId)
}

function flattenTagTree(tags: MusicTagNode[]) {
  const flattened: MusicTagNode[] = []
  function walk(nodes: MusicTagNode[]) {
    for (const node of nodes) {
      flattened.push(node)
      if (node.children.length > 0) walk(node.children)
    }
  }
  walk(tags)
  return flattened
}

function preferredTagGroup(groups: MusicTagGroup[]) {
  if (groups.length === 0) return null
  const norm = (group: MusicTagGroup) => group.name.trim().toLowerCase()
  return groups.find((group) => norm(group) === 'genres' || norm(group) === 'genre')
    ?? groups.find((group) => norm(group).includes('genres'))
    ?? groups.find((group) => norm(group) === 'new tags')
    ?? groups.find((group) => norm(group).includes('new tags'))
    ?? groups[0]
}

function orderTagNodes(tags: MusicTagNode[], order: TagSortOrder) {
  return [...tags].sort((left, right) => {
    if (order === 'songs') return right.item_count - left.item_count || left.name.localeCompare(right.name)
    if (order === 'subtags') return right.children.length - left.children.length || left.name.localeCompare(right.name)
    return left.name.localeCompare(right.name)
  })
}

function orderTagGroups(groups: MusicTagGroup[], order: TagSortOrder) {
  return [...groups].sort((left, right) => {
    if (order === 'songs') return right.tag_count - left.tag_count || left.name.localeCompare(right.name)
    if (order === 'subtags') return right.tag_count - left.tag_count || left.root_count - right.root_count || left.name.localeCompare(right.name)
    return left.name.localeCompare(right.name)
  })
}

function InlineCreateChip({
  value,
  placeholder,
  busy,
  submitLabel,
  onChange,
  onSubmit,
  onCancel,
}: {
  value: string
  placeholder: string
  busy: boolean
  submitLabel: string
  onChange: (value: string) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  return (
    <form
      className="flex min-w-[220px] flex-none items-center gap-1.5 rounded-[16px] border border-accent/35 bg-bg-3/70 p-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <input
        autoFocus
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-[12px] border border-border bg-bg px-2.5 py-1.5 text-[11px] text-text outline-none transition-colors placeholder:text-text-2 focus:border-accent/40"
      />
      <button
        type="submit"
        className="rounded-full border border-transparent bg-accent px-2.5 py-1 text-[10px] font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
        disabled={busy}
      >
        {busy ? 'Saving…' : submitLabel}
      </button>
      <button
        type="button"
        className="rounded-full border border-border px-2.5 py-1 text-[10px] text-text-2 hover:border-accent/35 hover:text-text"
        disabled={busy}
        onClick={onCancel}
      >
        Cancel
      </button>
    </form>
  )
}

function formatDuration(s?: number) {
  if (!s) return ''
  const m = Math.floor(s / 60)
  const sec = s % 60
  return `${m}:${String(sec).padStart(2, '0')}`
}

function invidiousBestThumbnail(video: InvidiousVideo): string {
  const list = video.videoThumbnails
  return list?.find((t) => t.quality === 'high')?.url
    || list?.find((t) => t.quality === 'medium')?.url
    || list?.[0]?.url || ''
}

function publishedYearSeconds(published?: number): string {
  if (published == null || !Number.isFinite(published)) return ''
  try {
    return String(new Date(published * 1000).getUTCFullYear())
  } catch {
    return ''
  }
}

const musicRowIconBtn =
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-bg-3/70 text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text sm:h-10 sm:w-10'

const musicInlineLinkClass = 'inline-flex min-h-[32px] items-center py-1 font-medium leading-[1.35] text-accent underline decoration-accent/45 underline-offset-2 transition-colors hover:decoration-accent hover:text-accent'
const musicSubtleLinkClass = 'inline-flex min-h-[32px] items-center py-1 leading-[1.35] text-accent underline decoration-accent/35 underline-offset-2 transition-colors hover:decoration-accent hover:text-accent'

const libraryActionButtonClass = 'inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full border border-border bg-bg-3/70 px-3 py-1.5 text-[11px] font-medium text-text-2 transition-colors duration-200 hover:border-accent/35 hover:text-text disabled:cursor-not-allowed disabled:opacity-60'

function QueueIcon({ large }: { large?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={large ? 'h-8 w-8 shrink-0 sm:h-9 sm:w-9' : 'h-[20px] w-[20px] shrink-0'}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 4h7" />
      <path d="M2.5 8h7" />
      <path d="M2.5 12h7" />
      <path d="M12.5 5.5v5" />
      <path d="m10.5 8 2-2.5 2 2.5" />
    </svg>
  )
}

function NextIcon({ large }: { large?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={large ? 'h-8 w-8 shrink-0 sm:h-9 sm:w-9' : 'h-[20px] w-[20px] shrink-0'}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m3.5 4 5 4-5 4z" fill="currentColor" stroke="none" />
      <path d="m8.5 4 5 4-5 4z" fill="currentColor" stroke="none" />
      <path d="M13.5 4v8" />
    </svg>
  )
}

function ThumbUpIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 10v12" />
      <path d="M15.5 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.41-.59l5.72-5.71a1 1 0 0 1 1.7.71v3.17a2 2 0 0 1-.09.6Z" />
    </svg>
  )
}

function ThumbDownIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 14V2" />
      <path d="M8.5 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.41.59l-5.72 5.71a1 1 0 0 1-1.7-.71v-3.17a2 2 0 0 1 .09-.6Z" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.75 4.25h10.5" />
      <path d="M6.25 1.75h3.5" />
      <path d="M5 4.25v8.5" />
      <path d="M8 4.25v8.5" />
      <path d="M11 4.25v8.5" />
      <path d="M3.75 4.25 4.5 13a1 1 0 0 0 1 .92h5a1 1 0 0 0 1-.92l.75-8.75" />
    </svg>
  )
}

function MoreVerticalIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="6" r="1.85" />
      <circle cx="12" cy="12" r="1.85" />
      <circle cx="12" cy="18" r="1.85" />
    </svg>
  )
}

const musicOverflowMenuItemClass =
  'flex w-full items-center gap-3 rounded-[6px] px-3 py-2.5 text-left text-[13px] leading-snug text-text transition-colors hover:bg-white/8 active:bg-white/[0.12] disabled:cursor-not-allowed disabled:opacity-50'

const musicOverflowMenuIconItemClass =
  'flex w-full items-center justify-center px-2 py-3 text-text transition-colors hover:bg-white/8 active:bg-white/[0.12]'

function MusicRowOverflowMenu({
  title = 'More actions',
  align = 'right',
  children,
}: {
  title?: string
  align?: 'left' | 'right'
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handlePointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const close = () => setOpen(false)

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        className="flex h-10 w-10 shrink-0 items-center justify-center border-0 bg-transparent text-text-2 transition-colors hover:text-text"
        aria-expanded={open}
        aria-haspopup="menu"
        title={title}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreVerticalIcon />
      </button>
      {open ? (
        <div
          role="menu"
          className={`absolute top-full z-[60] mt-1.5 min-w-[240px] max-w-[min(290px,calc(100vw-2rem))] overflow-hidden rounded-[8px] border border-white/[0.06] bg-[rgba(20,24,34,0.99)] py-1.5 shadow-[0_12px_44px_rgba(0,0,0,0.7)] backdrop-blur-xl ${align === 'left' ? 'left-0' : 'right-0'}`}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  )
}

function MusicLibraryWhyModal({
  open,
  onClose,
  item,
}: {
  open: boolean
  onClose: () => void
  item: MusicLibraryItem
}) {
  useEffect(() => {
    if (!open) return
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  const recommended = isRecommended(item)
  const source = sourceLabel(item)
  const playlist = playlistLabel(item)
  const title = libraryItemTitle(item)

  const reasons: { key: string; title: string; body: ReactNode }[] = []

  if (recommended) {
    reasons.push({
      key: 'rec',
      title: 'Recommended for you',
      body: (
        <p className="text-[13px] leading-relaxed text-text-2">
          This title was stored as a <span className="font-medium text-text">related suggestion</span> next to other songs in your music library, similar to how YouTube surfaces “Up next” picks.
        </p>
      ),
    })
    if (item.source_video_id) {
      reasons.push({
        key: 'seed',
        title: 'Anchor track',
        body: (
          <div className="space-y-2">
            <p className="text-[13px] leading-relaxed text-text-2">
              It is linked from{' '}
              <span className="font-medium text-text">{source}</span>
              {item.source_artist ? (
                <>
                  {' '}
                  <span className="text-text-2/80">· {item.source_artist}</span>
                </>
              ) : null}
              .
            </p>
            <Link
              to={`/watch?v=${item.source_video_id}`}
              className="inline-flex text-[12px] font-medium text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
              onClick={onClose}
            >
              Open source video
            </Link>
          </div>
        ),
      })
    }
  } else {
    reasons.push({
      key: 'lib',
      title: 'In your library',
      body: (
        <p className="text-[13px] leading-relaxed text-text-2">
          This is saved as a library track{item.source_playlist_title ? ` (from ${playlist})` : ''}. Recommendations that appear elsewhere can use it as context.
        </p>
      ),
    })
  }

  if (item.source_playlist_title) {
    reasons.push({
      key: 'pl',
      title: 'Playlist context',
      body: (
        <p className="text-[13px] leading-relaxed text-text-2">
          Discovered or grouped under <span className="font-medium text-text">{item.source_playlist_title}</span>.
        </p>
      ),
    })
  }

  if (item.genre?.trim()) {
    reasons.push({
      key: 'genre',
      title: 'Genre signal',
      body: <p className="text-[13px] leading-relaxed text-text-2">Tagged as <span className="font-medium text-text">{item.genre}</span> in your library metadata.</p>,
    })
  }

  if (item.relation_kind) {
    reasons.push({
      key: 'rel',
      title: 'Relation',
      body: (
        <p className="text-[13px] leading-relaxed text-text-2">
          Stored relation: <span className="font-mono text-[12px] text-text">{item.relation_kind}</span>
        </p>
      ),
    })
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[400] flex items-end justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:items-center sm:p-6"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="music-why-title"
        className="max-h-[min(88vh,640px)] w-full max-w-[440px] overflow-y-auto rounded-t-[20px] border border-border bg-[linear-gradient(165deg,rgba(18,22,34,0.98),rgba(8,10,18,0.99))] shadow-[0_24px_80px_rgba(0,0,0,0.55)] sm:rounded-[20px]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sticky top-0 z-[1] flex items-start justify-between gap-3 border-b border-border/60 bg-[rgba(10,12,20,0.92)] px-4 py-3 backdrop-blur-md sm:px-5 sm:py-4">
          <div className="min-w-0">
            <p id="music-why-title" className="text-[11px] font-semibold uppercase tracking-[0.2em] text-text-2">
              Why this song?
            </p>
            <p className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug text-text">{title}</p>
          </div>
          <button
            type="button"
            className="shrink-0 rounded-full border border-border bg-bg-3/80 px-2.5 py-1 text-[11px] font-medium text-text-2 transition-colors hover:border-accent/35 hover:text-text"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="space-y-4 px-4 py-4 sm:px-5 sm:py-5">
          <div className="flex gap-3 rounded-[16px] border border-border/80 bg-bg-3/40 p-3">
            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-[12px] border border-border/60 bg-bg-3">
              {item.thumbnail ? (
                <img
                  src={item.thumbnail}
                  alt=""
                  className="h-full w-full object-cover"
                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
                />
              ) : null}
              <div className="absolute inset-0 flex items-center justify-center text-xl text-text-2" aria-hidden="true">♪</div>
            </div>
            <div className="min-w-0">
              <p className="text-[12px] leading-snug text-text-2">
                {recommended
                  ? 'Recommendations use your saved music graph (source songs, playlists, and tags) to decide what to surface next.'
                  : 'Library entries reflect imports, playlists, and manual saves — not an external ads model.'}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {reasons.map((entry, index) => (
              <div key={entry.key} className="rounded-[14px] border border-border/70 bg-bg-2/50 px-3 py-3 sm:px-4">
                <div className="flex gap-2">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[11px] font-bold text-accent">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold text-text">{entry.title}</p>
                    <div className="mt-1.5">{entry.body}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {recommended ? (
            <p className="rounded-[12px] border border-border/50 bg-bg-3/35 px-3 py-2.5 text-[11px] leading-relaxed text-text-2">
              <span className="font-semibold text-text">Tip:</span> Use the thumbs beside this row to tell the system whether this pick was helpful. That mirrors YouTube’s “Not interested” / “More like this” style feedback for recommendations.
            </p>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function isRecommended(item: MusicLibraryItem) {
  return item.relation_kind === 'recommended' || (!!item.source_video_id && item.video_id !== item.source_video_id)
}

function sourceLabel(item: MusicLibraryItem) {
  return item.source_track || item.source_title || item.source_video_id || 'source song'
}

function playlistLabel(item: MusicLibraryItem) {
  return item.source_playlist_title || 'unknown playlist'
}

function cleanYouTubeAuthor(author: string | null | undefined): string {
  if (!author) return ''
  return author
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/\s*[-–]\s*Official(\s+Channel)?$/i, '')
    .replace(/\s*Official(\s+Music)?\s*(Channel|Artist)?$/i, '')
    .replace(/\s*\(Official\)$/i, '')
    .trim()
}

function libraryItemTitle(item: MusicLibraryItem) {
  if (item.track) return item.track
  const title = (item.title || '').trim()
  if (!title) return item.source_playlist_title || item.video_id
  if (title !== item.video_id) return title
  return item.source_playlist_title || title
}

function toMusicQueueItem(item: MusicLibraryItem): QueueItem {
  return {
    videoId: item.video_id,
    title: libraryItemTitle(item),
    thumbnail: item.thumbnail,
    duration: item.duration,
    author: item.artist || item.author,
  }
}

function uniqueMusicItems(items: MusicLibraryItem[]) {
  const deduped: MusicLibraryItem[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.video_id)) continue
    seen.add(item.video_id)
    deduped.push(item)
  }
  return deduped
}

function shuffleQueueItems(items: QueueItem[]) {
  const next = [...items]
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[next[index], next[swapIndex]] = [next[swapIndex], next[index]]
  }
  return next
}

function tagPathLabel(tag: MusicTagNode, trail: MusicTagNode[]) {
  const names = trail.map((entry) => entry.name).filter(Boolean)
  return names.length > 0 ? names.join(' / ') : tag.name
}

function contentLabel(count: number, mode: LibraryMode) {
  return mode === 'recommended'
    ? `${count} recommendation${count === 1 ? '' : 's'}`
    : `${count} song${count === 1 ? '' : 's'}`
}

function buildTagQueueSource(
  tag: MusicTagNode,
  trail: MusicTagNode[],
  mode: LibraryMode,
  totalItems: number,
  playlist: PlaylistFilter | null,
  source: SourceFilter | null,
  genre: string | null,
): QueueSource {
  const filters: string[] = []
  if (mode === 'recommended') filters.push('For you')
  if (playlist) filters.push(playlist.label)
  if (source) filters.push(`From ${source.label}`)
  if (genre) filters.push(genre)
  return {
    kind: 'playlist',
    playlistId: [
      'music-tag',
      `tag-${tag.id}`,
      mode,
      playlist ? `playlist-${playlist.id}` : '',
      source ? `source-${source.id}` : '',
      genre ? `genre-${genre}` : '',
    ].filter(Boolean).join(':'),
    title: filters.length > 0 ? `${tagPathLabel(tag, trail)} · ${filters.join(' · ')}` : tagPathLabel(tag, trail),
    author: tag.group_name,
    totalItems,
  }
}

function kindForMode(mode: LibraryMode): 'recommended' | undefined {
  // Feed → Songs should reflect the full contents of the selected tag.
  // "For you" tab is the narrower, recommended-only view.
  return mode === 'recommended' ? 'recommended' : undefined
}

function ratingChip(item: MusicLibraryItem) {
  if (item.video_rating != null) {
    return {
      label: `Rated ${item.video_rating}/10`,
      className: item.video_rating >= 8
        ? 'bg-green-500/15 text-green-300 border-green-500/30'
        : item.video_rating >= 6
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : 'bg-red-500/15 text-red-300 border-red-500/30',
    }
  }
  if (item.album_rating != null) {
    return {
      label: `Album ${item.album_rating}/10`,
      className: item.album_rating >= 8
        ? 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30'
        : item.album_rating >= 6
        ? 'bg-violet-500/15 text-violet-300 border-violet-500/30'
        : 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    }
  }
  if (item.channel_rating != null) {
    return {
      label: `Channel ${item.channel_rating}/10`,
      className: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    }
  }
  return null
}

function MusicFeedbackButtons({
  videoId,
  category,
  authorId,
}: {
  videoId: string
  category: string
  authorId?: string
}) {
  const [feedback, setFeedback] = useState<number | null>(null)
  const [feedbackCategory, setFeedbackCategory] = useState(category)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.getFeedFeedback(videoId, category).then((response) => {
      if (cancelled) return
      setFeedback(response.feedback)
      setFeedbackCategory(response.category ?? category)
    }).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [videoId, category])

  async function handleFeedback(value: 1 | -1) {
    if (loading) return
    setLoading(true)
    const prevFeedback = feedback
    const prevFeedbackCategory = feedbackCategory
    try {
      if (feedback === value) {
        setFeedback(null)
        setFeedbackCategory(category)
        await api.removeFeedFeedback(videoId, feedbackCategory)
      } else {
        setFeedback(value)
        setFeedbackCategory(category)
        await api.setFeedFeedback(videoId, category, value, authorId)
      }
    } catch (error) {
      setFeedback(prevFeedback)
      setFeedbackCategory(prevFeedbackCategory)
      console.error('Music feedback error:', error)
    } finally {
      setLoading(false)
    }
  }

  const feedbackButtonClass = (value: 1 | -1) => {
    const active = feedback === value
    const oppositeActive = feedback != null && feedback !== value
    if (active) {
      return value === 1
        ? 'border-emerald-500/35 bg-emerald-500/14 text-emerald-200'
        : 'border-red-500/35 bg-red-500/14 text-red-200'
    }
    return `${oppositeActive ? 'opacity-45 ' : ''}border-border bg-bg-3/70 text-text-2 hover:border-accent/35 hover:text-text`
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleFeedback(1)}
        disabled={loading}
        title={feedback === 1 ? 'Remove positive feedback' : 'Good recommendation'}
        aria-label={feedback === 1 ? 'Remove positive feedback' : 'Mark as good recommendation'}
        className={`inline-flex h-[34px] w-[34px] items-center justify-center rounded-full border transition-colors duration-200 ${feedbackButtonClass(1)}`}
      >
        <ThumbUpIcon />
      </button>
      <button
        type="button"
        onClick={() => void handleFeedback(-1)}
        disabled={loading}
        title={feedback === -1 ? 'Remove negative feedback' : 'Bad recommendation'}
        aria-label={feedback === -1 ? 'Remove negative feedback' : 'Mark as bad recommendation'}
        className={`inline-flex h-[34px] w-[34px] items-center justify-center rounded-full border transition-colors duration-200 ${feedbackButtonClass(-1)}`}
      >
        <ThumbDownIcon />
      </button>
    </>
  )
}

function MusicVideoRatingButton({ videoId }: { videoId: string }) {
  const [rating, setRating] = useState<VideoRating | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.getRating(videoId).then((response) => {
      if (!cancelled) setRating(response.rating)
    }).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [videoId])

  async function handleRate(nextRating: number) {
    if (loading) return
    setLoading(true)
    try {
      const resolvedRating = rating === nextRating ? null : nextRating as VideoRating
      if (resolvedRating == null) {
        await api.removeRating(videoId)
      } else {
        await api.setRating(videoId, resolvedRating)
      }
      setRating(resolvedRating)
    } catch (error) {
      console.error('Failed to update music rating:', error)
    } finally {
      setLoading(false)
    }
  }

  return (
    <RatingControl
      rating={rating}
      loading={loading}
      onChange={handleRate}
      title={rating != null ? `Rated ${rating}/10` : 'Rate this video'}
      size="sm"
      direction="up"
    />
  )
}

function emptyLibraryMessage(
  mode: LibraryMode,
  source: SourceFilter | null,
  playlist: PlaylistFilter | null,
  tag: MusicTagNode | null,
) {
  if (source) return `No stored recommendations found for ${source.label}.`
  if (playlist) return `No songs found for ${playlist.label}.`
  if (tag) return mode === 'recommended' ? `No recommendations found for ${tag.name} yet.` : `No songs found for ${tag.name} yet.`
  if (mode === 'recommended') return 'No stored music recommendations yet.'
  return 'No songs in the music library yet.'
}

function MusicSearchResultRow({ video }: { video: MusicSearchResult }) {
  const navigate = useNavigate()
  const addToQueue = useQueueStore((state) => state.addToQueue)
  const playNext = useQueueStore((state) => state.playNext)
  const music = video.music
  const displayTitle = (music?.is_music && music.track) ? music.track : video.title
  const displayArtist = (music?.is_music && music.artist) ? music.artist : (video.author || '')
  const albumLine = (music?.is_music && music.album) ? music.album : ''
  const artistPath = displayArtist ? musicArtistPath(displayArtist) : ''
  const albumPath = albumLine && displayArtist ? musicAlbumLookupPath(albumLine, displayArtist) : ''
  const thumb = invidiousBestThumbnail(video)
  const durationLabel = video.lengthSeconds ? formatDuration(video.lengthSeconds) : ''
  const yearLabel = publishedYearSeconds(video.published)
  const queueItem: QueueItem = {
    videoId: video.videoId,
    title: video.title,
    thumbnail: thumb || undefined,
    duration: video.lengthSeconds,
    author: video.author,
  }

  return (
    <article
      className="group flex gap-2.5 border border-border bg-bg-2/88 p-2.5 shadow-[0_6px_20px_rgba(0,0,0,0.12)] transition-colors hover:border-accent/28 sm:gap-3 sm:p-3"
      aria-label={displayTitle}
    >
      <div className="flex shrink-0 flex-col justify-center gap-1.5">
        <button type="button" title="Play" className={musicRowIconBtn} onClick={() => navigate(`/watch?v=${video.videoId}`)}>
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-[16px] w-[16px] sm:h-[18px] sm:w-[18px]" aria-hidden="true">
            <path d="M5.5 4.5l10 5.5-10 5.5V4.5z" />
          </svg>
        </button>
        <MusicRowOverflowMenu title="Queue and library" align="left">
          {(close) => (
            <>
              <button
                type="button"
                role="menuitem"
                className={musicOverflowMenuItemClass}
                onClick={() => {
                  addToQueue(queueItem)
                  close()
                }}
              >
                <QueueIcon />
                <span>Add to queue</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={musicOverflowMenuItemClass}
                onClick={() => {
                  playNext(queueItem)
                  close()
                }}
              >
                <NextIcon />
                <span>Play next</span>
              </button>
              <div className="border-t border-border/60 px-2 py-2">
                <VideoOrganizerButton
                  video={{
                    video_id: video.videoId,
                    title: video.title,
                    thumbnail: thumb || undefined,
                    duration: video.lengthSeconds,
                    author: video.author,
                    author_id: video.authorId,
                  }}
                  buttonClassName="w-full justify-start rounded-[12px] border-transparent bg-transparent px-2 py-2 hover:bg-bg-3/80"
                  onPanelOpen={close}
                />
              </div>
            </>
          )}
        </MusicRowOverflowMenu>
      </div>

      <button
        type="button"
        className="relative h-[4.5rem] w-[4.5rem] shrink-0 cursor-pointer overflow-hidden rounded-[10px] border border-border/80 bg-bg-3 sm:h-[5.25rem] sm:w-[5.25rem]"
        onClick={() => navigate(`/watch?v=${video.videoId}`)}
        aria-label={`Open video: ${video.title}`}
      >
        {thumb ? (
          <img src={thumb} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-3xl text-text-2 sm:text-4xl">♪</div>
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2 border-b border-border/50 pb-1">
          <p className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight text-text sm:text-[14px]">{displayTitle}</p>
          {durationLabel ? (
            <span className="shrink-0 tabular-nums text-[11px] text-text-2 sm:text-[12px]">{durationLabel}</span>
          ) : null}
        </div>

        <div className="flex items-start justify-between gap-2 border-b border-border/50 py-1">
          <p className="min-w-0 flex-1 truncate text-[11px] leading-snug text-text-2 sm:text-[12px]">
            {artistPath && displayArtist ? (
              <Link to={artistPath} className={`${musicSubtleLinkClass} !min-h-0 py-0`} onClick={(e) => e.stopPropagation()}>
                {displayArtist}
              </Link>
            ) : (
              displayArtist || 'Unknown channel'
            )}
          </p>
          {yearLabel ? <span className="shrink-0 tabular-nums text-[11px] text-text-2 sm:text-[12px]">{yearLabel}</span> : null}
        </div>

        <div className="flex items-start justify-between gap-2 border-b border-border/50 py-1">
          <p className="min-w-0 flex-1 truncate text-[11px] leading-snug text-text-2 sm:text-[12px]">
            {albumLine ? (
              albumPath ? (
                <Link to={albumPath} className={`${musicSubtleLinkClass} !min-h-0 py-0`} onClick={(e) => e.stopPropagation()}>
                  {albumLine}
                </Link>
              ) : (
                albumLine
              )
            ) : (
              <span className="text-text-2/70">YouTube result</span>
            )}
          </p>
          <span className="shrink-0 text-[10px] uppercase tracking-wide text-text-2/80 sm:text-[11px]">YouTube</span>
        </div>

        <div className="flex flex-col gap-1 pt-1.5">
          <MusicBadge result={video} />
          {(video.viewCount != null || (music?.is_music && music.confidence != null)) ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-text-2 sm:text-[11px]">
              {video.viewCount != null ? (
                <span className="rounded-full border border-border px-2 py-0.5">{fmtCompactCount(video.viewCount)} views</span>
              ) : null}
              {music?.is_music && music.confidence != null ? (
                <span className="rounded-full border border-border px-2 py-0.5">
                  Music {Math.round(music.confidence * 100)}%
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </article>
  )
}

// ── Inline star-rating popover used in MusicLibraryCard ──────────────────────
const CARD_STAR_PATH = 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z'

function CardStarRow({ rating, busy, onChange }: { rating: number | null; busy?: boolean; onChange: (v: number | null) => void }) {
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
          <div key={star} className="relative h-6 w-6 cursor-pointer" onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setHovered((e.clientX - rect.left) < rect.width / 2 ? halfVal : fullVal)
          }}>
            <svg viewBox="0 0 24 24" className="pointer-events-none h-full w-full text-amber-400" aria-hidden="true">
              <defs><clipPath id={clipId}><rect x="0" y="0" width={fillPx} height="24" /></clipPath></defs>
              <path d={CARD_STAR_PATH} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" opacity="0.25" />
              {fillPx > 0 && <path d={CARD_STAR_PATH} fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" clipPath={`url(#${clipId})`} />}
            </svg>
            <button type="button" disabled={busy} className="absolute inset-y-0 left-0 w-1/2 opacity-0" onClick={() => onChange(halfVal)} tabIndex={-1} />
            <button type="button" disabled={busy} className="absolute inset-y-0 right-0 w-1/2 opacity-0" onClick={() => onChange(fullVal)} tabIndex={-1} />
          </div>
        )
      })}
      {rating != null && (
        <button type="button" disabled={busy} className="ml-1 text-[10px] text-text-2/50 hover:text-text-2" onClick={() => onChange(null)} title="Clear rating">✕</button>
      )}
    </div>
  )
}

function CardRatingButton({ videoId, initialRating, onRated }: { videoId: string; initialRating: number | null; onRated?: (r: number | null) => void }) {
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
    <div ref={ref} className="relative">
      <button
        type="button"
        title={rating != null ? `Rated ${rating}/10 — click to change` : 'Rate this track'}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }}
        className="flex items-center gap-1 rounded-full border border-border/70 bg-bg-3/50 px-2 py-0.5 text-[11px] font-medium transition-colors hover:border-accent/40 hover:bg-bg-3"
      >
        {rating != null ? (
          <>
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-3 w-3 text-amber-400" aria-hidden="true">
              <path d={CARD_STAR_PATH} />
            </svg>
            <span className="text-text tabular-nums">{(rating / 2).toFixed(1).replace('.0', '')}</span>
          </>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5 text-text-2/50" aria-hidden="true">
            <path d={CARD_STAR_PATH} strokeLinejoin="round" />
          </svg>
        )}
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-1.5 rounded-[12px] border border-border/80 bg-bg-2 px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.32)]">
          <CardStarRow rating={rating} busy={busy} onChange={(v) => void handleChange(v)} />
        </div>
      )}
    </div>
  )
}
// ─────────────────────────────────────────────────────────────────────────────

function MusicLibraryCard({
  item,
  index = 0,
  feedbackCategory,
  onFocusSource,
  onFocusPlaylist,
  onDeleted,
}: {
  item: MusicLibraryItem
  index?: number
  feedbackCategory: string
  onFocusSource: (item: MusicLibraryItem) => void
  onFocusPlaylist: (item: MusicLibraryItem) => void
  onDeleted: () => void
}) {
  const navigate = useNavigate()
  const addToQueue = useQueueStore((state) => state.addToQueue)
  const playNext = useQueueStore((state) => state.playNext)
  const playQueue = useQueueStore((state) => state.playQueue)
  const activatePlayer = usePlayerStore((state) => state.activatePlayer)
  const recommended = isRecommended(item)
  const source = sourceLabel(item)
  const playlist = playlistLabel(item)
  const creator = item.artist || cleanYouTubeAuthor(item.author) || 'Unknown artist'
  const title = libraryItemTitle(item)
  const queueItem = toMusicQueueItem(item)

  function handlePlay() {
    activatePlayer(item.video_id, {
      title,
      thumbnail: item.thumbnail,
      mediaKind: 'music',
      artist: item.artist || cleanYouTubeAuthor(item.author) || undefined,
      duration: item.duration,
      preferClientNowPlaying: true,
    })
    playQueue([queueItem], 0)
  }
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [whyOpen, setWhyOpen] = useState(false)
  const [currentRating, setCurrentRating] = useState<number | null>(item.video_rating ?? item.effective_rating ?? null)

  async function handleDelete() {
    if (deleteBusy) return
    const removeFromPlaylist = Boolean(item.source_playlist_id && (!item.source_video_id || item.video_id === item.source_video_id))
    const confirmed = window.confirm(
      removeFromPlaylist
        ? `Delete "${title}" from the music library and remove it from its source playlist?`
        : `Delete "${title}" from the music library?`
    )
    if (!confirmed) return
    setDeleteBusy(true)
    try {
      await api.deleteMusicLibraryItem(item.video_id, removeFromPlaylist ? item.source_playlist_id : undefined)
      onDeleted()
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to delete video')
    } finally {
      setDeleteBusy(false)
    }
  }

  const artistPath = item.artist ? musicArtistPath(item.artist) : ''
  const albumPath = item.album && item.artist ? musicAlbumLookupPath(item.album, item.artist) : ''

  return (
    <>
    <div
      className="group flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 transition-colors hover:bg-bg-3/40 sm:gap-3 sm:px-4 sm:py-2.5"
      aria-label={title}
      role="button"
      tabIndex={0}
      onClick={handlePlay}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handlePlay() } }}
    >
      {/* Thumbnail */}
      <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-[6px] bg-bg-3">
        {item.thumbnail ? (
          <img
            src={item.thumbnail}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
          />
        ) : null}
        <div className="absolute inset-0 flex items-center justify-center text-lg text-text-2/40" aria-hidden="true">♪</div>
      </div>

      {/* Title + Artist */}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium leading-snug text-text sm:text-[14px]">{title}</p>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
          {artistPath && item.artist ? (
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
          {recommended ? (
            <span className="shrink-0 text-[9px] font-bold uppercase tracking-widest text-red-400/70">Rec</span>
          ) : null}
        </div>
      </div>

      {/* Album — hidden on smaller screens */}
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

      {/* Rating — always visible on sm+ */}
      <div className="hidden sm:block" onClick={(e) => e.stopPropagation()}>
        <CardRatingButton videoId={item.video_id} initialRating={currentRating} onRated={setCurrentRating} />
      </div>

      {/* Duration */}
      <span className="w-10 shrink-0 text-right text-[12px] tabular-nums text-text-2/60">
        {item.duration ? formatDuration(item.duration) : ''}
      </span>

      {/* Three-dot overflow menu — Spotify-style consolidated actions */}
      <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
        <MusicRowOverflowMenu title="More actions">
          {(close) => (
            <>
              <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { addToQueue(queueItem); close() }}>
                <QueueIcon />
                <span>Add to queue</span>
              </button>
              <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { playNext(queueItem); close() }}>
                <NextIcon />
                <span>Play next</span>
              </button>

              {(artistPath || albumPath) && <div className="mx-2 my-1 border-t border-white/[0.08]" />}

              {artistPath ? (
                <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { navigate(artistPath); close() }}>
                  <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="10" cy="6.5" r="3" />
                    <path d="M3 17.5c0-3.314 3.134-6 7-6s7 2.686 7 6" />
                  </svg>
                  <span>Go to artist</span>
                </button>
              ) : null}

              {albumPath ? (
                <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { navigate(albumPath); close() }}>
                  <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                    <circle cx="10" cy="10" r="7.5" />
                    <circle cx="10" cy="10" r="2.5" />
                  </svg>
                  <span>Go to album</span>
                </button>
              ) : null}

              <div className="mx-2 my-1 border-t border-white/[0.08]" />

              <div className="px-1.5 py-0.5">
                <VideoOrganizerButton
                  video={{ video_id: item.video_id, title, thumbnail: item.thumbnail, duration: item.duration, author: item.author, author_id: item.author_id }}
                  buttonClassName="w-full justify-start rounded-[6px] border-transparent bg-transparent px-2.5 py-2.5 text-[13px] font-normal text-text hover:bg-white/8"
                  onPanelOpen={close}
                />
              </div>

              {(item.source_playlist_title || (recommended && item.source_video_id) || recommended) && (
                <div className="mx-2 my-1 border-t border-white/[0.08]" />
              )}

              {item.source_playlist_title ? (
                <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { onFocusPlaylist(item); close() }}>
                  <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                    <path d="M2.5 5h11M2.5 9h7M2.5 13h5M15 9v6M12 12h6" />
                  </svg>
                  <span className="max-w-[180px] truncate">{playlist}</span>
                </button>
              ) : null}

              {recommended && item.source_video_id ? (
                <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { onFocusSource(item); close() }}>
                  <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                    <circle cx="10" cy="10" r="7" />
                    <path d="M10 7v3l2 1.5" strokeLinejoin="round" />
                  </svg>
                  <span className="max-w-[170px] truncate">From: {source}</span>
                </button>
              ) : null}

              {recommended ? (
                <div className="px-3 pb-1.5 pt-1">
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-2/40">Feedback</p>
                  <MusicFeedbackButtons videoId={item.video_id} category={feedbackCategory} authorId={item.author_id} />
                </div>
              ) : null}

              <button type="button" role="menuitem" className={musicOverflowMenuItemClass} onClick={() => { setWhyOpen(true); close() }}>
                <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="10" cy="10" r="7.5" />
                  <path d="M7.5 8a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 3.5" />
                  <circle cx="10" cy="14.5" r=".8" fill="currentColor" stroke="none" />
                </svg>
                <span>Why is this here?</span>
              </button>

              <div className="mx-2 my-1 border-t border-white/[0.08]" />

              <button
                type="button"
                role="menuitem"
                className={`${musicOverflowMenuItemClass} text-red-300/80 hover:bg-red-500/10 hover:text-red-200`}
                onClick={() => { close(); void handleDelete() }}
                disabled={deleteBusy}
              >
                <TrashIcon />
                <span>{deleteBusy ? 'Deleting…' : 'Delete from library'}</span>
              </button>
            </>
          )}
        </MusicRowOverflowMenu>
      </div>
    </div>
    <MusicLibraryWhyModal open={whyOpen} onClose={() => setWhyOpen(false)} item={item} />
    </>
  )
}

function LibrarySection({
  genre,
  mode,
  playlist,
  source,
  tag,
  feedbackCategory,
  onFocusSource,
  onFocusPlaylist,
  onItemsChanged,
  onLibraryChanged,
}: {
  genre: string | null
  mode: LibraryMode
  playlist: PlaylistFilter | null
  source: SourceFilter | null
  tag: MusicTagNode | null
  feedbackCategory: string
  onFocusSource: (item: MusicLibraryItem) => void
  onFocusPlaylist: (item: MusicLibraryItem) => void
  onItemsChanged: (items: MusicLibraryItem[], total: number, loading: boolean) => void
  onLibraryChanged: () => void
}) {
  const [items, setItems] = useState<MusicLibraryItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const prevKey = useRef('')

  const load = useCallback(async (
    g: string | null,
    m: LibraryMode,
    pl: PlaylistFilter | null,
    s: SourceFilter | null,
    activeTag: MusicTagNode | null,
    p: number,
    replace = false,
  ) => {
    setLoading(true)
    try {
      const data = await api.musicLibrary({
        genre: g ?? undefined,
        playlist_id: pl?.id,
        tag_id: activeTag?.id,
        include_descendants: true,
        kind: kindForMode(m),
        source_video_id: s?.id,
        page: p,
      })
      setItems(prev => replace ? data.items : [...prev, ...data.items])
      setTotal(data.total)
    } catch {} finally {
      setLoading(false)
    }
  }, [])

  const requestKey = `${genre ?? ''}|${mode}|${playlist?.id ?? ''}|${source?.id ?? ''}|${tag?.id ?? ''}`

  useEffect(() => {
    onItemsChanged(items, total, loading)
  }, [items, loading, onItemsChanged, total])

  useEffect(() => {
    if (requestKey !== prevKey.current) {
      prevKey.current = requestKey
      setPage(1)
      load(genre, mode, playlist, source, tag, 1, true)
    }
  }, [genre, load, mode, playlist, requestKey, source, tag])

  if (items.length === 0 && !loading) {
    return <p className="mt-4 text-[12px] text-text-2">{emptyLibraryMessage(mode, source, playlist, tag)}</p>
  }

  return (
    <div className="mt-2">
      {/* Table header — visible on sm+ */}
      <div className="mb-0.5 hidden items-center gap-2 border-b border-border/40 px-2 pb-2 sm:flex sm:gap-3 sm:px-4">
        <div className="w-6 shrink-0 text-center text-[11px] font-medium text-text-2/35 sm:w-7">#</div>
        <div className="w-10 shrink-0" />
        <div className="min-w-0 flex-1 pl-1 text-[11px] font-medium uppercase tracking-wide text-text-2/35">Title</div>
        <div className="hidden w-[140px] shrink-0 pl-2 text-[11px] font-medium uppercase tracking-wide text-text-2/35 md:block lg:w-[180px]">Album</div>
        <div className="hidden sm:block">
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 text-text-2/35" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Rating" aria-hidden="true">
            <path d="M8 1.5l1.9 3.8 4.1.6-3 2.9.7 4.1L8 10.8l-3.7 1.9.7-4L2 5.9l4.1-.6z" strokeLinejoin="round" />
          </svg>
        </div>
        <div className="w-10 shrink-0 text-right">
          <svg viewBox="0 0 16 16" className="ml-auto h-3.5 w-3.5 text-text-2/35" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Duration" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 5v3l2.5 1.5" strokeLinecap="round" />
          </svg>
        </div>
        <div className="w-8 shrink-0" />
      </div>
      <div className="flex flex-col">
        {items.map((item, i) => (
          <MusicLibraryCard
            key={item.id}
            item={item}
            index={i}
            feedbackCategory={feedbackCategory}
            onFocusPlaylist={onFocusPlaylist}
            onFocusSource={onFocusSource}
            onDeleted={onLibraryChanged}
          />
        ))}
      </div>
      {items.length < total && (
        <div className="mt-5 text-center">
          <button
            className="text-[12px]"
            disabled={loading}
            onClick={() => {
              const nextPage = page + 1
              setPage(nextPage)
              load(genre, mode, playlist, source, tag, nextPage)
            }}
          >
            {loading ? 'Loading…' : `Load more (${total - items.length} remaining)`}
          </button>
        </div>
      )}
    </div>
  )
}

type FeedSubsection = 'artists' | 'albums' | 'songs'

function MusicFeedArtistCard({ artist }: { artist: MusicTopArtistStat }) {
  const navigate = useNavigate()
  const name = artist.artist
  const image = artist.thumbnail
  return (
    <button
      type="button"
      className="group flex flex-col items-center gap-3 rounded-[20px] border border-border bg-bg-3/28 p-4 text-center transition-colors hover:border-accent/35"
      onClick={() => navigate(musicArtistPath(name))}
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
        <p className="mt-0.5 truncate text-[11px] text-text-2">
          {artist.listens} plays · {artist.track_count} tracks
        </p>
      </div>
    </button>
  )
}

function MusicFeedAlbumCard({ album }: { album: MusicTopAlbumStat }) {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="group flex flex-col overflow-hidden rounded-[18px] border border-border bg-bg-3/28 text-left transition-colors hover:border-accent/35"
      onClick={() => navigate(musicAlbumLookupPath(album.title, album.artist))}
    >
      <div className="relative aspect-square overflow-hidden bg-bg-3">
        {album.thumbnail ? (
          <img src={album.thumbnail} alt={album.title} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-4xl text-text-2">♫</div>
        )}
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

function MusicFeedArtistsBrowse({ tagId, libraryMode: mode }: { tagId: number | null; libraryMode: LibraryMode }) {
  const [searchInput, setSearchInput] = useState('')
  const [debounced, setDebounced] = useState('')
  const [sort, setSort] = useState<'name' | 'tracks' | 'plays' | 'recent'>('tracks')
  const [artists, setArtists] = useState<MusicTopArtistStat[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(searchInput.trim()), 320)
    return () => window.clearTimeout(t)
  }, [searchInput])

  useEffect(() => {
    setLoading(true)
    api
      .musicLibraryArtists({
        q: debounced || undefined,
        tag_id: tagId ?? undefined,
        include_descendants: true,
        sort,
        limit: 400,
        ...(mode === 'recommended' ? { kind: 'recommended' as const } : {}),
      })
      .then((data) => setArtists(data.artists ?? []))
      .catch(() => setArtists([]))
      .finally(() => setLoading(false))
  }, [debounced, tagId, sort, mode])

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search artists…"
          className="min-w-0 flex-1 rounded-[14px] border border-border bg-bg-3/28 px-3 py-2 text-[12px] text-text outline-none transition-colors placeholder:text-text-2 focus:border-accent/35"
          aria-label="Search artists in library"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          className="shrink-0 rounded-[12px] border border-border bg-bg-3/28 px-2.5 py-2 text-[11px] text-text"
        >
          <option value="tracks">Most tracks</option>
          <option value="plays">Most plays</option>
          <option value="recent">Recent activity</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>
      <p className="mb-3 text-[11px] text-text-2/80">
        {artists.length} artist{artists.length === 1 ? '' : 's'}
        {tagId != null ? ' · filtered by selected tag' : ''}
        {mode === 'recommended' ? ' · recommendations only' : ''}
      </p>
      {loading ? (
        <p className="text-[12px] text-text-2">Loading artists…</p>
      ) : artists.length === 0 ? (
        <p className="text-[13px] text-text-2">
          No artists found{debounced ? ' for this search' : ''}. Save tracks with artist metadata to see them here.
        </p>
      ) : (
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
          {artists.map((a) => (
            <MusicFeedArtistCard key={a.artist_key ?? a.artist} artist={a} />
          ))}
        </div>
      )}
    </div>
  )
}

function MusicFeedAlbumsBrowse({ tagId, libraryMode: mode }: { tagId: number | null; libraryMode: LibraryMode }) {
  const [searchInput, setSearchInput] = useState('')
  const [debounced, setDebounced] = useState('')
  const [sort, setSort] = useState<'name' | 'tracks' | 'plays' | 'recent'>('plays')
  const [albums, setAlbums] = useState<MusicTopAlbumStat[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(searchInput.trim()), 320)
    return () => window.clearTimeout(t)
  }, [searchInput])

  useEffect(() => {
    setLoading(true)
    api
      .musicLibraryAlbums({
        q: debounced || undefined,
        tag_id: tagId ?? undefined,
        include_descendants: true,
        sort,
        limit: 400,
        ...(mode === 'recommended' ? { kind: 'recommended' as const } : {}),
      })
      .then((data) => setAlbums(data.albums ?? []))
      .catch(() => setAlbums([]))
      .finally(() => setLoading(false))
  }, [debounced, tagId, sort, mode])

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search albums…"
          className="min-w-0 flex-1 rounded-[14px] border border-border bg-bg-3/28 px-3 py-2 text-[12px] text-text outline-none transition-colors placeholder:text-text-2 focus:border-accent/35"
          aria-label="Search albums in library"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          className="shrink-0 rounded-[12px] border border-border bg-bg-3/28 px-2.5 py-2 text-[11px] text-text"
        >
          <option value="plays">Most plays</option>
          <option value="tracks">Most tracks</option>
          <option value="recent">Recent activity</option>
          <option value="name">Title A–Z</option>
        </select>
      </div>
      <p className="mb-3 text-[11px] text-text-2/80">
        {albums.length} album{albums.length === 1 ? '' : 's'}
        {tagId != null ? ' · filtered by selected tag' : ''}
        {mode === 'recommended' ? ' · recommendations only' : ''}
      </p>
      {loading ? (
        <p className="text-[12px] text-text-2">Loading albums…</p>
      ) : albums.length === 0 ? (
        <p className="text-[13px] text-text-2">
          No albums found{debounced ? ' for this search' : ''}. Tracks need album metadata to appear here.
        </p>
      ) : (
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
          {albums.map((a) => (
            <MusicFeedAlbumCard key={a.album_key} album={a} />
          ))}
        </div>
      )}
    </div>
  )
}

function MusicLabeledChannelUploads({ videos }: { videos: InvidiousVideo[] }) {
  if (videos.length === 0) return null
  return (
    <section className="mb-5 rounded-[18px] border border-border/70 bg-bg-2/45 px-3 py-3 sm:px-4">
      <div className="mb-2.5">
        <h3 className="text-[13px] font-semibold text-text">Music channels</h3>
        <p className="mt-0.5 text-[11px] leading-relaxed text-text-2">
          New uploads from subscriptions labeled Music (tag or Music category). These stay off the main feed.
        </p>
      </div>
      <div className={musicRailClass}>
        {videos.map((v) => {
          const thumb =
            v.videoThumbnails?.find((t) => t.quality === 'high')?.url
            || v.videoThumbnails?.find((t) => t.quality === 'medium')?.url
            || v.videoThumbnails?.[0]?.url
            || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`
          return (
            <Link
              key={v.videoId}
              to={`/watch?v=${encodeURIComponent(v.videoId)}`}
              className="group block w-[min(88vw,200px)] shrink-0 snap-start"
            >
              <div className="relative overflow-hidden rounded-[12px] bg-bg-3">
                <img
                  src={thumb}
                  alt=""
                  loading="lazy"
                  className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
                {v.lengthSeconds != null ? (
                  <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    {formatDuration(v.lengthSeconds)}
                  </span>
                ) : null}
              </div>
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-tight text-text">{v.title}</p>
              {v.author ? (
                <p className="mt-0.5 truncate text-[10px] text-text-2">{v.author}</p>
              ) : null}
            </Link>
          )
        })}
      </div>
    </section>
  )
}

export default function Music({ embedded = false }: { embedded?: boolean } = {}) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const playQueue = useQueueStore((state) => state.playQueue)
  const query = (searchParams.get('q') || '').trim()
  const albumRailRef = useRef<HTMLDivElement | null>(null)
  const playlistRailRef = useRef<HTMLDivElement | null>(null)

  const isSearchView = Boolean(query)
  const [trackMatches, setTrackMatches] = useState<MusicTrackMatch[]>([])
  const [searchResults, setSearchResults] = useState<MusicSearchResult[]>([])
  const [playlistResults, setPlaylistResults] = useState<MusicPlaylistResult[]>([])
  const [albumGroups, setAlbumGroups] = useState<MusicAlbumGroup[]>([])
  const [artistMatch, setArtistMatch] = useState<MusicArtistMatch | null>(null)
  const [albumOrder, setAlbumOrder] = useState<AlbumOrder>('match')
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [albumRatingBusy, setAlbumRatingBusy] = useState<Record<string, boolean>>({})
  const [followedArtists, setFollowedArtists] = useState<FollowedArtist[]>([])
  const [releaseRadar, setReleaseRadar] = useState<ArtistReleaseEvent[]>([])
  const [followOverviewLoading, setFollowOverviewLoading] = useState(false)
  const recentReleases = useMemo(() => {
    const cutoff = Date.now() - 18 * 30 * 24 * 60 * 60 * 1000
    return releaseRadar.filter(r => {
      if (r.release_date) {
        const d = new Date(r.release_date)
        if (!isNaN(d.getTime())) return d.getTime() >= cutoff
      }
      return r.created_at * 1000 >= Date.now() - 90 * 24 * 60 * 60 * 1000
    })
  }, [releaseRadar])
  const pageRef = useRef(1)
  const prevQuery = useRef('')

  const [genres, setGenres] = useState<string[]>([])
  const [musicTagGroups, setMusicTagGroups] = useState<MusicTagGroup[]>([])
  const [musicTags, setMusicTags] = useState<MusicTagNode[]>([])
  const [activeGenre, setActiveGenre] = useState<string | null>(null)
  const [activeTagGroupId, setActiveTagGroupId] = useState<number | null>(null)
  const [activeTagId, setActiveTagId] = useState<number | null>(null)
  const [libraryMode, setLibraryMode] = useState<LibraryMode>('seed')
  const [feedSubsection, setFeedSubsection] = useState<FeedSubsection>('songs')
  const [tagSort, setTagSort] = useState<TagSortOrder>('alpha')
  const [tagSearchQuery, setTagSearchQuery] = useState('')
  const [playlistFilter, setPlaylistFilter] = useState<PlaylistFilter | null>(null)
  const [sourceFilter, setSourceFilter] = useState<SourceFilter | null>(null)
  const tagOrganizerOpen = useMusicPanel((s) => s.tagOrganizerOpen)
  const setTagOrganizerOpen = useMusicPanel((s) => s.setTagOrganizerOpen)
  const [tagAddPanelOpen, setTagAddPanelOpen] = useState(false)
  const [groupDropdownOpen, setGroupDropdownOpen] = useState(false)
  const [groupCreatorOpen, setGroupCreatorOpen] = useState(false)
  const [groupRenameOpen, setGroupRenameOpen] = useState(false)
  const [groupRenameDraft, setGroupRenameDraft] = useState('')
  const [groupDraftName, setGroupDraftName] = useState('')
  const [tagCreateTarget, setTagCreateTarget] = useState<TagCreateTarget | null>(null)
  const [tagDraftName, setTagDraftName] = useState('')
  const [tagActionBusy, setTagActionBusy] = useState(false)
  const [tagActionError, setTagActionError] = useState<string | null>(null)
  const [libraryKey, setLibraryKey] = useState(0)
  const [visibleLibraryItems, setVisibleLibraryItems] = useState<MusicLibraryItem[]>([])
  const [visibleLibraryTotal, setVisibleLibraryTotal] = useState(0)
  const [libraryLoading, setLibraryLoading] = useState(false)
  const [tagQueueBusy, setTagQueueBusy] = useState<'play' | 'shuffle' | null>(null)
  const [tagQueueError, setTagQueueError] = useState<string | null>(null)
  const groupDropdownRef = useRef<HTMLDivElement | null>(null)
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const [rowScrollState, setRowScrollState] = useState<Record<string, { canPrev: boolean; canNext: boolean }>>({})
  const [musicLabeledSubVideos, setMusicLabeledSubVideos] = useState<InvidiousVideo[]>([])

  useEffect(() => {
    api.musicGenres().then(setGenres).catch(() => {})
  }, [])

  useEffect(() => {
    api.musicTags().then((data) => {
      setMusicTagGroups(data.groups)
      setMusicTags(data.tags)
    }).catch(() => {})
  }, [])

  const loadFollowOverview = useCallback(async () => {
    setFollowOverviewLoading(true)
    try {
      await api.musicSyncFollowsFromRatings(MUSIC_AUTO_FOLLOW_MIN_RATING).catch(() => {})
      const data = await api.musicFollowedArtists()
      setFollowedArtists(data.artists ?? [])
      setReleaseRadar(data.releases ?? [])
    } catch {
      setFollowedArtists([])
      setReleaseRadar([])
    } finally {
      setFollowOverviewLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadFollowOverview()

    const RELEASE_CHECK_MINUTES = 15
    const RELEASE_CHECK_MS = RELEASE_CHECK_MINUTES * 60 * 1000
    const storageKey = 'ytfront_last_release_check'

    const runReleaseCheck = () => {
      api.checkFollowedMusicArtists()
        .then(() => {
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(storageKey, String(Date.now()))
          }
          void loadFollowOverview()
        })
        .catch(() => {})
    }

    const lastCheck = typeof window !== 'undefined'
      ? Number(window.localStorage.getItem(storageKey) || 0)
      : 0
    if (Date.now() - lastCheck > RELEASE_CHECK_MS) {
      runReleaseCheck()
    }

    const id = typeof window !== 'undefined'
      ? window.setInterval(runReleaseCheck, RELEASE_CHECK_MS)
      : 0

    return () => {
      if (typeof window !== 'undefined' && id) window.clearInterval(id)
    }
  }, [loadFollowOverview])

  useEffect(() => {
    if (isSearchView) return
    let cancelled = false
    api
      .subscriptionFeed(12, 0, { musicLabeledOnly: true })
      .then((data) => {
        if (!cancelled) setMusicLabeledSubVideos(data.videos ?? [])
      })
      .catch(() => {
        if (!cancelled) setMusicLabeledSubVideos([])
      })
    return () => {
      cancelled = true
    }
  }, [isSearchView])

  useEffect(() => {
    if (!query) {
      prevQuery.current = ''
      setTrackMatches([])
      setSearchResults([])
      setPlaylistResults([])
      setAlbumGroups([])
      setArtistMatch(null)
      setSearchError(null)
      setSearchLoading(false)
    }
  }, [query])

  useEffect(() => {
    if (!query) return

    if (query.length < 3) {
      prevQuery.current = query
      setTrackMatches([])
      setSearchResults([])
      setPlaylistResults([])
      setAlbumGroups([])
      setArtistMatch(null)
      setSearchError(null)
      setSearchLoading(false)
      return
    }

    if (query === prevQuery.current) return
    prevQuery.current = query
    pageRef.current = 1
    setSearchLoading(true)
    setSearchError(null)
    setTrackMatches([])
    setSearchResults([])
    setPlaylistResults([])
    setAlbumGroups([])
    setArtistMatch(null)
    api.musicSearch(query, 1)
      .then((data) => {
        setArtistMatch(data.artist ?? null)
        setTrackMatches(data.tracks ?? [])
        setSearchResults(data.videos ?? [])
        setPlaylistResults(data.playlists ?? [])
        setAlbumGroups(data.albums ?? [])
      })
      .catch((e: Error) => setSearchError(e.message))
      .finally(() => setSearchLoading(false))
  }, [query])

  async function loadMoreSearch() {
    pageRef.current++
    setSearchLoading(true)
    try {
      const more = await api.musicSearch(query, pageRef.current)
      if (more.artist) setArtistMatch((current) => current ?? more.artist ?? null)
      if (more.tracks?.length) setTrackMatches((current) => current.length ? current : more.tracks)
      setSearchResults(prev => [...prev, ...(more.videos ?? [])])
      setPlaylistResults(prev => {
        const seen = new Set(prev.map(item => item.playlistId))
        const extra = (more.playlists ?? []).filter(item => !seen.has(item.playlistId))
        return [...prev, ...extra]
      })
      setAlbumGroups(prev => mergeAlbumGroups(prev, more.albums ?? []))
    } catch {} finally {
      setSearchLoading(false)
    }
  }

  function handleBack() {
    const historyState = typeof window !== 'undefined'
      ? (window.history.state as { idx?: number } | null)
      : null

    if (typeof historyState?.idx === 'number' && historyState.idx > 0) {
      navigate(-1)
      return
    }

    navigate('/music')
  }

  function handleFocusSource(item: MusicLibraryItem) {
    if (!item.source_video_id) return
    if (item.source_playlist_id && item.source_playlist_title) {
      setPlaylistFilter({ id: item.source_playlist_id, label: item.source_playlist_title })
    }
    setLibraryMode('recommended')
    setSourceFilter({ id: item.source_video_id, label: sourceLabel(item) })
  }

  function handleFocusPlaylist(item: MusicLibraryItem) {
    if (!item.source_playlist_id || !item.source_playlist_title) return
    setPlaylistFilter({ id: item.source_playlist_id, label: item.source_playlist_title })
    setSourceFilter(null)
  }

  function setPlaylist(playlist: PlaylistFilter | null) {
    setPlaylistFilter(playlist)
    setSourceFilter(null)
  }

  function setMode(mode: LibraryMode) {
    setLibraryMode(mode)
    if (mode !== 'recommended') setSourceFilter(null)
  }

  const handleLibraryItemsChanged = useCallback((items: MusicLibraryItem[], total: number, loading: boolean) => {
    setVisibleLibraryItems(items)
    setVisibleLibraryTotal(total)
    setLibraryLoading(loading)
  }, [])

  async function fetchCurrentTagItems(activeTag: MusicTagNode) {
    const currentItems = uniqueMusicItems(visibleLibraryItems)
    if (!libraryLoading && visibleLibraryTotal > 0 && currentItems.length >= visibleLibraryTotal) {
      return currentItems
    }

    const collected: MusicLibraryItem[] = []
    let nextPage = 1
    let total = 0

    while (nextPage <= 50) {
      const data = await api.musicLibrary({
        genre: activeGenre ?? undefined,
        playlist_id: playlistFilter?.id,
        tag_id: activeTag.id,
        include_descendants: true,
        kind: kindForMode(libraryMode),
        source_video_id: sourceFilter?.id,
        page: nextPage,
        per_page: 200,
      })
      total = data.total
      collected.push(...data.items)
      if (collected.length >= total || data.items.length === 0) break
      nextPage += 1
    }

    return uniqueMusicItems(collected)
  }

  async function handlePlayTag(mode: 'play' | 'shuffle') {
    if (!activeTag || tagQueueBusy) return
    setTagQueueBusy(mode)
    setTagQueueError(null)
    try {
      const items = await fetchCurrentTagItems(activeTag)
      if (items.length === 0) {
        throw new Error(emptyLibraryMessage(libraryMode, sourceFilter, playlistFilter, activeTag))
      }

      const queueItems = items.map(toMusicQueueItem)
      const nextQueue = mode === 'shuffle' ? shuffleQueueItems(queueItems) : queueItems
      const source = buildTagQueueSource(
        activeTag,
        findTagTrail(musicTags, activeTag.id) ?? [activeTag],
        libraryMode,
        nextQueue.length,
        playlistFilter,
        sourceFilter,
        activeGenre,
      )
      const first = nextQueue[0]
      if (!first) {
        throw new Error('No playable songs found for this tag.')
      }
      playQueue(nextQueue, 0, source)
      navigate(`/watch?v=${encodeURIComponent(first.videoId)}`)
    } catch (error) {
      setTagQueueError(error instanceof Error ? error.message : 'Failed to queue this tag')
    } finally {
      setTagQueueBusy(null)
    }
  }

  function openGroupCreator(options?: { expandDropdown?: boolean }) {
    const expandDropdown = options?.expandDropdown ?? true
    if (expandDropdown) {
      setGroupDropdownOpen(true)
    } else {
      setGroupDropdownOpen(false)
    }
    setGroupCreatorOpen(true)
    setGroupDraftName('')
    setGroupRenameOpen(false)
    setGroupRenameDraft('')
    setTagCreateTarget(null)
    setTagDraftName('')
    setTagActionError(null)
  }

  function closeGroupCreator() {
    setGroupCreatorOpen(false)
    setGroupDraftName('')
  }

  function openGroupRename() {
    if (!activeTagGroup) return
    openGroupRenameFor(activeTagGroup)
  }

  function openGroupRenameFor(group: MusicTagGroup) {
    setActiveTagGroupId(group.id)
    closeGroupCreator()
    setGroupDropdownOpen(false)
    setGroupRenameOpen(true)
    setGroupRenameDraft(group.name)
    setTagActionError(null)
  }

  function closeGroupRename() {
    setGroupRenameOpen(false)
    setGroupRenameDraft('')
  }

  function openTagCreator(groupId: number, parentId: number | null, rowKey: string) {
    closeGroupCreator()
    closeGroupRename()
    setTagCreateTarget({ groupId, parentId, rowKey })
    setTagDraftName('')
    setTagActionError(null)
  }

  function closeTagCreator() {
    setTagCreateTarget(null)
    setTagDraftName('')
  }

  function selectTagGroup(groupId: number) {
    setActiveTagGroupId(groupId)
    setGroupDropdownOpen(false)
    closeGroupCreator()
    closeGroupRename()
    if (activeTagId != null) {
      const trail = findTagTrail(musicTags, activeTagId)
      if (!trail || trail[trail.length - 1]?.group_id !== groupId) {
        setActiveTagId(null)
      }
    }
    setPlaylistFilter(null)
    setSourceFilter(null)
    closeTagCreator()
    setTagActionError(null)
  }

  function selectTag(tagId: number | null) {
    setActiveTagId(tagId)
    if (tagId != null) {
      const trail = findTagTrail(musicTags, tagId)
      if (trail) setActiveTagGroupId(trail[trail.length - 1]?.group_id ?? null)
    }
    setPlaylistFilter(null)
    setSourceFilter(null)
    closeTagCreator()
    setTagActionError(null)
  }

  function handleTagsChanged(nextTags: MusicTagsResponse) {
    setMusicTagGroups(nextTags.groups)
    setMusicTags(nextTags.tags)
    setLibraryKey((current) => current + 1)
  }

  async function refreshMusicTags() {
    const nextTags = await api.musicTags()
    handleTagsChanged(nextTags)
    return nextTags
  }

  async function handleCreateGroup() {
    const trimmed = groupDraftName.trim()
    if (!trimmed) {
      setTagActionError('Enter a name for the new metatag.')
      return
    }
    setTagActionBusy(true)
    setTagActionError(null)
    try {
      const created = await api.createMusicTagGroup({ name: trimmed })
      await refreshMusicTags()
      setActiveTagGroupId(created.id)
      setActiveTagId(null)
      closeGroupCreator()
      closeGroupRename()
    } catch (error) {
      setTagActionError(error instanceof Error ? error.message : 'Failed to create metatag')
    } finally {
      setTagActionBusy(false)
    }
  }

  async function handleRenameGroup() {
    if (!activeTagGroup) return
    const trimmed = groupRenameDraft.trim()
    if (!trimmed) {
      setTagActionError('Enter a name for the metatag.')
      return
    }
    setTagActionBusy(true)
    setTagActionError(null)
    try {
      await api.updateMusicTagGroup(activeTagGroup.id, { name: trimmed })
      await refreshMusicTags()
      closeGroupRename()
    } catch (error) {
      setTagActionError(error instanceof Error ? error.message : 'Failed to rename metatag')
    } finally {
      setTagActionBusy(false)
    }
  }

  async function handleCreateTag() {
    if (!tagCreateTarget) return
    const trimmed = tagDraftName.trim()
    if (!trimmed) {
      setTagActionError('Enter a name for the new tag.')
      return
    }
    setTagActionBusy(true)
    setTagActionError(null)
    try {
      const created = await api.createMusicTag({
        name: trimmed,
        parent_id: tagCreateTarget.parentId,
        group_id: tagCreateTarget.groupId,
      })
      await refreshMusicTags()
      setActiveTagGroupId(tagCreateTarget.groupId)
      setActiveTagId(created.id)
      closeTagCreator()
    } catch (error) {
      setTagActionError(error instanceof Error ? error.message : 'Failed to create tag')
    } finally {
      setTagActionBusy(false)
    }
  }

  async function handleAlbumRating(group: MusicAlbumGroup, value: number) {
    if (albumRatingBusy[group.album_key]) return

    setAlbumRatingBusy((current) => ({ ...current, [group.album_key]: true }))
    try {
      if (group.rating === value) {
        await api.removeAlbumRating(group.album_key)
      } else {
        await api.setAlbumRating(group.album_key, {
          rating: value,
          album_title: group.title,
          album_artist: group.artist,
          cover_art: group.cover_art,
          source: group.primary_target_kind === 'bandcamp'
            ? 'bandcamp'
            : group.primary_target_kind === 'video'
            ? 'youtube_video'
            : group.primary_target_kind === 'metadata'
            ? 'metadata'
            : 'youtube_playlist',
          playlist_id: group.primary_playlist_id,
          playlist_title: group.primary_playlist_title,
        })
      }

      const newRating = group.rating === value ? null : value
      setAlbumGroups((current) => current.map((item) => (
        item.album_key === group.album_key
          ? { ...item, rating: newRating }
          : item
      )))

      autoFollowArtistAfterAlbumRating(group.artist, newRating, {
        name: group.artist,
        source: group.primary_target_kind === 'bandcamp' ? 'bandcamp' : undefined,
      })
    } catch (error) {
      console.error('Album rating error:', error)
    } finally {
      setAlbumRatingBusy((current) => {
        const next = { ...current }
        delete next[group.album_key]
        return next
      })
    }
  }

  useEffect(() => {
    if (activeTagId == null) return
    const trail = findTagTrail(musicTags, activeTagId)
    if (!trail) {
      setActiveTagId(null)
      return
    }
    const nextGroupId = trail[trail.length - 1]?.group_id ?? null
    if (nextGroupId != null && nextGroupId !== activeTagGroupId) {
      setActiveTagGroupId(nextGroupId)
    }
  }, [activeTagGroupId, activeTagId, musicTags])

  useEffect(() => {
    if (musicTagGroups.length === 0) {
      if (activeTagGroupId != null) setActiveTagGroupId(null)
      return
    }
    if (activeTagId != null) return
    if (activeTagGroupId != null && musicTagGroups.some((group) => group.id === activeTagGroupId)) return
    setActiveTagGroupId(preferredTagGroup(musicTagGroups)?.id ?? null)
  }, [activeTagGroupId, activeTagId, musicTagGroups])

  useEffect(() => {
    if (!groupDropdownOpen) return
    function handlePointerDown(event: MouseEvent) {
      if (!groupDropdownRef.current?.contains(event.target as Node)) {
        setGroupDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [groupDropdownOpen])

  useEffect(() => {
    setTagQueueError(null)
  }, [activeGenre, activeTagId, libraryMode, playlistFilter?.id, sourceFilter?.id])

  const orderedAlbums = orderAlbumGroups(albumGroups, albumOrder)
  const selectedTagTrail = activeTagId == null ? [] : (findTagTrail(musicTags, activeTagId) ?? [])
  const activeTag = selectedTagTrail.length > 0 ? selectedTagTrail[selectedTagTrail.length - 1] : null
  const activeTagLabel = activeTag ? tagPathLabel(activeTag, selectedTagTrail) : ''
  const selectedTagGroupId = activeTag?.group_id ?? null
  const activeTagGroup = musicTagGroups.find((group) => group.id === activeTagGroupId)
    ?? (selectedTagGroupId != null ? musicTagGroups.find((group) => group.id === selectedTagGroupId) ?? null : null)
    ?? preferredTagGroup(musicTagGroups)
  const activeTagRows = activeTagGroup
    ? buildTagRows(
      rootTagsForGroup(musicTags, activeTagGroup.id),
      selectedTagGroupId === activeTagGroup.id ? selectedTagTrail : [],
    )
    : []
  const orderedTagGroups = orderTagGroups(musicTagGroups, tagSort)
  const normalizedTagSearch = tagSearchQuery.trim().toLowerCase()
  const searchMatches = activeTagGroup
    ? orderTagNodes(
      flattenTagTree(rootTagsForGroup(musicTags, activeTagGroup.id))
        .filter((tag) => normalizedTagSearch.length === 0 || tag.name.toLowerCase().includes(normalizedTagSearch)),
      tagSort,
    )
    : []
  const visibleTagRows = normalizedTagSearch.length > 0
    ? [{
      key: `search-${activeTagGroup?.id ?? 'none'}`,
      label: `Matches${activeTagGroup ? ` in ${activeTagGroup.name}` : ''}`,
      emptyLabel: activeTagGroup ? `No tags match "${tagSearchQuery}" in ${activeTagGroup.name}.` : 'Choose a metatag to search its tags.',
      parentId: null,
      selectedTagId: activeTag?.id ?? null,
      tags: searchMatches,
    }]
    : activeTagRows
  function updateRowScrollState(rowKey: string) {
    const node = rowRefs.current[rowKey]
    if (!node) return
    const next = {
      canPrev: node.scrollLeft > 4,
      canNext: node.scrollLeft + node.clientWidth < node.scrollWidth - 4,
    }
    setRowScrollState((current) => {
      const previous = current[rowKey]
      if (previous && previous.canPrev === next.canPrev && previous.canNext === next.canNext) return current
      return { ...current, [rowKey]: next }
    })
  }

  function setRowRef(rowKey: string) {
    return (node: HTMLDivElement | null) => {
      rowRefs.current[rowKey] = node
      if (node) {
        requestAnimationFrame(() => updateRowScrollState(rowKey))
      }
    }
  }

  function scrollTagRow(rowKey: string, direction: 'prev' | 'next') {
    const node = rowRefs.current[rowKey]
    if (!node) return
    const items = Array.from(node.querySelectorAll<HTMLElement>('[data-scroll-item="true"]'))
    if (items.length === 0) return
    const currentLeft = node.scrollLeft
    const tolerance = 4
    let target = direction === 'next'
      ? Math.max(0, node.scrollWidth - node.clientWidth)
      : 0
    if (direction === 'next') {
      const nextItem = items.find((item) => item.offsetLeft > currentLeft + tolerance)
      if (nextItem) target = nextItem.offsetLeft
    } else {
      const previousItems = items.filter((item) => item.offsetLeft < currentLeft - tolerance)
      const previousItem = previousItems[previousItems.length - 1]
      if (previousItem) target = previousItem.offsetLeft
    }
    node.scrollTo({ left: target, behavior: 'smooth' })
    requestAnimationFrame(() => updateRowScrollState(rowKey))
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      Object.keys(rowRefs.current).forEach((rowKey) => updateRowScrollState(rowKey))
    })
    function handleResize() {
      Object.keys(rowRefs.current).forEach((rowKey) => updateRowScrollState(rowKey))
    }
    window.addEventListener('resize', handleResize)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', handleResize)
    }
  }, [activeTagGroup, activeTagRows, groupCreatorOpen, groupRenameOpen, tagAddPanelOpen, tagCreateTarget, tagSearchQuery, tagSort, visibleTagRows])

  return (
    <div className="page-container">
      {isSearchView ? (
        <>
          <div className="mb-5 flex items-center gap-3">
            <button type="button" className="secondary px-3 py-2 text-[12px]" onClick={handleBack}>
              ← Back
            </button>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-[0.2em] text-text-2">Query</p>
              <p className="truncate text-sm font-semibold text-text">{query}</p>
            </div>
          </div>
          {!query && (
            <EmptyState
              title="Search from the header"
              description="Switch the main search bar to music mode."
              className="mt-6 min-h-[30vh]"
            />
          )}
          {query && query.length < 3 && (
            <EmptyState
              title="Type at least 3 characters"
              description="Search starts after 3 characters."
              className="mt-6"
            />
          )}
          {query && query.length >= 3 && (
            <>
              {artistMatch ? <MusicArtistHero artist={artistMatch} /> : null}
              {searchLoading && trackMatches.length === 0 && searchResults.length === 0 && playlistResults.length === 0 && albumGroups.length === 0 && <div className="spinner">Searching…</div>}
              {searchError && <div className="error-box">{searchError}</div>}
              {trackMatches.length > 0 && (
                <section className="mb-6">
                  <div className="mb-3">
                    <h3 className="text-[13px] font-semibold text-text">Best track matches</h3>
                    <p className="mt-1 text-[11px] text-text-2">Music APIs first (Spotify, Deezer, iTunes, Last.fm). Invidious / YouTube streams attach only when there is a confident match.</p>
                  </div>
                  <div className="flex flex-col gap-2.5 sm:gap-3">
                    {trackMatches.map((match) => (
                      <MusicTrackCard key={match.track_key} match={match} />
                    ))}
                  </div>
                </section>
              )}
              {orderedAlbums.length > 0 && (
                <section className="mb-6">
                  <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h3 className="text-[13px] font-semibold text-text">Albums</h3>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {ALBUM_ORDER_OPTIONS.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${albumOrder === option.id ? 'border-transparent bg-accent text-white' : 'border-border text-text-2 hover:text-text'}`}
                            onClick={() => setAlbumOrder(option.id)}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                      <SearchRailControls
                        label="albums"
                        onPrev={() => scrollSearchRail(albumRailRef.current, 'left')}
                        onNext={() => scrollSearchRail(albumRailRef.current, 'right')}
                      />
                    </div>
                  </div>
                  <div ref={albumRailRef} className={musicRailClass}>
                    {orderedAlbums.map((group) => (
                      <MusicAlbumCard
                        key={group.album_key}
                        group={group}
                        ratingBusy={Boolean(albumRatingBusy[group.album_key])}
                        onRate={handleAlbumRating}
                      />
                    ))}
                  </div>
                </section>
              )}
              {playlistResults.length > 0 && (
                <details className="mb-6 rounded-[18px] border border-border bg-bg-2/60 px-4 py-3">
                  <summary className="cursor-pointer select-none text-[12px] font-semibold text-text">
                    All playlist results ({playlistResults.length})
                  </summary>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[11px] text-text-2">Use the scrollbar or arrows to move through the results.</p>
                    <SearchRailControls
                      label="playlist results"
                      onPrev={() => scrollSearchRail(playlistRailRef.current, 'left')}
                      onNext={() => scrollSearchRail(playlistRailRef.current, 'right')}
                    />
                  </div>
                  <div ref={playlistRailRef} className={`mt-3 ${musicRailClass}`}>
                    {playlistResults.map(playlist => (
                      <MusicPlaylistCard key={playlist.playlistId} playlist={playlist} />
                    ))}
                  </div>
                </details>
              )}
              {searchResults.length > 0 && (
                <section className="mb-6">
                  <h3 className="mb-3 text-[13px] font-semibold text-text">{trackMatches.length > 0 ? 'More videos' : 'Tracks & videos'}</h3>
                  <div className="flex flex-col gap-2.5 sm:gap-3">
                    {searchResults.map((v) => (
                      <MusicSearchResultRow key={v.videoId} video={v} />
                    ))}
                  </div>
                </section>
              )}
              {(trackMatches.length > 0 || searchResults.length > 0 || playlistResults.length > 0 || orderedAlbums.length > 0) && (
                <>
                  <div className="mt-6 text-center">
                    <button onClick={loadMoreSearch} disabled={searchLoading}>
                      {searchLoading ? 'Loading…' : 'Load more'}
                    </button>
                  </div>
                </>
              )}
              {!searchLoading && !searchError && trackMatches.length === 0 && searchResults.length === 0 && playlistResults.length === 0 && orderedAlbums.length === 0 && (
                <EmptyState
                  title={`No results for "${query}"`}
                  description="Try a different query."
                  className="mt-6"
                />
              )}
            </>
          )}
        </>
      ) : (
        <>
          {!followOverviewLoading && recentReleases.length > 0 && (
          <section className="mb-5 overflow-hidden border border-border bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.16),transparent_38%),linear-gradient(135deg,rgba(22,92,60,0.96),rgba(10,15,27,0.98)_58%,rgba(7,11,20,1))] px-4 py-4 shadow-[0_18px_42px_rgba(0,0,0,0.2)]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[16px] font-semibold text-white">New releases</h3>
              <span className="rounded-full border border-white/14 bg-black/18 px-3 py-1.5 text-[11px] font-medium text-white/82">
                {followedArtists.length} followed artist{followedArtists.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className={musicRailClass}>
              {recentReleases.map((release) => (
                <div
                  key={`${release.artist_key}-${release.release_key}`}
                  className="w-[min(92vw,280px)] shrink-0 snap-start"
                >
                  <ReleaseRadarCard release={release} />
                </div>
              ))}
            </div>
          </section>
          )}

          <MusicLabeledChannelUploads videos={musicLabeledSubVideos} />

          <section className="mb-5 bg-bg-2/82">
            <div
              className="flex border-b border-border"
              role="tablist"
              aria-label="Library view"
            >
              {(['seed', 'recommended'] as const).map((mode) => {
                const selected = libraryMode === mode
                return (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={[
                      'flex flex-1 items-center justify-center gap-2 py-3 text-[13px] font-semibold tracking-tight transition-colors border-b-2 sm:py-3.5 sm:text-[14px]',
                      selected
                        ? 'border-accent text-text'
                        : 'border-transparent text-text-2 hover:text-text',
                    ].join(' ')}
                    onClick={() => setMode(mode)}
                  >
                    {mode === 'seed' ? (
                      <>
                        <svg viewBox="0 0 16 16" className="h-[15px] w-[15px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M2 4h9M2 8h9M2 12h5" />
                          <path d="M13 5v6" />
                          <path d="M11 8.5l2-2.5 2 2.5" />
                        </svg>
                        Feed
                      </>
                    ) : (
                      <>
                        <svg viewBox="0 0 16 16" className="h-[15px] w-[15px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M8 1v2M8 13v2M1 8h2M13 8h2" />
                          <path d="M3.22 3.22l1.42 1.42M11.36 11.36l1.42 1.42M3.22 12.78l1.42-1.42M11.36 4.64l1.42-1.42" />
                          <circle cx="8" cy="8" r="2.5" />
                        </svg>
                        For you
                      </>
                    )}
                  </button>
                )
              })}
            </div>

            <div
                className="flex border-b border-border/90 bg-bg-3/15"
                role="tablist"
                aria-label="Browse artists, albums, or songs"
              >
                {(['artists', 'albums', 'songs'] as const).map((sub) => {
                  const selected = feedSubsection === sub
                  const label = sub === 'artists' ? 'Artists' : sub === 'albums' ? 'Albums' : 'Songs'
                  return (
                    <button
                      key={sub}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={[
                        'flex flex-1 items-center justify-center gap-1.5 py-2.5 text-[12px] font-semibold tracking-tight transition-colors border-b-2 sm:text-[13px]',
                        selected
                          ? 'border-accent text-text'
                          : 'border-transparent text-text-2 hover:text-text',
                      ].join(' ')}
                      onClick={() => setFeedSubsection(sub)}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

            <div className="px-4 py-4">
              {feedSubsection === 'artists' ? (
                <MusicFeedArtistsBrowse tagId={activeTagId} libraryMode={libraryMode} />
              ) : null}
              {feedSubsection === 'albums' ? (
                <MusicFeedAlbumsBrowse tagId={activeTagId} libraryMode={libraryMode} />
              ) : null}
              {feedSubsection === 'songs' ? (
              <>
              <div className="flex items-center gap-2">
                <div
                  ref={groupDropdownRef}
                  className={`relative shrink-0 ${groupDropdownOpen ? 'z-[100]' : ''}`}
                >
                  {groupRenameOpen && activeTagGroup ? (
                    <InlineCreateChip
                      value={groupRenameDraft}
                      placeholder="Rename metatag"
                      busy={tagActionBusy}
                      submitLabel="Save"
                      onChange={setGroupRenameDraft}
                      onSubmit={() => void handleRenameGroup()}
                      onCancel={closeGroupRename}
                    />
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="inline-flex min-w-[120px] max-w-[220px] items-center gap-2 rounded-[16px] border border-border bg-bg-3/38 px-3 py-2 text-left text-[12px] text-text transition-colors hover:border-accent/35 hover:bg-bg-3/68"
                        onClick={() => setGroupDropdownOpen((current) => !current)}
                      >
                        <span className="truncate font-semibold">{activeTagGroup?.name ?? 'Choose metatag'}</span>
                        {activeTagGroup && (
                          <span className="shrink-0 text-[11px] text-text-2/70">
                            {activeTag
                              ? `${selectedTagTrail.map((t) => t.name).join(' / ')} · ${activeTag.item_count} songs`
                              : `${activeTagGroup.tag_count} tag${activeTagGroup.tag_count === 1 ? '' : 's'}`}
                          </span>
                        )}
                        <span className="ml-auto shrink-0 text-[11px] text-text-2">{groupDropdownOpen ? '▴' : '▾'}</span>
                      </button>
                    </div>
                  )}
                  {groupDropdownOpen && !groupRenameOpen && (
                    <div className="absolute left-0 top-full z-[110] mt-2 w-max min-w-[280px] max-w-[min(420px,calc(100vw-2rem))] rounded-[20px] border border-border bg-bg-2 p-3 shadow-[0_16px_48px_rgba(0,0,0,0.32)]">
                      <div className="max-h-[280px] overflow-y-auto pr-1">
                        <div className="flex flex-col gap-1.5">
                          {orderedTagGroups.map((group) => {
                            const selected = activeTagGroup?.id === group.id
                            return (
                              <div key={group.id} className="group/item relative flex items-center gap-1">
                                <button
                                  type="button"
                                  className={[
                                    'flex min-w-0 flex-1 items-center gap-2 rounded-[14px] border px-3 py-2 text-left text-[11px] transition-colors',
                                    selected
                                      ? 'border-transparent bg-accent text-white'
                                      : 'border-border bg-bg-3/28 text-text hover:border-accent/35 hover:bg-bg-3/58',
                                  ].join(' ')}
                                  onClick={() => selectTagGroup(group.id)}
                                >
                                  <span className="truncate font-semibold">{group.name}</span>
                                  <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] ${selected ? 'bg-white/20 text-white' : 'bg-bg text-text-2'}`}>
                                    {group.tag_count} tags
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  title={`Rename "${group.name}"`}
                                  className="absolute right-1 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-full border-0 bg-bg-2/90 text-text-2 opacity-0 transition-opacity hover:text-text group-hover/item:opacity-100"
                                  onClick={(e) => { e.stopPropagation(); openGroupRenameFor(group) }}
                                >
                                  <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M11 2.5a1.414 1.414 0 0 1 2 2L5 13H3v-2L11 2.5z" />
                                  </svg>
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                      <div className="mt-3 border-t border-border/70 pt-3">
                        {groupCreatorOpen ? (
                          <InlineCreateChip
                            value={groupDraftName}
                            placeholder="New metatag"
                            busy={tagActionBusy}
                            submitLabel="Create"
                            onChange={setGroupDraftName}
                            onSubmit={() => void handleCreateGroup()}
                            onCancel={closeGroupCreator}
                          />
                        ) : (
                          <button
                            type="button"
                            className="inline-flex min-h-9 items-center gap-2 rounded-full border border-dashed border-border/80 bg-bg-3/28 px-3 py-1.5 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
                            disabled={tagActionBusy}
                            onClick={() => openGroupCreator()}
                          >
                            <span className="text-[15px] font-medium leading-none">+</span>
                            <span>New metatag</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="text"
                    value={tagSearchQuery}
                    onChange={(event) => setTagSearchQuery(event.target.value)}
                    placeholder={activeTagGroup ? `Search in ${activeTagGroup.name}` : 'Choose a metatag first'}
                    disabled={!activeTagGroup}
                    className="min-w-0 flex-1 rounded-[14px] border border-border bg-bg-3/28 px-3 py-2 text-[12px] text-text outline-none transition-colors placeholder:text-text-2 focus:border-accent/35 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <button
                    type="button"
                    title={`Sort: ${TAG_SORT_OPTIONS.find((o) => o.id === tagSort)?.label}`}
                    onClick={() => {
                      const idx = TAG_SORT_OPTIONS.findIndex((o) => o.id === tagSort)
                      setTagSort(TAG_SORT_OPTIONS[(idx + 1) % TAG_SORT_OPTIONS.length].id)
                    }}
                    className="shrink-0 rounded-[10px] border border-border bg-bg-3/28 px-2.5 py-2 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
                  >
                    {TAG_SORT_OPTIONS.find((o) => o.id === tagSort)?.label}
                  </button>
                </div>
              </div>

              {activeTagGroup && visibleTagRows.map((row) => {
                const rowKey = `${activeTagGroup.id}-${row.key}`
                const orderedTags = orderTagNodes(row.tags, tagSort)
                const scrollState = rowScrollState[rowKey] ?? { canPrev: false, canNext: orderedTags.length > 0 }
                return (
                <section key={rowKey} className="mt-4">
                  <div
                    ref={setRowRef(rowKey)}
                    className="overflow-x-auto pb-1"
                    onScroll={() => updateRowScrollState(rowKey)}
                  >
                    <div className="flex min-w-max gap-2">
                      {orderedTags.length > 0 ? orderedTags.map((tag) => {
                        const selected = row.selectedTagId === tag.id
                        return (
                          <div key={tag.id} data-scroll-item="true" className="flex-none">
                            <button
                              type="button"
                              className={[
                                'flex max-w-[300px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-left transition-colors',
                                selected
                                  ? 'border-transparent bg-accent text-white shadow-[0_8px_18px_rgba(0,0,0,0.18)]'
                                  : 'border-border bg-bg-3/45 text-text hover:border-accent/35 hover:bg-bg-3/72',
                              ].join(' ')}
                              onClick={() => {
                                if (selected) {
                                  selectTag(null)
                                } else {
                                  selectTag(tag.id)
                                  if (normalizedTagSearch.length > 0) setTagSearchQuery('')
                                }
                              }}
                            >
                              <span className="truncate text-[11px] font-semibold">{tag.name}</span>
                              {tag.children.length > 0 ? (
                                <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${selected ? 'bg-white/20 text-white' : 'bg-bg-2 text-text-2'}`}>
                                  {tag.children.length}
                                </span>
                              ) : null}
                              <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${selected ? 'bg-white/20 text-white/90' : 'bg-bg-2 text-text-2'}`}>
                                {tag.item_count} song{tag.item_count === 1 ? '' : 's'}
                              </span>
                              {tag.playlist_count > 0 ? (
                                <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${selected ? 'bg-white/20 text-white/90' : 'bg-bg-2 text-text-2'}`}>
                                  {tag.playlist_count} playlist{tag.playlist_count === 1 ? '' : 's'}
                                </span>
                              ) : null}
                            </button>
                          </div>
                        )
                      }) : (
                        <div data-scroll-item="true" className="flex min-h-9 min-w-[200px] flex-none items-center rounded-full border border-dashed border-border/80 bg-bg-3/22 px-3 py-1.5 text-[11px] text-text-2">
                          {row.emptyLabel}
                        </div>
                      )}
                      {normalizedTagSearch.length === 0 && (
                        tagCreateTarget?.rowKey === row.key ? (
                          <div data-scroll-item="true" className="flex-none">
                            <InlineCreateChip
                              value={tagDraftName}
                              placeholder={row.parentId == null ? `New tag in ${activeTagGroup.name}` : 'New child tag'}
                              busy={tagActionBusy}
                              submitLabel="Add"
                              onChange={setTagDraftName}
                              onSubmit={() => void handleCreateTag()}
                              onCancel={closeTagCreator}
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            data-scroll-item="true"
                            className="flex h-[30px] flex-none items-center gap-1 rounded-full border border-dashed border-border/80 bg-bg-3/28 px-2.5 text-[10px] text-text-2 transition-colors hover:border-accent/35 hover:text-text disabled:cursor-not-allowed disabled:opacity-40"
                            disabled={tagActionBusy}
                            onClick={() => openTagCreator(activeTagGroup.id, row.parentId, row.key)}
                            aria-label={row.parentId == null ? `Create tag in ${activeTagGroup.name}` : `Create tag inside ${row.label}`}
                          >
                            + {row.parentId == null ? 'Add tag' : 'Add child'}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </section>
                )
              })}

              {tagActionError && (
                <div className="mt-4 rounded-[16px] border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[12px] text-rose-200">
                  {tagActionError}
                </div>
              )}
              </>
              ) : null}
            </div>
          </section>

          {feedSubsection === 'songs' && (
          <>
          {playlistFilter && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-text-2">
              <span>Showing songs from {playlistFilter.label}</span>
              <button
                className="rounded-full border border-border px-2 py-0.5 hover:text-text"
                onClick={() => setPlaylist(null)}
              >
                Clear playlist
              </button>
            </div>
          )}

          {sourceFilter && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-text-2">
              <span>Showing recommendations from {sourceFilter.label}</span>
              <button
                className="rounded-full border border-border px-2 py-0.5 hover:text-text"
                onClick={() => setSourceFilter(null)}
              >
                Clear source
              </button>
            </div>
          )}

          {genres.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              <button
                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${activeGenre === null ? 'border-transparent bg-accent text-white' : 'border-border text-text-2 hover:text-text'}`}
                onClick={() => setActiveGenre(null)}
              >All genres</button>
              {genres.map(g => (
                <button
                  key={g}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${activeGenre === g ? 'border-transparent bg-accent text-white' : 'border-border text-text-2 hover:text-text'}`}
                  onClick={() => setActiveGenre(g)}
                >{g}</button>
              ))}
            </div>
          )}

          {activeTag ? (
            <div className="mb-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="min-w-0 text-[18px] font-semibold leading-tight text-text">{activeTagLabel}</h3>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
                    onClick={() => void handlePlayTag('play')}
                    disabled={tagQueueBusy != null}
                    title={libraryMode === 'recommended' ? 'Play recommendations' : 'Play tag'}
                  >
                    <svg viewBox="0 0 16 16" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
                      <path d="M4 3l9 5-9 5V3z" />
                    </svg>
                    {tagQueueBusy === 'play' ? 'Playing…' : 'Play'}
                  </button>
                  <button
                    type="button"
                    className="flex items-center gap-2 rounded-full border border-border bg-transparent px-4 py-2 text-[13px] font-semibold text-text transition-colors hover:border-accent/40 hover:text-accent disabled:opacity-50"
                    onClick={() => void handlePlayTag('shuffle')}
                    disabled={tagQueueBusy != null}
                    title={libraryMode === 'recommended' ? 'Shuffle recommendations' : 'Shuffle tag'}
                  >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden="true">
                      <path d="M1 4h2a6 6 0 0 1 6 6v0a6 6 0 0 0 6 6" />
                      <path d="M1 12h2a6 6 0 0 0 6-6v0a6 6 0 0 1 6-6" />
                      <polyline points="13 2 15 4 13 6" />
                      <polyline points="13 10 15 12 13 14" />
                    </svg>
                    {tagQueueBusy === 'shuffle' ? 'Shuffling…' : 'Shuffle'}
                  </button>
                </div>
              </div>
              {tagQueueError ? (
                <p className="mt-2 text-[12px] text-rose-400">{tagQueueError}</p>
              ) : null}
            </div>
          ) : null}

          <LibrarySection
            key={`${libraryKey}-${activeGenre}-${libraryMode}-${playlistFilter?.id ?? ''}-${sourceFilter?.id ?? ''}-${activeTagId ?? ''}`}
            genre={activeGenre}
            mode={libraryMode}
            playlist={playlistFilter}
            source={sourceFilter}
            tag={activeTag}
            feedbackCategory={activeTag?.name || activeGenre || ''}
            onFocusPlaylist={handleFocusPlaylist}
            onFocusSource={handleFocusSource}
            onItemsChanged={handleLibraryItemsChanged}
            onLibraryChanged={() => setLibraryKey((current) => current + 1)}
          />
        </>
      )}
        </>
      )}

      {tagOrganizerOpen && (
        <MusicTagOrganizerModal
          groups={musicTagGroups}
          tags={musicTags}
          onClose={() => setTagOrganizerOpen(false)}
          onChanged={handleTagsChanged}
        />
      )}
    </div>
  )
}
