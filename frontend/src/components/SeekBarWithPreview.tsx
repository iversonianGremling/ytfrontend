import React, { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Storyboard } from '../types'
import { fetchStoryboard, sbFrame, stripFrameIndices, timeToFrameIndex } from '../lib/storyboard'

function formatPreviewTime(s: number): string {
  if (!s || !isFinite(s)) return '0:00'
  s = Math.floor(s)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}

function clampTooltipCenterX(clientX: number, halfWidthPx: number) {
  const margin = 10
  const min = margin + halfWidthPx
  const max = (typeof window !== 'undefined' ? window.innerWidth : clientX + halfWidthPx * 2) - margin - halfWidthPx
  if (max < min) return clientX
  return Math.min(max, Math.max(min, clientX))
}

const FILMSTRIP_TILES = 9

function StoryboardThumb({
  sb,
  frameIdx,
  compact,
  filmstrip,
}: {
  sb: Storyboard
  frameIdx: number
  compact?: boolean
  filmstrip?: boolean
}) {
  const { url, col, row } = sbFrame(sb, frameIdx)
  const sw = sb.storyboardWidth
  const sh = sb.storyboardHeight
  const sizeClass = filmstrip
    ? 'h-11 w-[4.75rem] shrink-0 overflow-hidden rounded-sm bg-zinc-950'
    : compact
      ? 'h-[52px] w-[52px] shrink-0 overflow-hidden rounded-md border border-white/25 bg-black shadow-[0_8px_28px_rgba(0,0,0,0.55)]'
      : 'h-[72px] w-[128px] max-w-[min(128px,38vw)] overflow-hidden rounded-md border border-white/25 bg-black shadow-[0_8px_28px_rgba(0,0,0,0.55)] sm:h-[81px] sm:w-[144px] sm:max-w-[min(144px,42vw)]'
  return (
    <div
      className={`bg-no-repeat ${sizeClass}`}
      style={{
        backgroundImage: `url(${url})`,
        backgroundSize: `${sw * 100}% ${sh * 100}%`,
        backgroundPosition: `${sw > 1 ? (col / (sw - 1)) * 100 : 0}% ${sh > 1 ? (row / (sh - 1)) * 100 : 0}%`,
      }}
    />
  )
}

/** Static thumbnail when the API has no storyboard sprite sheet (still YouTube-like while scrubbing). */
function PosterThumb({ url, compact }: { url: string; compact?: boolean }) {
  return (
    <div
      className={
        compact
          ? 'h-[52px] w-[52px] shrink-0 overflow-hidden rounded-md border border-white/25 bg-black shadow-[0_8px_28px_rgba(0,0,0,0.55)]'
          : 'h-[72px] w-[128px] max-w-[min(128px,38vw)] overflow-hidden rounded-md border border-white/25 bg-black shadow-[0_8px_28px_rgba(0,0,0,0.55)] sm:h-[81px] sm:w-[144px] sm:max-w-[min(144px,42vw)]'
      }
    >
      <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />
    </div>
  )
}

export interface SeekBarWithPreviewProps {
  videoId: string
  duration: number
  displayTime: number
  isScrubbing: boolean
  progressPct: number
  onSeekInput: (time: number) => void
  onSeekCommit: (time: number) => void
  beginScrubbing: () => void
  endScrubbing: () => void
  /** Extra pointer handlers on the track (e.g. keep controls visible on mobile). */
  onTrackPointerDown?: () => void
  /** Scrub preview is portaled to `body`; use this so the player keeps chrome visible while the pointer is over the preview. */
  onScrubPreviewPortalHoverChange?: (hovering: boolean) => void
  /** Video / album art URL when storyboards are unavailable — shown while scrubbing (and on hover except music dock). */
  previewPosterUrl?: string | null
  /** Thin neutral track + white thumb (bottom music dock). Scrub preview only (no hover preview). */
  variant?: 'default' | 'musicDock' | 'transportChrome'
  /** Chapter timestamps to render as tick marks on the bar; active chapter label appears in the hover tooltip. */
  chapters?: Array<{ time: number; label: string }>
  /** Low-quality concurrent video element for live seek-preview frames (storyboard fallback). */
  previewVideoRef?: React.RefObject<HTMLVideoElement | null>
  /** Fraction (0-1) of video buffered — rendered as a lighter track segment. */
  bufferedPct?: number
}

