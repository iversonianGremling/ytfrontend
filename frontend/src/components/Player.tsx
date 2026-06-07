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
import { musicArtistPath } from '../lib/musicNavigation'
import MusicTagAssignModal from './MusicTagAssignModal'
import SeekBarWithPreview from './SeekBarWithPreview'
import { fetchStoryboard } from '../lib/storyboard'
import VideoOrganizerButton from './VideoOrganizerButton'
import { BANDCAMP_DIRECT_VIDEO_ID, usePlayerStore } from '../stores/player'
import { useCategoryPanel } from '../stores/categoryPanel'
import { useQueueStore } from '../stores/queue'
import { useSearchModeStore } from '../stores/searchMode'
import { activateQueueItem } from '../lib/queueNav'
import { useMusicPanel } from '../stores/musicPanel'
import { resolvePlayerMode } from '../lib/playerMode'
import type { MusicFallbackResponse, MusicLyricsResponse, MusicRecommendation, QueueItem, QueueSource, VideoInfo, Subtitle } from '../types'
import { Maximize2, Minimize2, Shuffle, Repeat, Repeat1, Radio } from 'lucide-react'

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
const IS_MOBILE_UA = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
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

/** Module-level ref so callers outside Player can unlock autoplay during a user gesture. */
let _unlockAutoplayFn: (() => void) | null = null
export function unlockAutoplay() { _unlockAutoplayFn?.() }



function persistVolumeState(volume: number, muted: boolean) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(volumeKey, String(volume))
  window.localStorage.setItem(mutedKey, String(muted))
}

function getBufferPct(el: HTMLVideoElement): number {
  const dur = el.duration
  if (!dur || !isFinite(dur) || dur <= 0) return 0
  let total = 0
  for (let i = 0; i < el.buffered.length; i++) total += el.buffered.end(i) - el.buffered.start(i)
  return Math.min(1, total / dur)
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
            : 'border-white/20 hover:border-white/30 hover:bg-black/70 hover:text-white'
      }`}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
    >
      {children}
    </button>
  )
}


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

function PlayPauseIcon({
  paused,
  className = 'h-5 w-5',
  playClassName = 'ml-0.5 h-5 w-5',
}: {
  paused: boolean
  className?: string
  playClassName?: string
}) {
  if (paused) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" className={playClassName} aria-hidden>
        <path d="M8 5v14l11-7z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" />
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
          : 'border-white/22 hover:-translate-y-0.5 hover:border-white/30 hover:bg-black/74 hover:text-white'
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

function QueueListIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M5 7h14M5 12h10M5 17h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function MusicDockShuffleIcon({ className = 'h-[26px] w-[26px]' }: { className?: string }) {
  return <Shuffle aria-hidden="true" className={className} />
}

function MusicDockSkipBackIcon({ className = 'h-[26px] w-[26px]' }: { className?: string }) {
  // Filled skip-previous glyph — mirror of MusicDockSkipForwardIcon so prev/next match.
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M7.9 5.5v13H5.5v-13h2.4zM18 5.5L10 12l8 6.5v-13z" />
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
  if (mode === 'one') return <Repeat1 aria-hidden="true" className={className} />
  return <Repeat aria-hidden="true" className={className} />
}

function MusicDockLyricsIcon({ className = 'h-[26px] w-[26px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <rect x="4" y="5" width="16" height="14" rx="4" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 10h8M8 13h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

/** Music dock "add" glyph (older trees used `HeartOutlineIcon` + listen-later on this spot). */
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

/** Bandcamp / Patreon "creator links" entry in top video chrome. */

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

/**
 * For the desktop CC menu: show all manual subtitles + only auto-generated tracks
 * whose language matches the browser's preferred languages or English.
 * Always include `activeSub` so the active track never disappears from the list.
 */
function filterSubtitlesForDesktop(subs: Subtitle[], activeSub: string | null): Subtitle[] {
  const isAuto = (label: string) => /\(auto\)/i.test(label)
  const manual = subs.filter(s => !isAuto(s.label))
  const auto = subs.filter(s => isAuto(s.label))
  if (!auto.length) return manual

  const browserLangs = new Set(
    (navigator.languages ?? [navigator.language]).map(l => l.toLowerCase().split('-')[0])
  )
  browserLangs.add('en')

  const filteredAuto = auto.filter(s => {
    if (activeSub && s.label === activeSub) return true
    const lang = ((s.language ?? s.label).replace(/\s*\(auto\)/i, '').trim()).toLowerCase().split('-')[0]
    return browserLangs.has(lang)
  })

  return [...manual, ...filteredAuto]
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
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/18 bg-black/25 text-white/80 transition-colors hover:border-white/28 hover:text-white'
const PLAYER_SHELF_ROUND_BTN_SUCCESS =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-500/35 bg-emerald-500/14 text-emerald-200 transition-colors'

function YoutubeExternalIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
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

function FullscreenIcon({ active = false }: { active?: boolean }) {
  const Icon = active ? Minimize2 : Maximize2
  return <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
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
  const [tipVisible, setTipVisible] = useState(false)

  if (status === 'done') {
    const tipText = mode === 'audio'
      ? 'The audio has been completely downloaded and is playing from your local cache.'
      : 'The video has been completely downloaded and is playing from your local file.'
    return (
      <div className="relative flex items-center">
        <button
          type="button"
          title={tipText}
          aria-label={tipText}
          className="flex items-center justify-center border-0 bg-transparent p-1 hover:scale-110 transition-transform"
          onClick={() => setTipVisible((v) => !v)}
          onMouseEnter={() => setTipVisible(true)}
          onMouseLeave={() => setTipVisible(false)}
        >
          <span className="block h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]" />
        </button>
        {tipVisible && (
          <div className="pointer-events-none absolute bottom-full right-0 mb-2 w-max max-w-[200px] rounded-md border border-white/10 bg-black/90 px-2.5 py-1.5 text-[11px] leading-snug text-white/80 shadow-lg backdrop-blur-sm z-50">
            {tipText}
          </div>
        )}
      </div>
    )
  }

  const textClass = status === 'failed' ? 'text-red-300/80' : 'text-accent/80'
  const label = status === 'failed'
    ? 'Download failed'
    : `${Math.max(0, Math.min(100, Math.round(progress)))}%`

  return (
    <div className="flex items-center gap-1.5">
      <DownloadProgressRing status={status} progress={progress} compact={compact} />
      <span className={`text-[10px] font-medium tracking-wide ${textClass}`}>{label}</span>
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
        ? 'border-accent/35 bg-accent/12 text-accent hover:border-white/32 hover:bg-accent/18'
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
    'z-[24] min-w-[10rem] rounded-panel border border-white/12 bg-[rgba(4,8,16,0.96)] p-1.5 shadow-[0_20px_54px_rgba(0,0,0,0.5)] backdrop-blur-xl sm:min-w-[11rem] sm:rounded-panel sm:p-2'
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
          : 'border-transparent bg-transparent text-white/80 hover:border-white/20 hover:bg-accent/10 hover:text-white'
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
      className={`w-full items-start justify-between rounded-card border px-3 py-2 text-left text-[12px] transition-colors duration-150 ${toneClass} ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

