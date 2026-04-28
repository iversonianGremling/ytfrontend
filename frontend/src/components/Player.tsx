import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
  type CSSProperties,
  type MouseEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { markFeedBatchesDirty, warmPreferredFeedBatches } from '../lib/feedBatchCache'
import { musicArtistPath, musicAlbumLookupPath } from '../lib/musicNavigation'
import MusicTagAssignModal from './MusicTagAssignModal'
import SeekBarWithPreview from './SeekBarWithPreview'
import { fetchStoryboard } from '../lib/storyboard'
import RatingControl from './RatingControl'
import VideoOrganizerButton from './VideoOrganizerButton'
import { BANDCAMP_DIRECT_VIDEO_ID, usePlayerStore } from '../stores/player'
import { useCategoryPanel } from '../stores/categoryPanel'
import { useQueueStore } from '../stores/queue'
import { useSearchModeStore } from '../stores/searchMode'
import { useMusicPanel } from '../stores/musicPanel'
import type { MusicFallbackResponse, MusicLyricsResponse, MusicRecommendation, QueueItem, QueueSource, VideoInfo, Subtitle, VideoRating } from '../types'

function fmt(s: number): string {
  if (!s || !isFinite(s)) return '0:00'
  s = Math.floor(s)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}

interface PlayerMarker {
  index: number
  title: string
  start: number
  duration?: number
  source?: string
  queueIndex?: number
}

type DownloadStateResponse = {
  status: string
  progress: number
  eta?: number | null
  phase?: string | null
  mode?: 'video' | 'audio'
}

function buildQueueMarkers(queue: { title?: string; duration?: number }[]): PlayerMarker[] {
  let cursor = 0

  return queue.map((item, index) => {
    const duration = Math.max(0, Math.floor(item.duration || 0))
    const marker = {
      index: index + 1,
      title: item.title || `Track ${index + 1}`,
      start: cursor,
      duration: duration || undefined,
      source: 'queue',
      queueIndex: index,
    }
    cursor += duration
    return marker
  })
}

function posKey(id: string) { return `ytfront_pos_${id}` }

const volumeKey = 'ytfront_player_volume'
const mutedKey = 'ytfront_player_muted'
const MOBILE_BREAKPOINT = '(max-width: 639px)'
const DESKTOP_CONTROL_HIDE_MS = 3000
const MOBILE_CONTROL_HIDE_MS = 2000
const MOUSE_LEAVE_HIDE_MS = 1000
const TAP_SEQUENCE_WINDOW_MS = 300

function readStoredVolume() {
  if (typeof window === 'undefined') return 1
  const value = Number(window.localStorage.getItem(volumeKey))
  if (!Number.isFinite(value)) return 1
  return Math.min(1, Math.max(0, value))
}

function readStoredMuted() {
  if (typeof window === 'undefined') return false
  return window.localStorage.getItem(mutedKey) === 'true'
}

function persistVolumeState(volume: number, muted: boolean) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(volumeKey, String(volume))
  window.localStorage.setItem(mutedKey, String(muted))
}

function mediaTypeFor(info: VideoInfo | null): 'video' | 'music' {
  if (!info) return 'video'
  if (info.playback_kind) return info.playback_kind
  if (info.is_music_video || info.music_video_type) return 'video'
  if ((info.genre || '').toLowerCase() === 'music') return 'music'
  if (info.track || info.artist || info.album) return 'music'
  return 'video'
}

function isMusicVideo(info: VideoInfo | null): boolean {
  if (!info) return false
  return Boolean(info.is_music_video || info.media_override === 'music_video' || info.music_video_type)
}

/** Persists album-art URLs by videoId across player activations within a session. */
const albumCoverCache = new Map<string, string>()

function displayThumbnailForInfo(info: VideoInfo | null): string {
  if (!info) return ''
  if (mediaTypeFor(info) === 'music' && !isMusicVideo(info)) {
    return info.cover_art || info.thumbnail || info.thumbnails?.[0]?.url || ''
  }
  return info.thumbnail || info.thumbnails?.[0]?.url || info.cover_art || ''
}

function displayTitleForInfo(info: VideoInfo | null): string {
  if (!info) return ''
  if (mediaTypeFor(info) === 'music' && !isMusicVideo(info)) {
    return info.track || info.title || ''
  }
  return info.title || info.track || ''
}

function playerSnapshotFromInfo(info: VideoInfo | null) {
  return {
    title: displayTitleForInfo(info),
    thumbnail: displayThumbnailForInfo(info),
    duration: info?.duration,
    mediaKind: mediaTypeFor(info),
    isMusicVideo: isMusicVideo(info),
    artist: info?.artist,
    album: info?.album,
    track: info?.track,
    coverArtOrigin: info?.cover_art_origin,
  } as const
}

/** Remote playlist/album from `/playlist/:id` — not Music tag queues (those use `music-tag:` ids). */
function isRemotePlaylistOrAlbumQueue(source: QueueSource | null): boolean {
  if (!source) return false
  return !source.playlistId.startsWith('music-tag:')
}

function pickStrongestMusicRecommendation(
  recs: MusicRecommendation[],
  excludeVideoId: string,
): MusicRecommendation | null {
  const candidates = recs.filter((r) => r.video_id && r.video_id !== excludeVideoId)
  if (candidates.length === 0) return null
  candidates.sort(
    (a, b) => (b.graph_score ?? Number.NEGATIVE_INFINITY) - (a.graph_score ?? Number.NEGATIVE_INFINITY),
  )
  return candidates[0]
}

function isUnavailableTitle(title: string | undefined | null): boolean {
  if (!title) return false
  return /\b(private|deleted|unavailable)\s+video\b/i.test(title)
}

function CornerActionButton({
  title,
  ariaLabel,
  onClick,
  danger = false,
  active = false,
  large = false,
  children,
}: {
  title: string
  ariaLabel: string
  onClick: () => void
  danger?: boolean
  active?: boolean
  /** Larger hit target + glyph (e.g. creator links). */
  large?: boolean
  children: React.ReactNode
}) {
  const shell = large
    ? 'h-10 w-10 sm:h-11 sm:w-11'
    : 'h-8 w-8 sm:h-9 sm:w-9'
  return (
    <button
      type="button"
      className={`group flex ${shell} items-center justify-center rounded-full border bg-black/55 px-0 py-0 text-white/85 shadow-[0_8px_24px_rgba(0,0,0,0.3)] backdrop-blur-sm transition-[transform,border-color,background-color,color] duration-200 hover:-translate-y-0.5 hover:scale-[1.03] ${
        danger
          ? 'border-white/15 hover:border-red-400/40 hover:bg-black/70 hover:text-white'
          : active
            ? 'border-accent/45 bg-black/70 text-white ring-1 ring-white/16'
            : 'border-white/20 hover:border-accent/45 hover:bg-black/70 hover:text-white'
      }`}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
    >
      {children}
    </button>
  )
}

/** Same shell as `CornerActionButton` — library controls beside the gear on compact layout. */
const PLAYER_COMPACT_TOPBAR_BTN =
  'group flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/55 px-0 py-0 text-white/85 shadow-[0_8px_24px_rgba(0,0,0,0.3)] backdrop-blur-sm transition-[transform,border-color,background-color,color] duration-200 hover:-translate-y-0.5 hover:scale-[1.03] hover:border-accent/45 hover:bg-black/70 hover:text-white sm:h-9 sm:w-9'
const PLAYER_COMPACT_TOPBAR_BTN_LATER_OK =
  'group flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-emerald-400/45 bg-black/70 px-0 py-0 text-emerald-200 shadow-[0_8px_24px_rgba(0,0,0,0.3)] ring-1 ring-white/16 backdrop-blur-sm transition-[transform,border-color,background-color,color] duration-200 sm:h-9 sm:w-9'

function MiniTransportIcon({ direction }: { direction: 'prev' | 'next' }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="h-[18px] w-[18px]">
      {direction === 'prev' ? (
        <>
          <path d="M5.5 5.25v9.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="m14.25 5.25-6.5 4.75 6.5 4.75V5.25Z" fill="currentColor" />
        </>
      ) : (
        <>
          <path d="M14.5 5.25v9.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="m5.75 5.25 6.5 4.75-6.5 4.75V5.25Z" fill="currentColor" />
        </>
      )}
    </svg>
  )
}

function MiniTransportButton({
  direction,
  title,
  ariaLabel,
  onClick,
  disabled = false,
}: {
  direction: 'prev' | 'next'
  title: string
  ariaLabel: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      data-controls=""
      type="button"
      className={`pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border bg-black/58 text-white shadow-[0_14px_34px_rgba(0,0,0,0.32)] backdrop-blur-md transition-[transform,border-color,background-color,color,opacity] duration-200 ${
        disabled
          ? 'border-white/10 text-white/30 opacity-50'
          : 'border-white/22 hover:-translate-y-0.5 hover:border-accent/45 hover:bg-black/74 hover:text-white'
      }`}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      disabled={disabled}
    >
      <MiniTransportIcon direction={direction} />
    </button>
  )
}

function ChevronDownIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="h-3.5 w-3.5">
      <path d="m5.5 7.5 4.5 4.5 4.5-4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function CollapseChevronIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="h-[18px] w-[18px]">
      <path d="m5 7.25 5 5 5-5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function ExpandChevronIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path d="m5 12.75 5-5 5 5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function CloseIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path d="m6 6 8 8m0-8-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function DotsVerticalIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <circle cx="12" cy="5" r="1.85" />
      <circle cx="12" cy="12" r="1.85" />
      <circle cx="12" cy="19" r="1.85" />
    </svg>
  )
}

function MusicNoteIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V5h-6z" />
    </svg>
  )
}

function FilmStripIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <rect x="4" y="5" width="16" height="14" rx="2" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M7 5v14M17 5v14M7 9H4M7 12H4M7 15H4M20 9h-3M20 12h-3M20 15h-3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function QueueListIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M5 7h14M5 12h10M5 17h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function MusicDockShuffleIcon({ className = 'h-[26px] w-[26px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M2 18h1.4a2 2 0 0 0 1.8-1.2l3.6-8.4a2 2 0 0 1 1.8-1.2h2.4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="m16 6 4 4-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M2 6h1.4a2 2 0 0 1 1.8 1.2l3.6 8.4a2 2 0 0 0 1.8 1.2h2.4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="m8 6-4 4 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function MusicDockSkipBackIcon({ className = 'h-[26px] w-[26px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M19 12H7m5-5-5 5 5 5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function MusicDockSkipForwardIcon({ className = 'h-[26px] w-[26px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M16.1 5.5v13h2.4v-13h-2.4zM6 5.5L14 12 6 18.5v-13z" />
    </svg>
  )
}

function MusicDockRepeatIcon({
  mode,
  className = 'h-[26px] w-[26px]',
}: {
  mode: 'off' | 'all' | 'one'
  className?: string
}) {
  return (
    <span className="relative inline-flex items-center justify-center" aria-hidden>
      <svg viewBox="0 0 24 24" fill="none" className={className}>
        <path d="M17 2v5h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M3 11V9a4 4 0 0 1 4-4h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M7 22v-5H2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M21 13v2a4 4 0 0 1-4 4H3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {mode === 'one' ? (
        <span className="absolute -bottom-0.5 -right-0.5 min-w-[11px] rounded bg-white/90 px-[2px] text-center text-[9px] font-bold leading-none text-black">
          1
        </span>
      ) : null}
    </span>
  )
}

function MusicDockLyricsIcon({ className = 'h-[26px] w-[26px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <rect x="4" y="5" width="16" height="14" rx="4" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 10h8M8 13h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

/** Music dock “add” glyph (older trees used `HeartOutlineIcon` + listen-later on this spot). */
function PlusCircleIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12 3.25a8.75 8.75 0 1 0 0 17.5 8.75 8.75 0 0 0 0-17.5Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path d="M12 8v8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
      <path d="M8 12h8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    </svg>
  )
}

function TagIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4 6a2 2 0 0 1 2-2h4.5a2 2 0 0 1 1.4.6l8.5 8.5a2 2 0 0 1 0 2.8l-4.7 4.7a2 2 0 0 1-2.8 0L5.6 12.6A2 2 0 0 1 5 11.2V6z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="8.5" cy="7.5" r="1.2" fill="currentColor" />
    </svg>
  )
}

/** Bandcamp / Patreon “creator links” entry in top video chrome. */
function CreatorLinksIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M10.5 13.5a4.5 4.5 0 0 1 6.4-6.4l1.1 1.1a4.5 4.5 0 0 1-6.36 6.36L10 14.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13.5 10.5a4.5 4.5 0 0 1-6.4 6.4l-1.1-1.1a4.5 4.5 0 0 1 6.36-6.36L14 9.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Mobile settings: only offer English / Spanish caption tracks (Invidious often lists dozens). */
function passesMobileSubtitleFilter(label: string): boolean {
  const t = label.trim().toLowerCase()
  if (/\benglish\b/.test(t)) return true
  if (/\bspanish\b/.test(t) || /\bespañol\b/.test(t) || /\bespaol\b/.test(t)) return true
  if (/^en([._\s-]|$)/i.test(label.trim())) return true
  if (/^es([._\s-]|$)/i.test(label.trim())) return true
  return false
}

/** Headphones glyph (Listen Later) — matches Watch page control strip. */
function ListenLaterHeadphonesIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M3 18v-6a9 9 0 0 1 18 0v6"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M21 19a2 2 0 0 1-2 2h-1v-8h1a2 2 0 0 1 2 2v4ZM3 19a2 2 0 0 0 2 2h1v-8H5a2 2 0 0 0-2 2v4Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  )
}

const PLAYER_SHELF_ROUND_BTN =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/18 bg-black/25 text-white/80 transition-colors hover:border-accent/35 hover:text-white'
const PLAYER_SHELF_ROUND_BTN_SUCCESS =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-500/35 bg-emerald-500/14 text-emerald-200 transition-colors'

function YoutubeExternalIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
    </svg>
  )
}

function BandcampIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M0 18.75l7.437-13.5H24l-7.5 13.5H0z" />
    </svg>
  )
}

/** Fixed-width dock label: slow horizontal scroll on hover when text overflows. */
function MusicDockScrollText({
  text,
  className,
  onClick,
}: {
  text: string
  className: string
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void
}) {
  const outerRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLSpanElement>(null)
  const [overflow, setOverflow] = useState(0)
  const [hover, setHover] = useState(false)

  const measure = useCallback(() => {
    const o = outerRef.current
    const i = innerRef.current
    if (!o || !i) return
    const d = i.scrollWidth - o.clientWidth
    setOverflow(d > 1 ? d : 0)
  }, [text])

  useLayoutEffect(() => {
    measure()
    const el = outerRef.current
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(measure) : null
    if (ro && el) ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure, text])

  useEffect(() => {
    setHover(false)
  }, [text])

  const durationSec =
    overflow <= 0 ? 0 : Math.min(7, Math.max(2, overflow / 55))

  const spanStyle: CSSProperties = {
    transform: hover && overflow > 0 ? `translateX(-${overflow}px)` : 'translateX(0)',
    transition:
      hover && overflow > 0
        ? `transform ${durationSec}s linear`
        : 'transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)',
  }

  const line = (
    <div ref={outerRef} className="min-w-0 overflow-hidden">
      <span ref={innerRef} className={`inline-block max-w-none whitespace-nowrap ${className}`} style={spanStyle}>
        {text}
      </span>
    </div>
  )

  const hoverHandlers = {
    onMouseEnter: () => overflow > 0 && setHover(true),
    onMouseLeave: () => setHover(false),
  }

  if (onClick) {
    return (
      <button
        type="button"
        className="block w-full min-w-0 border-0 bg-transparent p-0 text-left outline-none ring-0 transition-colors hover:text-white/85"
        title={text}
        onClick={onClick}
        {...hoverHandlers}
      >
        {line}
      </button>
    )
  }

  return (
    <div title={overflow > 0 ? text : undefined} {...hoverHandlers}>
      {line}
    </div>
  )
}

function SpeakerIcon({ muted, volume, className }: { muted: boolean; volume: number; className?: string }) {
  const silent = muted || volume <= 0
  const loud = volume > 0.55

  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className ?? 'h-5 w-5 sm:h-[22px] sm:w-[22px]'}>
      <path
        d="M5 9.5v5h3.4L13 18V6l-4.6 3.5H5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {silent ? (
        <path
          d="m16.25 9.25 4.5 4.5m0-4.5-4.5 4.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      ) : loud ? (
        <>
          <path
            d="M16.25 9.25a4.75 4.75 0 0 1 0 5.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M18.85 6.75a8.25 8.25 0 0 1 0 10.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      ) : (
        <path
          d="M16.25 10.1a3 3 0 0 1 0 3.8"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  )
}

function CinemaIcon({ active = false }: { active?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[18px] w-[18px]">
      <rect x="3.25" y="5.25" width="17.5" height="13.5" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 9h8M7 14.25h10" stroke="currentColor" strokeWidth={active ? '2' : '1.6'} strokeLinecap="round" />
    </svg>
  )
}