export default function SeekBarWithPreview({
  videoId,
  duration,
  displayTime,
  isScrubbing,
  progressPct,
  onSeekInput,
  onSeekCommit,
  beginScrubbing,
  endScrubbing,
  onTrackPointerDown,
  onScrubPreviewPortalHoverChange,
  previewPosterUrl = null,
  variant = 'default',
  chapters,
  previewVideoRef,
  bufferedPct = 0,
}: SeekBarWithPreviewProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const portalHoverPropRef = useRef(onScrubPreviewPortalHoverChange)
  portalHoverPropRef.current = onScrubPreviewPortalHoverChange
  const draggingRef = useRef(false)
  const capturedPointerIdRef = useRef<number | null>(null)
  /** True for the whole gesture; `isScrubbing` from parent can lag one frame on touch. */
  const [scrubPointerActive, setScrubPointerActive] = useState(false)

  const [sb, setSb] = useState<Storyboard | null>(null)
  const [hoverSec, setHoverSec] = useState<number | null>(null)
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null)
  /** Always-mounted hidden video that stays loaded/seeked to previewTime (solves null-ref on conditional portal render). */
  const hiddenVidRef = useRef<HTMLVideoElement | null>(null)
  /** Video element rendered inside the tooltip portal for display. */
  const tooltipVidRef = useRef<HTMLVideoElement | null>(null)
  /** Pointer position while dragging — preview follows the finger/cursor (mobile YouTube-style). */
  const [scrubClient, setScrubClient] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (!isScrubbing) {
      setScrubClient(null)
      setScrubPointerActive(false)
    }
  }, [isScrubbing])

  useEffect(() => {
    const controller = new AbortController()
    fetchStoryboard(videoId, controller.signal).then((story) => {
      if (!controller.signal.aborted) setSb(story)
    })
    return () => controller.abort()
  }, [videoId])

  const posterOk = Boolean(previewPosterUrl && previewPosterUrl.length > 0)
  const scrubbingForPreview = isScrubbing || scrubPointerActive
  const previewTime = scrubbingForPreview ? displayTime : hoverSec
  const dockScrubOnly = variant === 'musicDock'
  const hasPreviewVideo = Boolean(previewVideoRef && !sb && !dockScrubOnly)

  // Keep both the hidden and tooltip preview videos seeked to previewTime.
  // Only reads src from previewVideoRef — never seeks the Player's live lowQ element.
  useEffect(() => {
    const src = previewVideoRef?.current?.src
    if (!src || previewTime == null || dockScrubOnly || sb) return
    for (const vid of [hiddenVidRef.current, tooltipVidRef.current]) {
      if (!vid) continue
      if (vid.src !== src) { vid.src = src; vid.load() }
      try { vid.currentTime = previewTime } catch { /* ignore */ }
    }
  }, [previewTime, previewVideoRef, sb, dockScrubOnly])

  const hasPosterOrSb = Boolean(sb || posterOk || hasPreviewVideo)
  /** While scrubbing, show the tooltip even before storyboards resolve (skeleton strip). */
  const showThumb = Boolean(
    duration > 0
    && previewTime != null
    && (scrubbingForPreview || (!dockScrubOnly && hoverSec != null))
    && (hasPosterOrSb || scrubbingForPreview),
  )

  useEffect(() => {
    if (!showThumb) portalHoverPropRef.current?.(false)
  }, [showThumb])

  useEffect(() => {
    if (scrubbingForPreview) portalHoverPropRef.current?.(false)
  }, [scrubbingForPreview])

  useEffect(() => () => {
    portalHoverPropRef.current?.(false)
  }, [])

  const previewLeftPct = duration > 0 && previewTime != null ? (previewTime / duration) * 100 : 0
  const frameIdx =
    sb && duration > 0 && previewTime != null ? timeToFrameIndex(sb, previewTime, duration) : 0
  const activeChapter =
    chapters && previewTime != null
      ? [...chapters].reverse().find((ch) => ch.time <= previewTime!)
      : null

  const followPointer = Boolean(scrubbingForPreview && scrubClient)
  const compactPreview = followPointer

  useLayoutEffect(() => {
    if (!showThumb) {
      setAnchor(null)
      return
    }
    if (scrubbingForPreview) {
      setAnchor(null)
      return
    }
    function sync() {
      const el = wrapRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0) return
      const x = rect.left + (previewLeftPct / 100) * rect.width
      setAnchor({ left: x, top: rect.top })
    }
    sync()
    window.addEventListener('scroll', sync, true)
    window.addEventListener('resize', sync)
    return () => {
      window.removeEventListener('scroll', sync, true)
      window.removeEventListener('resize', sync)
    }
  }, [showThumb, scrubbingForPreview, previewLeftPct, previewTime, duration])

  function releasePointerCaptureSafe(el: HTMLInputElement) {
    const id = capturedPointerIdRef.current
    if (id == null) return
    try {
      el.releasePointerCapture(id)
    } catch {
      /* not captured */
    }
    capturedPointerIdRef.current = null
  }

  function timeFromClientX(clientX: number): number | null {
    const el = wrapRef.current
    if (!el || !duration) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return null
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return ratio * duration
  }

  function updateHoverFromClientX(clientX: number) {
    const t = timeFromClientX(clientX)
    if (t != null) setHoverSec(t)
  }

  function applyScrubFromClientX(clientX: number) {
    const t = timeFromClientX(clientX)
    if (t != null) onSeekInput(t)
  }

  function handleRangePointerDown(e: ReactPointerEvent<HTMLInputElement>) {
    draggingRef.current = true
    setScrubPointerActive(true)
    setScrubClient({ x: e.clientX, y: e.clientY })
    beginScrubbing()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
      capturedPointerIdRef.current = e.pointerId
    } catch {
      capturedPointerIdRef.current = null
    }
  }

  function handleRangePointerEnd(e: ReactPointerEvent<HTMLInputElement>) {
    const wasTracking = draggingRef.current
    draggingRef.current = false
    setScrubPointerActive(false)
    releasePointerCaptureSafe(e.currentTarget)
    setScrubClient(null)
    // Commit seek BEFORE endScrubbing — prevents onTimeUpdate from snapping displayTime
    // back to the video's old position in the gap between state resets.
    if (wasTracking) {
      const t = timeFromClientX(e.clientX) ?? parseFloat(e.currentTarget.value)
      if (Number.isFinite(t)) onSeekCommit(t)
    }
    endScrubbing()
  }

  function handleRangeBlur(e: React.FocusEvent<HTMLInputElement>) {
    draggingRef.current = false
    setScrubPointerActive(false)
    releasePointerCaptureSafe(e.currentTarget)
    setScrubClient(null)
    endScrubbing()
  }

  function handleRangePointerMove(e: ReactPointerEvent<HTMLInputElement>) {
    // Dragging: follow pointer + scrub (YouTube-style miniature follows thumb).
    if (draggingRef.current || scrubPointerActive) {
      setScrubClient({ x: e.clientX, y: e.clientY })
      applyScrubFromClientX(e.clientX)
      return
    }
    if (variant === 'musicDock') return
    // Desktop hover: native <input type="range"> often keeps pointer events here — do not rely on the wrapper alone.
    if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
      updateHoverFromClientX(e.clientX)
    }
  }

  /** Filmstrip is wide; use a large half-width while scrubbing so clamp keeps it on-screen. */
  const tooltipHalfW = scrubbingForPreview ? 280 : compactPreview ? 28 : 72

  const tooltipPos =
    showThumb
      ? followPointer && scrubClient
        ? {
            left: clampTooltipCenterX(scrubClient.x, tooltipHalfW),
            top: scrubClient.y,
            transform: 'translate(-50%, calc(-100% - 10px))' as const,
          }
        : anchor
          ? {
              left: anchor.left,
              top: anchor.top,
              transform: 'translate(-50%, calc(-100% - 10px))' as const,
            }
          : null
      : null

  /** During drag, keep the portal non-interactive so it never steals moves from the range (capture is not always reliable). */
  const tooltipPointerEvents = scrubbingForPreview ? 'pointer-events-none' : 'pointer-events-auto'

  const tooltip =
    showThumb && tooltipPos && typeof document !== 'undefined'
      ? createPortal(
          <div
            data-seek-preview-tooltip=""
            className={`fixed z-[5000] flex flex-col gap-1 ${scrubbingForPreview ? 'items-stretch' : 'items-center'} ${tooltipPointerEvents}`}
            style={{ left: tooltipPos.left, top: tooltipPos.top, transform: tooltipPos.transform }}
            onPointerEnter={() => {
              if (scrubbingForPreview) return
              portalHoverPropRef.current?.(true)
            }}
            onPointerLeave={() => {
              if (scrubbingForPreview) return
              portalHoverPropRef.current?.(false)
            }}
          >
            {scrubbingForPreview && sb ? (
              <div className="flex max-w-[min(92vw,36rem)] gap-px overflow-hidden rounded-lg bg-black/90 p-px shadow-2xl ring-1 ring-white/10">
                {stripFrameIndices(sb, frameIdx, FILMSTRIP_TILES).map((fi, i) => (
                  <StoryboardThumb key={`${fi}-${i}`} sb={sb} frameIdx={fi} filmstrip />
                ))}
              </div>
            ) : scrubbingForPreview && !sb ? (
              <div className="flex h-11 max-w-[min(92vw,36rem)] items-center overflow-hidden rounded-lg bg-black/85 px-3 shadow-2xl ring-1 ring-white/10">
                <div className="h-1.5 w-full max-w-[14rem] animate-pulse rounded-full bg-white/20" />
              </div>
            ) : sb ? (
              <StoryboardThumb sb={sb} frameIdx={frameIdx} compact={compactPreview} />
            ) : hasPreviewVideo ? (
              <video
                ref={tooltipVidRef}
                className="rounded-lg shadow-2xl ring-1 ring-white/10"
                style={{ width: compactPreview ? 56 : 144, aspectRatio: '16/9', display: 'block', objectFit: 'cover' }}
                muted
                playsInline
                preload="auto"
              />
            ) : posterOk ? (
              <PosterThumb url={previewPosterUrl!} compact={compactPreview} />
            ) : null}
            {activeChapter ? (
              <span className="max-w-[min(92vw,18rem)] self-center truncate rounded bg-black/75 px-2 py-0.5 text-center text-[11px] font-medium text-white/95 shadow-md">
                {activeChapter.label}
              </span>
            ) : null}
            <span
              className={`self-center rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white/95 shadow-md ${
                scrubbingForPreview ? 'mt-0.5' : ''
              }`}
            >
              {formatPreviewTime(previewTime!)}
            </span>
          </div>,
          document.body,
        )
      : null

  return (
    <>
      {tooltip}
      {hasPreviewVideo && (
        <video ref={hiddenVidRef} style={{ display: 'none' }} muted playsInline preload="auto" />
      )}
      <div
        ref={wrapRef}
        className={`relative flex w-full cursor-pointer items-center ${variant === 'transportChrome' ? 'py-0' : 'py-0'}`}
        onPointerDown={onTrackPointerDown}
        onPointerMove={(e) => {
          if (draggingRef.current || scrubbingForPreview) {
            setScrubClient({ x: e.clientX, y: e.clientY })
            applyScrubFromClientX(e.clientX)
            return
          }
          if (variant === 'musicDock') return
          if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && !scrubbingForPreview) {
            updateHoverFromClientX(e.clientX)
          }
        }}
        onPointerEnter={(e) => {
          if (variant === 'musicDock') return
          if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && !scrubbingForPreview) {
            updateHoverFromClientX(e.clientX)
          }
        }}
        onPointerLeave={(e) => {
          if (variant === 'musicDock') return
          if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && !scrubbingForPreview && !draggingRef.current) {
            setHoverSec(null)
          }
        }}
      >
        <input
          type="range"
          className={`seek-bar relative z-10 w-full touch-none ${
            variant === 'musicDock' ? 'seek-bar-music-dock' : variant === 'transportChrome' ? 'seek-bar-transport-chrome' : ''
          }`}
          min={0}
          max={duration || 1}
          step={1}
          value={displayTime}
          onPointerDown={handleRangePointerDown}
          onPointerMove={handleRangePointerMove}
          onPointerLeave={(e) => {
            if (variant === 'musicDock') return
            if (!draggingRef.current && (e.pointerType === 'mouse' || e.pointerType === 'pen')) {
              setHoverSec(null)
            }
          }}
          onMouseMove={(e) => {
            if (variant === 'musicDock') return
            if (!draggingRef.current && !scrubPointerActive) updateHoverFromClientX(e.clientX)
          }}
          onMouseLeave={() => {
            if (variant === 'musicDock') return
            if (!draggingRef.current) setHoverSec(null)
          }}
          onPointerUp={handleRangePointerEnd}
          onPointerCancel={handleRangePointerEnd}
          onLostPointerCapture={(e) => {
            capturedPointerIdRef.current = null
            if (!draggingRef.current) return
            draggingRef.current = false
            setScrubPointerActive(false)
            setScrubClient(null)
            const t = parseFloat((e.currentTarget as HTMLInputElement).value)
            if (Number.isFinite(t)) onSeekCommit(t)
            endScrubbing()
          }}
          onBlur={handleRangeBlur}
          onInput={(e) => {
            onSeekInput(parseFloat((e.target as HTMLInputElement).value))
          }}
          onChange={(e) => {
            onSeekCommit(parseFloat((e.target as HTMLInputElement).value))
          }}
          style={{ '--progress': `${progressPct}%`, '--buffered': `${Math.max(progressPct, bufferedPct * 100).toFixed(2)}%` } as CSSProperties}
        />
        {chapters && duration > 0
          ? chapters.map((ch, i) => (
              <div
                key={i}
                aria-hidden
                className="pointer-events-none absolute top-1/2 z-[11] h-[10px] w-[2px] -translate-y-1/2 rounded-full bg-white/60"
                style={{ left: `${(ch.time / duration) * 100}%` }}
              />
            ))
          : null}
      </div>
    </>
  )
}