type PlayMode = 'bandcamp' | 'proxy' | 'mux' | 'local' | 'lq' | 'mpv'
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
  /** 'music': always show music chrome. 'video': never auto-switch to music chrome. */
  forceMode?: 'music' | 'video'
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
  forceMode,
}: PlayerProps) {
  const navigate = useNavigate()
  /** Two stacked `<video>` elements: crossfade handoff for gapless-ish playlist advances. */
  const slot0Ref = useRef<HTMLVideoElement | null>(null)
  const slot1Ref = useRef<HTMLVideoElement | null>(null)
  /** Low-quality concurrent stream: storyboard seek previews + buffering fallback. */
  const lowQRef = useRef<HTMLVideoElement | null>(null)
  const lowQSrcRef = useRef<string>('')
  const showLowQFallbackRef = useRef(false)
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


  useEffect(() => {
    _unlockAutoplayFn = () => {
      const el = activeSlotRef.current === 0 ? slot0Ref.current : slot1Ref.current
      if (el) el.play().catch(() => {})
    }
    return () => { _unlockAutoplayFn = null }
  }, [])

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
  const cssFullscreen = usePlayerStore((s) => s.cssFullscreen)
  const setCssFullscreen = usePlayerStore((s) => s.setCssFullscreen)
  const setPreferFullWatchOverride = usePlayerStore((s) => s.setPreferFullWatchOverride)
  const musicNowPlayingOpen = usePlayerStore((s) => s.musicNowPlayingOpen)
  const setMusicNowPlayingOpen = usePlayerStore((s) => s.setMusicNowPlayingOpen)
  const setWatchPageActionsHost = usePlayerStore((s) => s.setWatchPageActionsHost)
  const watchExternalLinks = usePlayerStore((s) => s.watchExternalLinks)
  const watchTimestamps = usePlayerStore((s) => s.watchTimestamps)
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
  const radioActive = useQueueStore((s) => s.radioActive)
  const setRadioActive = useQueueStore((s) => s.setRadioActive)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [streamError, setStreamError] = useState<{ bot_detected?: boolean; invidious?: string | null; camoufox?: string | null; ytdlp?: string | null; served_by?: string } | null>(null)
  const [allQualities, setAllQualities] = useState<number[]>([])
  const [selectedQuality, setSelectedQuality] = useState(720)
  const [displayTime, setDisplayTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [paused, setPaused] = useState(true)
  const [forceVideoChrome, setForceVideoChrome] = useState(false)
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
  const effectiveFullscreen = isFullscreen || cssFullscreen
  const [showLowQFallback, setShowLowQFallback] = useState(false)
  const [mainBufferPct, setMainBufferPct] = useState(0)
  const [lowQBufferPct, setLowQBufferPct] = useState(0)
  const [isScrubbing, setIsScrubbing] = useState(false)
  /** Scrub preview tooltip is portaled to `body`; pointer can leave `viewportRef` while still viewing it. */
  const [scrubPreviewPortalHover, setScrubPreviewPortalHover] = useState(false)
  const scrubPreviewPortalHoverRef = useRef(false)
  const [playPulse, setPlayPulse] = useState(false)
  const [playPulseIcon, setPlayPulseIcon] = useState<'play' | 'pause'>('play')
  const [seekRipple, setSeekRipple] = useState<{ side: 'left' | 'right'; seconds: number } | null>(null)
  const [playMode, setPlayMode] = useState<PlayMode>('mux')
  const [ytdlpReady, setYtdlpReady] = useState(false)
  const [upgrading, setUpgrading] = useState(false)
  const [_proxyAttempt, setProxyAttempt] = useState(0)
  const [, setMuxElapsed] = useState(0)
  const [dlProgress, setDlProgress] = useState<number | null>(null)
  const [, setDlEta] = useState<number | null>(null)
  const [, setDlPhase] = useState<string | null>(null)
  const [dlStatus, setDlStatus] = useState<'none' | 'downloading' | 'done' | 'failed'>('none')
  const [lqStatus, setLqStatus] = useState<'none' | 'downloading' | 'done' | 'failed'>('none')
  const lqStatusRef = useRef<'none' | 'downloading' | 'done' | 'failed'>('none')
  const lqFailedRef = useRef(false)
  const [dlMode, setDlMode] = useState<'video' | 'audio'>('video')
  const [loadingStep, setLoadingStep] = useState('Loading video')
  const [loadingLog, setLoadingLog] = useState<string[]>([])
  const [loadingTitle, setLoadingTitle] = useState('')
  const [loadingThumbnail, setLoadingThumbnail] = useState('')
  const loadingStepOverriddenRef = useRef(false)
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
  const [, setSheetRating] = useState<number | null>(null)
  const [listenLaterFlash, setListenLaterFlash] = useState(false)

  // Subtitles / CC
  const [subtitles, setSubtitles] = useState<Subtitle[]>([])
  const [activeSubLabel, setActiveSubLabel] = useState<string | null>(null)
  const [, setPreferredSubLabel] = useState<string | null>(null)
  const trackElRef = useRef<HTMLTrackElement | null>(null)
  const [activeCueHtml, setActiveCueHtml] = useState<string | null>(null)
  const textTrackRef = useRef<TextTrack | null>(null)
  const activeCueKeyRef = useRef<string | null>(null)
  const lyricLineRefs = useRef<Record<number, HTMLDivElement | null>>({})
  const lyricsStateRef = useRef<MusicLyricsResponse | null>(null)
  const lyricsVirtualMarkerIdxRef = useRef<number | null>(null)

  // Refs for error handling / seeking (avoid stale closures)
  const infoRef = useRef<VideoInfo | null>(null)
  const gotDataRef = useRef(false)
  const sourceChangingRef = useRef(false)
  const retryCountRef = useRef(0)
  const stallTimerRef = useRef<number | null>(null)
  const stallAnchorTimeRef = useRef(0)
  const stallRecoverCountRef = useRef(0)
  const playModeRef = useRef<PlayMode>('mux')
  const ytdlpReadyRef = useRef(false)
  const dlStatusRef = useRef<'none' | 'downloading' | 'done' | 'failed'>('none')
  const currentIdRef = useRef(videoId)
  const qualityRef = useRef(720)
  const muxFailedRef = useRef(false)
  const mpvFailedRef = useRef(false)
  const proxyUpgradeQualityRef = useRef(0)  // target quality for post-proxy mux upgrade
  const MAX_RETRIES = 5
  const STALL_TIMEOUT_MS = 12000
  const MAX_STALL_RECOVERIES = 3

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

  const progressPct = duration > 0 ? (displayTime / duration) * 100 : 0
  const downloadPct = dlStatus === 'done' ? 100 : Math.max(0, dlProgress ?? 0)
  const searchMode = useSearchModeStore((s) => s.mode)
  const navSearchMusic = searchMode === 'music'
  const renderVideoInfo = currentIdRef.current === videoId ? videoInfoState : null
  const musicVideo = isMusicVideo(renderVideoInfo)
  /** Only treat as music *listening* shell when the API says so — not `artist`/`track` heuristics (too many false positives). */
  const { forcedMusicChrome, showMusicShell } = resolvePlayerMode({
    forceMode,
    playbackKind: renderVideoInfo?.playback_kind,
    isMusicVideo: musicVideo,
    preferMusicChrome,
    forceVideoChrome,
    hasVideoInfo: Boolean(renderVideoInfo),
  })
  /** Do not render video layout in music listening mode (still plays audio). Music videos keep video visible.
   *  Also hide in the fixed bottom bar so the video never bleeds into the 100px dock area.
   *  Navbar "Music" mode alone must not hide video chrome — only `showMusicShell` (metadata music or forced chrome). */
  const hideVideoForMusic = Boolean(
    (mini && bottomBar && !musicVideo) ||
    (!musicVideo && showMusicShell)
  )
  /** Full-size music stage (cover art): YouTube-style tap/double-tap gestures on touch too. */
  const musicNowPlayingGestures = Boolean(
    hideVideoForMusic && !mini && !effectiveFullscreen && showMusicShell,
  )
  /** Compact dock chrome: music track, or navbar "Music" mode (any route). */
  const miniMusicBar = Boolean(mini && !musicVideo && (showMusicShell || (forceMode !== 'video' && navSearchMusic)))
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
      ? (renderVideoInfo?.cover_art || (videoId ? albumCoverCache.get(videoId) : '') || loadingThumbnail || renderVideoInfo?.thumbnail || renderVideoInfo?.thumbnails?.[0]?.url || '')
      : (displayThumbnailForInfo(renderVideoInfo) || loadingThumbnail)
  const compactControlLayout = isMobileViewport || (isTouchDevice && effectiveFullscreen)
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
    () => (queueMarkers.length === 0 ? (renderVideoInfo?.album_track_markers || []) : []),
    [queueMarkers.length, renderVideoInfo?.album_track_markers],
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
    const raw = displayTitleForInfo(renderVideoInfo) || loadingTitle
    // For music (non-music-video), strip "Artist - " prefix that YouTube uploaders often include in titles
    if (renderVideoInfo && mediaTypeFor(renderVideoInfo) === 'music' && !isMusicVideo(renderVideoInfo)) {
      const artist = renderVideoInfo.artist || playerStoreArtist
      if (artist && raw.startsWith(artist + ' - ')) {
        return raw.slice(artist.length + 3)
      }
    }
    return raw
  }, [markerScope, activeMarkerIndex, playerMarkers, renderVideoInfo, playerStoreArtist, preferClientNowPlaying, playerStoreTrack, playerStoreTitle, loadingTitle])

  /** Prefer album/library activation metadata over Invidious uploader/title when `preferClientNowPlaying`. */
  const shellArtistLabel = preferClientNowPlaying && playerStoreArtist
    ? playerStoreArtist
    : (renderVideoInfo?.artist || playerStoreArtist || renderVideoInfo?.uploader || '')
  const shellAlbumLabel = preferClientNowPlaying && playerStoreAlbum
    ? playerStoreAlbum
    : (renderVideoInfo?.album || '')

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

  useEffect(() => {
    if (!videoId || !videoInfoState) return
    syncPlayback(videoId, playerSnapshotFromInfo(videoInfoState))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when global video/music mode toggles; avoid thrashing on metadata updates
  }, [searchMode])

  useEffect(() => { playModeRef.current = playMode }, [playMode])
  useEffect(() => { qualityRef.current = selectedQuality }, [selectedQuality])
  useEffect(() => { ytdlpReadyRef.current = ytdlpReady }, [ytdlpReady])
  useEffect(() => { dlStatusRef.current = dlStatus }, [dlStatus])
  useEffect(() => { lqStatusRef.current = lqStatus }, [lqStatus])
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
    setForceVideoChrome(false)
    unavailableHandledRef.current = null
    bandcampFailedRef.current = false
  }, [videoId])

  useEffect(() => {
    if (!videoId) return
    void fetchStoryboard(videoId)
  }, [videoId])

  useEffect(() => {
    const lq = lowQRef.current
    if (!lq) return
    const update = () => setLowQBufferPct(getBufferPct(lq))
    lq.addEventListener('progress', update)
    lq.addEventListener('canplaythrough', update)
    lq.addEventListener('loadedmetadata', update)
    // Poll every second so debug readyState/duration values stay live
    const poll = setInterval(update, 1000)
    return () => {
      lq.removeEventListener('progress', update)
      lq.removeEventListener('canplaythrough', update)
      lq.removeEventListener('loadedmetadata', update)
      clearInterval(poll)
    }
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

  // Add/remove subtitle track on the video element. Cues are rendered manually from
  // ABSOLUTE playback time (renderCueAtTime, driven by the rAF loop below) instead of the
  // native cuechange event: on mux streams the element restarts at the seek point, so
  // el.currentTime is offset by muxStart and the native activeCues desync from the
  // absolute-from-0 cue timestamps by exactly muxStart after a seek.
  useEffect(() => {
    const el = activeVideoEl()
    if (!el) return
    if (trackElRef.current) { trackElRef.current.remove(); trackElRef.current = null }
    textTrackRef.current = null
    activeCueKeyRef.current = null
    setActiveCueHtml(null)
    if (!activeSubLabel) return
    const track = document.createElement('track')
    track.kind = 'subtitles'
    track.src = api.subtitleUrl(videoId, activeSubLabel)
    track.default = true
    el.appendChild(track)
    trackElRef.current = track
    const textTrack = track.track
    textTrackRef.current = textTrack
    // Keep the track parsed but invisible; the overlay is driven by renderCueAtTime.
    textTrack.mode = 'hidden'
    track.addEventListener('load', () => { textTrack.mode = 'hidden' }, { once: true })
    return () => {
      textTrackRef.current = null
      activeCueKeyRef.current = null
      setActiveCueHtml(null)
    }
  }, [activeSubLabel, videoId, activeSlot])

  // Render the cue active at the given ABSOLUTE time. Short-circuits unless the active cue
  // boundary actually changes, so it is safe to call every animation frame.
  const renderCueAtTime = useCallback((absTime: number) => {
    const tt = textTrackRef.current
    if (!tt) return
    const cues = tt.cues
    if (!cues || cues.length === 0) {
      if (activeCueKeyRef.current !== null) { activeCueKeyRef.current = null; setActiveCueHtml(null) }
      return
    }
    let match: TextTrackCue | null = null
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i]
      if (absTime >= c.startTime && absTime <= c.endTime) { match = c; break }
    }
    const key = match ? `${match.startTime}-${match.endTime}` : null
    if (key === activeCueKeyRef.current) return
    activeCueKeyRef.current = key
    if (!match) { setActiveCueHtml(null); return }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyCue = match as any
    if (typeof anyCue.getCueAsHTML === 'function') {
      const frag: DocumentFragment = anyCue.getCueAsHTML()
      const tmp = document.createElement('div')
      tmp.appendChild(frag)
      setActiveCueHtml(tmp.innerHTML)
    } else {
      setActiveCueHtml(String(anyCue.text ?? ''))
    }
  }, [])

  // Frame-accurate subtitle driver: while a track is active, match cues against absolute
  // time (muxStart + el.currentTime) so they stay in sync on seeked mux streams.
  useEffect(() => {
    if (!activeSubLabel) return
    let raf = 0
    const tick = () => {
      const el = activeVideoEl()
      if (el) renderCueAtTime(muxStartRef.current + el.currentTime)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [activeSubLabel, activeSlot, renderCueAtTime])

  const setVideoSrc = useCallback((src: string) => {
    const el = activeVideoEl()
    if (!el) return
    if (stallTimerRef.current) { clearTimeout(stallTimerRef.current); stallTimerRef.current = null }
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
    // Mute during temporary proxy phase so the brief proxy→mux handoff is silent.
    el.muted = mutedRef.current || proxyUpgradeQualityRef.current > 0
    el.src = src
    el.load()
    setTimeout(() => { sourceChangingRef.current = false }, 800)
    el.play().catch((err: unknown) => {
      if ((err as DOMException)?.name === 'AbortError') return
      setPaused(true)
      setShowControls(true)
    })
  }, [])

  const doStartMux = useCallback((id: string, quality: number, start?: number) => {
    const t = start !== undefined ? start : resumeAtRef.current
    resumeAtRef.current = 0
    muxStartRef.current = t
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
    setLoadingStep(dlMode === 'audio' ? 'Opening downloaded audio' : 'Opening downloaded file')
    setUpgrading(false)
    setPlayMode('local')
    setSourceSelectionReady(true)
    setVideoSrc(api.localUrl(id))
  }, [dlMode, setVideoSrc])

  const doStartLq = useCallback((id: string, time: number) => {
    const t = time
    muxStartRef.current = 0
    setLoadingStep('Opening low-quality fallback')
    setUpgrading(false)
    setPlayMode('lq')
    playModeRef.current = 'lq'
    setSourceSelectionReady(true)
    setVideoSrc(api.lqUrl(id))
    const el = activeVideoEl()
    if (el && t > 0) {
      const onMeta = () => { el.currentTime = t; el.removeEventListener('loadedmetadata', onMeta) }
      el.addEventListener('loadedmetadata', onMeta, { once: true })
    }
  }, [setVideoSrc])

  const doStartMpv = useCallback((id: string, quality: number, start?: number) => {
    const t = start !== undefined ? start : 0
    muxStartRef.current = 0
    mpvFailedRef.current = false
    setLoadingStep('Opening MPV stream (VPN fallback)…')
    setUpgrading(false)
    setPlayMode('mpv')
    playModeRef.current = 'mpv'
    setSourceSelectionReady(true)
    setVideoSrc(api.mpvUrl(id, quality, t > 0 ? t : undefined))
  }, [setVideoSrc])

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
    proxyUpgradeQualityRef.current = 0
    const combined = (info.formats || []).find((f) => f.has_audio)
    const wantQuality = qualityRef.current > 360 ? qualityRef.current : 720
    const combinedMeetsQuality = combined && (combined.height ?? 0) >= wantQuality
    if (combinedMeetsQuality) {
      // Proxy format already meets desired quality — use as-is
      setVideoSrc(api.streamUrl(id, combined!.format_id))
    } else if (combined && !muxFailedRef.current) {
      // Start at lower quality for instant playback, auto-upgrade to mux after first data
      proxyUpgradeQualityRef.current = wantQuality
      setVideoSrc(api.streamUrl(id, combined.format_id))
    } else if (combined) {
      // Mux unavailable — use lower quality proxy as last resort
      setVideoSrc(api.streamUrl(id, combined.format_id))
    } else if (!muxFailedRef.current) {
      // No combined format at all — go straight to mux
      setUpgrading(true)
      setPlayMode('mux')
      const t = resumeAtRef.current
      resumeAtRef.current = 0
      muxStartRef.current = t
      setVideoSrc(api.muxUrl(id, wantQuality, t > 0 ? t : undefined))
    } else {
      setError('Could not play video (no playable stream found)')
      setLoading(false)
      setUpgrading(false)
    }
  }, [setVideoSrc])

  const startLowQStream = useCallback((id: string, formats: VideoInfo['formats']) => {
    const lq = lowQRef.current
    if (!lq || !formats?.length) return
    const combined = [...formats]
      .filter((f) => f.has_audio && f.height)
      .sort((a, b) => (a.height ?? 9999) - (b.height ?? 9999))[0]
      ?? formats.find((f) => f.has_audio)
    if (!combined) return
    const url = api.streamUrl(id, combined.format_id)
    if (lowQSrcRef.current === url) return
    lowQSrcRef.current = url
    lq.muted = true
    lq.preload = 'auto'
    lq.src = url
    lq.load()
  }, [])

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

  useEffect(() => {
    setLqStatus('none')
    lqStatusRef.current = 'none'
    lqFailedRef.current = false
    if (!videoId) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout>

    async function poll() {
      if (cancelled) return
      try {
        const data = await api.lqStatus(videoId)
        if (cancelled) return
        const s = (data.status || 'none') as typeof lqStatus
        setLqStatus(s)
        lqStatusRef.current = s
        // Keep polling while status is non-terminal. `none` is common on the
        // first check due to a race with backend background task startup.
        if (s === 'downloading' || s === 'none') {
          timer = setTimeout(poll, 5000)
        }
      } catch {
        // Keep trying on transient errors; lq is optional.
        if (!cancelled) timer = setTimeout(poll, 5000)
      }
    }

    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [videoId])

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
      const target = queue[queueIndex - 1]
      goToPrev()
      activateQueueItem(target)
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
      const target = nextQueueItem
      goToNext()
      const snap = useQueueStore.getState()
      const onTarget = snap.queue[snap.queueIndex]?.videoId === target.videoId
      // Instant skip via the preloaded idle <video> when it's ready; otherwise
      // activate the track so the load effect plays it. (The music app has no
      // queue→player bridge, so goToNext alone would not advance playback.)
      if (!(onTarget && promotePreloaded(target))) {
        activateQueueItem(target)
      }
      return
    }
    if (repeatMode === 'all' && queue.length > 1) {
      setQueueIndex(0)
      activateQueueItem(queue[0])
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
          }).catch((e) => console.warn('[Player] yt-dlp formats failed (seamless):', e))
        }
        return
      }

      const queueState = useQueueStore.getState()
      const currentQueueItem = queueState.queue[queueState.queueIndex]
      const queueSnapshot = currentQueueItem?.videoId === videoId ? currentQueueItem : null
      const switchingVideo = !!previousVideoId && previousVideoId !== videoId
      setLoadingLog([])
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
      loadingStepOverriddenRef.current = false
      setError(null)
      setStreamError(null)
      setPlayMode('mux')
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
      mpvFailedRef.current = false
      proxyUpgradeQualityRef.current = 0
      lowQSrcRef.current = ''
      showLowQFallbackRef.current = false
      setShowLowQFallback(false)
      setMainBufferPct(0)
      setLowQBufferPct(0)
      const prevLQ = lowQRef.current
      if (prevLQ) { prevLQ.pause(); prevLQ.removeAttribute('src'); prevLQ.load() }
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
        const apiDur = data.duration || 0
        apiDurationRef.current = apiDur
        setDuration(apiDur)
        durationRef.current = apiDur

        // Both Invidious and yt-dlp failed — try MPV stream as fallback
        if (data.stream_error?.ytdlp) {
          setStreamError(data.stream_error)
          if (!mpvFailedRef.current) {
            setLoadingStep('Invidious, browser & yt-dlp blocked — trying MPV fallback…')
            doStartMpv(videoId, qualityRef.current > 360 ? qualityRef.current : 720)
            return
          }
          const { bot_detected, invidious, ytdlp, camoufox } = data.stream_error
          let msg: string
          if (bot_detected) {
            msg = 'IP blocked by YouTube — every route failed (Invidious, browser, yt-dlp, MPV). The server is rotating exit IPs; try again in a moment.'
          } else if (invidious && ytdlp) {
            msg = 'Playback unavailable — all sources failed (Invidious, browser, yt-dlp, MPV).'
          } else {
            msg = `Playback unavailable: ${ytdlp || camoufox || invidious || 'unknown error'}`
          }
          setError(msg)
          setLoading(false)
          return
        }

        // Note in the loading log when a fallback source served the metadata.
        // Append directly (not via setLoadingStep) so it survives React batching
        // with the 'Preparing playback' step that immediately follows.
        if (data.source && data.source !== 'invidious') {
          const label = data.source === 'camoufox' ? 'browser fallback'
            : data.source === 'ytdlp' ? 'yt-dlp'
            : data.source
          const note = `Loaded via ${label}`
          setLoadingLog(prev => (prev[prev.length - 1] === note ? prev : [...prev.slice(-11), note]))
        }
        setLoadingStep('Preparing playback')

        const invHeights = [...new Set(
          (data.formats || []).filter((f) => f.height).map((f) => f.height!)
        )]
        if (invHeights.length) setAllQualities(invHeights.sort((a, b) => b - a))

        activatePlayer(videoId, playerSnapshotFromInfo(data))
        persistHistory(true)
        if (data.subtitles?.length) setSubtitles(data.subtitles)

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
          // Proxy-first for instant start, then auto-upgrade to mux (unless resuming mid-video)
          const hasProxyFormat = data.formats?.some((f: {has_audio?: boolean}) => f.has_audio)
          const resumePos = resumeAtRef.current > 0 ? resumeAtRef.current : displayTimeRef.current
          if (hasProxyFormat && resumePos <= 10) {
            doStartProxy(videoId, data)
          } else {
            doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, resumePos > 0 ? resumePos : undefined)
          }
          // Start concurrent lowQ stream at the same frame as the main stream
          // so it has no head start to buffer t=0 and trigger the fallback on initial load.
          if (data.formats?.length) startLowQStream(videoId, data.formats)
        })

        // Fetch yt-dlp formats to populate quality list.
        api.ytdlpFormats(videoId).then((fmts) => {
          if (cancelled || currentIdRef.current !== videoId) return
          const heights = [...new Set([
            ...invHeights,
            ...fmts.filter((f) => f.height).map((f) => f.height!),
          ])]
          setAllQualities(heights.sort((a, b) => b - a))
          setYtdlpReady(true)
          ytdlpReadyRef.current = true
        }).catch((e) => console.warn('[Player] yt-dlp formats failed:', e))
      } catch (e: unknown) {
        if (!cancelled) {
          const message = e instanceof Error ? e.message : 'Failed to load video'
          if (!mpvFailedRef.current) {
            setLoadingStep('Video info failed — trying MPV fallback…')
            doStartMpv(videoId, qualityRef.current > 360 ? qualityRef.current : 720)
          } else if (queuedCurrent || queueSnapshot) {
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

  // Proactively line up the NEXT music track *during* playback (not at track end)
  // so the pre-buffer effect above can buffer it on the idle slot and the advance
  // is gapless. Only fires when nothing is already queued after the current track;
  // when radio is on or a playlist is loaded, `nextQueueItem` already exists and
  // this is a no-op. Mirrors the music-autoplay rules used in `onEnded`.
  const musicAutoNextRef = useRef<string | null>(null)
  useEffect(() => {
    if (repeatMode !== 'off') return
    if (nextQueueItem) return
    if (!queuedCurrent) return
    const info = infoRef.current || videoInfoState
    if (!info || mediaTypeFor(info) !== 'music' || isMusicVideo(info)) return
    if (isRemotePlaylistOrAlbumQueue(useQueueStore.getState().queueSource)) return
    if (musicAutoNextRef.current === videoId) return
    musicAutoNextRef.current = videoId

    let cancelled = false
    ;(async () => {
      try {
        const recs = await api.musicRecommendations(videoId)
        if (cancelled || currentIdRef.current !== videoId) return
        const best = pickStrongestMusicRecommendation(recs, videoId)
        if (!best?.video_id) return
        const q = useQueueStore.getState()
        if (q.queue.some((it) => it.videoId === best.video_id)) return
        q.appendToQueue([{
          videoId: best.video_id,
          title: best.title || best.track,
          thumbnail: best.thumbnail,
          duration: best.lengthSeconds,
          author: best.artist || best.author,
          artist: best.artist,
          track: best.track,
        }])
      } catch {
        // best-effort; onEnded still has a reactive fallback
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, nextQueueItem, queuedCurrent, repeatMode, videoInfoState])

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
    if (stallRecoverCountRef.current > 0 && t - stallAnchorTimeRef.current > 1.5) stallRecoverCountRef.current = 0

    if (!showLowQFallbackRef.current) {
      const lq = lowQRef.current
      if (lq && lowQSrcRef.current) {
        if (Math.abs(lq.currentTime - t) > 3) {
          try { lq.currentTime = t } catch { /* ignore */ }
        }
        if (el.paused !== lq.paused) {
          if (el.paused) lq.pause()
          else lq.play().catch(() => {})
        }
      }
    }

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

  // Poll ytdlp-status while loading to surface backend messages (reconnecting VPN, etc.)
  useEffect(() => {
    if (!loading || !videoId) return
    const poll = setInterval(async () => {
      try {
        const st = await api.ytdlpStatus(videoId)
        if (st.message && !loadingStepOverriddenRef.current) {
          // 'rotating' = server is switching to a fresh exit IP after a YouTube
          // bot-block; 'reconnecting' kept for backward compat.
          if (st.status === 'rotating' || st.status === 'reconnecting') setLoadingStep(st.message)
          else if (st.status === 'extracting' && loadingStep === 'Loading video') setLoadingStep('Fetching stream info…')
        }
      } catch { /* ignore */ }
    }, 2500)
    return () => clearInterval(poll)
  }, [loading, videoId, loadingStep])

  // Append each new loadingStep to the log so the full attempt history stays visible.
  useEffect(() => {
    if (!loadingStep) return
    setLoadingLog(prev => {
      if (prev[prev.length - 1] === loadingStep) return prev
      return [...prev.slice(-11), loadingStep]
    })
  }, [loadingStep])

  const onLoadedData = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    const el = activeVideoEl()
    if (el) setMainBufferPct(getBufferPct(el))
    setLoadingStep('Ready')
    setLoading(false)
    gotDataRef.current = true
    retryCountRef.current = 0

    // Proxy stream just became playable — trigger mux upgrade if pending
    if (playModeRef.current === 'proxy' && proxyUpgradeQualityRef.current > 0 && !muxFailedRef.current) {
      const q = proxyUpgradeQualityRef.current
      proxyUpgradeQualityRef.current = 0
      const t = resumeAtRef.current > 0 ? resumeAtRef.current : displayTimeRef.current
      resumeAtRef.current = 0
      setUpgrading(true)
      setPlayMode('mux')
      muxStartRef.current = t
      setVideoSrc(api.muxUrl(currentIdRef.current, q, t > 0 ? t : undefined))
      return
    }

    // No mux upgrade was taken (e.g. mux had already failed). Drop any stale pending-upgrade
    // flag and restore the user's real mute state — otherwise the temporary proxy-phase mute
    // (setVideoSrc) sticks and the stream plays silently at random (issue #1: no audio).
    if (playModeRef.current === 'proxy' && proxyUpgradeQualityRef.current > 0) {
      proxyUpgradeQualityRef.current = 0
    }
    if (el && el.muted && !mutedRef.current) {
      el.muted = false
    }

    setUpgrading(false)
    setPaused(el?.paused ?? false)

    // Restore position after a non-mux reload. Must honor ANY real resume position
    // (not just >10s): stall recovery within the first few seconds sets resumeAtRef to
    // the live position, and a >10 gate dropped it — leaving the reloaded stream stuck at
    // 0, i.e. "playback jumps back to the start right after it begins". The 0.5s epsilon
    // just skips a pointless seek when we're already effectively at the start.
    if (playModeRef.current !== 'mux' && resumeAtRef.current > 0.5) {
      const el = activeVideoEl()
      if (el) el.currentTime = resumeAtRef.current
      setDisplayTime(resumeAtRef.current)
      displayTimeRef.current = resumeAtRef.current
      resumeAtRef.current = 0
    }
  }, [setVideoSrc])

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

  // Return from the low-quality stall fallback to the main stream, but only once main has
  // buffered >= 3s ahead of the LIVE resume position (where LQ has played to) rather than the
  // frozen stall point. Measuring against the stall point made us seek main into an un-buffered
  // region and immediately re-stall, so HQ never stuck and the player sat on low quality
  // (issue #2: quality drops / won't recover).
  const tryLeaveLowQFallback = useCallback((el: HTMLVideoElement) => {
    if (!showLowQFallbackRef.current) return
    const lq = lowQRef.current
    const playing = !!(lq && !lq.paused && lq.currentTime > 0)
    const lqPos = playing ? lq!.currentTime : displayTimeRef.current
    const mainTarget = playModeRef.current === 'mux' ? Math.max(0, lqPos - muxStartRef.current) : lqPos
    let bufferedAhead = 0
    for (let i = 0; i < el.buffered.length; i++) {
      if (el.buffered.start(i) <= mainTarget + 0.5 && el.buffered.end(i) > mainTarget) {
        bufferedAhead = el.buffered.end(i) - mainTarget
        break
      }
    }
    if (bufferedAhead < 3) return
    if (playing) {
      try { el.currentTime = mainTarget } catch { /* ignore */ }
      setDisplayTime(lqPos)
      displayTimeRef.current = lqPos
    }
    showLowQFallbackRef.current = false
    setShowLowQFallback(false)
    lq?.pause()
  }, [])

  const onProgress = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    const el = activeVideoEl()
    if (!el) return
    setMainBufferPct(getBufferPct(el))
    if (playModeRef.current === 'mux') syncMuxDurationFromElement(el)
    // Leave LQ fallback once main has >= 3s buffered ahead of the live resume position.
    tryLeaveLowQFallback(el)
  }, [syncMuxDurationFromElement, tryLeaveLowQFallback])

  const onCanPlay = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    gotDataRef.current = true
    if (stallTimerRef.current) { clearTimeout(stallTimerRef.current); stallTimerRef.current = null }
    stallRecoverCountRef.current = 0
    setError(null)
    tryLeaveLowQFallback(e.currentTarget)
  }, [tryLeaveLowQFallback])

  // Re-kick the current stream at its current position when it stalls with no error event.
  // Counts attempts so a permanently-dead stream eventually surfaces a message instead of
  // looping forever (issue #3: silent stall, no restart, no message).
  const recoverFromStall = useCallback(() => {
    const el = activeVideoEl()
    if (!el || el.paused) return
    if (currentIdRef.current !== videoId) return
    const mode = playModeRef.current
    const at = displayTimeRef.current
    stallAnchorTimeRef.current = at
    stallRecoverCountRef.current += 1
    console.warn(`[Player] stall watchdog firing mode=${mode} at=${at.toFixed(1)} attempt=${stallRecoverCountRef.current}`)
    if (stallRecoverCountRef.current > MAX_STALL_RECOVERIES) {
      stallRecoverCountRef.current = 0
      setError('Playback stalled — press play to retry')
      setLoading(false)
      setUpgrading(false)
      return
    }
    setError(null)
    setLoading(true)
    if (mode === 'mux') {
      setLoadingStep('Stream stalled — reconnecting (yt-dlp mux)…')
      doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, at)
    } else if (mode === 'proxy' && infoRef.current) {
      setLoadingStep('Stream stalled — reconnecting (direct stream)…')
      resumeAtRef.current = at
      doStartProxy(videoId, infoRef.current)
    } else if (mode === 'local') {
      setLoadingStep('Playback stalled — reopening file…')
      doStartLocal(videoId, at)
    } else {
      // Unknown/other mode: nudge the element to kick the decode pipeline.
      setLoading(false)
      try { el.currentTime = el.currentTime + 0.01 } catch { /* ignore */ }
      el.play().catch(() => {})
    }
  }, [videoId, doStartMux, doStartProxy, doStartLocal])

  const armStallWatchdog = useCallback(() => {
    if (stallTimerRef.current) return
    stallAnchorTimeRef.current = displayTimeRef.current
    stallTimerRef.current = window.setTimeout(() => {
      stallTimerRef.current = null
      const el = activeVideoEl()
      if (!el || el.paused) return
      // Recovered on its own: time advanced, or the element now has playable data ahead.
      if (Math.abs(displayTimeRef.current - stallAnchorTimeRef.current) > 0.75) return
      if (el.readyState >= 3) return
      recoverFromStall()
    }, STALL_TIMEOUT_MS) as unknown as number
  }, [recoverFromStall])

  useEffect(() => () => { if (stallTimerRef.current) clearTimeout(stallTimerRef.current) }, [])

  const onMainVideoWaiting = useCallback((e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (e.currentTarget !== activeVideoEl()) return
    if (showLowQFallbackRef.current) return
    if (sourceChangingRef.current) return
    const lq = lowQRef.current
    const t = displayTimeRef.current
    // Prefer an instant low-quality fallback if one is already buffered at this position.
    if (lq && lowQSrcRef.current) {
      const buf = lq.buffered
      for (let i = 0; i < buf.length; i++) {
        if (t >= buf.start(i) && t <= buf.end(i)) {
          showLowQFallbackRef.current = true
          setShowLowQFallback(true)
          try { lq.currentTime = t } catch { /* ignore */ }
          lq.play().catch(() => {})
          return
        }
      }
    }
    // No instant fallback — arm the watchdog so a hung stream self-heals instead of freezing.
    armStallWatchdog()
  }, [armStallWatchdog])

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
        resumeAtRef.current = displayTimeRef.current
        setLoadingStep('yt-dlp mux failed — trying direct stream…')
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
        setLoadingStep('Bandcamp stream failed — trying direct stream…')
        doStartProxy(videoId, infoRef.current)
      } else {
        setError('Could not play track')
        setLoading(false)
        setUpgrading(false)
      }
      return
    }

    if (mode === 'mpv') {
      mpvFailedRef.current = true
      setError('Could not play video — all sources failed (Invidious, yt-dlp, MPV)')
      setLoading(false)
      setUpgrading(false)
      return
    }

    if (mode === 'lq') {
      lqFailedRef.current = true
      if (queuedCurrent) {
        void handleUnavailableTrack('Track unavailable.', queuedCurrent.title, queuedCurrent.author || '')
        return
      }
      setError('Could not play video')
      setLoading(false)
      setUpgrading(false)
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
      const wait = attempt
      setLoadingStep(`Direct stream error — retry ${attempt}/${MAX_RETRIES} in ${wait}s…`)
      setTimeout(() => {
        if (currentIdRef.current !== videoId) return
        const info = infoRef.current
        if (info) doStartProxy(videoId, info)
      }, 1000 * attempt)
      return
    }

    if (mode === 'proxy' && !muxFailedRef.current) {
      retryCountRef.current = 0
      setLoadingStep('Direct stream exhausted — switching to yt-dlp mux…')
      doStartMux(videoId, qualityRef.current > 360 ? qualityRef.current : 720, displayTimeRef.current)
      return
    }

    // LQ fallback — last resort before giving up
    if (!lqFailedRef.current && lqStatusRef.current === 'done') {
      lqFailedRef.current = true
      setError(null)
      setLoading(true)
      setUpgrading(false)
      setLoadingStep('All streams failed — trying low-quality fallback…')
      doStartLq(videoId, displayTimeRef.current)
      return
    }

    if (queuedCurrent) {
      void handleUnavailableTrack('Track unavailable on YouTube.', queuedCurrent.title, queuedCurrent.author || '')
      return
    }

    setError('Could not play video')
    setLoading(false)
    setUpgrading(false)
  }, [videoId, doStartProxy, doStartMux, doStartLq, doStartMpv, handleUnavailableTrack, queuedCurrent])

  /**
   * Promote the already-preloaded idle <video> to active when `target` is the
   * track we prefetched (`preparedNextIdRef`). The queue must already point at
   * `target`. Returns true on a seamless swap (no teardown/reload), false when
   * nothing is preloaded for `target` (caller falls back to the normal load
   * path). Shared by natural track-end (onEnded) and manual Next.
   */
  function promotePreloaded(target: QueueItem | null): boolean {
    const preloadedInfo = preloadInfoRef.current
    if (!target || preparedNextIdRef.current !== target.videoId || !preloadedInfo) return false

    skipFullLoadRef.current = target.videoId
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
    activatePlayer(target.videoId, playerSnapshotFromInfo(preloadedInfo))
    if (preloadedInfo.subtitles?.length) setSubtitles(preloadedInfo.subtitles ?? [])

    const oldEl = inactiveVideoEl()
    if (oldEl) {
      oldEl.pause()
      try {
        oldEl.removeAttribute('src')
        oldEl.load()
      } catch { /* ignore */ }
    }
    return true
  }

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
      goToNext()
      const nextQueue = useQueueStore.getState()
      const advanced = idxBefore !== nextQueue.queueIndex

      // Seamless handoff: if we advanced onto the already-preloaded track, promote
      // the idle <video> element instead of tearing it down and reloading.
      if (
        advanced
        && upcoming
        && nextQueue.queue[nextQueue.queueIndex]?.videoId === upcoming.videoId
        && promotePreloaded(upcoming)
      ) {
        return
      }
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
    setForceVideoChrome(false)
    setPreferMusicChrome(true)
    useCategoryPanel.getState().setSidebarOpen(false)
    const info = videoInfoState || infoRef.current
    if (info) {
      activatePlayer(videoId, { ...playerSnapshotFromInfo(info), mediaKind: 'music', isMusicVideo: false })
    } else {
      activatePlayer(videoId, { mediaKind: 'music', isMusicVideo: false })
    }
  }

  function handleExitMusicChrome() {
    setForceVideoChrome(true)
    setPreferMusicChrome(false)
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
        if (lowQSrcRef.current) try { lowQRef.current && (lowQRef.current.currentTime = time) } catch { /* ignore */ }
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
      if (lowQSrcRef.current) try { lowQRef.current && (lowQRef.current.currentTime = time) } catch { /* ignore */ }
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

  function handleCaptionLanguageSelect(label: string | null) {
    if (!label) {
      disableCaptions()
      return
    }
    setPreferredSubLabel(label)
    setActiveSubLabel(label)
  }

  function toggleFullscreen() {
    const currentCss = usePlayerStore.getState().cssFullscreen
    const host = containerRef.current ?? document.documentElement
    const isCurrentlyFullscreen = !!document.fullscreenElement || currentCss

    if (!isCurrentlyFullscreen) {
      // requestFullscreen rejects asynchronously (gesture/permission denied), so a
      // synchronous try/catch can't see it - handle the promise to keep the CSS fallback live.
      const req = (host as HTMLElement).requestFullscreen?.()
      if (req && typeof req.then === 'function') {
        req.then(() => setCssFullscreen(false)).catch((e) => {
          console.warn('[Player] requestFullscreen failed', e)
          setCssFullscreen(true)
        })
      } else {
        // No browser fullscreen API available - use CSS fullscreen.
        setCssFullscreen(true)
      }
    } else {
      // Exit fullscreen (both browser and CSS)
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch((e) => {
          console.warn('[Player] exitFullscreen failed', e)
        })
      }
      setCssFullscreen(false)
    }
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
    if (isMobileViewport || openMenu) return
    bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)
  }

  function onMouseLeave(e: MouseEvent<HTMLDivElement>) {
    if (isMobileViewport || openMenu) return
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

    if (side !== 'center') {
      if (!IS_MOBILE_UA) return
      // Any number of side taps: 5s per tap (already seeked immediately on desktop center;
      // this path handles paused-state side taps that went through the timer)
      const seconds = count * 5
      doSeek(displayTimeRef.current + (side === 'left' ? -seconds : seconds))
      setSeekRipple({ side, seconds })
      window.setTimeout(() => setSeekRipple(null), 600)
      bumpControlsVisibility(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
      return
    }

    if (count >= 2) {
      if (!musicNowPlayingGestures) toggleFullscreen()
      bumpControlsVisibility()
      return
    }

    // center single tap
    // Mobile / touch (video AND music cover art): a tap on the picture only reveals the
    // chrome (controls + scrubber) — it never plays/pauses. Play/pause is the center button's
    // job; edge taps still seek. Applies to both the video app and ytmusic.
    if (compactControlLayout) {
      bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
      return
    }

    const el = activeVideoEl()
    setPlayPulseIcon(el?.paused ? 'play' : 'pause')
    togglePlay()
    setPlayPulse(true)
    window.setTimeout(() => setPlayPulse(false), 800)
    bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)
  }

  function resolveVideoSideSeekSequence() {
    videoSideTapCountRef.current = 0
    if (videoSideTapTimerRef.current) {
      clearTimeout(videoSideTapTimerRef.current)
      videoSideTapTimerRef.current = null
    }
    setSeekRipple(null)
  }

  function handleVideoSideSeekClick(side: 'left' | 'right', e: React.MouseEvent) {
    e.stopPropagation()
    if (!IS_MOBILE_UA) return
    if ((e.target as HTMLElement).closest('[data-controls]')) return
    if (openMenu) {
      setOpenMenu(null)
      if (compactControlLayout) scheduleControlsHide(MOBILE_CONTROL_HIDE_MS)
      return
    }
    // Reset count when switching sides
    if (videoSideTapSideRef.current !== side && videoSideTapCountRef.current > 0) {
      videoSideTapCountRef.current = 0
      setSeekRipple(null)
    }
    videoSideTapSideRef.current = side
    videoSideTapCountRef.current++

    const SEEK_PER_TAP = 5
    doSeek(displayTimeRef.current + (side === 'left' ? -SEEK_PER_TAP : SEEK_PER_TAP))
    setSeekRipple({ side, seconds: videoSideTapCountRef.current * SEEK_PER_TAP })

    if (videoSideTapTimerRef.current) clearTimeout(videoSideTapTimerRef.current)
    videoSideTapTimerRef.current = window.setTimeout(resolveVideoSideSeekSequence, 600)
    bumpControlsVisibility(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
  }

  // Unified tap handler on the container — all clicks bubble up here.
  // data-controls attribute on the controls bar lets us filter those out.
  function handleContainerClick(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('[data-video-stage]') && !pausedRef.current) return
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

    // Desktop center click: immediate play/pause (no timer delay needed)
    if (side === 'center' && !compactControlLayout && !musicNowPlayingGestures) {
      if (tapTimerRef.current) { clearTimeout(tapTimerRef.current); tapTimerRef.current = null }
      tapCountRef.current = 0
      const el = activeVideoEl()
      setPlayPulseIcon(el?.paused ? 'play' : 'pause')
      togglePlay()
      setPlayPulse(true)
      window.setTimeout(() => setPlayPulse(false), 800)
      bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)
      return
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
        case 'ArrowLeft': case 'j': e.preventDefault(); doSeek(displayTimeRef.current - 5); break
        case 'ArrowRight': case 'l': e.preventDefault(); doSeek(displayTimeRef.current + 5); break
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
            className="pointer-events-auto absolute bottom-full right-0 z-[35] mb-1 flex flex-col items-center rounded-panel border border-white/12 bg-black/92 px-2 pb-2 pt-2 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-sm"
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

  const mobileSettingsModalMaxHeight = effectiveFullscreen ? 'min(82vh, 38rem)' : 'min(76vh, 34rem)'
  // In CSS fullscreen the player wrapper sits at z-[490] (App.tsx), above body-level fixed elements (z-[360]).
  // Portal modals into the player container so they stack inside the same context above the control bar (z-10).
  const portalHost = typeof document === 'undefined' ? null
    : document.fullscreenElement
    ?? (cssFullscreen ? (containerRef.current ?? document.body) : document.body)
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
          className="flex w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-sheet border border-white/12 bg-[rgba(4,9,18,0.96)] shadow-[0_28px_80px_rgba(0,0,0,0.58)] backdrop-blur-xl"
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
                  {lqStatus !== 'none' && (
                    <PlayerMenuItem
                      onClick={() => { doStartLq(videoId, displayTimeRef.current); setOpenMenu(null) }}
                      active={playMode === 'lq'}
                      disabled={lqStatus !== 'done'}
                      tone="accent"
                    >
                      <span className="flex flex-col items-start gap-0.5">
                        <span className="font-medium lowercase">lq</span>
                        <span className="text-[10px] text-white/48">
                          {lqStatus === 'done' ? 'Low-quality local file' : lqStatus === 'downloading' ? 'Downloading…' : 'Download failed'}
                        </span>
                      </span>
                      {playMode === 'lq' ? <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-zinc-300">Live</span>
                        : lqStatus === 'done' ? <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-zinc-300">Ready</span>
                        : null}
                    </PlayerMenuItem>
                  )}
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
                  <div className="flex max-h-[min(40vh,16rem)] flex-col gap-1 overflow-y-auto">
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
                      className="flex w-full items-center justify-start rounded-card border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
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
                        buttonClassName="!w-full !justify-center !rounded-card !border-white/14 !bg-black/35 !px-3 !py-2.5 !text-[12px] !text-white/88 hover:!border-accent/35"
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

              {watchExternalLinks && (watchExternalLinks.bandcampUrl || watchExternalLinks.patreonUrl || watchExternalLinks.otherLinks?.length) ? (
                <div>
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Links</div>
                  <div className="flex flex-col gap-1">
                    {watchExternalLinks.bandcampUrl ? (
                      <a
                        href={watchExternalLinks.bandcampUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-start justify-between rounded-card border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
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
                        className="flex w-full items-start justify-between rounded-card border border-transparent px-3 py-2.5 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                        onClick={() => setOpenMenu(null)}
                      >
                        <span className="flex flex-col items-start gap-0.5">
                          <span className="text-[13px] font-semibold text-white">Patreon</span>
                          <span className="text-[11px] text-white/55">Support link from video description</span>
                        </span>
                      </a>
                    ) : null}
                    {watchExternalLinks.otherLinks?.map((lnk) => (
                      <a
                        key={lnk.url}
                        href={lnk.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-start justify-between rounded-card border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                        onClick={() => setOpenMenu(null)}
                      >
                        <span className="flex min-w-0 flex-col items-start gap-0.5">
                          <span className="max-w-[11rem] truncate font-medium">{lnk.label || lnk.url}</span>
                          <span className="max-w-[11rem] truncate text-[10px] text-white/48">{lnk.url.replace(/^https?:\/\//, '')}</span>
                        </span>
                      </a>
                    ))}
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
          className="flex w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-sheet border border-white/12 bg-[rgba(4,9,18,0.96)] shadow-[0_28px_80px_rgba(0,0,0,0.58)] backdrop-blur-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
            <p className="text-[13px] font-semibold text-white/88">Subtitles</p>
            <button
              type="button"
              className="rounded-full border border-white/12 px-2.5 py-1 text-[10px] text-white/72 hover:text-white"
              onClick={() => setOpenMenu(null)}
            >
              Close
            </button>
          </div>
          <div className="flex max-h-[min(60vh,22rem)] flex-col gap-1 overflow-y-auto px-3 py-3">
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
    && !(hideVideoForMusic && !mini && !effectiveFullscreen)
    ? createPortal(
      <div
        className={`fixed left-0 right-0 z-[371] flex flex-col sm:flex-row ${isFullscreen ? 'top-0' : 'top-[calc(3.5rem+1px)]'}`}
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
          className="mb-0 flex max-h-[min(78dvh,32rem)] w-full max-w-md flex-col overflow-visible rounded-t-sheet border border-white/12 bg-[rgba(6,11,22,0.98)] shadow-[0_-20px_70px_rgba(0,0,0,0.55)] sm:mb-[84px] sm:max-h-[min(82dvh,34rem)] sm:rounded-sheet"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 overflow-hidden rounded-t-sheet border-b border-white/10 px-4 py-3 sm:rounded-t-sheet">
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
          isFullscreen ? 'h-[100dvh] w-screen overflow-hidden bg-black' : cssFullscreen ? 'h-full w-full overflow-hidden bg-black' : (miniMusicBar || (mini && bottomBar)) ? 'overflow-hidden' : ''
        }`}
      >
        <div
          ref={viewportRef}
          className={`relative bg-black ${effectiveFullscreen ? 'h-full w-full overflow-hidden rounded-none' : (miniMusicBar || (mini && bottomBar)) ? 'overflow-hidden rounded-none' : mini ? 'overflow-hidden rounded-panel' : embeddedWatchOverlay ? 'mx-auto w-full max-w-[min(100%,calc(68vh*16/9))] overflow-hidden rounded-none' : 'overflow-hidden rounded-none'}`}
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
      {(loading || (upgrading && !showLowQFallback) || error) && !miniMusicBar && (
        <div className={`absolute inset-0 z-[11] flex items-center justify-center ${error && (fallbackSuggestion?.bandcamp_url || streamError) ? 'pointer-events-auto' : 'pointer-events-none'}`}>
          {displayCover && !showMusicShell && (!error || streamError) && !gotDataRef.current && (
            mini && onMaximize ? (
              <button
                type="button"
                aria-label="Expand player"
                className="pointer-events-auto absolute inset-0 h-full w-full border-0 bg-transparent p-0"
                onClick={onMaximize}
              >
                <img src={displayCover} alt="" className="h-full w-full object-contain" />
              </button>
            ) : (
              <img src={displayCover} alt="" className="absolute inset-0 h-full w-full object-contain" />
            )
          )}
          {!error ? (
            <>
              <div
                className="w-10 h-10 rounded-full border-2 border-white/20 border-t-accent"
                style={{ animation: 'player-spinner 0.9s linear infinite' }}
              />
              {loadingLog.length > 0 && (
                <div className={`absolute left-3 right-3 flex flex-col items-start gap-[2px] pointer-events-none select-none ${mini ? 'bottom-[8%]' : 'bottom-20'}`}>
                  {loadingLog.slice(-10).map((line, i, arr) => {
                    const isLast = i === arr.length - 1
                    return (
                      <span
                        key={i}
                        className={`rounded px-2 py-[2px] text-[10px] font-mono leading-snug backdrop-blur-sm transition-opacity ${
                          isLast
                            ? 'bg-black/65 text-white/90 font-semibold'
                            : i >= arr.length - 3
                            ? 'bg-black/40 text-white/45'
                            : 'bg-black/25 text-white/25'
                        }`}
                      >
                        {isLast ? '▶ ' : '✓ '}{line}
                      </span>
                    )
                  })}
                </div>
              )}
            </>
          ) : (
            <div className={`pointer-events-auto flex flex-col items-center gap-3 text-center px-6 py-5 rounded-xl max-w-sm w-full ${streamError ? 'bg-black/70' : ''}`}>
              {streamError?.bot_detected && (
                <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6 text-warning shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
                </svg>
              )}
              <p className="text-danger text-[12px] whitespace-pre-line leading-relaxed">{error}</p>
              {loadingLog.length > 0 && (
                <div className="w-full flex flex-col items-start gap-[2px] mt-1 border-t border-white/10 pt-2">
                  {loadingLog.slice(-10).map((line, i, arr) => (
                    <span
                      key={i}
                      className={`text-left text-[10px] font-mono leading-snug ${
                        i === arr.length - 1 ? 'text-white/60' : 'text-white/30'
                      }`}
                    >
                      {i === arr.length - 1 ? '✕ ' : '✓ '}{line}
                    </span>
                  ))}
                </div>
              )}
              {fallbackSuggestion?.bandcamp_url ? (
                <a
                  href={fallbackSuggestion.bandcamp_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border border-white/16 bg-black/55 px-3 py-1.5 text-[11px] font-medium text-white transition-colors hover:border-white/28 hover:text-accent"
                >
                  Open Bandcamp fallback
                </a>
              ) : null}
            </div>
          )}
        </div>
      )}

      {upgrading && showLowQFallback && !miniMusicBar && (
        <div className="absolute top-2 right-2 z-[6] rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white/80 pointer-events-none select-none">
          Upgrading to HD…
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
          style={effectiveFullscreen ? { top: fullscreenSafeTop } : undefined}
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
              !mini && !musicVideo ? (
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
              ) : musicVideo ? (
                <button
                  type="button"
                  className="rounded-full border border-amber-300/30 bg-amber-500/15 px-2 py-1 text-[10px] font-medium uppercase tracking-[0.18em] text-amber-200 transition-colors hover:border-amber-300/60 hover:bg-amber-500/25 sm:text-[11px]"
                  title="Video type options"
                  aria-label="Video type options"
                  onClick={() => toggleMenu('videoType')}
                >
                  Music Video
                </button>
              ) : null
            ) : null}
          </div>
          {effectiveFullscreen && !mini && shellTrackTitle ? (
            <span className="min-w-0 flex-1 self-center truncate px-1 text-sm font-semibold text-white/90 drop-shadow">
              {shellTrackTitle}
            </span>
          ) : null}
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
            (watchExternalLinks.bandcampUrl || watchExternalLinks.patreonUrl || watchExternalLinks.otherLinks?.length) ? (
              <div className="relative flex flex-col items-end">
                <CornerActionButton
                  large
                  title="Links from the video description"
                  ariaLabel="Links from the video description"
                  onClick={() => toggleMenu('watchLinks')}
                  active={openMenu === 'watchLinks'}
                >
                  <CreatorLinksIcon className="h-[22px] w-[22px] sm:h-6 sm:w-6" />
                </CornerActionButton>
                {openMenu === 'watchLinks' ? (
                  <PlayerMenu placement="below" className="w-[14rem]">
                    <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">
                      Links
                    </div>
                    <div className="flex flex-col gap-1">
                      {watchExternalLinks.bandcampUrl ? (
                        <a
                          href={watchExternalLinks.bandcampUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex w-full items-start justify-between rounded-card border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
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
                          className="flex w-full items-start justify-between rounded-card border border-transparent px-3 py-2.5 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                          onClick={() => setOpenMenu(null)}
                        >
                          <span className="flex flex-col items-start gap-0.5">
                            <span className="text-[13px] font-semibold text-white">Patreon</span>
                            <span className="text-[11px] text-white/55">Support link from video description</span>
                          </span>
                        </a>
                      ) : null}
                      {watchExternalLinks.otherLinks?.map((lnk) => (
                        <a
                          key={lnk.url}
                          href={lnk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex w-full items-start justify-between rounded-card border border-transparent px-3 py-2 text-left text-[12px] text-white/78 transition-colors hover:border-white/10 hover:bg-white/6 hover:text-white"
                          onClick={() => setOpenMenu(null)}
                        >
                          <span className="flex min-w-0 flex-col items-start gap-0.5">
                            <span className="max-w-[11rem] truncate font-medium">{lnk.label || lnk.url}</span>
                            <span className="max-w-[11rem] truncate text-[10px] text-white/48">{lnk.url.replace(/^https?:\/\//, '')}</span>
                          </span>
                        </a>
                      ))}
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
            : effectiveFullscreen
              ? 'h-full w-full max-h-full max-w-full'
              : embeddedWatchOverlay && !mini
                ? 'aspect-video w-full shrink-0'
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
          onWaiting={onMainVideoWaiting}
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
          onWaiting={onMainVideoWaiting}
          onPlay={() => setPaused(false)}
          onPause={() => setPaused(true)}
          playsInline
          autoPlay
        />
        {/* Low-quality concurrent stream: storyboard previews + buffering fallback. z-[2] keeps it below all UI overlays. */}
        <video
          ref={lowQRef}
          className={`absolute inset-0 block h-full w-full bg-black object-contain object-center z-[2] transition-opacity duration-150 ${
            showLowQFallback ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          playsInline
          muted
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
              onClick={(e) => {
                e.stopPropagation()
                // Mobile / touch: tapping the picture only toggles the chrome (controls +
                // scrubber), it never plays/pauses. Use the center button for play/pause.
                if (compactControlLayout) {
                  if (controlsVisible) {
                    setShowControls(false)
                    clearHideTimer()
                  } else {
                    bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                  }
                  return
                }
                togglePlay()
                bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)
              }}
            >
              {IS_MOBILE_UA ? (
                <button
                  type="button"
                  className="flex h-full min-h-0 w-full touch-manipulation items-stretch justify-center border-0 bg-transparent p-0 active:bg-white/10"
                  aria-label="Seek backward; multiple taps seek more"
                  onClick={(e) => handleVideoSideSeekClick('left', e)}
                />
              ) : <div />}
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
                  className="relative touch-manipulation flex h-[clamp(2.35rem,14vmin,3.5rem)] w-[clamp(2.35rem,14vmin,3.5rem)] shrink-0 items-center justify-center rounded-full bg-black/50 text-[clamp(1.05rem,5.5vmin,1.35rem)] leading-none text-white shadow-[0_10px_32px_rgba(0,0,0,0.5)] backdrop-blur-sm transition-colors hover:text-accent"
                  onClick={(e) => {
                    e.stopPropagation()
                    bumpControlsVisibility(compactControlLayout ? MOBILE_CONTROL_HIDE_MS : DESKTOP_CONTROL_HIDE_MS)
                    togglePlay()
                  }}
                  title={paused ? 'Play' : 'Pause'}
                >
                  <svg
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    viewBox="0 0 100 100"
                    fill="none"
                    aria-hidden
                  >
                    {/* Outer ring: lowQ buffer — replaces border-white/20 */}
                    <circle cx="50" cy="50" r="47" stroke="white" strokeOpacity="0.18" strokeWidth="3" />
                    <circle cx="50" cy="50" r="47" stroke="white" strokeOpacity="0.82" strokeWidth="3" strokeLinecap="round"
                      strokeDasharray={`${2 * Math.PI * 47}`}
                      strokeDashoffset={`${2 * Math.PI * 47 * (1 - lowQBufferPct)}`}
                      transform="rotate(-90 50 50)"
                      style={{ transition: 'stroke-dashoffset 0.5s ease' }}
                    />
                    {/* Inner ring: main quality buffer */}
                    <circle cx="50" cy="50" r="40" stroke="var(--color-accent)" strokeOpacity="0.2" strokeWidth="3" />
                    <circle cx="50" cy="50" r="40" stroke="var(--color-accent)" strokeOpacity="0.85" strokeWidth="3" strokeLinecap="round"
                      strokeDasharray={`${2 * Math.PI * 40}`}
                      strokeDashoffset={`${2 * Math.PI * 40 * (1 - mainBufferPct)}`}
                      transform="rotate(-90 50 50)"
                      style={{ transition: 'stroke-dashoffset 0.5s ease' }}
                    />
                  </svg>
                  <PlayPauseIcon paused={paused} className="h-[1.2em] w-[1.2em]" playClassName="ml-[0.05em] h-[1.2em] w-[1.2em]" />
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
              {IS_MOBILE_UA ? (
                <button
                  type="button"
                  className="flex h-full min-h-0 w-full touch-manipulation items-stretch justify-center border-0 bg-transparent p-0 active:bg-white/10"
                  aria-label="Seek forward; multiple taps seek more"
                  onClick={(e) => handleVideoSideSeekClick('right', e)}
                />
              ) : <div />}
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
                previewVideoRef={lowQRef}
                onSeekCommit={doSeek}
                chapters={watchTimestamps ?? undefined}
                onTrackPointerDown={() => {
                  if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
                bufferedPct={mainBufferPct}
              />
              </div>
            </div>
            ) : null}
          </>
        ) : null}
        {activeCueHtml && !hideVideoForMusic ? (
          <div
            className="pointer-events-none absolute inset-x-0 z-[20] flex justify-center px-3"
            style={{ bottom: controlsVisible ? '5rem' : '1rem', transition: 'bottom 0.2s ease-in-out' }}
          >
            <span
              className="max-w-[92%] rounded-sm bg-black/80 px-2 py-0.5 text-center text-white shadow"
              style={{ fontSize: 'clamp(16px, 2.8vmin, 22px)', lineHeight: '1.4' }}
              dangerouslySetInnerHTML={{ __html: activeCueHtml }}
            />
          </div>
        ) : null}
      </div>
      {/* Music "now playing" stage when video is hidden (full player). */}
      {hideVideoForMusic && !mini && !effectiveFullscreen && showMusicShell ? (
        <div className="relative z-[2] flex w-full flex-col" style={{ minHeight: 'min(58vh, 38rem)' }}>
          {/* Art area */}
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-6 py-6">
            <div
              className="relative overflow-hidden rounded-sheet shadow-[0_24px_72px_rgba(0,0,0,0.72)]"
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
                            ? 'bg-music/15 text-music'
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
                      className="flex h-11 w-11 items-center justify-center rounded-full bg-music text-on-accent shadow-[0_10px_24px_rgba(0,0,0,0.35)] transition-transform hover:scale-105 hover:bg-music-hover hover:text-on-accent hover:brightness-100 active:scale-95"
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
                            : 'bg-music/15 text-music'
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
      ) : hideVideoForMusic && !mini && !effectiveFullscreen ? (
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
            <PlayPauseIcon
              paused={playPulseIcon === 'play'}
              className="h-10 w-10"
              playClassName="ml-1 h-10 w-10"
            />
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
              previewVideoRef={lowQRef}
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
            showMusicShell && hideVideoForMusic && !mini && !effectiveFullscreen ? 'hidden' :
            (miniMusicBar || (mini && bottomBar))
              ? 'relative border-t border-white/[0.07] bg-black px-1.5 pb-0.5 pt-1 sm:px-2 sm:pt-1.5'
              : compactSeekStripInControlsRef
                ? 'border-t border-white/10 bg-black/55 backdrop-blur-sm px-2 pb-0 pt-0 sm:px-2.5 sm:pb-0 sm:pt-0'
                : miniVideoUnobtrusiveBottomChrome
                  ? 'border-t-0 bg-transparent p-0 shadow-none backdrop-blur-none'
                  : `${musicVideo && !mini && showVideoStageControls ? 'border-t-0' : 'border-t border-white/10'} bg-black/55 backdrop-blur-sm px-2 pt-1.5 sm:px-2.5 sm:pt-2`
          } ${controlsVisible ? 'pointer-events-none opacity-100' : 'pointer-events-none opacity-0'}`}
          style={{
            paddingBottom: effectiveFullscreen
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
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-music p-0 text-on-accent shadow-none transition-all hover:bg-music-hover hover:scale-[1.03] hover:text-on-accent hover:brightness-100 active:scale-[0.97]"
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
                              window.location.href = musicArtistPath(artistName)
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
                  <MusicDockSkipBackIcon className="h-[26px] w-[26px]" />
                </button>
                <button
                  type="button"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-music text-on-accent shadow-none transition-all duration-150 hover:scale-[1.03] hover:bg-music-hover hover:text-on-accent hover:brightness-100 active:scale-[0.98]"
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
                    repeatMode === 'off' ? 'text-white/45 hover:text-white' : 'text-music hover:text-music'
                  }`}
                  title={
                    repeatMode === 'off' ? 'Repeat off' : repeatMode === 'all' ? 'Repeat queue' : 'Repeat one'
                  }
                  aria-label="Repeat mode"
                  onClick={() => cycleRepeat()}
                >
                  <MusicDockRepeatIcon mode={repeatMode} />
                </button>
                <button
                  type="button"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 transition-colors ${
                    radioActive ? 'text-music hover:text-music' : 'text-white/45 hover:text-white'
                  }`}
                  title={radioActive ? 'Radio on — auto-playing similar tracks' : 'Start radio from this track'}
                  aria-label="Radio"
                  aria-pressed={radioActive}
                  onClick={() => setRadioActive(!radioActive)}
                >
                  <Radio className="h-[26px] w-[26px]" aria-hidden="true" />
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
                  previewVideoRef={lowQRef}
                onSeekCommit={doSeek}
                chapters={watchTimestamps ?? undefined}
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
                    className={`flex min-w-[8.5rem] max-w-[13rem] shrink-0 items-center justify-start gap-2 rounded-panel border px-2.5 py-2 text-left transition-colors ${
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
                  previewVideoRef={lowQRef}
                onSeekCommit={doSeek}
                chapters={watchTimestamps ?? undefined}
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
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white/80 transition-colors duration-150 hover:bg-white/10 hover:text-white disabled:opacity-35"
                    onClick={handlePrevTrack}
                    title={hasPrevTrack ? 'Previous track' : 'Restart track'}
                    disabled={!canUsePrevTrack}
                  >
                    <MiniTransportIcon direction="prev" />
                  </button>
                ) : null}

                <button
                  className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white transition-colors duration-150 hover:bg-white/10 hover:text-accent"
                  onClick={togglePlay}
                  title={paused ? 'Play' : 'Pause'}
                >
                  <PlayPauseIcon paused={paused} className="h-[17px] w-[17px]" playClassName="ml-0.5 h-[17px] w-[17px]" />
                </button>

                {compactControlLayout ? renderInlineVolumeCluster() : null}

                {queuedCurrent ? (
                  <button
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white/80 transition-colors duration-150 hover:bg-white/10 hover:text-white disabled:opacity-35"
                    onClick={handleNextTrack}
                    title="Next track"
                    disabled={!hasNextTrack}
                  >
                    <MiniTransportIcon direction="next" />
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
                previewVideoRef={lowQRef}
                onSeekCommit={doSeek}
                chapters={watchTimestamps ?? undefined}
                onTrackPointerDown={() => bumpControlsVisibility(DESKTOP_CONTROL_HIDE_MS)}
                bufferedPct={mainBufferPct}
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
                previewVideoRef={lowQRef}
                onSeekCommit={doSeek}
                chapters={watchTimestamps ?? undefined}
                onTrackPointerDown={() => {
                  if (compactControlLayout) bumpControlsVisibility(MOBILE_CONTROL_HIDE_MS)
                }}
                bufferedPct={mainBufferPct}
              />
            </div>
          ) : null}
        <div className="flex w-full items-center pointer-events-none">
        <div
          data-controls-interactive=""
          className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto overflow-y-visible overscroll-x-contain pointer-events-auto [scrollbar-width:thin]"
        >
          {!showVideoStageControls ? (
            <>
              {queuedCurrent ? (
                <button
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white/80 transition-colors duration-150 hover:bg-white/10 hover:text-white disabled:opacity-35"
                  onClick={handlePrevTrack}
                  title={hasPrevTrack ? 'Previous track' : 'Restart track'}
                  disabled={!canUsePrevTrack}
                >
                  <MiniTransportIcon direction="prev" />
                </button>
              ) : null}

              <button
                className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white transition-colors duration-150 hover:bg-white/10 hover:text-accent"
                onClick={togglePlay}
                title={paused ? 'Play' : 'Pause'}
              >
                <PlayPauseIcon paused={paused} className="h-[17px] w-[17px]" playClassName="ml-0.5 h-[17px] w-[17px]" />
              </button>

              {compactControlLayout && !mini ? renderInlineVolumeCluster() : null}

              {queuedCurrent ? (
                <button
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white/80 transition-colors duration-150 hover:bg-white/10 hover:text-white disabled:opacity-35"
                  onClick={handleNextTrack}
                  title="Next track"
                  disabled={!hasNextTrack}
                >
                  <MiniTransportIcon direction="next" />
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
                className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white transition-colors duration-150 hover:bg-white/10 hover:text-accent"
                onClick={togglePlay}
                title={paused ? 'Play' : 'Pause'}
              >
                <PlayPauseIcon paused={paused} className="h-[17px] w-[17px]" playClassName="ml-0.5 h-[17px] w-[17px]" />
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
                className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-white transition-colors duration-150 hover:bg-white/10 hover:text-accent"
                onClick={togglePlay}
                title={paused ? 'Play' : 'Pause'}
              >
                <PlayPauseIcon paused={paused} className="h-[17px] w-[17px]" playClassName="ml-0.5 h-[17px] w-[17px]" />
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
                title={effectiveFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                ariaLabel="Fullscreen"
                onClick={toggleFullscreen}
                active={effectiveFullscreen}
                variant="bare"
                className="min-w-8 px-1"
              >
                <FullscreenIcon active={effectiveFullscreen} />
              </PlayerControlButton>
            </div>
          ) : null}

          {!mini &&
          compactControlLayout &&
          !showVideoStageControls &&
          !(showMusicShell && hideVideoForMusic && !musicVideo) ? (
            <PlayerControlButton
              title={effectiveFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              ariaLabel="Fullscreen"
              onClick={toggleFullscreen}
              active={effectiveFullscreen}
              variant="bare"
              className="min-w-8 px-1"
            >
              <FullscreenIcon active={effectiveFullscreen} />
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
                    <PlayerMenu className="flex max-h-[min(60vh,22rem)] w-[13rem] flex-col overflow-hidden">
                      <div className="mb-2 shrink-0 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/45">Captions</div>
                      <div className="flex flex-col gap-1 overflow-y-auto">
                        <PlayerMenuItem
                          onClick={() => { handleCaptionLanguageSelect(null); setOpenMenu(null) }}
                          active={activeSubLabel == null}
                        >
                          <span className="font-medium">Off</span>
                        </PlayerMenuItem>
                        {filterSubtitlesForDesktop(subtitles, activeSubLabel).map((s) => (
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
                title={effectiveFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                ariaLabel="Fullscreen"
                onClick={toggleFullscreen}
                active={effectiveFullscreen}
                variant="bare"
                className="min-w-8 px-1"
              >
                <FullscreenIcon active={effectiveFullscreen} />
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
        {!mini && typeof window !== 'undefined' && window.localStorage.getItem('ytfront_debug_hud') === '1' && (
          <div className="w-full px-2 py-1 font-mono text-[10px] text-text/70 bg-bg-2 border-t border-border">
            <div className="mb-1 flex gap-3">
              <div className="flex flex-1 flex-col gap-0.5">
                <span className="text-text/50">lowQ {Math.round(lowQBufferPct * 100)}%</span>
                <div className="h-1 w-full rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-white/55 transition-[width]" style={{ width: `${lowQBufferPct * 100}%` }} />
                </div>
              </div>
              <div className="flex flex-1 flex-col gap-0.5">
                <span className="text-accent/80">main {Math.round(mainBufferPct * 100)}%</span>
                <div className="h-1 w-full rounded-full bg-accent/20">
                  <div className="h-full rounded-full bg-accent/65 transition-[width]" style={{ width: `${mainBufferPct * 100}%` }} />
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0 leading-snug">
              <span>mode={playMode}</span>
              <span>muxStart={fmt(muxStartRef.current)}</span>
              <span>display={fmt(displayTime)}</span>
              <span>elT={slot0Ref.current ? fmt(slot0Ref.current.currentTime) : '--'}</span>
              <span>lqT={lowQRef.current ? fmt(lowQRef.current.currentTime) : '--'}</span>
              <span>lqDur={lowQRef.current ? (isFinite(lowQRef.current.duration) ? fmt(lowQRef.current.duration) : lowQRef.current.duration?.toFixed(0) ?? '--') : '--'}</span>
              <span>lqRS={lowQRef.current?.readyState ?? '--'}</span>
              <span>lqSrc={lowQSrcRef.current ? 'yes' : 'no'}</span>
              <span>fallback={showLowQFallback ? 'YES' : 'no'}</span>
              <span>ytdlp={ytdlpReady ? 'ready' : 'no'}</span>
              <span>upgrade={upgrading ? 'YES' : 'no'}</span>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