function FullscreenIcon({ active = false }: { active?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[18px] w-[18px]">
      {active ? (
        <path
          d="M9 9 4.5 4.5M9 9V4.5M9 9H4.5m10.5 0 4.5-4.5M15 9h4.5M15 9V4.5m0 6 4.5 4.5M15 15v4.5M15 15h4.5m-10.5 0-4.5 4.5M9 15H4.5M9 15v4.5"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M3.75 9V3.75m0 0H9m-5.25 0L9 9m11.25 0V3.75m0 0H15m5.25 0L15 9m-11.25 6v5.25m0 0H9m-5.25 0L9 15m11.25 0v5.25m0 0H15m5.25 0L15 15"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]">
      <path
        d="M10.95 3.7h2.1l.5 2.02a6.57 6.57 0 0 1 1.54.64l1.82-1.02 1.48 1.48-1.02 1.82c.25.49.46 1.01.61 1.55l2.04.5v2.09l-2.04.5a6.5 6.5 0 0 1-.63 1.53l1.04 1.84-1.48 1.48-1.84-1.04c-.49.25-1 .46-1.53.63l-.5 2.04h-2.09l-.5-2.04a6.5 6.5 0 0 1-1.53-.63L7 18.66l-1.48-1.48 1.04-1.84a6.5 6.5 0 0 1-.63-1.53l-2.04-.5v-2.09l2.04-.5c.16-.54.37-1.06.63-1.55L5.52 6.82 7 5.34l1.82 1.02a6.57 6.57 0 0 1 1.54-.64l.59-2.02Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.8" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function DownloadProgressRing({
  status,
  progress,
  compact = false,
}: {
  status: 'none' | 'downloading' | 'done' | 'failed'
  progress: number
  compact?: boolean
}) {
  const radius = compact ? 11.5 : 13
  const strokeWidth = compact ? 2.75 : 3
  const size = radius * 2 + strokeWidth * 2
  const circumference = 2 * Math.PI * radius
  const normalized = Math.max(0, Math.min(100, Math.round(progress)))
  const strokeDashoffset = circumference * (1 - normalized / 100)
  const stroke = status === 'done'
    ? '#34d399'
    : status === 'failed'
      ? '#fb7185'
      : `hsl(${Math.round(18 + normalized * 1.2)} 92% 60%)`
  const label = status === 'failed' ? '!' : `${normalized}`

  return (
    <div className={`relative flex items-center justify-center ${compact ? 'h-8 w-8' : 'h-9 w-9'}`}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        fill="none"
        aria-hidden="true"
        className={`${compact ? 'h-8 w-8' : 'h-9 w-9'} -rotate-90`}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
        />
      </svg>
      <span
        className={`pointer-events-none absolute font-semibold tabular-nums ${compact ? 'text-[8px]' : 'text-[9px]'} ${
          status === 'failed' ? 'text-rose-200' : 'text-white/80'
        }`}
      >
        {label}
      </span>
    </div>
  )
}

function DownloadStatusBadge({
  status,
  progress,
  mode,
  compact = false,
}: {
  status: 'none' | 'downloading' | 'done' | 'failed'
  progress: number
  mode: 'video' | 'audio'
  compact?: boolean
}) {
  const toneClass = status === 'done'
    ? 'border-emerald-400/25 bg-emerald-500/10'
    : status === 'failed'
      ? 'border-red-400/20 bg-red-500/10'
      : 'border-white/15 bg-black/40'
  const labelClass = status === 'done'
    ? 'text-emerald-300'
    : status === 'failed'
      ? 'text-red-300'
      : 'text-accent'
  const title = status === 'done'
    ? (mode === 'audio' ? 'Audio ready' : 'Local ready')
    : status === 'failed'
      ? 'Download failed'
      : mode === 'audio'
        ? 'Saving audio'
        : 'Saving local'
  const detail = status === 'done'
    ? 'Available offline'
    : status === 'failed'
      ? 'Try another source'
      : `${Math.max(0, Math.min(100, Math.round(progress)))}% complete`

  return (
    <div className={`flex items-center gap-2 rounded-full border ${compact ? 'px-2 py-1.5' : 'max-w-[164px] px-2.5 py-1.5'} ${toneClass}`}>
      <DownloadProgressRing status={status} progress={progress} compact={compact} />
      <div className="min-w-0">
        <p className={`truncate text-[9px] font-mono uppercase tracking-[0.14em] ${labelClass}`}>{title}</p>
        <p className="truncate text-[10px] text-white/62">{detail}</p>
      </div>
    </div>
  )
}

function PlayerControlButton({
  title,
  ariaLabel,
  onClick,
  active = false,
  tone = 'default',
  className = '',
  variant = 'pill',
  ariaExpanded,
  ariaHaspopup,
  ariaPressed,
  children,
}: {
  title: string
  ariaLabel?: string
  onClick: () => void
  active?: boolean
  tone?: 'default' | 'accent' | 'success' | 'warning'
  className?: string
  /** `bare`: borderless icon/text control (desktop transport). `pill`: bordered capsule. */
  variant?: 'pill' | 'bare'
  ariaExpanded?: boolean
  ariaHaspopup?: React.AriaAttributes['aria-haspopup']
  ariaPressed?: boolean
  children: React.ReactNode
}) {
  const toneClass =
    tone === 'success'
      ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-200 hover:border-emerald-300/50 hover:bg-emerald-500/18'
      : tone === 'accent'
        ? 'border-accent/35 bg-accent/12 text-accent hover:border-accent/55 hover:bg-accent/18'
        : tone === 'warning'
          ? 'border-yellow-400/28 bg-yellow-500/12 text-yellow-200 hover:border-yellow-300/45 hover:bg-yellow-500/18'
          : 'border-white/16 bg-black/45 text-white/82 hover:border-white/28 hover:bg-black/65 hover:text-white'

  if (variant === 'bare') {
    const bareIdle =
      tone === 'success'
        ? 'text-emerald-200/88 hover:bg-white/10 hover:text-emerald-100'
        : tone === 'accent'
          ? 'text-white/80 hover:bg-white/10 hover:text-accent'
          : tone === 'warning'
            ? 'text-amber-100/85 hover:bg-white/10 hover:text-amber-50'
            : 'text-white/78 hover:bg-white/10 hover:text-white'
    const bareActive =
      tone === 'success'
        ? 'bg-emerald-500/18 text-emerald-50'
        : tone === 'accent' || tone === 'warning'
          ? 'bg-white/14 text-white'
          : 'bg-white/14 text-white'
    return (
      <button
        type="button"
        className={`relative inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-1 !border-0 !bg-transparent !shadow-none rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors duration-150 sm:px-2 sm:py-1 sm:text-[11px] ${
          active ? bareActive : bareIdle
        } disabled:!opacity-40 ${className}`}
        onClick={onClick}
        title={title}
        aria-label={ariaLabel ?? title}
        aria-expanded={ariaExpanded}
        aria-haspopup={ariaHaspopup}
        aria-pressed={ariaPressed}
      >
        {children}
      </button>
    )
  }

  return (
    <button
      type="button"
      className={`relative shrink-0 rounded-full border px-2 py-1.5 text-[10px] font-medium shadow-[0_8px_22px_rgba(0,0,0,0.24)] backdrop-blur-sm transition-colors duration-200 sm:px-2.5 sm:text-[11px] ${toneClass} ${active ? 'ring-1 ring-white/18' : ''} ${className}`}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title}
      aria-expanded={ariaExpanded}
      aria-haspopup={ariaHaspopup}
      aria-pressed={ariaPressed}
    >
      {children}
    </button>
  )
}

function PlayerMenu({
  children,
  className = '',
  style,
  /** `above`: open upward (e.g. bottom bar). `below`: open downward (e.g. top-corner actions). */
  placement = 'above',
}: {
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
  placement?: 'above' | 'below'
}) {
  const shell =
    'z-[24] min-w-[10rem] rounded-[16px] border border-white/12 bg-[rgba(4,8,16,0.96)] p-1.5 shadow-[0_20px_54px_rgba(0,0,0,0.5)] backdrop-blur-xl sm:min-w-[11rem] sm:rounded-[18px] sm:p-2'
  if (placement === 'below') {
    /** `absolute` so wide panels (e.g. creator links) do not widen the top-chrome flex row or push sibling buttons. */
    return (
      <div
        data-controls-menu=""
        className={`absolute right-0 top-full mt-2 ${shell} ${className}`}
        style={style}
      >
        {children}
      </div>
    )
  }
  return (
    <div
      data-controls-menu=""
      className={`absolute bottom-full right-0 mb-2 ${shell} ${className}`}
      style={style}
    >
      {children}
    </div>
  )
}

function PlayerMenuItem({
  onClick,
  active = false,
  disabled = false,
  tone = 'default',
  className = '',
  children,
}: {
  onClick: () => void
  active?: boolean
  disabled?: boolean
  tone?: 'default' | 'success' | 'accent' | 'warning'
  className?: string
  children: React.ReactNode
}) {
  const toneClass =
    tone === 'success'
      ? active
        ? 'border-emerald-400/35 bg-emerald-500/16 text-emerald-100'
        : 'border-transparent bg-transparent text-white/80 hover:border-emerald-400/28 hover:bg-emerald-500/10 hover:text-white'
      : tone === 'accent'
        ? active
          ? 'border-accent/38 bg-accent/14 text-white'
          : 'border-transparent bg-transparent text-white/80 hover:border-accent/22 hover:bg-accent/10 hover:text-white'
        : tone === 'warning'
          ? active
            ? 'border-yellow-400/30 bg-yellow-500/14 text-yellow-100'
            : 'border-transparent bg-transparent text-white/80 hover:border-yellow-400/22 hover:bg-yellow-500/10 hover:text-white'
          : active
            ? 'border-white/14 bg-white/10 text-white'
            : 'border-transparent bg-transparent text-white/78 hover:border-white/10 hover:bg-white/6 hover:text-white'

  return (
    <button
      type="button"
      className={`w-full items-start justify-between rounded-[12px] border px-3 py-2 text-left text-[12px] transition-colors duration-150 ${toneClass} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

type PlayMode = 'bandcamp' | 'proxy' | 'mux' | 'local'
type OpenMenu = 'source' | 'sound' | 'quality' | 'captions' | 'more' | 'musicDock' | 'watchLinks' | 'videoType' | null

interface PlayerProps {
  videoId: string
  mini?: boolean
  /** True when mounted as the fixed bottom bar (100px). Ensures proper height constraints regardless of media type. */
  bottomBar?: boolean
  /** Full player embedded in the fixed `/watch` overlay — cap stage height so metadata scrolls under a shorter frame. */
  embeddedWatchOverlay?: boolean
  onMinimize?: () => void
  onMaximize?: () => void
  /** Open the global queue drawer (e.g. from bottom music dock). */
  onOpenQueue?: () => void
  onClose?: () => void
  cinemaView?: boolean
  showCinemaToggle?: boolean
  onToggleCinema?: () => void
}

export default function Player({
  videoId,
  mini = false,
  bottomBar = false,
  embeddedWatchOverlay = false,
  onMinimize,
  onMaximize,
  onOpenQueue,
  onClose,
  cinemaView = false,
  showCinemaToggle = false,
  onToggleCinema,
}: PlayerProps) {
  const navigate = useNavigate()
  /** Two stacked `<video>` elements: crossfade handoff for gapless-ish playlist advances. */
  const slot0Ref = useRef<HTMLVideoElement | null>(null)
  const slot1Ref = useRef<HTMLVideoElement | null>(null)
  const activeSlotRef = useRef(0)
  const [activeSlot, setActiveSlot] = useState(0)
  /** When set, the next `load()` for this `videoId` skips tearing down the element (already playing from preload). */
  const skipFullLoadRef = useRef<string | null>(null)
  const preparedNextIdRef = useRef<string | null>(null)
  const preloadInfoRef = useRef<VideoInfo | null>(null)

  function activeVideoEl(): HTMLVideoElement | null {
    return activeSlotRef.current === 0 ? slot0Ref.current : slot1Ref.current
  }
  function inactiveVideoEl(): HTMLVideoElement | null {
    return activeSlotRef.current === 0 ? slot1Ref.current : slot0Ref.current
  }

  useEffect(() => {
    activeSlotRef.current = activeSlot
  }, [activeSlot])

  const containerRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrubbingRef = useRef(false)
  const tapCountRef = useRef(0)
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tapSideRef = useRef<'left' | 'right' | 'center'>('center')
  const videoSideTapCountRef = useRef(0)
  const videoSideTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const videoSideTapSideRef = useRef<'left' | 'right'>('left')

  const activatePlayer = usePlayerStore((s) => s.activatePlayer)
  const syncPlayback = usePlayerStore((s) => s.syncPlayback)
  const preferMusicChrome = usePlayerStore((s) => s.preferMusicChrome)
  const setPreferMusicChrome = usePlayerStore((s) => s.setPreferMusicChrome)
  const setPreferFullWatchOverride = usePlayerStore((s) => s.setPreferFullWatchOverride)
  const musicNowPlayingOpen = usePlayerStore((s) => s.musicNowPlayingOpen)
  const setMusicNowPlayingOpen = usePlayerStore((s) => s.setMusicNowPlayingOpen)
  const setWatchPageActionsHost = usePlayerStore((s) => s.setWatchPageActionsHost)
  const watchExternalLinks = usePlayerStore((s) => s.watchExternalLinks)
  const playerStoreArtist = usePlayerStore((s) => s.artist)
  const playerStoreAlbum = usePlayerStore((s) => s.album)
  const playerStoreTitle = usePlayerStore((s) => s.title)
  const playerStoreTrack = usePlayerStore((s) => s.track)
  const playerStoreThumbnail = usePlayerStore((s) => s.thumbnail)
  const preferClientNowPlaying = usePlayerStore((s) => s.preferClientNowPlaying)
  const bindWatchPageActionsHost = useCallback((el: HTMLDivElement | null) => {
    setWatchPageActionsHost(el)
  }, [setWatchPageActionsHost])
  const queue = useQueueStore((s) => s.queue)
  const queueIndex = useQueueStore((s) => s.queueIndex)
  const queueSource = useQueueStore((s) => s.queueSource)
  const repeatMode = useQueueStore((s) => s.repeatMode)
  const shuffleMode = useQueueStore((s) => s.shuffleMode)
  const toggleShuffle = useQueueStore((s) => s.toggleShuffle)
  const cycleRepeat = useQueueStore((s) => s.cycleRepeat)
  const setQueueIndex = useQueueStore((s) => s.setQueueIndex)
  const goToNext = useQueueStore((s) => s.goToNext)
  const goToPrev = useQueueStore((s) => s.goToPrev)
  const removeFromQueue = useQueueStore((s) => s.removeFromQueue)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [allQualities, setAllQualities] = useState<number[]>([])
  const [selectedQuality, setSelectedQuality] = useState(720)
  const [displayTime, setDisplayTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [paused, setPaused] = useState(true)
  const pausedRef = useRef(paused)
  const [volume, setVolume] = useState(readStoredVolume)
  const [muted, setMuted] = useState(readStoredMuted)
  const [isMobileViewport, setIsMobileViewport] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia(MOBILE_BREAKPOINT).matches
  ))
  const [isTouchDevice, setIsTouchDevice] = useState(() => (
    typeof window !== 'undefined' && (window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0)
  ))
  const [showControls, setShowControls] = useState(() => {
    if (mini) return true
    if (typeof window === 'undefined') return true
    return !window.matchMedia(MOBILE_BREAKPOINT).matches
  })
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isScrubbing, setIsScrubbing] = useState(false)
  /** Scrub preview tooltip is portaled to `body`; pointer can leave `viewportRef` while still viewing it. */
  const [scrubPreviewPortalHover, setScrubPreviewPortalHover] = useState(false)
  const scrubPreviewPortalHoverRef = useRef(false)
  const [playPulse, setPlayPulse] = useState(false)
  const [playPulseIcon, setPlayPulseIcon] = useState<'▶' | '⏸'>('▶')
  const [seekRipple, setSeekRipple] = useState<{ side: 'left' | 'right'; seconds: number } | null>(null)
  const [playMode, setPlayMode] = useState<PlayMode>('proxy')
  const [ytdlpReady, setYtdlpReady] = useState(false)
  const [upgrading, setUpgrading] = useState(false)
  const [_proxyAttempt, setProxyAttempt] = useState(0)
  const [muxElapsed, setMuxElapsed] = useState(0)
  const [dlProgress, setDlProgress] = useState<number | null>(null)
  const [dlEta, setDlEta] = useState<number | null>(null)
  const [dlPhase, setDlPhase] = useState<string | null>(null)
  const [dlStatus, setDlStatus] = useState<'none' | 'downloading' | 'done' | 'failed'>('none')
  const [dlMode, setDlMode] = useState<'video' | 'audio'>('video')
  const [loadingStep, setLoadingStep] = useState('Loading video')
  const [loadingTitle, setLoadingTitle] = useState('')
  const [loadingThumbnail, setLoadingThumbnail] = useState('')
  const [videoInfoState, setVideoInfoState] = useState<VideoInfo | null>(null)
  const [overrideBusy, setOverrideBusy] = useState(false)
  const [downloadRefreshKey, setDownloadRefreshKey] = useState(0)
  const [sourceSelectionReady, setSourceSelectionReady] = useState(false)
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null)
  const [lyricsOpen, setLyricsOpen] = useState(false)
  const [lyricsState, setLyricsState] = useState<MusicLyricsResponse | null>(null)
  const [lyricsLoading, setLyricsLoading] = useState(false)
  const [lyricsError, setLyricsError] = useState<string | null>(null)
  const [fallbackSuggestion, setFallbackSuggestion] = useState<MusicFallbackResponse | null>(null)
  const [tagAssignOpen, setTagAssignOpen] = useState(false)
  const [lyricsShowTranslation, setLyricsShowTranslation] = useState(false)
  const [sheetRating, setSheetRating] = useState<number | null>(null)
  const [sheetRatingLoading, setSheetRatingLoading] = useState(false)
  const [listenLaterFlash, setListenLaterFlash] = useState(false)

  // Subtitles / CC
  const [subtitles, setSubtitles] = useState<Subtitle[]>([])
  const [activeSubLabel, setActiveSubLabel] = useState<string | null>(null)
  const [preferredSubLabel, setPreferredSubLabel] = useState<string | null>(null)
  const trackElRef = useRef<HTMLTrackElement | null>(null)
  const lyricLineRefs = useRef<Record<number, HTMLDivElement | null>>({})
  const lyricsStateRef = useRef<MusicLyricsResponse | null>(null)
  const lyricsVirtualMarkerIdxRef = useRef<number | null>(null)

  // Refs for error handling / seeking (avoid stale closures)
  const infoRef = useRef<VideoInfo | null>(null)
  const gotDataRef = useRef(false)
  const sourceChangingRef = useRef(false)
  const retryCountRef = useRef(0)
  const playModeRef = useRef<PlayMode>('proxy')
  const ytdlpReadyRef = useRef(false)
  const dlStatusRef = useRef<'none' | 'downloading' | 'done' | 'failed'>('none')
  const currentIdRef = useRef(videoId)
  const qualityRef = useRef(720)
  const muxFailedRef = useRef(false)
  const MAX_RETRIES = 5

  const muxStartRef = useRef(0)
  /** Invidious/API length (seconds). Kept separate so mux can clamp to the real demuxed span. */
  const apiDurationRef = useRef(0)
  const displayTimeRef = useRef(0)
  const durationRef = useRef(0)
  const resumeAtRef = useRef(0)
  const volumeRef = useRef(volume)
  const mutedRef = useRef(muted)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soundHoverCloseRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSyncedSecondRef = useRef(-1)
  const historySavedRef = useRef(false)
  const unavailableHandledRef = useRef<string | null>(null)
  const bandcampFailedRef = useRef(false)
  const nextQueueWarmIdRef = useRef<string | null>(null)
  const markerScopeRef = useRef<'queue' | 'video' | null>(null)
  const activeMarkerIndexRef = useRef(-1)
  const playerMarkersRef = useRef<PlayerMarker[]>([])
  const prevDisplayTimeForVirtualRef = useRef(0)

  const progressPct = duration > 0 ? (displayTime / duration) * 100 : 0
  const downloadPct = dlStatus === 'done' ? 100 : Math.max(0, dlProgress ?? 0)
  const searchMode = useSearchModeStore((s) => s.mode)
  const navSearchMusic = searchMode === 'music'
  const playbackKindMeta = mediaTypeFor(videoInfoState)
  const musicVideo = isMusicVideo(videoInfoState)
  /** Only treat as music *listening* shell when the API says so — not `artist`/`track` heuristics (too many false positives). */
  const shellFromMetadata = Boolean(videoInfoState?.playback_kind === 'music' && !musicVideo)
  /** User explicitly chose “music layout” (pill / menu). Must not depend on navbar search mode — video-mode users need the same toggle on `/watch`. */
  const forcedMusicChrome = Boolean(
    preferMusicChrome && videoInfoState && !musicVideo,
  )
  const showMusicShell = shellFromMetadata || forcedMusicChrome
  /** Do not render video layout in music listening mode (still plays audio). Music videos keep video visible.
   *  Also hide in the fixed bottom bar so the video never bleeds into the 100px dock area.
   *  Navbar “Music” mode alone must not hide video chrome — only `showMusicShell` (metadata music or forced chrome). */
  const hideVideoForMusic = Boolean(
    (mini && bottomBar && !musicVideo) ||
    (!musicVideo && showMusicShell)
  )
  /** Full-size music stage (cover art): YouTube-style tap/double-tap gestures on touch too. */
  const musicNowPlayingGestures = Boolean(
    hideVideoForMusic && !mini && !isFullscreen && showMusicShell,
  )
  /** Compact dock chrome: music track, or navbar “Music” mode (any route). */
  const miniMusicBar = Boolean(mini && !musicVideo && (showMusicShell || navSearchMusic))
  /** In-frame transport + seek (5-column overlay, bottom scrubber) — not the bottom music dock. */
  const showVideoStageControls = !hideVideoForMusic && !miniMusicBar
  /** Mini + video: transport/seek are on the video stage; a full-width blurred bottom bar only masks them. */
  const miniVideoUnobtrusiveBottomChrome = Boolean(mini && showVideoStageControls && !miniMusicBar)
  const hasBandcampSource = Boolean(
    fallbackSuggestion?.bandcamp_audio_url
    || fallbackSuggestion?.bandcamp_embed_url
    || fallbackSuggestion?.bandcamp_url
  )
  const displayCover = preferClientNowPlaying && playerStoreThumbnail
    ? playerStoreThumbnail
    : showMusicShell
      ? (videoInfoState?.cover_art || (videoId ? albumCoverCache.get(videoId) : '') || loadingThumbnail || videoInfoState?.thumbnail || videoInfoState?.thumbnails?.[0]?.url || '')
      : (displayThumbnailForInfo(videoInfoState) || loadingThumbnail)
  const compactControlLayout = isMobileViewport || (isTouchDevice && isFullscreen)
  const queueItem = queueIndex >= 0 ? queue[queueIndex] : null
  const queuedCurrent = queueItem?.videoId === videoId ? queueItem : null
  const prevQueueItem = queuedCurrent && queueIndex > 0 ? queue[queueIndex - 1] : null
  const nextQueueItem = queuedCurrent && queueIndex >= 0 && queueIndex < queue.length - 1 ? queue[queueIndex + 1] : null
  const showMiniAlbumTransport = mini && compactControlLayout && showMusicShell && queueSource?.kind === 'album' && !!queuedCurrent
  const queueMarkers = useMemo(
    () => (queueSource?.kind === 'album' && queue.length > 1 ? buildQueueMarkers(queue) : []),
    [queue, queueSource?.kind],
  )
  const metadataMarkers = useMemo(
    () => (queueMarkers.length === 0 ? (videoInfoState?.album_track_markers || []) : []),
    [queueMarkers.length, videoInfoState?.album_track_markers],
  )
  const playerMarkers = queueMarkers.length > 0 ? queueMarkers : metadataMarkers
  const markerScope = queueMarkers.length > 0 ? 'queue' : metadataMarkers.length > 0 ? 'video' : null
  const currentQueueMarker = queueMarkers.length > 0 && queueIndex >= 0 ? queueMarkers[queueIndex] : null
  const markerClockTime = markerScope === 'queue'
    ? (currentQueueMarker ? currentQueueMarker.start + displayTime : displayTime)
    : displayTime
  const markerTotalDuration = markerScope === 'queue'
    ? (queueMarkers.length > 0
      ? queueMarkers[queueMarkers.length - 1].start + (queueMarkers[queueMarkers.length - 1].duration || 0)
      : duration)
    : duration
  const activeMarkerIndex = useMemo(() => {
    if (playerMarkers.length === 0) return -1
    for (let index = playerMarkers.length - 1; index >= 0; index -= 1) {
      if (markerClockTime >= playerMarkers[index].start) return index
    }
    return 0
  }, [markerClockTime, playerMarkers])

  const virtualHasPrev = markerScope === 'video' && metadataMarkers.length > 1 && activeMarkerIndex > 0
  const virtualHasNext = markerScope === 'video' && metadataMarkers.length > 1 && activeMarkerIndex >= 0 && activeMarkerIndex < metadataMarkers.length - 1
  const virtualRelInSegment = markerScope === 'video' && activeMarkerIndex >= 0
    ? displayTime - (metadataMarkers[activeMarkerIndex]?.start ?? 0)
    : 0
  const hasPrevTrack = Boolean(prevQueueItem || virtualHasPrev)
  const hasNextTrack = Boolean(nextQueueItem) || (repeatMode === 'all' && queue.length > 1) || virtualHasNext
  const canUsePrevTrack = hasPrevTrack || (markerScope === 'video' && metadataMarkers.length > 0 && activeMarkerIndex >= 0 && virtualRelInSegment > 1) || displayTime > 1
  const showVirtualAlbumTransport = mini && compactControlLayout && showMusicShell && markerScope === 'video' && metadataMarkers.length > 1
  const showAlbumTransportControls = showMiniAlbumTransport || showVirtualAlbumTransport

  const shellTrackTitle = useMemo(() => {
    if (markerScope === 'video' && activeMarkerIndex >= 0 && playerMarkers[activeMarkerIndex]?.title) {
      return playerMarkers[activeMarkerIndex].title
    }
    if (preferClientNowPlaying && (playerStoreTrack || playerStoreTitle)) {
      return playerStoreTrack || playerStoreTitle
    }
    const raw = displayTitleForInfo(videoInfoState)
    // For music (non-music-video), strip "Artist - " prefix that YouTube uploaders often include in titles
    if (videoInfoState && mediaTypeFor(videoInfoState) === 'music' && !isMusicVideo(videoInfoState)) {
      const artist = videoInfoState.artist || playerStoreArtist
      if (artist && raw.startsWith(artist + ' - ')) {
        return raw.slice(artist.length + 3)
      }
    }
    return raw
  }, [markerScope, activeMarkerIndex, playerMarkers, videoInfoState, playerStoreArtist, preferClientNowPlaying, playerStoreTrack, playerStoreTitle])

  /** Prefer album/library activation metadata over Invidious uploader/title when `preferClientNowPlaying`. */
  const shellArtistLabel = preferClientNowPlaying && playerStoreArtist
    ? playerStoreArtist
    : (videoInfoState?.artist || playerStoreArtist || videoInfoState?.uploader || '')
  const shellAlbumLabel = preferClientNowPlaying && playerStoreAlbum
    ? playerStoreAlbum
    : (videoInfoState?.album || '')

  const lyricClockTime = useMemo(() => {
    if (markerScope === 'video' && activeMarkerIndex >= 0) {
      const start = playerMarkers[activeMarkerIndex]?.start ?? 0
      return Math.max(0, displayTime - start)
    }
    return displayTime
  }, [markerScope, activeMarkerIndex, playerMarkers, displayTime])

  markerScopeRef.current = markerScope
  activeMarkerIndexRef.current = activeMarkerIndex
  playerMarkersRef.current = playerMarkers

  const canMarkMusicVideoMetadata = !!videoInfoState && !musicVideo && (
    (videoInfoState.genre || '').toLowerCase() === 'music'
    || !!videoInfoState.track
    || !!videoInfoState.artist
    || !!videoInfoState.album
    || !!videoInfoState.music_video_type
  )
  const canMarkMusicVideo = !mini && canMarkMusicVideoMetadata

  useEffect(() => {
    if (!videoId || !videoInfoState) return
    syncPlayback(videoId, playerSnapshotFromInfo(videoInfoState))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when global video/music mode toggles; avoid thrashing on metadata updates
  }, [searchMode])

  useEffect(() => { playModeRef.current = playMode }, [playMode])
  useEffect(() => { qualityRef.current = selectedQuality }, [selectedQuality])
  useEffect(() => { ytdlpReadyRef.current = ytdlpReady }, [ytdlpReady])
  useEffect(() => { dlStatusRef.current = dlStatus }, [dlStatus])
  useEffect(() => { durationRef.current = duration }, [duration])
  useEffect(() => { volumeRef.current = volume }, [volume])
  useEffect(() => { mutedRef.current = muted }, [muted])
  useEffect(() => { scrubbingRef.current = isScrubbing }, [isScrubbing])
  useEffect(() => {
    pausedRef.current = paused
  }, [paused])
  useEffect(() => { lyricsStateRef.current = lyricsState }, [lyricsState])

  const applyDownloadState = useCallback((s: DownloadStateResponse) => {
    const status = (s.status || 'none') as 'none' | 'downloading' | 'done' | 'failed'
    dlStatusRef.current = status
    setDlStatus(status)
    setDlProgress(status === 'done' ? 100 : s.progress)
    setDlEta(status === 'done' ? null : (s.eta ?? null))
    setDlPhase(status === 'done' ? 'done' : status === 'failed' ? null : (s.phase ?? null))
    setDlMode(s.mode === 'audio' ? 'audio' : 'video')
    return status
  }, [])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const viewportMedia = window.matchMedia(MOBILE_BREAKPOINT)
    const coarseMedia = window.matchMedia('(pointer: coarse)')
    const updateViewport = () => setIsMobileViewport(viewportMedia.matches)
    const updateTouch = () => setIsTouchDevice(coarseMedia.matches || navigator.maxTouchPoints > 0)
    updateViewport()
    updateTouch()
    viewportMedia.addEventListener('change', updateViewport)
    coarseMedia.addEventListener('change', updateTouch)
    return () => {
      viewportMedia.removeEventListener('change', updateViewport)
      coarseMedia.removeEventListener('change', updateTouch)
    }
  }, [])
  useEffect(() => {
    persistVolumeState(volume, muted)
    const el = activeVideoEl()
    if (!el) return
    el.volume = volume
    el.muted = muted
  }, [volume, muted])

  useEffect(() => {
    if (!openMenu) return

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (target.closest('[data-controls]')) return
      setOpenMenu(null)
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpenMenu(null)
    }

    clearHideTimer()
    setShowControls(true)

    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [openMenu])

  useEffect(() => {
    if (!showControls) setOpenMenu(null)
  }, [showControls])

  useEffect(() => {
    setOpenMenu(null)
    setTagAssignOpen(false)
    if (isMobileViewport && !mini) {
      setShowControls(false)
    }
  }, [mini, videoId, isMobileViewport])

  useEffect(() => {
    let cancelled = false
    api.getRating(videoId)
      .then((r) => {
        if (!cancelled) setSheetRating(r.rating ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [videoId])

  useEffect(() => {
    if (!showMusicShell) {
      setLyricsOpen(false)
      setLyricsState(null)
      setLyricsLoading(false)
      setLyricsError(null)
      setFallbackSuggestion(null)
    }
  }, [showMusicShell])

  useEffect(() => {
    setFallbackSuggestion(null)
    setSourceSelectionReady(false)
    unavailableHandledRef.current = null
    bandcampFailedRef.current = false
  }, [videoId])

  useEffect(() => {
    if (!videoId) return
    void fetchStoryboard(videoId)
  }, [videoId])

  /** After any interaction shows chrome (`showControls`), hide again while playing (windowed + fullscreen, mobile + desktop). */
  useEffect(() => {
    if (openMenu || !showControls || isScrubbing || scrubPreviewPortalHover) return
    if (paused) return
    scheduleControlsHide(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
    return clearHideTimer
  }, [compactControlLayout, isScrubbing, openMenu, showControls, paused, scrubPreviewPortalHover])

  // Elapsed timer for mux loading phase
  useEffect(() => {
    if (playMode !== 'mux' || !upgrading) return
    setMuxElapsed(0)
    const start = Date.now()
    const id = setInterval(() => setMuxElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(id)
  }, [playMode, upgrading])

  // Add/remove subtitle track on the video element
  useEffect(() => {
    const el = activeVideoEl()
    if (!el) return
    if (trackElRef.current) { trackElRef.current.remove(); trackElRef.current = null }
    if (!activeSubLabel) return
    const track = document.createElement('track')
    track.kind = 'subtitles'
    track.src = api.subtitleUrl(videoId, activeSubLabel)
    track.default = true
    el.appendChild(track)
    trackElRef.current = track
    track.addEventListener('load', () => { track.track.mode = 'showing' }, { once: true })
  }, [activeSubLabel, videoId, activeSlot])

  const setVideoSrc = useCallback((src: string) => {
    const el = activeVideoEl()
    if (!el) return
    console.log('[Player] setVideoSrc:', src.substring(0, 80))
    sourceChangingRef.current = true
    gotDataRef.current = false
    setLoadingStep('Opening stream')
    el.pause()
    try {
      el.currentTime = 0
    } catch {
      // Ignore browsers that reject currentTime resets before metadata.
    }
    el.removeAttribute('src')
    el.load()
    el.volume = volumeRef.current
    el.muted = mutedRef.current
    el.src = src
    el.load()
    setTimeout(() => { sourceChangingRef.current = false }, 800)
    el.play().catch(() => {
      setPaused(true)
      setShowControls(true)
    })
  }, [])

  const doStartMux = useCallback((id: string, quality: number, start?: number) => {
    const t = start !== undefined ? start : resumeAtRef.current
    resumeAtRef.current = 0
    muxStartRef.current = t
    console.log('[Player] starting mux, quality:', quality, 'start:', t)
    setLoadingStep('Preparing best quality stream')
    setUpgrading(true)
    setPlayMode('mux')
    setSourceSelectionReady(true)
    setVideoSrc(api.muxUrl(id, quality, t > 0 ? t : undefined))
  }, [setVideoSrc])

  const doStartLocal = useCallback((id: string, start?: number) => {
    const t = start !== undefined ? start : resumeAtRef.current
    resumeAtRef.current = t
    muxStartRef.current = 0
    console.log('[Player] opening local file at', t)
    setLoadingStep(dlMode === 'audio' ? 'Opening downloaded audio' : 'Opening downloaded file')
    setUpgrading(false)
    setPlayMode('local')
    setSourceSelectionReady(true)
    setVideoSrc(api.localUrl(id))
  }, [dlMode, setVideoSrc])

  const doStartBandcamp = useCallback((source: MusicFallbackResponse, start?: number) => {
    const audioUrl = source.bandcamp_audio_url || ''
    if (!audioUrl) return false
    const t = start !== undefined ? start : resumeAtRef.current
    resumeAtRef.current = t
    muxStartRef.current = 0
    bandcampFailedRef.current = false
    setLoadingStep('Opening Bandcamp stream')
    setUpgrading(false)
    setPlayMode('bandcamp')
    setSourceSelectionReady(true)
    setVideoSrc(audioUrl)
    return true
  }, [setVideoSrc])

  const doStartProxy = useCallback((id: string, info: VideoInfo) => {
    setLoadingStep('Opening compatible stream')
    setPlayMode('proxy')
    setSourceSelectionReady(true)
    muxStartRef.current = 0
    const combined = (info.formats || []).find((f) => f.has_audio)
    if (combined) {
      console.log('[Player] starting proxy with format:', combined.format_id)
      setVideoSrc(api.streamUrl(id, combined.format_id))
    } else if (!muxFailedRef.current) {
      console.log('[Player] no combined format, trying mux')
      setUpgrading(true)
      setPlayMode('mux')
      const t = resumeAtRef.current
      resumeAtRef.current = 0
      muxStartRef.current = t
      setVideoSrc(api.muxUrl(id, qualityRef.current > 360 ? qualityRef.current : 720, t > 0 ? t : undefined))
    } else {
      setError('Could not play video (no playable stream found)')
      setLoading(false)
      setUpgrading(false)
    }
  }, [setVideoSrc])

  const persistHistory = useCallback((force = false) => {
    const currentVideoId = currentIdRef.current
    const info = infoRef.current
    const title = displayTitleForInfo(info)
    if (!currentVideoId || !title) return
    if (!force && historySavedRef.current) return

    historySavedRef.current = true
    api.addToHistory({
      video_id: currentVideoId,
      title,
      thumbnail: displayThumbnailForInfo(info),
      duration: durationRef.current ? Math.floor(durationRef.current) : info?.duration,
      author: info?.uploader,
      author_id: info?.uploader_id,
    })
      .then(() => {
        markFeedBatchesDirty()
        void warmPreferredFeedBatches()
      })
      .catch(() => {
        if (currentIdRef.current === currentVideoId) {
          historySavedRef.current = false
        }
      })
  }, [])

  // Poll background download state and switch to the local file once it exists.
  useEffect(() => {
    if (!sourceSelectionReady || playMode === 'bandcamp') return

    let cancelled = false

    const applyStatus = (s: DownloadStateResponse) => {
      if (cancelled || currentIdRef.current !== videoId) return
      const status = applyDownloadState(s)

      if (status === 'done' && playModeRef.current !== 'local' && playModeRef.current !== 'bandcamp') {
        doStartLocal(videoId, displayTimeRef.current > 0 ? displayTimeRef.current : undefined)
      }
    }

    const poll = async () => {
      try {
        const s = await api.downloadStatus(videoId) as DownloadStateResponse
        applyStatus(s)
        if (s.status === 'done' || s.status === 'failed') clearInterval(id)
      } catch { /* ignore */ }
    }

    api.triggerDownload(videoId).then((s) => {
      applyStatus(s as DownloadStateResponse)
      if ((s as { status: string }).status === 'done' || (s as { status: string }).status === 'failed') clearInterval(id)
    }).catch(() => {})

    const id = setInterval(poll, 2000)
    poll()
    return () => { cancelled = true; clearInterval(id) }
  }, [applyDownloadState, downloadRefreshKey, doStartLocal, playMode, sourceSelectionReady, videoId])

  const deleteDownloadIfInactive = useCallback((id: string) => {
    const routeVideoId = window.location.pathname === '/watch'
      ? new URLSearchParams(window.location.search).get('v')
      : null

    if (routeVideoId === id) return

    const playerState = usePlayerStore.getState()
    if (window.location.pathname !== '/watch' && playerState.active && playerState.videoId === id) return

    api.deleteDownload(id).catch(() => {})
  }, [])

  const loadLyrics = useCallback(async (force = false) => {
    if (!showMusicShell) return
    if (!force && lyricsStateRef.current) return
    setLyricsLoading(true)
    setLyricsError(null)
    try {
      const ms = markerScopeRef.current
      const ami = activeMarkerIndexRef.current
      const pm = playerMarkersRef.current
      const info = infoRef.current
      const override = ms === 'video' && ami >= 0 && pm[ami]?.title && info
        ? {
            track: pm[ami].title,
            artist: info.artist || '',
            album: info.album || '',
          }
        : undefined
      const data = await api.musicLyrics(videoId, override)
      setLyricsState(data)
    } catch (e: unknown) {
      setLyricsError(e instanceof Error ? e.message : 'Lyrics unavailable')
    } finally {
      setLyricsLoading(false)
    }
  }, [showMusicShell, videoId])

  useEffect(() => {
    if (!lyricsOpen || !showMusicShell) {
      lyricsVirtualMarkerIdxRef.current = null
      return
    }
    if (markerScope !== 'video') return
    const prev = lyricsVirtualMarkerIdxRef.current
    lyricsVirtualMarkerIdxRef.current = activeMarkerIndex
    if (prev === null) return
    if (prev === activeMarkerIndex) return
    setLyricsState(null)
    setLyricsError(null)
    void loadLyrics(true)
  }, [activeMarkerIndex, markerScope, lyricsOpen, showMusicShell, loadLyrics])

  function toggleLyricsPanel() {
    const nextOpen = !lyricsOpen
    setLyricsOpen(nextOpen)
    if (nextOpen) {
      setShowControls(true)
      void loadLyrics(false)
    }
  }

  function handlePrevTrack() {
    if (markerScope === 'video' && metadataMarkers.length > 1) {
      const cur = metadataMarkers[activeMarkerIndex] ?? metadataMarkers[0]
      const rel = displayTimeRef.current - (cur?.start ?? 0)
      if (rel > 5 && activeMarkerIndex >= 0 && cur) {
        doSeek(cur.start)
        return
      }
      if (activeMarkerIndex > 0) {
        doSeek(metadataMarkers[activeMarkerIndex - 1].start)
        return
      }
    }
    if (!queuedCurrent) {
      doSeek(0)
      return
    }
    if (displayTimeRef.current > 1) {
      doSeek(0)
      return
    }
    if (queueIndex > 0) {
      goToPrev()
    } else {
      doSeek(0)
    }
  }

  function handleNextTrack() {
    if (markerScope === 'video' && metadataMarkers.length > 1 && activeMarkerIndex >= 0 && activeMarkerIndex < metadataMarkers.length - 1) {
      doSeek(metadataMarkers[activeMarkerIndex + 1].start)
      return
    }
    if (!queuedCurrent) return
    if (nextQueueItem) {
      goToNext()
      return
    }
    if (repeatMode === 'all' && queue.length > 1) {
      setQueueIndex(0)
    }
  }

  function handleMarkerJump(marker: PlayerMarker) {
    if (markerScope === 'queue' && marker.queueIndex != null) {
      if (marker.queueIndex === queueIndex) {
        doSeek(0)
        return
      }
      setQueueIndex(marker.queueIndex)
      return
    }

    doSeek(marker.start)
  }

  function handleRemoveCurrentTrack() {
    if (!queuedCurrent) return
    const shouldWrap = repeatMode === 'all' && queueIndex === queue.length - 1 && queue.length > 1
    deleteDownloadIfInactive(queuedCurrent.videoId)
    removeFromQueue(queueIndex)
    if (shouldWrap) {
      window.setTimeout(() => setQueueIndex(0), 0)
    }
  }

  async function handleUnavailableTrack(reason: string, titleHint = '', artistHint = '') {
    if (unavailableHandledRef.current === videoId) return
    unavailableHandledRef.current = videoId

    const fallback = await api.musicFallback({
      video_id: videoId,
      title: titleHint || queuedCurrent?.title || '',
      artist: artistHint || queuedCurrent?.author || '',
    }).catch(() => null)

    if (currentIdRef.current !== videoId) return
    setFallbackSuggestion(fallback)

    if (fallback?.bandcamp_audio_url && !bandcampFailedRef.current) {
      setError(null)
      setLoading(true)
      setUpgrading(false)
      doStartBandcamp(fallback, displayTimeRef.current > 0 ? displayTimeRef.current : undefined)
      return
    }

    if (queuedCurrent) {
      const hasForwardTrack = Boolean(nextQueueItem) || (repeatMode === 'all' && queue.length > 1)
      if (hasForwardTrack) {
        handleRemoveCurrentTrack()
        return
      }
    }

    setError(fallback?.bandcamp_url ? `${reason} Bandcamp fallback available.` : reason)
    setLoading(false)
    setUpgrading(false)
  }

  // Load video when videoId changes
  useEffect(() => {
    const previousVideoId = currentIdRef.current
    currentIdRef.current = videoId
    let cancelled = false

    async function load() {
      if (skipFullLoadRef.current === videoId) {
        skipFullLoadRef.current = null
        setLoading(false)
        setUpgrading(false)
        setError(null)
        setSourceSelectionReady(true)
        gotDataRef.current = true
        setPaused(false)
        const data = infoRef.current
        if (data && !cancelled) {
          api.ytdlpFormats(videoId).then((fmts) => {
            if (cancelled || currentIdRef.current !== videoId) return
            const invHeights = [...new Set([
              ...((data.formats || []).filter((f) => f.height).map((f) => f.height!)),
              ...fmts.filter((f) => f.height).map((f) => f.height!),
            ])]
            if (invHeights.length) setAllQualities(invHeights.sort((a, b) => b - a))
            setYtdlpReady(true)
            ytdlpReadyRef.current = true
            if (!muxFailedRef.current && playModeRef.current === 'proxy' && dlStatusRef.current !== 'done') {
              retryCountRef.current = 0
              const el = activeVideoEl()
              const t = el && Number.isFinite(el.currentTime) ? el.currentTime : 0
              doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, t)
            }
          }).catch((e) => console.warn('[Player] yt-dlp formats failed (seamless):', e))
        }
        return
      }

      const queueState = useQueueStore.getState()
      const currentQueueItem = queueState.queue[queueState.queueIndex]
      const queueSnapshot = currentQueueItem?.videoId === videoId ? currentQueueItem : null
      const switchingVideo = !!previousVideoId && previousVideoId !== videoId
      setLoadingStep(switchingVideo ? 'Loading next video' : 'Loading video')
      setLoadingTitle(queueSnapshot?.title || '')
      // Cache album art from the activation snapshot (music tracks pass cover_art as thumbnail)
      const activationThumb = usePlayerStore.getState().thumbnail
      if (activationThumb && usePlayerStore.getState().videoId === videoId) {
        albumCoverCache.set(videoId, activationThumb)
      }
      if (queueSnapshot?.thumbnail) albumCoverCache.set(videoId, queueSnapshot.thumbnail)
      setLoadingThumbnail(albumCoverCache.get(videoId) || queueSnapshot?.thumbnail || '')
      setLoading(true)
      setError(null)
      setPlayMode('proxy')
      setYtdlpReady(false)
      ytdlpReadyRef.current = false
      setUpgrading(false)
      setProxyAttempt(1)
      setMuxElapsed(0)
      // Immediately freeze the video element so onTimeUpdate stops firing old timestamps
      const freezeEl = activeVideoEl()
      if (freezeEl) {
        freezeEl.pause()
        try { freezeEl.currentTime = 0 } catch { /* ignore pre-metadata errors */ }
      }
      setDisplayTime(0)
      setDuration(0)
      apiDurationRef.current = 0
      displayTimeRef.current = 0
      lastSyncedSecondRef.current = -1
      historySavedRef.current = false
      muxStartRef.current = 0
      infoRef.current = null
      gotDataRef.current = false
      retryCountRef.current = 0
      muxFailedRef.current = false
      setSubtitles([])
      setActiveSubLabel(null)
      setPreferredSubLabel(null)
      setDlProgress(null)
      setDlEta(null)
      setDlPhase(null)
      setDlMode('video')
      dlStatusRef.current = 'none'
      setDlStatus('none')
      setVideoInfoState(null)
      setLyricsOpen(false)
      setLyricsState(null)
      setLyricsError(null)

      const playerSnapshot = usePlayerStore.getState()
      const sameVideoResume =
        playerSnapshot.videoId === videoId && playerSnapshot.position > 0 ? playerSnapshot.position : 0
      const optMusicSurface = useSearchModeStore.getState().mode === 'music'
      activatePlayer(
        videoId,
        optMusicSurface ? { mediaKind: 'music', isMusicVideo: false } : { isMusicVideo: false },
      )
      resumeAtRef.current = sameVideoResume
      const progressPromise = sameVideoResume > 0
        ? Promise.resolve({ position: sameVideoResume })
        : api.getProgress(videoId).catch(() => ({ position: 0 }))

      if (queueSnapshot && isUnavailableTitle(queueSnapshot.title)) {
        await handleUnavailableTrack('Track unavailable on YouTube.', queueSnapshot.title, queueSnapshot.author || '')
        return
      }

      if (videoId === BANDCAMP_DIRECT_VIDEO_ID) {
        const st = usePlayerStore.getState()
        const fbTitle = (st.track || st.title || '').trim()
        const fbArtist = (st.artist || '').trim()
        if (!fbTitle || !fbArtist) {
          setError('Missing title or artist for Bandcamp playback')
          setLoading(false)
          return
        }
        try {
          const fallback = await api.musicFallback({ title: fbTitle, artist: fbArtist })
          if (cancelled || currentIdRef.current !== videoId) return
          if (fallback?.bandcamp_audio_url) {
            setFallbackSuggestion(fallback)
            bandcampFailedRef.current = false
            doStartBandcamp(fallback, 0)
            setSourceSelectionReady(true)
            return
          }
          setError('No Bandcamp stream found for this release.')
        } catch {
          setError('Could not load Bandcamp audio')
        }
        setLoading(false)
        return
      }

      try {
        const [data, savedProgress] = await Promise.all([
          api.videoInfo(videoId),
          progressPromise,
        ])
        if (cancelled) return

        if (!resumeAtRef.current && savedProgress.position > 10) {
          resumeAtRef.current = savedProgress.position
        }
        infoRef.current = data
        setVideoInfoState(data)
        setLoadingTitle(displayTitleForInfo(data))
        // Prefer cached album art over video thumbnail; update cache if cover_art is now available
        if (data.cover_art) albumCoverCache.set(videoId, data.cover_art)
        setLoadingThumbnail(albumCoverCache.get(videoId) || displayThumbnailForInfo(data))
        setLoadingStep('Preparing playback')
        const apiDur = data.duration || 0
        apiDurationRef.current = apiDur
        setDuration(apiDur)
        durationRef.current = apiDur

        const invHeights = [...new Set(
          (data.formats || []).filter((f) => f.height).map((f) => f.height!)
        )]
        if (invHeights.length) setAllQualities(invHeights.sort((a, b) => b - a))

        activatePlayer(videoId, playerSnapshotFromInfo(data))
        persistHistory(true)
        if (data.subtitles?.length) setSubtitles(data.subtitles)

        let initialBandcampSource: MusicFallbackResponse | null = null
        if (data.playback_kind === 'music' && !data.is_music_video) {
          initialBandcampSource = await api.musicFallback({
            video_id: videoId,
            title: queueSnapshot?.title || '',
            artist: queueSnapshot?.author || '',
          }).catch(() => null)
          if (cancelled) return
          setFallbackSuggestion(initialBandcampSource)
        }

        const initialDownloadState = await api.downloadStatus(videoId).catch(() => null)
        if (cancelled) return
        const localAlreadyReady = initialDownloadState
          ? applyDownloadState(initialDownloadState as DownloadStateResponse) === 'done'
          : false

        requestAnimationFrame(() => {
          if (cancelled || currentIdRef.current !== videoId) return
          if (localAlreadyReady || playModeRef.current === 'local' || dlStatusRef.current === 'done') {
            doStartLocal(videoId, displayTimeRef.current > 0 ? displayTimeRef.current : undefined)
            setSourceSelectionReady(true)
            return
          }
          // Always start YouTube first; Bandcamp is only used as a fallback when YouTube fails.
          doStartProxy(videoId, data)
          setSourceSelectionReady(true)
        })

        // Fetch yt-dlp formats unless the local file is already ready.
        api.ytdlpFormats(videoId).then((fmts) => {
          if (cancelled || currentIdRef.current !== videoId) return
          const heights = [...new Set([
            ...invHeights,
            ...fmts.filter((f) => f.height).map((f) => f.height!),
          ])]
          setAllQualities(heights.sort((a, b) => b - a))
          setYtdlpReady(true)
          ytdlpReadyRef.current = true
          if (!muxFailedRef.current && playModeRef.current === 'proxy' && dlStatusRef.current !== 'done') {
            console.log('[Player] yt-dlp ready, switching to mux (default)')
            retryCountRef.current = 0
            doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, displayTimeRef.current)
          }
        }).catch((e) => console.warn('[Player] yt-dlp formats failed:', e))
      } catch (e: unknown) {
        if (!cancelled) {
          const message = e instanceof Error ? e.message : 'Failed to load video'
          if (queuedCurrent || queueSnapshot) {
            await handleUnavailableTrack('Track unavailable on YouTube.', queueSnapshot?.title || '', queueSnapshot?.author || '')
          } else {
            setError(message)
            setLoading(false)
          }
        }
      }
    }

    load()
    return () => {
      cancelled = true
      if (displayTimeRef.current > 10) persistHistory(true)
      deleteDownloadIfInactive(videoId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyDownloadState, videoId])

  useEffect(() => {
    if (!nextQueueItem || isUnavailableTitle(nextQueueItem.title)) {
      nextQueueWarmIdRef.current = null
      return
    }
    const nid = nextQueueItem.videoId
    api.triggerDownload(nid).catch(() => {})
    if (nextQueueWarmIdRef.current !== nid) {
      nextQueueWarmIdRef.current = nid
      void api.videoInfo(nid).catch(() => {})
      void api.ytdlpFormats(nid).catch(() => {})
    }
  }, [nextQueueItem?.videoId, nextQueueItem?.title])

  // Pre-buffer the next queue item on the inactive slot so playlist advances can swap without a loading gap.
  useEffect(() => {
    if (!nextQueueItem || isUnavailableTitle(nextQueueItem.title)) {
      preparedNextIdRef.current = null
      preloadInfoRef.current = null
      return
    }
    const nid = nextQueueItem.videoId
    if (nid === videoId) {
      preparedNextIdRef.current = null
      preloadInfoRef.current = null
      return
    }

    let cancelled = false

    ;(async () => {
      const idle = inactiveVideoEl()
      if (!idle) return
      preparedNextIdRef.current = null
      preloadInfoRef.current = null
      try {
        const data = await api.videoInfo(nid)
        if (cancelled || currentIdRef.current === nid) return
        const combined = (data.formats || []).find((f) => f.has_audio)
        if (!combined) return

        idle.pause()
        idle.removeAttribute('src')
        idle.load()
        idle.muted = true
        idle.volume = 0
        idle.playsInline = true
        idle.src = api.streamUrl(nid, combined.format_id)

        await new Promise<void>((resolve, reject) => {
          const onLoaded = () => {
            idle.removeEventListener('loadeddata', onLoaded)
            idle.removeEventListener('error', onErr)
            resolve()
          }
          const onErr = () => {
            idle.removeEventListener('loadeddata', onLoaded)
            idle.removeEventListener('error', onErr)
            reject(new Error('preload'))
          }
          idle.addEventListener('loadeddata', onLoaded, { once: true })
          idle.addEventListener('error', onErr, { once: true })
        })

        if (cancelled || currentIdRef.current === nid) return
        try {
          idle.pause()
          idle.currentTime = 0
        } catch { /* ignore */ }

        if (cancelled) return
        preparedNextIdRef.current = nid
        preloadInfoRef.current = data
      } catch {
        preparedNextIdRef.current = null
        preloadInfoRef.current = null
      }
    })()

    return () => {
      cancelled = true
    }
  }, [nextQueueItem?.videoId, nextQueueItem?.title, videoId])

  useEffect(() => {
    if (!queuedCurrent || !queueSource) return

    const keepIds = new Set<string>([
      queuedCurrent.videoId,
      prevQueueItem?.videoId || '',
      nextQueueItem?.videoId || '',
    ].filter(Boolean))

    queue.forEach((item) => {
      if (!keepIds.has(item.videoId)) {
        deleteDownloadIfInactive(item.videoId)
      }
    })
  }, [deleteDownloadIfInactive, nextQueueItem, prevQueueItem, queue, queuedCurrent, queueSource])

  // === Video event handlers ===

  /** Mux uses API duration first; once the demuxed timeline is complete, clamp to the actual length. */
  const syncMuxDurationFromElement = useCallback((el: HTMLVideoElement) => {
    if (playModeRef.current !== 'mux') return
    if (!Number.isFinite(el.duration) || el.duration <= 0) return
    const muxStart = muxStartRef.current
    const span = muxStart + el.duration
    const apiDur = apiDurationRef.current
    // el.duration grows progressively as ffmpeg streams data into the browser buffer.
    // Only update when the demuxed span is within 5 s of the API duration (i.e. nearly
    // complete), so the displayed duration doesn't count up during loading.
    if (apiDur > 0 && span < apiDur - 5) return
    const next = apiDur > 0 ? Math.min(apiDur, span) : span
    if (next > 0 && Math.abs(next - durationRef.current) > 0.05) {
      setDuration(next)
      durationRef.current = next
    }
  }, [])

  const onTimeUpdate = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    const el = activeVideoEl()
    if (!el) return
    // Do not clobber the timeline while the user is scrubbing (video keeps playing).
    if (scrubbingRef.current) return
    const t = muxStartRef.current + el.currentTime
    const dur = durationRef.current
    setDisplayTime(t)
    displayTimeRef.current = t

    const wholeSeconds = Math.floor(t)
    if (lastSyncedSecondRef.current !== wholeSeconds) {
      lastSyncedSecondRef.current = wholeSeconds
      const info = infoRef.current
      const snapshot = playerSnapshotFromInfo(info)
      const ms = markerScopeRef.current
      const ami = activeMarkerIndexRef.current
      const pm = playerMarkersRef.current
      const withTrack = ms === 'video' && ami >= 0 && pm[ami]?.title
        ? { ...snapshot, track: pm[ami].title }
        : snapshot
      syncPlayback(currentIdRef.current, {
        ...withTrack,
        position: wholeSeconds,
        duration: dur ? Math.floor(dur) : withTrack.duration,
      })
    }

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      if (t > 10) {
        persistHistory()
      }

      if (t > 10 && (!dur || t < dur - 30)) {
        const pos = Math.floor(t)
        localStorage.setItem(posKey(currentIdRef.current), String(pos))
        const info = infoRef.current
        const mediaType = mediaTypeFor(info)
        api.saveProgress(currentIdRef.current, {
          position: pos,
          title: displayTitleForInfo(info),
          thumbnail: displayThumbnailForInfo(info),
          duration: dur ? Math.floor(dur) : undefined,
          author: info?.uploader,
          author_id: info?.uploader_id,
          media_type: mediaType,
        }).catch(() => {})

        const queueState = useQueueStore.getState()
        const currentItem = queueState.queue[queueState.queueIndex]
        const source = queueState.queueSource
        if (source && currentItem?.videoId === currentIdRef.current) {
          api.savePlaylistProgress(source.playlistId, {
            title: source.title,
            thumbnail: source.thumbnail,
            author: source.author,
            author_id: source.authorId,
            current_video_id: currentIdRef.current,
            current_video_title: displayTitleForInfo(info),
            current_video_thumbnail: displayThumbnailForInfo(info),
            current_video_position: pos,
            current_video_duration: dur ? Math.floor(dur) : undefined,
            queue_index: Math.max(queueState.queueIndex, 0),
            total_items: source.totalItems ?? queueState.queue.length,
            kind: source.kind,
          }).catch(() => {})
        }
      }
    }, 5000)
  }, [persistHistory, syncPlayback])

  const onLoadedData = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    console.log('[Player] loadeddata fired')
    const el = activeVideoEl()
    setLoadingStep('Ready')
    setLoading(false)
    setUpgrading(false)
    setPaused(el?.paused ?? false)
    gotDataRef.current = true
    retryCountRef.current = 0

    if (playModeRef.current !== 'mux' && resumeAtRef.current > 10) {
      const el = activeVideoEl()
      if (el) el.currentTime = resumeAtRef.current
      setDisplayTime(resumeAtRef.current)
      displayTimeRef.current = resumeAtRef.current
      resumeAtRef.current = 0
    }
  }, [])

  // Use video element duration — proxy streams always have accurate duration.
  // Mux: clamp API duration to the demuxed media timeline (see syncMuxDurationFromElement).
  // Bandcamp streams are previews (~30 s); never override an existing API duration.
  const onLoadedMetadata = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    const el = activeVideoEl()
    if (!el || !isFinite(el.duration) || el.duration <= 0) return
    if (playModeRef.current === 'bandcamp' && durationRef.current > 0) return
    if (playModeRef.current === 'mux') {
      syncMuxDurationFromElement(el)
      return
    }
    setDuration(el.duration)
    durationRef.current = el.duration
  }, [syncMuxDurationFromElement])

  const onProgress = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    if (playModeRef.current !== 'mux') return
    const el = activeVideoEl()
    if (!el) return
    syncMuxDurationFromElement(el)
  }, [syncMuxDurationFromElement])

  const onCanPlay = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    gotDataRef.current = true
    setError(null)
  }, [])

  const onVideoError = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) {
      if (e.currentTarget === inactiveVideoEl()) {
        preparedNextIdRef.current = null
        preloadInfoRef.current = null
      }
      return
    }
    if (sourceChangingRef.current) return

    const el = activeVideoEl()
    if (!el?.error) return

    const code = el.error.code
    const msg = el.error.message || ''
    const mode = playModeRef.current
    console.warn(`[Player] error code=${code} msg="${msg}" mode=${mode}`)

    if (code === 1) return

    // yt-dlp mux (ffmpeg) can fail for many reasons (missing ffmpeg, upstream 502, decode, etc.).
    // Only 404 in the message used to trigger fallback; browsers often omit "404", so users
    // got a dead-end error while the Invidious proxy stream may still work.
    if (mode === 'mux') {
      muxFailedRef.current = true
      if (infoRef.current) {
        retryCountRef.current = 0
        setError(null)
        setLoading(true)
        setUpgrading(false)
        doStartProxy(videoId, infoRef.current)
      } else {
        setError('Could not play video')
        setLoading(false)
        setUpgrading(false)
      }
      return
    }

    if (mode === 'bandcamp') {
      bandcampFailedRef.current = true
      retryCountRef.current = 0
      if (infoRef.current) {
        setError(null)
        setLoading(true)
        setUpgrading(false)
        doStartProxy(videoId, infoRef.current)
      } else {
        setError('Could not play track')
        setLoading(false)
        setUpgrading(false)
      }
      return
    }

    if (mode === 'local') {
      retryCountRef.current = 0
      doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, displayTimeRef.current)
      return
    }

    if (!gotDataRef.current && retryCountRef.current < MAX_RETRIES && mode === 'proxy') {
      retryCountRef.current++
      const attempt = retryCountRef.current
      setProxyAttempt(attempt + 1)
      setTimeout(() => {
        if (currentIdRef.current !== videoId) return
        const info = infoRef.current
        if (info) doStartProxy(videoId, info)
      }, 1000 * attempt)
      return
    }

    if (mode === 'proxy' && !muxFailedRef.current) {
      retryCountRef.current = 0
      doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, displayTimeRef.current)
      return
    }

    if (queuedCurrent) {
      void handleUnavailableTrack('Track unavailable on YouTube.', queuedCurrent.title, queuedCurrent.author || '')
      return
    }

    setError('Could not play video')
    setLoading(false)
    setUpgrading(false)
  }, [videoId, doStartProxy, doStartMux, handleUnavailableTrack, queuedCurrent])

  const onEnded = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    persistHistory(true)
    localStorage.removeItem(posKey(currentIdRef.current))
    api.deleteProgress(currentIdRef.current).catch(() => {})
    const queueState = useQueueStore.getState()
    const source = queueState.queueSource
    const atQueueEnd = source && queueState.queue.length > 0 && queueState.queueIndex >= queueState.queue.length - 1
    if (atQueueEnd && repeatMode !== 'one' && repeatMode !== 'all') {
      api.deletePlaylistProgress(source.playlistId).catch(() => {})
    }
    if (repeatMode === 'one') {
      const el = activeVideoEl()
      if (el) { el.currentTime = 0; el.play() }
    } else {
      api.deleteDownload(currentIdRef.current).catch(() => {})
      const endedId = currentIdRef.current
      const idxBefore = queueState.queueIndex
      const upcoming =
        idxBefore >= 0 && idxBefore < queueState.queue.length - 1
          ? queueState.queue[idxBefore + 1]
          : null
      const preloadedInfo = preloadInfoRef.current
      const trySeamless = Boolean(
        upcoming
        && preparedNextIdRef.current === upcoming.videoId
        && preloadedInfo,
      )

      if (trySeamless && upcoming && preloadedInfo) {
        goToNext()
        const snap = useQueueStore.getState()
        const advancedOk =
          idxBefore !== snap.queueIndex
          && snap.queue[snap.queueIndex]?.videoId === upcoming.videoId
        if (advancedOk) {
          skipFullLoadRef.current = upcoming.videoId
          preparedNextIdRef.current = null
          preloadInfoRef.current = null

          const newSlot = 1 - activeSlotRef.current
          activeSlotRef.current = newSlot
          setActiveSlot(newSlot)

          const el = activeVideoEl()
          if (el) {
            el.muted = mutedRef.current
            el.volume = volumeRef.current
            void el.play().catch(() => {})
          }

          infoRef.current = preloadedInfo
          setVideoInfoState(preloadedInfo)
          const dur = preloadedInfo.duration || 0
          apiDurationRef.current = dur
          setDuration(dur)
          durationRef.current = dur
          muxStartRef.current = 0
          displayTimeRef.current = 0
          setDisplayTime(0)
          setPaused(false)
          gotDataRef.current = true
          retryCountRef.current = 0
          muxFailedRef.current = false
          playModeRef.current = 'proxy'
          setPlayMode('proxy')
          setYtdlpReady(false)
          ytdlpReadyRef.current = false
          setLoading(false)
          setUpgrading(false)
          setError(null)
          setLoadingTitle(displayTitleForInfo(preloadedInfo))
          setLoadingThumbnail(displayThumbnailForInfo(preloadedInfo))
          activatePlayer(upcoming.videoId, playerSnapshotFromInfo(preloadedInfo))
          if (preloadedInfo.subtitles?.length) setSubtitles(preloadedInfo.subtitles ?? [])

          const oldEl = inactiveVideoEl()
          if (oldEl) {
            oldEl.pause()
            try {
              oldEl.removeAttribute('src')
              oldEl.load()
            } catch { /* ignore */ }
          }
          return
        }
      }

      goToNext()
      const nextQueue = useQueueStore.getState()
      const advanced = idxBefore !== nextQueue.queueIndex
      if (
        repeatMode === 'off'
        && !advanced
        && !isRemotePlaylistOrAlbumQueue(source)
      ) {
        const info = infoRef.current
        if (info && mediaTypeFor(info) === 'music' && !isMusicVideo(info)) {
          void (async () => {
            if (currentIdRef.current !== endedId) return
            try {
              const recs = await api.musicRecommendations(endedId)
              const best = pickStrongestMusicRecommendation(recs, endedId)
              if (!best?.video_id || currentIdRef.current !== endedId) return
              const item: QueueItem = {
                videoId: best.video_id,
                title: best.title || best.track,
                thumbnail: best.thumbnail,
                duration: best.lengthSeconds,
                author: best.artist || best.author,
              }
              const { playQueue, addToQueue, setQueueIndex } = useQueueStore.getState()
              const activate = usePlayerStore.getState().activatePlayer
              const snap = useQueueStore.getState()
              if (snap.queue.length === 0) {
                playQueue([item], 0, null)
              } else {
                const lenBefore = snap.queue.length
                addToQueue(item)
                setQueueIndex(lenBefore)
              }
              activate(best.video_id, {
                title: item.title,
                thumbnail: item.thumbnail || '',
                duration: item.duration,
                artist: item.author,
                album: best.album,
                track: best.track,
                mediaKind: 'music',
                isMusicVideo: false,
              })
              navigate(`/watch?v=${encodeURIComponent(best.video_id)}`)
            } catch {
              /* ignore — autoplay is best-effort */
            }
          })()
        }
      }
    }
  }, [navigate, persistHistory, repeatMode, goToNext])

  // === Controls ===

  async function refreshVideoInfo(preservePosition = true) {
    const updated = await api.videoInfo(videoId)
    infoRef.current = updated
    setVideoInfoState(updated)
    setLoadingTitle(displayTitleForInfo(updated))
    setLoadingThumbnail(displayThumbnailForInfo(updated))
    activatePlayer(videoId, playerSnapshotFromInfo(updated))
    if (preservePosition) {
      const snapshot = playerSnapshotFromInfo(updated)
      syncPlayback(videoId, {
        ...snapshot,
        position: Math.floor(displayTimeRef.current),
        duration: durationRef.current ? Math.floor(durationRef.current) : snapshot.duration,
      })
    }
    return updated
  }

  async function handleMarkMusicVideo() {
    if (!videoInfoState || overrideBusy) return
    setOverrideBusy(true)
    try {
      await api.setMediaOverride(videoId, 'music_video')
      await api.deleteDownload(videoId).catch(() => {})
      const updated = await refreshVideoInfo()
      setDlStatus('none')
      dlStatusRef.current = 'none'
      setDlProgress(null)
      setDlEta(null)
      setDlPhase(null)
      setDlMode('video')
      setDownloadRefreshKey((key) => key + 1)
      if ((playModeRef.current === 'local' || playModeRef.current === 'bandcamp') && infoRef.current) {
        resumeAtRef.current = displayTimeRef.current
        doStartProxy(videoId, updated)
      }
    } finally {
      setOverrideBusy(false)
    }
  }

  async function handleClearMusicVideoOverride() {
    if (!videoInfoState || overrideBusy) return
    setOverrideBusy(true)
    try {
      await api.clearMediaOverride(videoId)
      await api.deleteDownload(videoId).catch(() => {})
      const updated = await refreshVideoInfo()
      setDlStatus('none')
      dlStatusRef.current = 'none'
      setDlProgress(null)
      setDlEta(null)
      setDlPhase(null)
      setDlMode('video')
      setDownloadRefreshKey((key) => key + 1)
      if (playModeRef.current === 'local') {
        resumeAtRef.current = displayTimeRef.current
        doStartProxy(videoId, updated)
      }
    } finally {
      setOverrideBusy(false)
    }
  }

  async function addListenLaterFromSheet() {
    if (!videoInfoState) return
    try {
      const playlists = await api.localPlaylists()
      let pl = playlists.find((p) => p.title === 'Listen Later')
      if (!pl) pl = await api.createPlaylist('Listen Later')
      await api.addToPlaylist(pl.id, {
        video_id: videoId,
        title: videoInfoState.track || videoInfoState.title,
        thumbnail: videoInfoState.cover_art || videoInfoState.thumbnail || undefined,
        duration: videoInfoState.duration,
        author: videoInfoState.artist || videoInfoState.uploader,
        author_id: videoInfoState.uploader_id,
      })
      setListenLaterFlash(true)
      window.setTimeout(() => setListenLaterFlash(false), 2000)
    } catch { /* ignore */ }
  }

  async function handleSheetRating(nextRating: number) {
    if (!videoId || sheetRatingLoading) return
    const resolved = sheetRating === nextRating ? null : (nextRating as VideoRating)
    setSheetRatingLoading(true)
    try {
      if (resolved == null) {
        await api.removeRating(videoId)
        setSheetRating(null)
      } else {
        await api.setRating(videoId, resolved)
        setSheetRating(resolved)
      }
    } catch { /* ignore */ }
    finally {
      setSheetRatingLoading(false)
    }
  }

  function handleStopPlayback() {
    const el = activeVideoEl()
    if (el) {
      try {
        el.pause()
        el.currentTime = 0
      } catch {
        /* ignore */
      }
    }
    setDisplayTime(0)
    displayTimeRef.current = 0
    setPaused(true)
  }

  function handleEnterMusicChrome() {
    setPreferMusicChrome(true)
    useSearchModeStore.getState().setSearchMode('music')
    useCategoryPanel.getState().setSidebarOpen(false)
    const info = videoInfoState || infoRef.current
    if (info) {
      activatePlayer(videoId, { ...playerSnapshotFromInfo(info), mediaKind: 'music', isMusicVideo: false })
    } else {
      activatePlayer(videoId, { mediaKind: 'music', isMusicVideo: false })
    }
  }

  function handleExitMusicChrome() {
    setPreferMusicChrome(false)
    useSearchModeStore.getState().setSearchMode('video')
    useMusicPanel.getState().setSidebarOpen(false)
    const info = videoInfoState || infoRef.current
    if (info) {
      activatePlayer(videoId, playerSnapshotFromInfo(info))
    }
  }

  function togglePlay() {
    const el = activeVideoEl()
    if (!el) return
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  }

  function doSeek(time: number) {
    if (time < 0) time = 0
    const dur = durationRef.current
    if (dur && time > dur) time = dur
    if (playModeRef.current === 'mux') {
      const el = activeVideoEl()
      const muxStart = muxStartRef.current
      const local = time - muxStart
      // Mux streams often report duration as Infinity/NaN/0 until fully buffered; relying only on
      // el.duration forces a full remux on every seek. Prefer API duration (minus mux offset) and
      // take the max with the element when both exist so short/incorrect element durations still work.
      const apiSpan = dur > 0 ? Math.max(0, dur - muxStart) : 0
      let elSpan = 0
      if (el && Number.isFinite(el.duration) && el.duration > 0) {
        elSpan = el.duration
      }
      const mediaSpan = Math.max(elSpan, apiSpan)
      if (
        el
        && local >= -0.05
        && Number.isFinite(local)
        && mediaSpan > 0
        && local <= mediaSpan + 0.5
      ) {
        try {
          el.currentTime = Math.min(Math.max(0, local), mediaSpan)
        } catch {
          doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, time)
          return
        }
        setDisplayTime(time)
        displayTimeRef.current = time
        return
      }
      doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, time)
      return
    }
    const el = activeVideoEl()
    if (el) {
      el.currentTime = time
      setDisplayTime(time)
      displayTimeRef.current = time
    }
  }

  function beginScrubbing() {
    scrubbingRef.current = true
    setIsScrubbing(true)
    setShowControls(true)
    clearHideTimer()
  }

  function endScrubbing() {
    scrubbingRef.current = false
    setIsScrubbing(false)
    if (compactControlLayout && !openMenu && !pausedRef.current) {
      scheduleControlsHide(MOBILE_CONTROL_HIDE_MS)
    }
  }

  useEffect(() => {
    function handleExternalSeek(event: Event) {
      const detail = (event as CustomEvent<{ videoId?: string; time?: number }>).detail
      if (!detail || detail.videoId !== videoId || !Number.isFinite(detail.time)) return
      doSeek(Number(detail.time))
    }

    window.addEventListener('ytfront:seek', handleExternalSeek as EventListener)
    return () => window.removeEventListener('ytfront:seek', handleExternalSeek as EventListener)
  }, [videoId, doSeek])

  function changeQuality(q: number) {
    setSelectedQuality(q)
    retryCountRef.current = 0
    if (ytdlpReady && q > 360) doStartMux(videoId, q, displayTimeRef.current)
    else if (infoRef.current) {
      resumeAtRef.current = displayTimeRef.current
      doStartProxy(videoId, infoRef.current)
    }
  }

  function toggleMute() {
    const el = activeVideoEl()
    const nextMuted = !mutedRef.current
    if (el) el.muted = nextMuted
    setMuted(nextMuted)
  }

  function disableCaptions() {
    if (activeSubLabel) setPreferredSubLabel(activeSubLabel)
    setActiveSubLabel(null)
  }

  function enableCaptions(label?: string | null) {
    const nextLabel = label ?? preferredSubLabel ?? subtitles[0]?.label ?? null
    if (!nextLabel) return
    setPreferredSubLabel(nextLabel)
    setActiveSubLabel(nextLabel)
  }

  function handleCaptionLanguageSelect(label: string | null) {
    if (!label) {
      disableCaptions()
      return
    }
    setPreferredSubLabel(label)
    setActiveSubLabel(label)
  }

  function toggleFullscreen() {
    const c = containerRef.current
    if (!c) return
    if (!document.fullscreenElement) c.requestFullscreen().catch(() => {})
    else document.exitFullscreen()
  }

  function clearHideTimer() {
    if (!hideTimerRef.current) return
    clearTimeout(hideTimerRef.current)
    hideTimerRef.current = null
  }

  function scheduleControlsHide(delay = compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS) {
    if (scrubbingRef.current) return
    if (compactControlLayout && pausedRef.current) return
    clearHideTimer()
    hideTimerRef.current = window.setTimeout(() => setShowControls(false), delay)
  }

  function bumpControlsVisibility(delay = compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS) {
    setShowControls(true)
    if (!openMenu && !(compactControlLayout && pausedRef.current)) scheduleControlsHide(delay)
  }

  function handleScrubPreviewPortalHoverChange(hovering: boolean) {
    scrubPreviewPortalHoverRef.current = hovering
    setScrubPreviewPortalHover(hovering)
    if (hovering) {
      clearHideTimer()
      setShowControls(true)
    } else if (!compactControlLayout && !openMenu) {
      scheduleControlsHide(MOUSE_LEAVE_HIDE_MS)
    }
  }

  function toggleMenu(menu: Exclude<OpenMenu, null>) {
    setShowControls(true)
    clearHideTimer()
    setOpenMenu((current) => (current === menu ? null : menu))
  }

  function handleUseBandcamp() {
    if (!fallbackSuggestion?.bandcamp_audio_url) return
    resumeAtRef.current = displayTimeRef.current
    retryCountRef.current = 0
    muxFailedRef.current = false
    setError(null)
    setLoading(true)
    setUpgrading(false)
    doStartBandcamp(fallbackSuggestion, displayTimeRef.current)
    setOpenMenu(null)
  }

  function handleUseProxy() {
    resumeAtRef.current = displayTimeRef.current
    retryCountRef.current = 0
    muxFailedRef.current = false
    setProxyAttempt(1)
    if (infoRef.current) doStartProxy(videoId, infoRef.current)
    setOpenMenu(null)
  }

  function handleUseMux() {
    muxFailedRef.current = false
    retryCountRef.current = 0
    doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, displayTimeRef.current)
    setOpenMenu(null)
  }

  function handleUseLocal() {
    doStartLocal(videoId, displayTimeRef.current)
    setOpenMenu(null)
  }

  function onMouseMove() {
    if (compactControlLayout || openMenu) return
    bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)
  }

  function onMouseLeave(e: MouseEvent<HTMLDivElement>) {
    if (compactControlLayout || openMenu) return
    const related = e.nativeEvent.relatedTarget as Node | null
    if (related && containerRef.current?.contains(related)) return
    if (scrubPreviewPortalHoverRef.current) return
    scheduleControlsHide(MOUSE_LEAVE_HIDE_MS)
  }

  function resolveTapSequence() {
    const count = tapCountRef.current
    const side = tapSideRef.current
    tapCountRef.current = 0
    if (tapTimerRef.current) {
      clearTimeout(tapTimerRef.current)
      tapTimerRef.current = null
    }
    if (count <= 0) return

    if (count >= 2) {
      if (side !== 'center') {
        const seconds = Math.max(5, (count - 1) * 5)
        doSeek(displayTimeRef.current + (side === 'left' ? -seconds : seconds))
        setSeekRipple({ side, seconds })
        window.setTimeout(() => setSeekRipple(null), 800)
      } else if (!musicNowPlayingGestures) {
        toggleFullscreen()
      }
      bumpControlsVisibility()
      return
    }

    if (compactControlLayout && !musicNowPlayingGestures) {
      bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
      return
    }

    const el = activeVideoEl()
    setPlayPulseIcon(el?.paused ? '▶' : '⏸')
    togglePlay()
    setPlayPulse(true)
    window.setTimeout(() => setPlayPulse(false), 800)
    bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)
  }

  function resolveVideoSideSeekSequence() {
    const count = videoSideTapCountRef.current
    const side = videoSideTapSideRef.current
    videoSideTapCountRef.current = 0
    if (videoSideTapTimerRef.current) {
      clearTimeout(videoSideTapTimerRef.current)
      videoSideTapTimerRef.current = null
    }
    if (count <= 0) return

    if (count >= 2) {
      const seconds = Math.max(5, (count - 1) * 5)
      doSeek(displayTimeRef.current + (side === 'left' ? -seconds : seconds))
      setSeekRipple({ side, seconds })
      window.setTimeout(() => setSeekRipple(null), 800)
      bumpControlsVisibility(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
      return
    }

    if (compactControlLayout && !musicNowPlayingGestures) {
      bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
    } else {
      bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)
    }
  }

  function handleVideoSideSeekClick(side: 'left' | 'right', e: React.MouseEvent) {
    e.stopPropagation()
    if ((e.target as HTMLElement).closest('[data-controls]')) return
    if (openMenu) {
      setOpenMenu(null)
      if (compactControlLayout) scheduleControlsHide(MOBILE_CONTROL_HIDE_MS)
      return
    }
    if (
      videoSideTapTimerRef.current &&
      videoSideTapCountRef.current > 0 &&
      videoSideTapSideRef.current !== side
    ) {
      resolveVideoSideSeekSequence()
    }
    videoSideTapCountRef.current++
    videoSideTapSideRef.current = side
    if (videoSideTapTimerRef.current) clearTimeout(videoSideTapTimerRef.current)
    videoSideTapTimerRef.current = window.setTimeout(resolveVideoSideSeekSequence, TAP_SEQUENCE_WINDOW_MS)
  }

  // Unified tap handler on the container — all clicks bubble up here.
  // data-controls attribute on the controls bar lets us filter those out.
  function handleContainerClick(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('[data-video-stage]')) return
    if ((e.target as HTMLElement).closest('[data-mini-video-tap]')) return
    if ((e.target as HTMLElement).closest('[data-controls]')) return
    if (openMenu) {
      setOpenMenu(null)
      if (compactControlLayout) scheduleControlsHide(MOBILE_CONTROL_HIDE_MS)
      return
    }

    if (compactControlLayout && !showControls && !musicNowPlayingGestures) {
      bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
      return
    }

    bumpControlsVisibility()

    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const side: 'left' | 'right' | 'center' =
      x < rect.width / 3 ? 'left' : x > (rect.width * 2) / 3 ? 'right' : 'center'

    if (tapTimerRef.current && tapCountRef.current > 0 && tapSideRef.current !== side) {
      resolveTapSequence()
    }

    tapCountRef.current++
    tapSideRef.current = side

    if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
    tapTimerRef.current = window.setTimeout(resolveTapSequence, TAP_SEQUENCE_WINDOW_MS)
  }

  // Keyboard shortcuts
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON' || target?.closest('[data-controls-menu]')) return
      switch (e.key) {
        case ' ': case 'k': e.preventDefault(); togglePlay(); break
        case 'ArrowLeft': case 'j': e.preventDefault(); doSeek(displayTimeRef.current - 10); break
        case 'ArrowRight': case 'l': e.preventDefault(); doSeek(displayTimeRef.current + 10); break
        case 'f': e.preventDefault(); toggleFullscreen(); break
        case 'm': e.preventDefault(); toggleMute(); break
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  })

  useEffect(() => {
    return () => {
      const info = infoRef.current
      const snapshot = playerSnapshotFromInfo(info)
      syncPlayback(currentIdRef.current, {
        ...snapshot,
        position: Math.floor(displayTimeRef.current),
        duration: durationRef.current ? Math.floor(durationRef.current) : snapshot.duration,
      })
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
      if (videoSideTapTimerRef.current) clearTimeout(videoSideTapTimerRef.current)
    }
  }, [syncPlayback])

  // Track fullscreen state for safe-area bottom padding
  useEffect(() => {
    function onFsChange() {
      const active = !!document.fullscreenElement
      setIsFullscreen(active)
      setShowControls(true)
      if (active) {
        clearHideTimer()
        if ((isMobileViewport || isTouchDevice) && !pausedRef.current) {
          hideTimerRef.current = window.setTimeout(() => {
            if (pausedRef.current) return
            setShowControls(false)
          }, MOBILE_CONTROL_HIDE_MS)
        }
      } else {
        clearHideTimer()
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [isMobileViewport, isTouchDevice])

  let activeLyricIndex = -1
  if (lyricsState?.lines?.length) {
    for (let i = 0; i < lyricsState.lines.length; i += 1) {
      const current = lyricsState.lines[i]
      const next = lyricsState.lines[i + 1]
      if (lyricClockTime >= current.start && (!next || lyricClockTime < next.start)) {
        activeLyricIndex = i
        break
      }
    }
  }

  useEffect(() => {
    if (!lyricsOpen || activeLyricIndex < 0) return
    lyricLineRefs.current[activeLyricIndex]?.scrollIntoView({
      block: 'center',
      behavior: 'smooth',
    })
  }, [activeLyricIndex, lyricsOpen])

  const sourceLabel = playMode === 'bandcamp' ? 'bandcamp' : playMode === 'local' ? 'local' : playMode === 'mux' ? 'yt-dlp' : 'inv'
  const sourceTone = playMode === 'local' ? 'success' : playMode === 'proxy' ? 'warning' : 'accent'
  const sourceDescription = playMode === 'bandcamp'
    ? 'Playing the Bandcamp track stream. YouTube remains available as fallback.'
    : playMode === 'local'
    ? (dlMode === 'audio' ? 'Playing the downloaded audio file.' : 'Playing the downloaded local file.')
    : playMode === 'mux'
      ? 'Playing the best available muxed stream.'
      : 'Playing the Invidious-compatible proxy stream.'
  const sourceDotClass = playMode === 'bandcamp' ? 'bg-accent' : playMode === 'local' ? 'bg-emerald-300' : playMode === 'mux' ? 'bg-accent' : 'bg-yellow-300'
  const qualityLabel = `${selectedQuality}p`
  const soundLabel = muted || volume === 0 ? 'Muted' : `Volume ${Math.round(volume * 100)}%`
  const useBareTransportChrome = true

  function renderInlineVolumeCluster() {
    const verticalMini = miniVideoUnobtrusiveBottomChrome

    function applyVolumeInput(v: number) {
      setVolume(v)
      const vel = activeVideoEl()
      if (vel) vel.volume = v
      if (v > 0 && mutedRef.current) {
        const vel2 = activeVideoEl()
        if (vel2) vel2.muted = false
        setMuted(false)
      }
    }

    const volumeSlider = (
      <input
        type="range"
        className={
          verticalMini
            ? 'vol-slider vol-slider-dock vol-slider-mini-vertical'
            : `min-w-0 flex-1 ${useBareTransportChrome ? 'vol-slider vol-slider-dock' : 'vol-slider'}`
        }
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : volume}
        aria-label={soundLabel}
        style={{ '--volume-progress': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
        onInput={(e) => {
          applyVolumeInput(parseFloat((e.target as HTMLInputElement).value))
        }}
      />
    )

    return (
      <div
        className={`relative shrink-0 justify-start pointer-events-auto ${verticalMini ? '' : 'flex items-center'}`}
        dir="ltr"
        onMouseEnter={() => {
          if (soundHoverCloseRef.current) {
            clearTimeout(soundHoverCloseRef.current)
            soundHoverCloseRef.current = null
          }
          setOpenMenu('sound')
          setShowControls(true)
          clearHideTimer()
        }}
        onMouseLeave={() => {
          soundHoverCloseRef.current = setTimeout(() => {
            setOpenMenu((current) => (current === 'sound' ? null : current))
          }, 250)
        }}
      >
        {verticalMini && openMenu === 'sound' ? (
          <div
            className="pointer-events-auto absolute bottom-full right-0 z-[35] mb-1 flex flex-col items-center rounded-app border border-white/12 bg-black/92 px-2 pb-2 pt-2 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-sm"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="mb-2 text-[10px] tabular-nums text-white/60">
              {muted || volume === 0 ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
            <div className="flex h-[5.5rem] w-8 shrink-0 items-center justify-center overflow-visible py-0.5">
              {volumeSlider}
            </div>
          </div>
        ) : null}

        <PlayerControlButton
          title={soundLabel}
          ariaLabel={muted || volume === 0 ? 'Unmute' : 'Mute'}
          onClick={toggleMute}
          variant={useBareTransportChrome ? 'bare' : 'pill'}
          className={useBareTransportChrome ? 'min-w-8 px-1.5 text-white' : 'min-w-[2.85rem] px-2.5 text-white'}
        >
          <SpeakerIcon muted={muted} volume={volume} />
        </PlayerControlButton>

        {!verticalMini ? (
          <div
            className="flex min-w-0 shrink-0 items-center overflow-hidden transition-[width,opacity,margin-inline-start] duration-200 ease-in-out"
            style={{
              width: openMenu === 'sound' ? '5.5rem' : '0',
              opacity: openMenu === 'sound' ? 1 : 0,
              marginInlineStart: openMenu === 'sound' ? '0.25rem' : '0',
            }}
          >
            <span className="mr-1.5 shrink-0 text-[10px] tabular-nums text-white/60">
              {muted || volume === 0 ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
            {volumeSlider}
          </div>
        ) : null}
      </div>
    )
  }

  /** Chrome follows `showControls` + interaction state while playing; paused keeps bars visible (desktop + compact). */
  const controlsVisible = Boolean(
    openMenu
    || showControls
    || isScrubbing
    || scrubPreviewPortalHover
    || (!compactControlLayout && paused)
    || (compactControlLayout && paused)
    || miniMusicBar,
  )
  /** Full-size mobile / touch-fullscreen: keep the scrubber in its own strip under the buttons (not over the picture). */
  const seekInChromeOnly = Boolean(
    !mini && compactControlLayout && showVideoStageControls && !musicVideo,
  )
  /**
   * YouTube-style: full-width seek row inside `controlsRef`, above volume / fullscreen (compact touch only).
   * Covers normal video, music videos, and metadata music listening (hidden video — `showVideoStageControls` is false there).
   */
  const compactSeekStripInControlsRef = Boolean(
    !mini &&
      compactControlLayout &&
      ((showVideoStageControls && !musicVideo) ||
        (showMusicShell && hideVideoForMusic && !musicVideo) ||
        (musicVideo && showVideoStageControls)),
  )
  /** Desktop normal video: thin scrubber is the first row inside the bottom chrome (YouTube-style), not over the picture. */
  const desktopSeekInBottomChrome = Boolean(
    !mini && !compactControlLayout && showVideoStageControls && !musicVideo && !seekInChromeOnly,
  )

  useEffect(() => {
    const el = controlsRef.current
    if (!el) return
    if (!controlsVisible) el.setAttribute('inert', '')
    else el.removeAttribute('inert')
    return () => {
      el.removeAttribute('inert')
    }
  }, [controlsVisible])

  const mobileSettingsModalMaxHeight = isFullscreen ? 'min(82vh, 38rem)' : 'min(76vh, 34rem)'
  const portalHost = typeof document === 'undefined' ? null : (document.fullscreenElement ?? document.body)
  const fullscreenSafeTop = 'max(0.75rem, env(safe-area-inset-top, 0.75rem))'
  const fullscreenSafeBottom = 'max(0.75rem, env(safe-area-inset-bottom, 0.75rem))'

  const hasLyricsTranslation = Boolean(
    (lyricsState?.lines_translation && lyricsState.lines_translation.length > 0)
    || (lyricsState?.plain_translation && lyricsState.plain_translation.trim()),
  )

  const showLyricsPanel = Boolean(showMusicShell && lyricsOpen && (!mini || miniMusicBar))
  const lyricsDockBottomInsetPx = miniMusicBar ? 84 : 0

  const spotifyLyricsModalInner = showLyricsPanel ? (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.07] px-4 pb-4 pt-[max(0.75rem,env(safe-area-inset-top,0.75rem))] sm:px-6 sm:pb-5 sm:pt-6">
        <div className="flex min-w-0 gap-3">
          {displayCover ? (
            <img src={displayCover} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover shadow-md ring-1 ring-white/10 sm:h-14 sm:w-14" />
          ) : null}
          <div className="min-w-0 pt-0.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-white/42">Lyrics</p>
            <p className="mt-1 truncate text-[16px] font-bold leading-tight text-white sm:text-[17px]">
              {lyricsState?.track || shellTrackTitle}
            </p>
            {(videoInfoState?.artist || videoInfoState?.uploader) ? (
              <p className="mt-1 truncate text-[13px] text-white/50">
                {videoInfoState?.artist || videoInfoState?.uploader}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {hasLyricsTranslation ? (
            <button
              type="button"
              className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] transition-colors ${
                lyricsShowTranslation
                  ? 'border-accent/45 bg-accent/15 text-accent'
                  : 'border-white/14 text-white/65 hover:text-white'
              }`}
              onClick={() => setLyricsShowTranslation((v) => !v)}
            >
              {lyricsShowTranslation ? 'Original' : 'Translate'}
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/12 text-white/78 transition-colors hover:border-white/22 hover:text-white"
            aria-label="Close lyrics"
            onClick={() => setLyricsOpen(false)}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(2rem,env(safe-area-inset-bottom,2rem))] pt-2 sm:px-7 [-webkit-overflow-scrolling:touch]">
        {lyricsLoading ? (
          <p className="py-12 text-center text-[13px] text-white/48">Loading lyrics…</p>
        ) : lyricsError ? (
          <p className="py-12 text-center text-[13px] text-white/50">{lyricsError}</p>
        ) : lyricsState?.lines?.length ? (
          <div className="mx-auto max-w-lg pb-10 pt-4">
            {lyricsState.lines.map((line, index) => {
              const trans = lyricsState.lines_translation?.[index]?.text
              const showTrans = Boolean(lyricsShowTranslation && trans)
              const mainText = showTrans ? trans : line.text
              return (
                <div
                  key={`${line.start}-${index}`}
                  ref={(node) => {
                    lyricLineRefs.current[index] = node
                  }}
                  className={`px-1 py-3 text-center transition-all duration-300 sm:py-3.5 ${
                    activeLyricIndex === index
                      ? 'scale-100 text-[22px] font-semibold leading-snug text-white sm:text-[28px]'
                      : 'text-[15px] leading-relaxed text-white/34 sm:text-[17px]'
                  }`}
                >
                  <span className="block">{mainText}</span>
                  {lyricsShowTranslation && trans && line.text !== trans ? (
                    <span className="mt-2 block text-[12px] font-normal leading-relaxed text-white/35 sm:text-[13px]">
                      {line.text}
                    </span>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : lyricsState?.plain_lyrics ? (
          <div className="mx-auto max-w-lg space-y-4 pb-10 pt-6 text-center">
            {lyricsShowTranslation && lyricsState.plain_translation ? (
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-white/85 sm:text-base">{lyricsState.plain_translation}</p>
            ) : null}
            <p
              className={`whitespace-pre-wrap text-[15px] leading-relaxed sm:text-base ${
                lyricsShowTranslation && lyricsState.plain_translation ? 'text-white/38' : 'text-white/78'
              }`}
            >
              {lyricsState.plain_lyrics}
            </p>
          </div>
        ) : (
          <p className="py-12 text-center text-[13px] text-white/48">No lyrics found for this track.</p>
        )}
      </div>
    </div>
  ) : null

  const mobileSettingsModal = !mini && compactControlLayout && openMenu === 'more' && portalHost
    ? createPortal(
      <div
        data-controls=""
        className="fixed inset-0 z-[360] flex items-end justify-center bg-black/78 px-3 py-4 sm:items-center sm:px-4"
        onClick={() => setOpenMenu(null)}
      >
        <div
          data-controls=""
          data-controls-menu=""
          className="flex w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[26px] border border-white/12 bg-[rgba(4,9,18,0.96)] shadow-[0_28px_80px_rgba(0,0,0,0.58)] backdrop-blur-xl"
          style={{ maxHeight: mobileSettingsModalMaxHeight }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/48">Settings</p>
              <p className="mt-1 text-[12px] text-white/68">Playback, subtitles, and extras</p>
            </div>
            <button
              type="button"
              className="rounded-full border border-white/12 px-2.5 py-1 text-[10px] text-white/72 hover:text-white"
              onClick={() => setOpenMenu(null)}
            >
              Close
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <div className="flex flex-col gap-3">
              <div>
                <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Source</div>
                <div className="flex flex-col gap-1">
                  {hasBandcampSource && (
                    <PlayerMenuItem
                      onClick={() => {
                        handleUseBandcamp()
                        setOpenMenu(null)
                      }}
                      active={playMode === 'bandcamp'}
                      disabled={!fallbackSuggestion?.bandcamp_audio_url}
                      tone="accent"
                    >
                      <span className="flex flex-col items-start gap-0.5">
                        <span className="font-medium lowercase">bandcamp</span>
                        <span className="text-[10px] text-white/48">
                          {fallbackSuggestion?.bandcamp_audio_url
                            ? 'Direct Bandcamp track stream'
                            : 'Bandcamp link available'}
                        </span>
                      </span>
                    </PlayerMenuItem>
                  )}
                  <PlayerMenuItem
                    onClick={() => {
                      handleUseProxy()
                      setOpenMenu(null)
                    }}
                    active={playMode === 'proxy'}
                    tone="warning"
                  >
                    <span className="flex flex-col items-start gap-0.5">
                      <span className="font-medium lowercase">inv</span>
                      <span className="text-[10px] text-white/48">Compatible proxy stream</span>
                    </span>
                  </PlayerMenuItem>
                  <PlayerMenuItem
                    onClick={() => {
                      handleUseMux()
                      setOpenMenu(null)
                    }}
                    active={playMode === 'mux'}
                    tone="accent"
                  >
                    <span className="flex flex-col items-start gap-0.5">
                      <span className="font-medium lowercase">yt-dlp</span>
                      <span className="text-[10px] text-white/48">Best available muxed stream</span>
                    </span>
                  </PlayerMenuItem>
                  <PlayerMenuItem
                    onClick={() => {
                      handleUseLocal()
                      setOpenMenu(null)
                    }}
                    active={playMode === 'local'}
                    disabled={dlStatus !== 'done' && playMode !== 'local'}
                    tone="success"
                  >
                    <span className="flex flex-col items-start gap-0.5">
                      <span className="font-medium lowercase">local</span>
                      <span className="text-[10px] text-white/48">
                        {dlStatus === 'done' || playMode === 'local'
                          ? (dlMode === 'audio' ? 'Downloaded audio file' : 'Downloaded local file')
                          : dlStatus === 'failed'
                            ? 'Download failed'
                            : dlStatus === 'downloading'
                              ? `Downloading ${downloadPct}%`
                              : 'Available after download finishes'}
                      </span>
                    </span>
                  </PlayerMenuItem>
                </div>
              </div>

              {allQualities.length > 1 && (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Quality</div>
                  <div className="grid grid-cols-3 gap-1">
                    {allQualities.map((q) => (
                      <PlayerMenuItem
                        key={q}
                        onClick={() => {
                          changeQuality(q)
                          setOpenMenu(null)
                        }}
                        active={selectedQuality === q}
                        tone="accent"
                        className="justify-center text-center"
                      >
                        <span className="w-full text-center font-medium">{q}p</span>
                      </PlayerMenuItem>
                    ))}
                  </div>
                </div>
              )}

              {subtitles.length > 0 && (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Subtitles</div>
                  <div className="flex flex-col gap-1">
                    <PlayerMenuItem
                      onClick={() => {
                        handleCaptionLanguageSelect(null)
                        setOpenMenu(null)
                      }}
                      active={activeSubLabel == null}
                    >
                      <span className="font-medium">Off</span>
                    </PlayerMenuItem>
                    {subtitles.filter((s) => passesMobileSubtitleFilter(s.label)).map((s) => (
                      <PlayerMenuItem
                        key={s.label}
                        onClick={() => {
                          handleCaptionLanguageSelect(s.label)
                          setOpenMenu(null)
                        }}
                        active={activeSubLabel === s.label}
                        tone="accent"
                      >
                        <span className="truncate font-medium">{s.label}</span>
                      </PlayerMenuItem>
                    ))}
                  </div>
                </div>
              )}

              {!showMusicShell && videoInfoState && (canMarkMusicVideoMetadata || videoInfoState.media_override === 'music_video') ? (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Video type</div>
                  <div className="flex flex-col gap-1">
                    {canMarkMusicVideoMetadata ? (
                      <PlayerMenuItem
                        onClick={() => {
                          void handleMarkMusicVideo()
                          setOpenMenu(null)
                        }}
                        disabled={overrideBusy}
                        tone="accent"
                      >
                        <span className="font-medium">Mark as music video</span>
                      </PlayerMenuItem>
                    ) : null}
                    {videoInfoState.media_override === 'music_video' ? (
                      <PlayerMenuItem
                        onClick={() => {
                          void handleClearMusicVideoOverride()
                          setOpenMenu(null)
                        }}
                        disabled={overrideBusy}
                      >
                        <span className="font-medium">Clear music video override</span>
                      </PlayerMenuItem>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {videoInfoState ? (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Watch</div>
                  <div className="flex flex-col gap-2">
                    <a
                      href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center rounded-[12px] border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                      onClick={() => setOpenMenu(null)}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <YoutubeExternalIcon className="h-4 w-4 shrink-0 text-red-400/95" />
                        Open on YouTube
                      </span>
                    </a>
                    <div className="px-1">
                      <VideoOrganizerButton
                        panelPlacement="below"
                        onPanelOpen={() => setOpenMenu(null)}
                        video={{
                          video_id: videoId,
                          title: videoInfoState.track || videoInfoState.title,
                          thumbnail: displayCover || videoInfoState.thumbnail,
                          duration: videoInfoState.duration,
                          author: videoInfoState.artist || videoInfoState.uploader,
                          author_id: videoInfoState.uploader_id,
                        }}
                        buttonClassName="!w-full !justify-center !rounded-[12px] !border-white/14 !bg-black/35 !px-3 !py-2.5 !text-[12px] !text-white/88 hover:!border-accent/35"
                      />
                    </div>
                    {(showMusicShell || musicVideo) ? (
                      <PlayerMenuItem
                        onClick={() => {
                          void addListenLaterFromSheet()
                          setOpenMenu(null)
                        }}
                        tone="accent"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <ListenLaterHeadphonesIcon className="h-[17px] w-[17px]" />
                          {listenLaterFlash ? 'Saved to Listen Later' : 'Listen Later'}
                        </span>
                      </PlayerMenuItem>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {watchExternalLinks && (watchExternalLinks.bandcampUrl || watchExternalLinks.patreonUrl) ? (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Creator links</div>
                  <div className="flex flex-col gap-1">
                    {watchExternalLinks.bandcampUrl ? (
                      <a
                        href={watchExternalLinks.bandcampUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-start justify-between rounded-[12px] border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                        onClick={() => setOpenMenu(null)}
                      >
                        <span className="flex flex-col items-start gap-0.5">
                          <span className="font-medium">Merch</span>
                          <span className="text-[10px] text-white/48">Bandcamp artist or release page</span>
                        </span>
                      </a>
                    ) : null}
                    {watchExternalLinks.patreonUrl ? (
                      <a
                        href={watchExternalLinks.patreonUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-start justify-between rounded-[12px] border border-transparent px-3 py-2.5 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                        onClick={() => setOpenMenu(null)}
                      >
                        <span className="flex flex-col items-start gap-0.5">
                          <span className="text-[13px] font-semibold text-white">Patreon</span>
                          <span className="text-[11px] text-white/55">Support link from video description</span>
                        </span>
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {showMusicShell && (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Lyrics</div>
                  <PlayerMenuItem
                    onClick={() => {
                      toggleLyricsPanel()
                      setOpenMenu(null)
                    }}
                    active={lyricsOpen}
                    tone="accent"
                  >
                    <span className="font-medium">{lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}</span>
                  </PlayerMenuItem>
                </div>
              )}

              {queuedCurrent ? (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Queue</div>
                  <PlayerMenuItem
                    onClick={() => {
                      handleRemoveCurrentTrack()
                      setOpenMenu(null)
                    }}
                    tone="warning"
                  >
                    <span className="font-medium">Remove current track</span>
                  </PlayerMenuItem>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>,
      portalHost,
    )
    : null

  const mobileCaptionsModal = !mini && compactControlLayout && openMenu === 'captions' && subtitles.length > 0 && portalHost
    ? createPortal(
      <div
        data-controls=""
        className="fixed inset-0 z-[360] flex items-end justify-center bg-black/78 px-3 py-4 sm:items-center sm:px-4"
        onClick={() => setOpenMenu(null)}
      >
        <div
          data-controls=""
          data-controls-menu=""
          className="flex w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[26px] border border-white/12 bg-[rgba(4,9,18,0.96)] shadow-[0_28px_80px_rgba(0,0,0,0.58)] backdrop-blur-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <p className="text-[13px] font-semibold text-white/88">Subtitles</p>
            <button
              type="button"
              className="rounded-full border border-white/12 px-2.5 py-1 text-[10px] text-white/72 hover:text-white"
              onClick={() => setOpenMenu(null)}
            >
              Close
            </button>
          </div>
          <div className="flex flex-col gap-1 px-3 py-3">
            <PlayerMenuItem
              onClick={() => { handleCaptionLanguageSelect(null); setOpenMenu(null) }}
              active={activeSubLabel == null}
            >
              <span className="font-medium">Off</span>
            </PlayerMenuItem>
            {subtitles.filter((s) => passesMobileSubtitleFilter(s.label)).map((s) => (
              <PlayerMenuItem
                key={s.label}
                onClick={() => { handleCaptionLanguageSelect(s.label); setOpenMenu(null) }}
                active={activeSubLabel === s.label}
                tone="accent"
              >
                <span className="truncate font-medium">{s.label}</span>
              </PlayerMenuItem>
            ))}
          </div>
        </div>
      </div>,
      portalHost,
    )
    : null

  const immersiveMusicLyricsPortal = showMusicShell && lyricsOpen && spotifyLyricsModalInner && portalHost && !musicNowPlayingOpen
    && !(hideVideoForMusic && !mini && !isFullscreen)
    ? createPortal(
      <div
        className="fixed left-0 right-0 top-0 z-[371] flex flex-col sm:flex-row"
        style={{ bottom: lyricsDockBottomInsetPx }}
      >
        <button
          type="button"
          className="hidden h-full min-h-0 flex-1 cursor-default border-0 bg-black/45 p-0 sm:block"
          aria-label="Close lyrics"
          onClick={() => setLyricsOpen(false)}
        />
        <div
          data-controls=""
          className="flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-gradient-to-b from-[#121212] via-[#070708] to-[#030303] shadow-[0_0_80px_rgba(0,0,0,0.65)] sm:max-w-[min(460px,42vw)] sm:shrink-0 sm:border-l sm:border-white/[0.07] sm:bg-[#0a0a0a] sm:shadow-[-24px_0_60px_rgba(0,0,0,0.45)]"
          onClick={(e) => e.stopPropagation()}
        >
          {spotifyLyricsModalInner}
        </div>
      </div>,
      portalHost,
    )
    : null

  const musicDockMenuPortal = miniMusicBar && portalHost && openMenu === 'musicDock'
    ? createPortal(
      <div
        className="fixed inset-0 z-[365] flex items-end justify-center bg-black/55 px-3 pt-6 backdrop-blur-[2px] sm:items-end sm:justify-end sm:px-4 sm:pt-0"
        onClick={() => setOpenMenu(null)}
      >
        <div
          data-controls=""
          data-controls-menu=""
          className="mb-0 flex max-h-[min(78dvh,32rem)] w-full max-w-md flex-col overflow-visible rounded-t-[22px] border border-white/12 bg-[rgba(6,11,22,0.98)] shadow-[0_-20px_70px_rgba(0,0,0,0.55)] sm:mb-[84px] sm:max-h-[min(82dvh,34rem)] sm:rounded-[20px]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 overflow-hidden rounded-t-[22px] border-b border-white/10 px-4 py-3 sm:rounded-t-[20px]">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/45">Now playing</p>
              <p className="mt-1 truncate text-[14px] font-semibold text-white">{shellTrackTitle}</p>
              <p className="mt-0.5 truncate text-[11px] text-white/55">
                {shellArtistLabel}
              </p>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-full border border-white/12 px-2.5 py-1 text-[10px] text-white/72 hover:text-white"
              onClick={() => setOpenMenu(null)}
            >
              Close
            </button>
          </div>
          {videoInfoState ? (
            <div className="relative z-[30] flex shrink-0 flex-wrap items-center justify-center gap-2 border-b border-white/10 px-4 py-3">
              <VideoOrganizerButton
                iconOnly
                panelPlacement="below"
                video={{
                  video_id: videoId,
                  title: videoInfoState.track || videoInfoState.title,
                  thumbnail: displayCover || videoInfoState.thumbnail,
                  duration: videoInfoState.duration,
                  author: videoInfoState.artist || videoInfoState.uploader,
                  author_id: videoInfoState.uploader_id,
                }}
                buttonClassName={`${PLAYER_SHELF_ROUND_BTN} !text-white/85 hover:!border-accent/40`}
              />
              <button
                type="button"
                className={listenLaterFlash ? PLAYER_SHELF_ROUND_BTN_SUCCESS : PLAYER_SHELF_ROUND_BTN}
                title={listenLaterFlash ? 'Saved to Listen Later' : 'Listen Later'}
                aria-label={listenLaterFlash ? 'Saved to Listen Later' : 'Add to Listen Later playlist'}
                onClick={() => {
                  void addListenLaterFromSheet()
                  setOpenMenu(null)
                }}
              >
                <ListenLaterHeadphonesIcon className="h-[18px] w-[18px]" />
              </button>
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3">
            <div className="flex flex-col gap-3">
              {onMaximize ? (
                <PlayerMenuItem
                  onClick={() => {
                    setMusicNowPlayingOpen(true)
                    setOpenMenu(null)
                  }}
                  tone="accent"
                >
                  <span className="font-medium">Now playing details</span>
                </PlayerMenuItem>
              ) : null}
              <PlayerMenuItem
                onClick={() => {
                  setLyricsOpen(true)
                  void loadLyrics(false)
                  setOpenMenu(null)
                }}
                active={lyricsOpen}
                tone="accent"
              >
                <span className="font-medium">{lyricsOpen ? 'Lyrics · showing' : 'Lyrics'}</span>
              </PlayerMenuItem>
              {onOpenQueue ? (
                <PlayerMenuItem
                  onClick={() => {
                    onOpenQueue()
                    setOpenMenu(null)
                  }}
                >
                  <span className="font-medium">Queue</span>
                </PlayerMenuItem>
              ) : null}
              <PlayerMenuItem
                onClick={() => {
                  setTagAssignOpen(true)
                  setOpenMenu(null)
                }}
              >
                <span className="font-medium">Add to meta-tag</span>
              </PlayerMenuItem>
              <PlayerMenuItem
                onClick={() => {
                  toggleMute()
                  setOpenMenu(null)
                }}
              >
                <span className="font-medium">{muted || volume === 0 ? 'Unmute' : 'Mute'}</span>
              </PlayerMenuItem>
              {!showMusicShell && !musicVideo && videoInfoState ? (
                <PlayerMenuItem
                  onClick={() => {
                    handleEnterMusicChrome()
                    setOpenMenu(null)
                  }}
                  tone="accent"
                >
                  <span className="font-medium">Music layout</span>
                </PlayerMenuItem>
              ) : null}
              {forcedMusicChrome ? (
                <PlayerMenuItem
                  onClick={() => {
                    handleExitMusicChrome()
                    setPreferFullWatchOverride(true)
                    setOpenMenu(null)
                  }}
                >
                  <span className="font-medium">Video layout</span>
                </PlayerMenuItem>
              ) : null}
              {canMarkMusicVideoMetadata ? (
                <PlayerMenuItem
                  onClick={() => {
                    void handleMarkMusicVideo()
                    setOpenMenu(null)
                  }}
                  disabled={overrideBusy}
                  tone="warning"
                >
                  <span className="font-medium">Mark as music video</span>
                </PlayerMenuItem>
              ) : null}
              <PlayerMenuItem
                onClick={() => {
                  handleStopPlayback()
                  setOpenMenu(null)
                }}
              >
                <span className="font-medium">Stop playback</span>
              </PlayerMenuItem>
              {queuedCurrent ? (
                <PlayerMenuItem
                  onClick={() => {
                    handleRemoveCurrentTrack()
                    setOpenMenu(null)
                  }}
                  tone="warning"
                >
                  <span className="font-medium">Remove from queue</span>
                </PlayerMenuItem>
              ) : null}
              {onClose ? (
                <PlayerMenuItem
                  onClick={() => {
                    onClose()
                    setOpenMenu(null)
                  }}
                  tone="warning"
                >
                  <span className="font-medium">Close player</span>
                </PlayerMenuItem>
              ) : null}
            </div>
          </div>
        </div>
      </div>,
      portalHost,
    )
    : null

  const youtubeExternalUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
  const bandcampPageUrl = (fallbackSuggestion?.bandcamp_url || '').trim()

  const musicNowPlayingSheetPortal = musicNowPlayingOpen && showMusicShell && portalHost && videoInfoState
    ? createPortal(
      <div
        className={`fixed inset-0 z-[400] flex items-end justify-center bg-black/72 px-2 pt-10 backdrop-blur-[2px] sm:items-center sm:px-4 ${miniMusicBar ? 'pb-[84px]' : 'pb-6 sm:pb-8'}`}
        onClick={() => setMusicNowPlayingOpen(false)}
        role="presentation"
      >
        <div
          data-controls=""
          data-controls-menu=""
          className="flex max-h-[min(88dvh,calc(100dvh-6rem))] w-full max-w-md flex-col overflow-hidden rounded-[22px] border border-white/14 bg-[rgba(6,11,22,0.97)] shadow-[0_28px_90px_rgba(0,0,0,0.55)] sm:max-h-[min(90vh,40rem)] sm:max-w-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2 border-b border-white/10 px-4 py-3">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/45">Now playing</p>
              <p className="mt-1 truncate text-[15px] font-semibold text-white">
                {shellTrackTitle}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {onMaximize ? (
                <button
                  type="button"
                  className="rounded-full border border-white/14 px-2.5 py-1 text-[10px] font-medium text-white/75 transition-colors hover:border-white/28 hover:text-white"
                  onClick={() => {
                    setMusicNowPlayingOpen(false)
                    onMaximize()
                  }}
                >
                  Video
                </button>
              ) : null}
              <button
                type="button"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/14 text-white/75 hover:text-white"
                aria-label="Close"
                onClick={() => setMusicNowPlayingOpen(false)}
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-3">
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              {displayCover ? (
                <div className="h-40 w-40 shrink-0 overflow-hidden rounded-[14px] border border-white/12 shadow-lg sm:h-44 sm:w-44">
                  <img src={displayCover} alt="" className="h-full w-full object-cover" />
                </div>
              ) : (
                <div className="flex h-40 w-40 shrink-0 items-center justify-center rounded-[14px] border border-white/12 bg-black/40 text-5xl text-white/35 sm:h-44 sm:w-44">
                  ♪
                </div>
              )}
              <div className="w-full min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  <VideoOrganizerButton
                    iconOnly
                    panelPlacement="below"
                    video={{
                      video_id: videoId,
                      title: videoInfoState.track || videoInfoState.title,
                      thumbnail: displayCover || videoInfoState.thumbnail,
                      duration: videoInfoState.duration,
                      author: videoInfoState.artist || videoInfoState.uploader,
                      author_id: videoInfoState.uploader_id,
                    }}
                    buttonClassName="!border-white/18 !bg-black/30 !text-white/85 hover:!border-accent/40"
                  />
                  <button
                    type="button"
                    title={listenLaterFlash ? 'Saved to Listen Later' : 'Listen Later'}
                    aria-label={listenLaterFlash ? 'Saved to Listen Later' : 'Add to Listen Later playlist'}
                    className={listenLaterFlash ? `${PLAYER_SHELF_ROUND_BTN_SUCCESS} !border-emerald-500/35 !bg-emerald-500/14` : `${PLAYER_SHELF_ROUND_BTN} !border-white/18 !bg-black/30`}
                    onClick={() => void addListenLaterFromSheet()}
                  >
                    <ListenLaterHeadphonesIcon className="h-[18px] w-[18px]" />
                  </button>
                  <button
                    type="button"
                    title="Add"
                    aria-label="Add"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/18 bg-black/25 text-white/80 transition-colors hover:border-accent/35 hover:text-white"
                    onClick={() => {
                      setMusicNowPlayingOpen(false)
                      setTagAssignOpen(true)
                    }}
                  >
                    <PlusCircleIcon className="h-[18px] w-[18px]" />
                  </button>
                  {canMarkMusicVideoMetadata ? (
                    <button
                      type="button"
                      title="Mark as music video"
                      aria-label="Mark as music video"
                      disabled={overrideBusy}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-amber-400/35 bg-amber-500/10 text-amber-100 transition-colors hover:border-amber-300/55 disabled:opacity-45"
                      onClick={() => void handleMarkMusicVideo()}
                    >
                      <FilmStripIcon className="h-[18px] w-[18px]" />
                    </button>
                  ) : null}
                  {bandcampPageUrl ? (
                    <a
                      href={bandcampPageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Bandcamp"
                      aria-label="Open on Bandcamp"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/18 bg-black/25 text-[#629aa0] transition-colors hover:border-[#629aa0]/50"
                    >
                      <BandcampIcon className="h-[18px] w-[18px]" />
                    </a>
                  ) : null}
                  <a
                    href={youtubeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open on YouTube"
                    aria-label="Open on YouTube"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/18 bg-black/25 text-red-400/95 transition-colors hover:border-red-400/55"
                  >
                    <YoutubeExternalIcon className="h-[18px] w-[18px]" />
                  </a>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-white/72">
                  {videoInfoState.artist ? (
                    <button
                      type="button"
                      className="truncate border-0 bg-transparent p-0 text-left font-medium text-white/85 hover:underline"
                      onClick={() => navigate(musicArtistPath(videoInfoState.artist!))}
                    >
                      {videoInfoState.artist}
                    </button>
                  ) : null}
                  {videoInfoState.album ? (
                    <>
                      <span className="text-white/35">·</span>
                      <button
                        type="button"
                        className="truncate border-0 bg-transparent p-0 text-left text-white/72 hover:underline"
                        onClick={() => {
                          const path = musicAlbumLookupPath(videoInfoState.album!, videoInfoState.artist)
                          if (path) navigate(path)
                        }}
                      >
                        {videoInfoState.album}
                      </button>
                    </>
                  ) : null}
                </div>
                <div className="mt-3">
                  <RatingControl
                    rating={sheetRating}
                    loading={sheetRatingLoading}
                    onChange={(v) => void handleSheetRating(v)}
                    title={sheetRating != null ? `Rated ${sheetRating}/10` : 'Rate'}
                    size="sm"
                    className="justify-start"
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 px-0.5">
              <input
                type="range"
                className="seek-bar"
                min={0}
                max={duration || 1}
                step={1}
                value={displayTime}
                onPointerDown={beginScrubbing}
                onPointerUp={endScrubbing}
                onPointerCancel={endScrubbing}
                onBlur={endScrubbing}
                onInput={(e) => {
                  const t = parseFloat((e.target as HTMLInputElement).value)
                  setDisplayTime(t)
                  displayTimeRef.current = t
                }}
                onChange={(e) => doSeek(parseFloat((e.target as HTMLInputElement).value))}
                style={{ '--progress': `${progressPct}%` } as React.CSSProperties}
              />
              <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-white/90">
                <button
                  type="button"
                  className="bg-transparent px-2 py-1 text-[18px] leading-none text-white/80 hover:text-white disabled:opacity-35"
                  onClick={handlePrevTrack}
                  disabled={!canUsePrevTrack}
                  title={hasPrevTrack ? 'Previous' : 'Restart'}
                >
                  ⏮
                </button>
                <button
                  type="button"
                  className="bg-transparent px-3 py-1 text-[22px] leading-none text-white hover:text-accent"
                  onClick={togglePlay}
                  title={paused ? 'Play' : 'Pause'}
                >
                  {paused ? '▶' : '⏸'}
                </button>
                <button
                  type="button"
                  className="bg-transparent px-2 py-1 text-[18px] leading-none text-white/80 hover:text-white disabled:opacity-35"
                  onClick={handleNextTrack}
                  disabled={!hasNextTrack}
                  title="Next"
                >
                  ⏭
                </button>
                <span className="ml-1 tabular-nums text-[12px] text-white/65">
                  {fmt(displayTime)} / {fmt(duration)}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/18 bg-black/25 text-white/85 hover:text-white"
                    onClick={toggleMute}
                    title={soundLabel}
                    aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                  >
                    <SpeakerIcon muted={muted} volume={volume} className="h-7 w-7 sm:h-7 sm:w-7" />
                  </button>
                  <input
                    type="range"
                    className="vol-slider h-9 w-[5.5rem] sm:w-28"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    style={{ '--volume-progress': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
                    onInput={(e) => {
                      const v = parseFloat((e.target as HTMLInputElement).value)
                      setVolume(v)
                      const vel = activeVideoEl()
                      if (vel) vel.volume = v
                      if (v > 0 && mutedRef.current) {
                        const vel2 = activeVideoEl()
                        if (vel2) vel2.muted = false
                        setMuted(false)
                      }
                    }}
                    aria-label="Volume"
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 border-t border-white/10 pt-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45">Lyrics</p>
                {hasLyricsTranslation ? (
                  <button
                    type="button"
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] transition-colors ${
                      lyricsShowTranslation
                        ? 'border-accent/45 bg-accent/15 text-accent'
                        : 'border-white/14 text-white/65 hover:text-white'
                    }`}
                    onClick={() => setLyricsShowTranslation((v) => !v)}
                  >
                    {lyricsShowTranslation ? 'Original' : 'Translate'}
                  </button>
                ) : null}
              </div>
              <div className="max-h-[min(40dvh,16rem)] overflow-y-auto overscroll-contain rounded-[14px] border border-white/10 bg-black/25 px-3 py-3 [-webkit-overflow-scrolling:touch]">
                {lyricsLoading ? (
                  <p className="text-[12px] text-white/60">Loading lyrics…</p>
                ) : lyricsError ? (
                  <p className="text-[12px] text-white/60">{lyricsError}</p>
                ) : lyricsState?.lines?.length ? (
                  <div className="space-y-1.5">
                    {lyricsState.lines.map((line, index) => {
                      const trans = lyricsState.lines_translation?.[index]?.text
                      const showTrans = lyricsShowTranslation && trans
                      return (
                        <div
                          key={`sheet-${line.start}-${index}`}
                          ref={(node) => {
                            lyricLineRefs.current[index] = node
                          }}
                          className={`rounded-[12px] px-2.5 py-1.5 text-[13px] leading-6 transition-colors ${
                            activeLyricIndex === index ? 'bg-white/12 text-white' : 'text-white/58'
                          }`}
                        >
                          {showTrans ? trans : line.text}
                          {lyricsShowTranslation && trans && line.text !== trans ? (
                            <span className="mt-1 block text-[11px] leading-5 text-white/42">{line.text}</span>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                ) : lyricsState?.plain_lyrics ? (
                  <div className="space-y-2">
                    {lyricsShowTranslation && lyricsState.plain_translation ? (
                      <p className="whitespace-pre-wrap text-[13px] leading-6 text-white/78">{lyricsState.plain_translation}</p>
                    ) : null}
                    <p className={`whitespace-pre-wrap text-[13px] leading-6 ${lyricsShowTranslation && lyricsState.plain_translation ? 'text-white/45' : 'text-white/72'}`}>
                      {lyricsState.plain_lyrics}
                    </p>
                  </div>
                ) : (
                  <p className="text-[12px] text-white/55">No synced lyrics for this track.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>,
      portalHost,
    )
    : null

  return (
    <>
      <style>{`
        @keyframes player-pulse {
          0%   { opacity: 1; transform: scale(0.85); }
          60%  { opacity: 0.9; transform: scale(1.1); }
          100% { opacity: 0; transform: scale(1.25); }
        }
        @keyframes player-ripple {
          0%   { opacity: 0.85; }
          70%  { opacity: 0.6; }
          100% { opacity: 0; }
        }
        @keyframes player-spinner {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
      {mobileSettingsModal}
      {mobileCaptionsModal}
      {musicDockMenuPortal}
      {immersiveMusicLyricsPortal}
      <MusicTagAssignModal
        open={tagAssignOpen}
        videoId={videoId}
        albumName={videoInfoState?.album}
        artistName={videoInfoState?.artist || videoInfoState?.uploader}
        artistChannelId={videoInfoState?.uploader_id || null}
        onClose={() => setTagAssignOpen(false)}
        videoTitle={displayTitleForInfo(videoInfoState)}
        videoThumbnail={displayThumbnailForInfo(videoInfoState)}
        videoDuration={videoInfoState?.duration}
        videoAuthor={videoInfoState?.uploader}
        videoAuthorId={videoInfoState?.uploader_id || undefined}
      />
      <div
        ref={containerRef}
        className={`player-wrap relative select-none ${
          isFullscreen ? 'h-[100dvh] w-screen overflow-hidden bg-black' : (miniMusicBar || (mini && bottomBar)) ? 'overflow-hidden' : ''
        }`}
      >
        <div
          ref={viewportRef}
          className={`relative bg-black ${isFullscreen ? 'h-full w-full overflow-hidden rounded-none' : (miniMusicBar || (mini && bottomBar)) ? 'overflow-hidden rounded-none' : mini ? 'overflow-hidden rounded-app' : 'overflow-hidden rounded-none'}`}
          onMouseMove={onMouseMove}
          onMouseLeave={onMouseLeave}
          onClick={handleContainerClick}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('[data-controls]')) return
            if ((event.target as HTMLElement).closest('[data-video-stage]')) return
            if ((event.target as HTMLElement).closest('[data-mini-video-tap]')) return
            if (compactControlLayout) {
              setShowControls(true)
              clearHideTimer()
            }
          }}
        >
      {/* Loading / error overlay */}
      {(loading || upgrading || error) && !miniMusicBar && (
        <div className={`absolute inset-0 z-[5] flex items-center justify-center ${error && fallbackSuggestion?.bandcamp_url ? 'pointer-events-auto' : 'pointer-events-none'}`}>
          {!error ? (
            <div
              className="w-10 h-10 rounded-full border-2 border-white/20 border-t-accent"
              style={{ animation: 'player-spinner 0.9s linear infinite' }}
            />
          ) : (
            <div className="pointer-events-auto flex flex-col items-center gap-3 text-center px-6">
              <p className="text-[#ff8888] text-[12px]">{error}</p>
              {fallbackSuggestion?.bandcamp_url ? (
                <a
                  href={fallbackSuggestion.bandcamp_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border border-white/16 bg-black/55 px-3 py-1.5 text-[11px] font-medium text-white transition-colors hover:border-accent/35 hover:text-accent"
                >
                  Open Bandcamp fallback
                </a>
              ) : null}
            </div>
          )}
        </div>
      )}

      {showMusicShell && !miniMusicBar && (
        <>
          <div className="absolute inset-0 z-[1] bg-[rgb(6,12,24)]" />
          {displayCover ? (
            <img
              src={displayCover}
              alt=""
              className="absolute inset-0 z-[1] h-full w-full object-cover opacity-20 blur-2xl scale-110"
            />
          ) : null}
          <div className="absolute inset-0 z-[1] bg-[linear-gradient(180deg,rgb(8,15,30),rgb(5,10,20)_68%)]" />

          {/* Mini player album transport */}
          {showAlbumTransportControls ? (
            <div className="pointer-events-none absolute inset-y-0 left-0 right-0 z-[6] flex items-center justify-between px-3">
              <MiniTransportButton
                direction="prev"
                title={hasPrevTrack ? 'Previous track' : 'Restart track'}
                ariaLabel={hasPrevTrack ? 'Previous track' : 'Restart track'}
                onClick={() => {
                  handlePrevTrack()
                  bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
                disabled={!canUsePrevTrack}
              />
              <MiniTransportButton
                direction="next"
                title="Next track"
                ariaLabel="Next track"
                onClick={() => {
                  handleNextTrack()
                  bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
                disabled={!hasNextTrack}
              />
            </div>
          ) : null}
        </>
      )}

      {(videoInfoState || onMinimize || onMaximize || onClose) && !miniMusicBar && (
        <div
          data-controls=""
          className={`absolute inset-x-2.5 top-2.5 z-[7] flex items-start justify-between gap-1 transition-opacity duration-200 sm:inset-x-3 sm:top-3 ${controlsVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
          style={isFullscreen ? { top: fullscreenSafeTop } : undefined}
          onPointerDown={() => {
            if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
          }}
        >
          <div className="flex max-w-[calc(100%-3rem)] flex-wrap items-center gap-1">
            {mini && onMaximize ? (
              <CornerActionButton
                title="Open full player"
                ariaLabel="Open full player"
                onClick={onMaximize}
              >
                <ExpandChevronIcon />
              </CornerActionButton>
            ) : null}
            {!mini && onMinimize ? (
              <CornerActionButton
                title="Minimize player"
                ariaLabel="Minimize player"
                onClick={onMinimize}
              >
                <CollapseChevronIcon />
              </CornerActionButton>
            ) : null}
            {videoInfoState && !compactControlLayout ? (
              !mini && !musicVideo && (!showMusicShell || forcedMusicChrome) ? (
                <button
                  type="button"
                  className={`rounded-full border px-2 py-1 text-[10px] font-medium uppercase tracking-[0.18em] transition-colors sm:text-[11px] ${
                    showMusicShell
                      ? 'border-emerald-300/30 bg-emerald-500/15 text-emerald-200 hover:border-white/40 hover:bg-black/45 hover:text-white'
                      : 'border-white/20 bg-black/45 text-white/80 hover:border-emerald-300/40 hover:text-emerald-100'
                  }`}
                  title={showMusicShell ? 'Standard video layout' : 'Music layout (dock / cover art)'}
                  aria-label={showMusicShell ? 'Use video layout' : 'Use music layout'}
                  onClick={() => {
                    if (showMusicShell) {
                      handleExitMusicChrome()
                      setPreferFullWatchOverride(true)
                      return
                    }
                    handleEnterMusicChrome()
                  }}
                >
                  {showMusicShell ? 'Music' : 'Video'}
                </button>
              ) : (
                <span className={`rounded-full border px-2 py-1 text-[10px] font-medium uppercase tracking-[0.18em] sm:text-[11px] ${
                  showMusicShell
                    ? 'border-emerald-300/30 bg-emerald-500/15 text-emerald-200'
                    : musicVideo
                      ? 'border-amber-300/30 bg-amber-500/15 text-amber-200'
                      : 'border-white/20 bg-black/45 text-white/80'
                }`}>
                  {showMusicShell ? 'Music' : musicVideo ? 'Music Video' : 'Video'}
                </span>
              )
            ) : null}
          </div>
          <div className="flex items-start gap-1">
            {!mini && showMusicShell ? (
              <CornerActionButton
                title={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
                ariaLabel={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
                onClick={toggleLyricsPanel}
                active={lyricsOpen}
              >
                <MusicDockLyricsIcon className="h-[18px] w-[18px]" />
              </CornerActionButton>
            ) : null}
            {!mini && showMusicShell ? (
              <CornerActionButton
                title="Add to meta-tag"
                ariaLabel="Add to meta-tag"
                onClick={() => setTagAssignOpen(true)}
              >
                <PlusCircleIcon className="h-[18px] w-[18px]" />
              </CornerActionButton>
            ) : null}
            {!mini && !compactControlLayout && videoInfoState && !showMusicShell && (canMarkMusicVideoMetadata || videoInfoState.media_override === 'music_video') ? (
              <div className="relative flex flex-col items-end">
                <CornerActionButton
                  title="Video options"
                  ariaLabel="Video options"
                  onClick={() => toggleMenu('videoType')}
                  active={openMenu === 'videoType'}
                >
                  <SettingsIcon />
                </CornerActionButton>
                {openMenu === 'videoType' ? (
                  <PlayerMenu placement="below" className="w-[15rem]">
                    <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Video</div>
                    <div className="flex flex-col gap-1">
                      {canMarkMusicVideoMetadata ? (
                        <PlayerMenuItem
                          onClick={() => {
                            void handleMarkMusicVideo()
                            setOpenMenu(null)
                          }}
                          disabled={overrideBusy}
                          tone="accent"
                        >
                          <span className="font-medium">Mark as music video</span>
                        </PlayerMenuItem>
                      ) : null}
                      {videoInfoState.media_override === 'music_video' ? (
                        <PlayerMenuItem
                          onClick={() => {
                            void handleClearMusicVideoOverride()
                            setOpenMenu(null)
                          }}
                          disabled={overrideBusy}
                        >
                          <span className="font-medium">Clear music video override</span>
                        </PlayerMenuItem>
                      ) : null}
                    </div>
                  </PlayerMenu>
                ) : null}
              </div>
            ) : null}
            {!mini &&
            !compactControlLayout &&
            watchExternalLinks &&
            (watchExternalLinks.bandcampUrl || watchExternalLinks.patreonUrl) ? (
              <div className="relative flex flex-col items-end">
                <CornerActionButton
                  large
                  title="Bandcamp & Patreon (from video description)"
                  ariaLabel="Creator links from description and scraper"
                  onClick={() => toggleMenu('watchLinks')}
                  active={openMenu === 'watchLinks'}
                >
                  <CreatorLinksIcon className="h-[22px] w-[22px] sm:h-6 sm:w-6" />
                </CornerActionButton>
                {openMenu === 'watchLinks' ? (
                  <PlayerMenu placement="below" className="w-[14rem]">
                    <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">
                      Creator links
                    </div>
                    <div className="flex flex-col gap-1">
                      {watchExternalLinks.bandcampUrl ? (
                        <a
                          href={watchExternalLinks.bandcampUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex w-full items-start justify-between rounded-[12px] border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                          onClick={() => setOpenMenu(null)}
                        >
                          <span className="flex flex-col items-start gap-0.5">
                            <span className="font-medium">Merch</span>
                            <span className="text-[10px] text-white/48">Bandcamp artist or release page</span>
                          </span>
                        </a>
                      ) : null}
                      {watchExternalLinks.patreonUrl ? (
                        <a
                          href={watchExternalLinks.patreonUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex w-full items-start justify-between rounded-[12px] border border-transparent px-3 py-2.5 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                          onClick={() => setOpenMenu(null)}
                        >
                          <span className="flex flex-col items-start gap-0.5">
                            <span className="text-[13px] font-semibold text-white">Patreon</span>
                            <span className="text-[11px] text-white/55">Support link from video description</span>
                          </span>
                        </a>
                      ) : null}
                    </div>
                  </PlayerMenu>
                ) : null}
              </div>
            ) : null}
            {mini && onClose ? (
              <CornerActionButton
                title="Close mini player"
                ariaLabel="Close mini player"
                onClick={onClose}
                danger
              >
                <span className="text-[18px] leading-none transition-transform duration-200 group-hover:scale-110">
                  &times;
                </span>
              </CornerActionButton>
            ) : null}
          </div>
        </div>
      )}

      {/* Two stacked videos: inactive slot pre-buffers the next track for seamless playlist advances. */}
      <div
        className={`relative bg-black ${
          hideVideoForMusic
            ? 'hidden'
            : isFullscreen
              ? 'h-full w-full max-h-full max-w-full'
              : embeddedWatchOverlay && !mini
                ? 'aspect-video w-full max-h-[min(52vh,720px)] shrink-0'
                : 'aspect-video w-full'
        }`}
      >
        <video
          ref={slot0Ref}
          className={`absolute inset-0 block h-full w-full bg-black object-contain object-center ${
            activeSlot === 0 ? 'z-[2] opacity-100' : 'z-[1] opacity-0'
          }`}
          style={{ pointerEvents: 'none' }}
          onTimeUpdate={onTimeUpdate}
          onEnded={onEnded}
          onError={onVideoError}
          onLoadedData={onLoadedData}
          onLoadedMetadata={onLoadedMetadata}
          onProgress={onProgress}
          onCanPlay={onCanPlay}
          onPlay={() => setPaused(false)}
          onPause={() => setPaused(true)}
          playsInline
          autoPlay
        />
        <video
          ref={slot1Ref}
          className={`absolute inset-0 block h-full w-full bg-black object-contain object-center ${
            activeSlot === 1 ? 'z-[2] opacity-100' : 'z-[1] opacity-0'
          }`}
          style={{ pointerEvents: 'none' }}
          onTimeUpdate={onTimeUpdate}
          onEnded={onEnded}
          onError={onVideoError}
          onLoadedData={onLoadedData}
          onLoadedMetadata={onLoadedMetadata}
          onProgress={onProgress}
          onCanPlay={onCanPlay}
          onPlay={() => setPaused(false)}
          onPause={() => setPaused(true)}
          playsInline
          autoPlay
        />
        {showVideoStageControls ? (
          <>
            {mini ? (
              <button
                type="button"
                data-mini-video-tap=""
                aria-label={paused ? 'Play' : 'Pause'}
                title={paused ? 'Play' : 'Pause'}
                className={`absolute inset-0 z-[3] touch-manipulation border-0 bg-transparent p-0 ${
                  controlsVisible ? 'pointer-events-none' : 'pointer-events-auto'
                }`}
                onClick={() => {
                  togglePlay()
                  if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
              />
            ) : null}
            <div
              data-video-stage
              className={`absolute inset-0 z-[4] grid grid-cols-5 ${
                controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
              } transition-opacity duration-200`}
            >
              <button
                type="button"
                className="flex h-full min-h-0 w-full touch-manipulation items-stretch justify-center border-0 bg-transparent p-0 hover:bg-white/[0.06] active:bg-white/10"
                aria-label="Seek backward; multiple taps seek more"
                onClick={(e) => handleVideoSideSeekClick('left', e)}
              />
              <div className="flex min-h-0 items-center justify-center px-0.5">
                {queuedCurrent ? (
                  <button
                    type="button"
                    className="touch-manipulation flex h-[clamp(2rem,11vmin,2.75rem)] w-[clamp(2rem,11vmin,2.75rem)] shrink-0 items-center justify-center rounded-full border border-white/22 bg-black/45 p-0 text-[clamp(13px,3.2vmin,16px)] leading-none text-white/88 shadow-[0_8px_28px_rgba(0,0,0,0.45)] backdrop-blur-sm transition-colors hover:border-white/35 hover:bg-black/55 disabled:opacity-35"
                    onClick={(e) => {
                      e.stopPropagation()
                      bumpControlsVisibility(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
                      handlePrevTrack()
                    }}
                    title={hasPrevTrack ? 'Previous track' : 'Restart track'}
                    disabled={!canUsePrevTrack}
                  >
                    ⏮
                  </button>
                ) : (
                  <span className="min-w-[clamp(1.75rem,9vmin,2.5rem)]" aria-hidden />
                )}
              </div>
              <div className="flex min-h-0 items-center justify-center px-0.5">
                <button
                  type="button"
                  className="touch-manipulation flex h-[clamp(2.35rem,14vmin,3.5rem)] w-[clamp(2.35rem,14vmin,3.5rem)] shrink-0 items-center justify-center rounded-full border border-white/25 bg-black/50 text-[clamp(1.05rem,5.5vmin,1.35rem)] leading-none text-white shadow-[0_10px_32px_rgba(0,0,0,0.5)] backdrop-blur-sm transition-colors hover:border-accent/45 hover:text-accent"
                  onClick={(e) => {
                    e.stopPropagation()
                    bumpControlsVisibility(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
                    togglePlay()
                  }}
                  title={paused ? 'Play' : 'Pause'}
                >
                  {paused ? '▶' : '⏸'}
                </button>
              </div>
              <div className="flex min-h-0 items-center justify-center px-0.5">
                {queuedCurrent ? (
                  <button
                    type="button"
                    className="touch-manipulation flex h-[clamp(2rem,11vmin,2.75rem)] w-[clamp(2rem,11vmin,2.75rem)] shrink-0 items-center justify-center rounded-full border border-white/22 bg-black/45 p-0 text-[clamp(13px,3.2vmin,16px)] leading-none text-white/88 shadow-[0_8px_28px_rgba(0,0,0,0.45)] backdrop-blur-sm transition-colors hover:border-white/35 hover:bg-black/55 disabled:opacity-35"
                    onClick={(e) => {
                      e.stopPropagation()
                      bumpControlsVisibility(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
                      handleNextTrack()
                    }}
                    title="Next track"
                    disabled={!hasNextTrack}
                  >
                    ⏭
                  </button>
                ) : (
                  <span className="min-w-[clamp(1.75rem,9vmin,2.5rem)]" aria-hidden />
                )}
              </div>
              <button
                type="button"
                className="flex h-full min-h-0 w-full touch-manipulation items-stretch justify-center border-0 bg-transparent p-0 hover:bg-white/[0.06] active:bg-white/10"
                aria-label="Seek forward; multiple taps seek more"
                onClick={(e) => handleVideoSideSeekClick('right', e)}
              />
            </div>
            {/* Full-size scrubber on the video for normal videos; music videos use the bottom stack only (see below).
                Mobile / touch-fullscreen: scrubber lives in the bottom chrome (`compactSeekStripInControlsRef`) so it does not stack under the button row. */}
            {(mini || !musicVideo) && !compactSeekStripInControlsRef && !desktopSeekInBottomChrome ? (
            <div
              data-controls=""
              className="pointer-events-none absolute bottom-0 left-0 right-0 z-[6] bg-gradient-to-t from-black/70 via-black/25 to-transparent px-2 pb-1 pt-8"
            >
              <div
                className="pointer-events-auto"
                onPointerDown={() => {
                  if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
              >
              <SeekBarWithPreview
                videoId={videoId}
                previewPosterUrl={displayCover || undefined}
                duration={duration || 0}
                displayTime={displayTime}
                isScrubbing={isScrubbing}
                progressPct={progressPct}
                beginScrubbing={beginScrubbing}
                endScrubbing={endScrubbing}
                onScrubPreviewPortalHoverChange={handleScrubPreviewPortalHoverChange}
                onSeekInput={(t) => {
                  setDisplayTime(t)
                  displayTimeRef.current = t
                  if (compactControlLayout) {
                    setShowControls(true)
                    clearHideTimer()
                  }
                }}
                onSeekCommit={doSeek}
                onTrackPointerDown={() => {
                  if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
              />
              </div>
            </div>
            ) : null}
          </>
        ) : null}
      </div>
      {/* Music “now playing” stage when video is hidden (full player). */}
      {hideVideoForMusic && !mini && !isFullscreen && showMusicShell ? (
        <div className="relative z-[2] flex w-full flex-col" style={{ minHeight: 'min(58vh, 38rem)' }}>
          {/* Art area */}
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-6 py-6">
            <div
              className="relative overflow-hidden rounded-[20px] shadow-[0_24px_72px_rgba(0,0,0,0.72)]"
              style={{ height: 'min(44vh, 24rem)', width: 'min(44vh, 24rem)' }}
            >
              {displayCover ? (
                <img src={displayCover} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center border border-white/12 bg-black/35 text-6xl text-white/30">♪</div>
              )}

              {/* Lyrics overlay */}
              {lyricsOpen ? (
                <div
                  data-controls=""
                  className="absolute inset-0 flex flex-col bg-black/82 backdrop-blur-sm"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2 text-center [-webkit-overflow-scrolling:touch]">
                    {lyricsLoading ? (
                      <p className="py-8 text-[12px] text-white/40">Loading lyrics…</p>
                    ) : lyricsError ? (
                      <p className="py-8 text-[12px] text-white/40">{lyricsError}</p>
                    ) : lyricsState?.lines?.length ? (
                      <div className="pb-4 pt-2">
                        {lyricsState.lines.map((line, index) => {
                          const trans = lyricsState.lines_translation?.[index]?.text
                          const showTrans = Boolean(lyricsShowTranslation && trans)
                          const mainText = showTrans ? trans : line.text
                          return (
                            <div
                              key={`${line.start}-${index}`}
                              ref={(node) => { lyricLineRefs.current[index] = node }}
                              className={`py-1.5 transition-all duration-300 ${
                                activeLyricIndex === index
                                  ? 'text-[17px] font-semibold leading-snug text-white'
                                  : 'text-[12px] leading-relaxed text-white/32'
                              }`}
                            >
                              <span className="block">{mainText}</span>
                              {showTrans && trans && line.text !== trans ? (
                                <span className="mt-1 block text-[10px] leading-relaxed text-white/28">{line.text}</span>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>
                    ) : lyricsState?.plain_lyrics ? (
                      <p className="pt-4 whitespace-pre-wrap text-[13px] leading-relaxed text-white/75">{lyricsState.plain_lyrics}</p>
                    ) : (
                      <p className="py-8 text-[12px] text-white/40">No lyrics found.</p>
                    )}
                  </div>
                </div>
              ) : (
                /* Transport controls overlay */
                <div
                  data-controls=""
                  className={`absolute inset-0 flex items-center justify-center bg-black/28 transition-opacity duration-200 ${showControls || isScrubbing ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
                >
                  <div className="flex items-center gap-3 rounded-full border border-white/12 bg-[rgba(18,18,18,0.82)] px-4 py-2.5 shadow-[0_14px_34px_rgba(0,0,0,0.42)] backdrop-blur-md sm:gap-4">
                    {queuedCurrent ? (
                      <button
                        type="button"
                        onClick={toggleShuffle}
                        className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
                          shuffleMode
                            ? 'bg-[#1db954]/18 text-[#1ed760]'
                            : 'text-white/70 hover:bg-white/10 hover:text-white'
                        }`}
                        title={shuffleMode ? 'Shuffle on' : 'Shuffle off'}
                      >
                        <MusicDockShuffleIcon className="h-6 w-6" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={handlePrevTrack}
                      disabled={!canUsePrevTrack}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30"
                      title={hasPrevTrack ? 'Previous' : 'Restart'}
                    >
                      <MusicDockSkipBackIcon className="h-6 w-6" />
                    </button>
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-[#1db954]/40 bg-[#1db954] text-black shadow-[0_10px_24px_rgba(29,185,84,0.35)] transition-transform hover:scale-105 hover:bg-[#22d163] active:scale-95"
                      title={paused ? 'Play' : 'Pause'}
                      aria-label={paused ? 'Play' : 'Pause'}
                    >
                      {paused ? (
                        <svg viewBox="0 0 24 24" fill="currentColor" className="ml-0.5 h-[18px] w-[18px]" aria-hidden><path d="M8 5v14l11-7z" /></svg>
                      ) : (
                        <svg viewBox="0 0 24 24" fill="currentColor" className="h-[18px] w-[18px]" aria-hidden><path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" /></svg>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleNextTrack}
                      disabled={!hasNextTrack}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30"
                      title="Next"
                    >
                      <MusicDockSkipForwardIcon className="h-6 w-6" />
                    </button>
                    {queuedCurrent ? (
                      <button
                        type="button"
                        onClick={() => cycleRepeat()}
                        className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
                          repeatMode === 'off'
                            ? 'text-white/50 hover:bg-white/10 hover:text-white'
                            : 'bg-[#1db954]/18 text-[#1ed760]'
                        }`}
                        title={repeatMode === 'off' ? 'Repeat off' : repeatMode === 'all' ? 'Repeat queue' : 'Repeat one'}
                      >
                        <MusicDockRepeatIcon mode={repeatMode} className="h-6 w-6" />
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom strip: seek + title/artist + action buttons */}
          <div
            data-controls=""
            className="pointer-events-auto shrink-0 px-5 pb-5 pt-0"
          >
            <div
              data-controls-interactive=""
              className="flex items-center gap-2.5"
              onPointerDown={() => {
                if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
              }}
            >
              <span className="shrink-0 text-[11px] tabular-nums text-white/48">{fmt(displayTime)}</span>
              <input
                type="range"
                className="seek-bar flex-1"
                min={0}
                max={duration || 1}
                step={1}
                value={displayTime}
                onPointerDown={beginScrubbing}
                onPointerUp={endScrubbing}
                onPointerCancel={endScrubbing}
                onBlur={endScrubbing}
                onInput={(e) => {
                  const t = parseFloat((e.target as HTMLInputElement).value)
                  setDisplayTime(t)
                  displayTimeRef.current = t
                }}
                onChange={(e) => doSeek(parseFloat((e.target as HTMLInputElement).value))}
                style={{ '--progress': `${progressPct}%` } as React.CSSProperties}
              />
              <span className="shrink-0 text-[11px] tabular-nums text-white/48">{fmt(duration)}</span>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold leading-tight text-white sm:text-[17px]">
                  {shellTrackTitle || 'Now playing'}
                </p>
                <p className="mt-0.5 truncate text-[12px] leading-tight text-white/52 sm:text-[13px]">
                  {[shellArtistLabel, shellAlbumLabel].filter(Boolean).join(' · ') ||
                    (!preferClientNowPlaying ? videoInfoState?.uploader : '') ||
                    ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
              </div>
            </div>
          </div>
        </div>
      ) : hideVideoForMusic && !mini && !isFullscreen ? (
        <div
          className={`pointer-events-none relative aspect-video w-full bg-black ${
            embeddedWatchOverlay ? 'max-h-[min(52vh,720px)] shrink-0' : ''
          }`}
          aria-hidden
        />
      ) : null}

      {/* Play/pause pulse: animated icon on single tap */}
      {playPulse && (
        <div className="absolute inset-0 flex items-center justify-center z-[8] pointer-events-none">
          <div
            className="bg-black/60 rounded-full w-20 h-20 flex items-center justify-center shadow-xl"
            style={{ animation: 'player-pulse 0.7s ease-out forwards' }}
          >
            <span className="text-white text-4xl leading-none select-none">{playPulseIcon}</span>
          </div>
        </div>
      )}

      {/* Seek ripple: side highlight on double-tap */}
      {seekRipple && (
        <div
          className={`absolute top-0 bottom-0 ${seekRipple.side === 'left' ? 'left-0 rounded-r-[50%]' : 'right-0 rounded-l-[50%]'} w-2/5 flex flex-col items-center justify-center gap-1 z-[8] pointer-events-none bg-white/15`}
          style={{ animation: 'player-ripple 0.8s ease-out forwards' }}
        >
          <span className="text-white text-3xl leading-none select-none">
            {seekRipple.side === 'left' ? '«' : '»'}
          </span>
          <span className="text-white text-sm font-bold tabular-nums select-none">
            {seekRipple.side === 'left' ? `−${seekRipple.seconds}s` : `+${seekRipple.seconds}s`}
          </span>
        </div>
      )}


      {/* Bottom stack: watch-page action port host, then control / seek bar */}
      <div
        className={
          miniMusicBar || (mini && bottomBar)
            ? 'flex w-full flex-col'
            : 'pointer-events-none absolute bottom-0 left-0 right-0 z-10 flex w-full flex-col'
        }
      >
        <div
          ref={bindWatchPageActionsHost}
          className={`pointer-events-none flex w-full min-w-0 flex-nowrap items-center justify-between gap-2 px-2 pb-1 pt-0.5 sm:px-2.5 sm:pb-1.5 sm:pt-1 transition-opacity duration-200 sm:gap-2.5 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 [&_.pointer-events-auto]:pointer-events-none'
          }`}
        />
        {/* Music videos (non-compact): scrubber in the bottom chrome (not overlaid on the picture). Compact uses strip inside controlsRef. */}
        {musicVideo && !mini && showVideoStageControls && !compactSeekStripInControlsRef ? (
          <div
            data-controls-interactive=""
            className="pointer-events-auto border-t border-white/10 bg-[rgba(5,10,20,0.94)] px-2 pb-0 pt-0.5 sm:px-2.5 sm:pt-1"
            onPointerDown={() => {
              if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
            }}
          >
            <SeekBarWithPreview
              variant="transportChrome"
              videoId={videoId}
              previewPosterUrl={displayCover || undefined}
              duration={duration || 0}
              displayTime={displayTime}
              isScrubbing={isScrubbing}
              progressPct={progressPct}
              beginScrubbing={beginScrubbing}
              endScrubbing={endScrubbing}
              onScrubPreviewPortalHoverChange={handleScrubPreviewPortalHoverChange}
              onSeekInput={(t) => {
                setDisplayTime(t)
                displayTimeRef.current = t
                if (compactControlLayout) {
                  setShowControls(true)
                  clearHideTimer()
                }
              }}
              onSeekCommit={doSeek}
              onTrackPointerDown={() => {
                if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
              }}
            />
          </div>
        ) : null}
        {/* Controls bar */}
        <div
          data-controls=""
          ref={controlsRef}
          className={`w-full transition-opacity duration-300 ${
            showMusicShell && hideVideoForMusic && !mini && !isFullscreen ? 'hidden' :
            (miniMusicBar || (mini && bottomBar))
              ? 'relative border-t border-white/[0.07] bg-black px-1.5 pb-0.5 pt-1 sm:px-2 sm:pt-1.5'
              : compactSeekStripInControlsRef
                ? 'border-t border-white/10 bg-black/55 backdrop-blur-sm px-2 pb-0 pt-0 sm:px-2.5 sm:pb-0 sm:pt-0'
                : miniVideoUnobtrusiveBottomChrome
                  ? 'border-t-0 bg-transparent p-0 shadow-none backdrop-blur-none'
                  : `${musicVideo && !mini && showVideoStageControls ? 'border-t-0' : 'border-t border-white/10'} bg-black/55 backdrop-blur-sm px-2 pt-1.5 sm:px-2.5 sm:pt-2`
          } ${controlsVisible ? 'pointer-events-none opacity-100' : 'pointer-events-none opacity-0'}`}
          style={{
            paddingBottom: isFullscreen
              ? fullscreenSafeBottom
              : compactSeekStripInControlsRef
                ? `max(0.25rem, env(safe-area-inset-bottom, 0px))`
                : miniVideoUnobtrusiveBottomChrome
                  ? '0px'
                  : '0.5rem',
          }}
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest('[data-controls-interactive]')) return
            if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
          }}
        >
        {miniMusicBar ? (
          <div data-controls-interactive="" className="pointer-events-auto flex min-w-0 flex-col gap-0.5">
            {/* Mobile Spotify-like row: thumbnail + title/artist (tap to expand) + play + next */}
            <div className="flex w-full min-w-0 items-center gap-1.5 sm:hidden">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2.5 border-0 bg-transparent p-0 text-left"
                onClick={() => { onMaximize ? onMaximize() : setMusicNowPlayingOpen(true) }}
                aria-label="Open full player"
              >
                {displayCover ? (
                  <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md border border-white/10 bg-black/40">
                    <img src={displayCover} alt="" className="h-full w-full object-cover" />
                  </div>
                ) : (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/10 bg-black/20 text-xl text-white/30">♪</div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold leading-tight text-white">
                    {shellTrackTitle || 'Now playing'}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] leading-tight text-white/50">
                    {shellArtistLabel}
                  </p>
                </div>
              </button>
              <button
                type="button"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white p-0 text-black shadow-none transition-all hover:scale-[1.03] active:scale-[0.97]"
                onClick={togglePlay}
                title={paused ? 'Play' : 'Pause'}
                aria-label={paused ? 'Play' : 'Pause'}
              >
                {paused ? (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="ml-0.5 h-[18px] w-[18px]" aria-hidden>
                    <path d="M8 5v14l11-7z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-[18px] w-[18px]" aria-hidden>
                    <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-white/70 transition-colors hover:text-white disabled:opacity-30"
                onClick={handleNextTrack}
                title="Next track"
                aria-label="Next track"
                disabled={!hasNextTrack}
              >
                <MusicDockSkipForwardIcon />
              </button>
            </div>
            {/* Thin progress bar for mobile */}
            <div className="relative mx-0.5 h-[3px] w-full overflow-hidden rounded-full bg-white/15 sm:hidden">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-white/65 transition-none"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="hidden sm:grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center sm:gap-x-3">
              <div className="flex w-fit min-w-0 max-w-full items-center gap-2 justify-self-start">
                {displayCover ? (
                  onMaximize ? (
                    <button
                      type="button"
                      className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black/40 transition-colors hover:border-white/22"
                      onClick={() => setMusicNowPlayingOpen(true)}
                      title="Now playing"
                      aria-label="Now playing details"
                    >
                      <img src={displayCover} alt="" className="h-full w-full object-cover" />
                    </button>
                  ) : (
                    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black/40">
                      <img src={displayCover} alt="" className="h-full w-full object-cover" />
                    </div>
                  )
                ) : null}
                <div className="flex w-[7.5rem] shrink-0 flex-col justify-center sm:w-[8.75rem]">
                  <MusicDockScrollText
                    text={shellTrackTitle || 'Now playing'}
                    className="text-[12px] font-semibold leading-tight text-white"
                  />
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                    <div className="min-w-0 flex-1 text-[11px] leading-tight text-white/45">
                      {(() => {
                        const artistName = shellArtistLabel.trim() || ''
                        return artistName ? (
                          <MusicDockScrollText
                            text={artistName}
                            className="text-[11px] leading-tight text-white/45"
                            onClick={(e) => {
                              e.stopPropagation()
                              navigate(musicArtistPath(artistName))
                            }}
                          />
                        ) : (
                          <MusicDockScrollText
                            text={videoInfoState?.uploader || 'Unknown artist'}
                            className="text-[11px] leading-tight text-white/45"
                          />
                        )
                      })()}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-center gap-1 justify-self-center sm:gap-2">
                <button
                  type="button"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-white/50 transition-colors hover:text-white"
                  title="Add to tag"
                  aria-label="Add to tag"
                  onClick={() => setTagAssignOpen(true)}
                >
                  <PlusCircleIcon className="h-[26px] w-[26px]" />
                </button>
                <button
                  type="button"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-white/75 transition-colors hover:text-white disabled:opacity-35"
                  onClick={handlePrevTrack}
                  title={hasPrevTrack && displayTime <= 1 ? 'Previous track' : 'Restart track'}
                  aria-label={hasPrevTrack && displayTime <= 1 ? 'Previous track' : 'Restart track'}
                  disabled={!canUsePrevTrack}
                >
                  <svg viewBox="0 0 24 24" className="h-[26px] w-[26px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="15,18 9,12 15,6" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-none transition-all duration-150 hover:scale-[1.03] hover:bg-accent-hover active:scale-[0.98]"
                  onClick={togglePlay}
                  title={paused ? 'Play' : 'Pause'}
                  aria-label={paused ? 'Play' : 'Pause'}
                >
                  {paused ? (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="ml-0.5 h-[26px] w-[26px]" aria-hidden>
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-6 w-6" aria-hidden>
                      <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-white/75 transition-colors hover:text-white disabled:opacity-35"
                  onClick={handleNextTrack}
                  title="Next track"
                  aria-label="Next track"
                  disabled={!hasNextTrack}
                >
                  <MusicDockSkipForwardIcon />
                </button>
                <button
                  type="button"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 transition-colors disabled:opacity-35 ${
                    repeatMode === 'off' ? 'text-white/45 hover:text-white' : 'text-[#1ed760] hover:text-[#1ed760]'
                  }`}
                  title={
                    repeatMode === 'off' ? 'Repeat off' : repeatMode === 'all' ? 'Repeat queue' : 'Repeat one'
                  }
                  aria-label="Repeat mode"
                  onClick={() => cycleRepeat()}
                >
                  <MusicDockRepeatIcon mode={repeatMode} />
                </button>
              </div>

              <div className="flex w-fit min-w-0 shrink-0 items-center justify-end gap-0.5 justify-self-end sm:gap-1.5">
                {onOpenQueue ? (
                  <button
                    type="button"
                    className="flex h-10 w-10 shrink-0 items-center justify-center border-0 bg-transparent p-0 text-white/50 transition-colors hover:text-white"
                    title="Queue"
                    aria-label="Open queue"
                    onClick={onOpenQueue}
                  >
                    <QueueListIcon className="h-[26px] w-[26px]" />
                  </button>
                ) : null}
                <div className="flex items-center gap-1" dir="ltr">
                  <button
                    type="button"
                    className="flex h-10 w-10 shrink-0 items-center justify-center border-0 bg-transparent p-0 text-white/55 transition-colors hover:text-white"
                    title={soundLabel}
                    aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                    onClick={toggleMute}
                  >
                    <SpeakerIcon muted={muted} volume={volume} className="h-[26px] w-[26px]" />
                  </button>
                  <input
                    type="range"
                    className="vol-slider vol-slider-dock hidden h-px w-14 min-w-0 max-w-[4.5rem] sm:block sm:flex-1"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    style={{ '--volume-progress': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
                    onInput={(e) => {
                      const v = parseFloat((e.target as HTMLInputElement).value)
                      setVolume(v)
                      const vel = activeVideoEl()
                      if (vel) vel.volume = v
                      if (v > 0 && mutedRef.current) {
                        const vel2 = activeVideoEl()
                        if (vel2) vel2.muted = false
                        setMuted(false)
                      }
                    }}
                    aria-label="Volume"
                  />
                </div>
                {onMaximize ? (
                  <button
                    type="button"
                    className="flex h-10 w-10 shrink-0 items-center justify-center border-0 bg-transparent p-0 text-white/50 transition-colors hover:text-white"
                    title="Expand player"
                    aria-label="Expand player"
                    onClick={onMaximize}
                  >
                    <ExpandChevronIcon className="h-[22px] w-[22px]" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center border-0 bg-transparent p-0 transition-colors hover:text-white ${
                    openMenu === 'musicDock' ? 'text-white' : 'text-white/50'
                  }`}
                  onClick={() => toggleMenu('musicDock')}
                  aria-label="More options"
                  aria-expanded={openMenu === 'musicDock'}
                  aria-haspopup="menu"
                >
                  <DotsVerticalIcon className="h-[26px] w-[26px]" />
                </button>
              </div>
            </div>

            <div className="hidden sm:flex w-full min-w-0 items-center gap-3">
              <span className="inline-block w-[3.5rem] shrink-0 text-right tabular-nums text-[10px] leading-none text-white/45">
                {fmt(displayTime)}
              </span>
              <div className="min-w-0 flex-1 py-0.5">
                <SeekBarWithPreview
                  videoId={videoId}
                  previewPosterUrl={displayCover || undefined}
                  duration={duration || 0}
                  displayTime={displayTime}
                  isScrubbing={isScrubbing}
                  progressPct={progressPct}
                  beginScrubbing={beginScrubbing}
                  endScrubbing={endScrubbing}
                  variant="musicDock"
                  onScrubPreviewPortalHoverChange={handleScrubPreviewPortalHoverChange}
                  onSeekInput={(t) => {
                    setDisplayTime(t)
                    displayTimeRef.current = t
                  }}
                  onSeekCommit={doSeek}
                  onTrackPointerDown={() => {
                    if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                  }}
                />
              </div>
              <span className="inline-block w-[3rem] shrink-0 text-left tabular-nums text-[10px] leading-none text-white/45 sm:w-[3.5rem]">
                {fmt(duration)}
              </span>
            </div>
          </div>
        ) : (
          <>
        {!mini && playerMarkers.length > 1 ? (
          <div data-controls-interactive="" className="pointer-events-auto px-0.5 pb-2">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-white/55">
              <span className="truncate font-semibold uppercase tracking-[0.16em]">
                {markerScope === 'queue' ? 'Album Stream' : 'Track Markers'}
              </span>
              <span className="shrink-0 tabular-nums">
                {fmt(markerClockTime)} / {fmt(markerTotalDuration)}
              </span>
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {playerMarkers.map((marker, index) => {
                const active = index === activeMarkerIndex
                const passed = index < activeMarkerIndex

                return (
                  <button
                    key={`${marker.start}-${marker.index}-${marker.title}`}
                    type="button"
                    className={`flex min-w-[8.5rem] max-w-[13rem] shrink-0 items-center gap-2 rounded-[14px] border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'border-accent/45 bg-accent/14 text-white'
                        : passed
                          ? 'border-white/10 bg-white/8 text-white/72'
                          : 'border-white/10 bg-black/32 text-white/62 hover:border-white/18 hover:text-white'
                    }`}
                    onClick={() => handleMarkerJump(marker)}
                    title={`Jump to ${marker.title}`}
                  >
                    <span className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] ${
                      active ? 'border-accent/35 text-accent' : 'border-white/10 text-white/45'
                    }`}>
                      {marker.index}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] font-medium">{marker.title}</span>
                      <span className="block text-[10px] text-white/42">{fmt(marker.start)}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {/* Seek bar — mini player only (times sandwich the scrubber). Full-size shell uses the scrubber on the video stage, not this strip. */}
        {!showVideoStageControls && mini && !miniMusicBar ? (
          <div data-controls-interactive="" className="pointer-events-auto px-0.5 pb-1 pt-0.5">
            <div className="flex w-full min-w-0 items-center gap-2 sm:gap-3">
              <span className="inline-block w-[3rem] shrink-0 text-right tabular-nums text-[10px] leading-none text-white/50 sm:w-[3.5rem]">
                {fmt(displayTime)}
              </span>
              <div className="min-w-0 flex-1">
                <SeekBarWithPreview
                  videoId={videoId}
                  previewPosterUrl={displayCover || undefined}
                  duration={duration || 0}
                  displayTime={displayTime}
                  isScrubbing={isScrubbing}
                  progressPct={progressPct}
                  beginScrubbing={beginScrubbing}
                  endScrubbing={endScrubbing}
                  onScrubPreviewPortalHoverChange={handleScrubPreviewPortalHoverChange}
                  onSeekInput={(t) => {
                    setDisplayTime(t)
                    displayTimeRef.current = t
                    if (compactControlLayout) {
                      setShowControls(true)
                      clearHideTimer()
                    }
                  }}
                  onSeekCommit={doSeek}
                  onTrackPointerDown={() => {
                    if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                  }}
                />
              </div>
              <span className="inline-block w-[3rem] shrink-0 text-left tabular-nums text-[10px] leading-none text-white/50 sm:w-[3.5rem]">
                {fmt(duration)}
              </span>
            </div>
          </div>
        ) : null}

        {mini && !miniMusicBar ? (
          showVideoStageControls ? (
            !compactControlLayout ? (
              <div data-controls-interactive="" className="relative min-h-[2.25rem] px-0.5 pb-1">
                <div className="pointer-events-auto absolute right-0 top-0 z-[1] flex items-center pr-0.5">
                  {renderInlineVolumeCluster()}
                </div>
              </div>
            ) : null
          ) : (
            <div data-controls-interactive="" className="relative px-0.5 pb-1">
              <div className="flex items-center justify-center gap-1.5">
                {queuedCurrent ? (
                  <button
                    className="shrink-0 bg-transparent border-none px-1 py-1 text-[15px] leading-none text-white/80 hover:text-white disabled:opacity-35 sm:text-base"
                    onClick={handlePrevTrack}
                    title={hasPrevTrack ? 'Previous track' : 'Restart track'}
                    disabled={!canUsePrevTrack}
                  >
                    ⏮
                  </button>
                ) : null}

                <button
                  className="shrink-0 bg-transparent border-none px-1.5 py-1 text-[17px] leading-none text-white hover:text-accent sm:text-lg"
                  onClick={togglePlay}
                  title={paused ? 'Play' : 'Pause'}
                >
                  {paused ? '▶' : '⏸'}
                </button>

                {compactControlLayout ? renderInlineVolumeCluster() : null}

                {queuedCurrent ? (
                  <button
                    className="shrink-0 bg-transparent border-none px-1 py-1 text-[15px] leading-none text-white/80 hover:text-white disabled:opacity-35 sm:text-base"
                    onClick={handleNextTrack}
                    title="Next track"
                    disabled={!hasNextTrack}
                  >
                    ⏭
                  </button>
                ) : null}
              </div>
              {!compactControlLayout ? (
                <div className="pointer-events-auto absolute inset-y-0 right-0 z-[1] flex items-center pr-0.5">
                  {renderInlineVolumeCluster()}
                </div>
              ) : null}
            </div>
          )
        ) : (
        <div
          className={`relative w-full min-w-0 ${compactSeekStripInControlsRef ? 'flex flex-col gap-0.5' : ''}`}
        >
          {desktopSeekInBottomChrome ? (
            <div
              data-controls=""
              data-controls-interactive=""
              className="pointer-events-auto w-full shrink-0 px-0 pb-0 pt-0.5 sm:px-0"
              onPointerDown={() => bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)}
            >
              <SeekBarWithPreview
                variant="transportChrome"
                videoId={videoId}
                previewPosterUrl={displayCover || undefined}
                duration={duration || 0}
                displayTime={displayTime}
                isScrubbing={isScrubbing}
                progressPct={progressPct}
                beginScrubbing={beginScrubbing}
                endScrubbing={endScrubbing}
                onScrubPreviewPortalHoverChange={handleScrubPreviewPortalHoverChange}
                onSeekInput={(t) => {
                  setDisplayTime(t)
                  displayTimeRef.current = t
                }}
                onSeekCommit={doSeek}
                onTrackPointerDown={() => bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)}
              />
            </div>
          ) : null}
          {compactSeekStripInControlsRef ? (
            <div
              data-controls=""
              data-controls-interactive=""
              className="pointer-events-auto w-full shrink-0 px-0 pb-0 pt-0 sm:px-0 sm:pt-0"
              onPointerDown={() => {
                if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
              }}
            >
              <SeekBarWithPreview
                videoId={videoId}
                previewPosterUrl={displayCover || undefined}
                duration={duration || 0}
                displayTime={displayTime}
                isScrubbing={isScrubbing}
                progressPct={progressPct}
                beginScrubbing={beginScrubbing}
                endScrubbing={endScrubbing}
                onScrubPreviewPortalHoverChange={handleScrubPreviewPortalHoverChange}
                onSeekInput={(t) => {
                  setDisplayTime(t)
                  displayTimeRef.current = t
                  if (compactControlLayout) {
                    setShowControls(true)
                    clearHideTimer()
                  }
                }}
                onSeekCommit={doSeek}
                onTrackPointerDown={() => {
                  if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
              />
            </div>
          ) : null}
        <div className="flex w-full items-center pointer-events-none">
        <div
          data-controls-interactive=""
          className="flex min-w-0 flex-1 flex-nowrap items-center gap-0 overflow-x-auto overflow-y-visible overscroll-x-contain pointer-events-auto [scrollbar-width:thin]"
        >
          {!showVideoStageControls ? (
            <>
              {queuedCurrent ? (
                <button
                  className="shrink-0 bg-transparent border-none px-1 py-1 text-[15px] leading-none text-white/80 hover:text-white disabled:opacity-35 sm:text-base"
                  onClick={handlePrevTrack}
                  title={hasPrevTrack ? 'Previous track' : 'Restart track'}
                  disabled={!canUsePrevTrack}
                >
                  ⏮
                </button>
              ) : null}

              <button
                className="shrink-0 bg-transparent border-none px-1.5 py-1 text-[17px] leading-none text-white hover:text-accent sm:text-lg"
                onClick={togglePlay}
                title={paused ? 'Play' : 'Pause'}
              >
                {paused ? '▶' : '⏸'}
              </button>

              {compactControlLayout && !mini ? renderInlineVolumeCluster() : null}

              {queuedCurrent ? (
                <button
                  className="shrink-0 bg-transparent border-none px-1 py-1 text-[15px] leading-none text-white/80 hover:text-white disabled:opacity-35 sm:text-base"
                  onClick={handleNextTrack}
                  title="Next track"
                  disabled={!hasNextTrack}
                >
                  ⏭
                </button>
              ) : null}

              <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-[#ccc] sm:text-xs">
                {fmt(displayTime)} / {fmt(duration)}
              </span>
            </>
          ) : null}

          {compactControlLayout && !mini && showVideoStageControls ? (
            <div className="flex shrink-0 items-center gap-0">
              <button
                className="shrink-0 bg-transparent border-none px-2 py-1 text-[17px] leading-none text-white hover:text-accent sm:text-lg"
                onClick={togglePlay}
                title={paused ? 'Play' : 'Pause'}
              >
                {paused ? '▶' : '⏸'}
              </button>
              {renderInlineVolumeCluster()}
              <span className="shrink-0 whitespace-nowrap pl-1 text-[11px] tabular-nums text-white/75 sm:text-xs">
                {fmt(displayTime)} / {fmt(duration)}
              </span>
            </div>
          ) : null}

          {!compactControlLayout ? (
            <div className="flex shrink-0 items-center gap-0">
              <button
                className="shrink-0 bg-transparent border-none px-2 py-1 text-[17px] leading-none text-white hover:text-accent sm:text-lg"
                onClick={togglePlay}
                title={paused ? 'Play' : 'Pause'}
              >
                {paused ? '▶' : '⏸'}
              </button>
              {renderInlineVolumeCluster()}
              {showVideoStageControls ? (
                <span className="shrink-0 whitespace-nowrap pl-1 text-[11px] tabular-nums text-white/75 sm:text-xs">
                  {fmt(displayTime)} / {fmt(duration)}
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="min-w-0 flex-1 pointer-events-none" aria-hidden />

          {compactControlLayout &&
          !mini &&
          (showVideoStageControls || (showMusicShell && hideVideoForMusic && !musicVideo)) ? (
            <div className="flex shrink-0 items-center gap-0">
              {subtitles.length > 0 ? (
                <PlayerControlButton
                  title={activeSubLabel ? `Captions: ${activeSubLabel}` : 'Captions'}
                  ariaLabel="Captions"
                  ariaHaspopup="dialog"
                  ariaExpanded={openMenu === 'captions'}
                  onClick={() => {
                    toggleMenu('captions')
                    bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                  }}
                  active={openMenu === 'captions' || !!activeSubLabel}
                  tone={activeSubLabel ? 'accent' : 'default'}
                  variant="bare"
                  className="min-w-8 px-1"
                >
                  <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">CC</span>
                </PlayerControlButton>
              ) : null}
              <PlayerControlButton
                title="Settings"
                ariaLabel="Settings"
                onClick={() => {
                  toggleMenu('more')
                  bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
                active={openMenu === 'more'}
                variant="bare"
                className="min-w-8 px-1"
              >
                <SettingsIcon />
              </PlayerControlButton>
              <PlayerControlButton
                title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                ariaLabel="Fullscreen"
                onClick={toggleFullscreen}
                active={isFullscreen}
                variant="bare"
                className="min-w-8 px-1"
              >
                <FullscreenIcon active={isFullscreen} />
              </PlayerControlButton>
            </div>
          ) : null}

          {!mini &&
          compactControlLayout &&
          !showVideoStageControls &&
          !(showMusicShell && hideVideoForMusic && !musicVideo) ? (
            <PlayerControlButton
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              ariaLabel="Fullscreen"
              onClick={toggleFullscreen}
              active={isFullscreen}
              variant="bare"
              className="min-w-8 px-1"
            >
              <FullscreenIcon active={isFullscreen} />
            </PlayerControlButton>
          ) : null}

        </div>{/* end overflow-x-auto */}

          {/* Desktop right group: outside overflow so dropdowns aren't clipped */}
          {!mini && !compactControlLayout && (
            <div className="flex shrink-0 items-center gap-0 pointer-events-auto">
              {dlStatus !== 'none' && (
                <div className="hidden shrink-0 sm:flex">
                  <DownloadStatusBadge status={dlStatus} progress={downloadPct} mode={dlMode} />
                </div>
              )}
              {showMusicShell && (
                <PlayerControlButton
                  title={lyricsOpen ? 'Hide lyrics' : 'Show lyrics'}
                  ariaLabel="Lyrics"
                  onClick={toggleLyricsPanel}
                  active={lyricsOpen}
                  tone={lyricsOpen ? 'accent' : 'default'}
                  variant="bare"
                  className="px-2.5"
                >
                  <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">LRC</span>
                </PlayerControlButton>
              )}
              {showMusicShell && onOpenQueue ? (
                <PlayerControlButton
                  title="Show queue"
                  ariaLabel="Show queue"
                  onClick={onOpenQueue}
                  variant="bare"
                  className="hidden px-2 sm:inline-flex"
                >
                  <QueueListIcon className="h-4 w-4" />
                </PlayerControlButton>
              ) : null}
              {showMusicShell ? (
                <PlayerControlButton
                  title="Add to meta-tag"
                  ariaLabel="Add to meta-tag"
                  onClick={() => setTagAssignOpen(true)}
                  variant="bare"
                  className="hidden px-2 sm:inline-flex"
                >
                  <TagIcon className="h-4 w-4" />
                </PlayerControlButton>
              ) : null}
              {queuedCurrent && (
                <PlayerControlButton
                  title="Remove current track from queue"
                  ariaLabel="Remove current track"
                  onClick={handleRemoveCurrentTrack}
                  tone="warning"
                  variant="bare"
                  className="hidden px-2 sm:inline-flex"
                >
                  <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">Drop</span>
                </PlayerControlButton>
              )}
              {subtitles.length > 0 ? (
                <div className="relative shrink-0">
                  <PlayerControlButton
                    title={activeSubLabel ? `Captions: ${activeSubLabel}` : 'Captions'}
                    ariaLabel="Captions"
                    ariaHaspopup="menu"
                    ariaExpanded={openMenu === 'captions'}
                    onClick={() => toggleMenu('captions')}
                    active={openMenu === 'captions' || !!activeSubLabel}
                    tone={activeSubLabel ? 'accent' : 'default'}
                    variant="bare"
                    className="min-w-8 px-1"
                  >
                    <span className="text-[10px] font-semibold uppercase tracking-[0.16em]">CC</span>
                  </PlayerControlButton>
                  {openMenu === 'captions' ? (
                    <PlayerMenu className="w-[13rem]">
                      <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Captions</div>
                      <div className="flex flex-col gap-1">
                        <PlayerMenuItem
                          onClick={() => { handleCaptionLanguageSelect(null); setOpenMenu(null) }}
                          active={activeSubLabel == null}
                        >
                          <span className="font-medium">Off</span>
                        </PlayerMenuItem>
                        {subtitles.map((s) => (
                          <PlayerMenuItem
                            key={s.label}
                            onClick={() => { handleCaptionLanguageSelect(s.label); setOpenMenu(null) }}
                            active={activeSubLabel === s.label}
                            tone="accent"
                          >
                            <span className="truncate font-medium">{s.label}</span>
                          </PlayerMenuItem>
                        ))}
                      </div>
                    </PlayerMenu>
                  ) : null}
                </div>
              ) : null}
              <div className="relative shrink-0">
                <PlayerControlButton
                  title="Settings"
                  ariaLabel="Settings"
                  ariaHaspopup="menu"
                  ariaExpanded={openMenu === 'more'}
                  onClick={() => toggleMenu('more')}
                  active={openMenu === 'more'}
                  variant="bare"
                  className="min-w-8 px-1"
                >
                  <SettingsIcon />
                </PlayerControlButton>
                {openMenu === 'more' ? (
                  <PlayerMenu className="w-[15rem]">
                    <div className="flex flex-col gap-3 p-1">
                      <div>
                        <div className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Source</div>
                        <div className="flex flex-col gap-1">
                          {hasBandcampSource && (
                            <PlayerMenuItem
                              onClick={() => { handleUseBandcamp(); setOpenMenu(null) }}
                              active={playMode === 'bandcamp'}
                              disabled={!fallbackSuggestion?.bandcamp_audio_url}
                              tone="accent"
                            >
                              <span className="flex flex-col items-start gap-0.5">
                                <span className="font-medium lowercase">bandcamp</span>
                                <span className="text-[10px] text-white/48">
                                  {fallbackSuggestion?.bandcamp_audio_url ? 'Direct Bandcamp track stream' : 'Bandcamp link available'}
                                </span>
                              </span>
                              {playMode === 'bandcamp' ? <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-accent">Live</span> : null}
                            </PlayerMenuItem>
                          )}
                          <PlayerMenuItem onClick={() => { handleUseProxy(); setOpenMenu(null) }} active={playMode === 'proxy'} tone="warning">
                            <span className="flex flex-col items-start gap-0.5">
                              <span className="font-medium lowercase">inv</span>
                              <span className="text-[10px] text-white/48">Compatible proxy stream</span>
                            </span>
                            {playMode === 'proxy' ? <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-yellow-200">Live</span> : null}
                          </PlayerMenuItem>
                          <PlayerMenuItem onClick={() => { handleUseMux(); setOpenMenu(null) }} active={playMode === 'mux'} tone="accent">
                            <span className="flex flex-col items-start gap-0.5">
                              <span className="font-medium lowercase">yt-dlp</span>
                              <span className="text-[10px] text-white/48">Best available muxed stream</span>
                            </span>
                            {playMode === 'mux' ? <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-accent">Live</span> : null}
                          </PlayerMenuItem>
                          <PlayerMenuItem
                            onClick={() => { handleUseLocal(); setOpenMenu(null) }}
                            active={playMode === 'local'}
                            disabled={dlStatus !== 'done' && playMode !== 'local'}
                            tone="success"
                          >
                            <span className="flex flex-col items-start gap-0.5">
                              <span className="font-medium lowercase">local</span>
                              <span className="text-[10px] text-white/48">
                                {dlStatus === 'done' || playMode === 'local'
                                  ? (dlMode === 'audio' ? 'Downloaded audio file' : 'Downloaded local file')
                                  : dlStatus === 'failed'
                                    ? 'Download failed'
                                    : dlStatus === 'downloading'
                                      ? `Downloading ${downloadPct}%`
                                      : 'Available after download finishes'}
                              </span>
                            </span>
                            {playMode === 'local' ? (
                              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-emerald-200">Live</span>
                            ) : dlStatus === 'done' ? (
                              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-emerald-200">Ready</span>
                            ) : null}
                          </PlayerMenuItem>
                        </div>
                      </div>
                      {allQualities.length > 1 && (
                        <div>
                          <div className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Quality</div>
                          <div className="grid grid-cols-2 gap-1">
                            {allQualities.map((q) => (
                              <PlayerMenuItem
                                key={q}
                                onClick={() => { changeQuality(q); setOpenMenu(null) }}
                                active={selectedQuality === q}
                                tone="accent"
                                className="justify-center text-center"
                              >
                                <span className="w-full text-center font-medium">{q}p</span>
                              </PlayerMenuItem>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </PlayerMenu>
                ) : null}
              </div>
              <PlayerControlButton
                title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                ariaLabel="Fullscreen"
                onClick={toggleFullscreen}
                active={isFullscreen}
                variant="bare"
                className="min-w-8 px-1"
              >
                <FullscreenIcon active={isFullscreen} />
              </PlayerControlButton>
            </div>
          )}

        </div>{/* end wrapper */}
        </div>
        )}
          </>
        )}
        </div>
        </div>
        </div>
      </div>
    </>
  )
}
