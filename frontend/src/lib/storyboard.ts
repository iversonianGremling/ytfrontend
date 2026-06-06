import { api } from './api'
import type { Storyboard } from '../types'

function normalizeBoard(raw: unknown): Storyboard | null {
  if (!raw || typeof raw !== 'object') return null
  const x = raw as Record<string, unknown>
  const templateUrl = x.templateUrl ?? x.template_url
  if (typeof templateUrl !== 'string' || !templateUrl.length) return null
  const url = typeof x.url === 'string' ? x.url : ''
  return {
    url,
    templateUrl,
    width: Number(x.width) || 0,
    height: Number(x.height) || 0,
    count: Number(x.count) || 0,
    interval: Number(x.interval) || 0,
    storyboardWidth: Number(x.storyboardWidth ?? x.storyboard_width) || 1,
    storyboardHeight: Number(x.storyboardHeight ?? x.storyboard_height) || 1,
    storyboardCount: Number(x.storyboardCount ?? x.storyboard_count) || 0,
  }
}

function boardsFromPayload(data: unknown): Storyboard[] {
  if (data == null) return []
  if (Array.isArray(data)) {
    return data.map(normalizeBoard).filter((b): b is Storyboard => b != null)
  }
  if (typeof data !== 'object') return []
  const o = data as Record<string, unknown>
  const list = o.storyboards ?? o.storyboard
  if (!Array.isArray(list)) return []
  return list.map(normalizeBoard).filter((b): b is Storyboard => b != null)
}

/**
 * Pick a sprite tier that matches YouTube-style scrub previews: enough frames to be useful,
 * without always taking the finest grid (very large sprite sheets / slow first paint).
 */
export function pickPreviewSb(boards: Storyboard[]): Storyboard | null {
  if (!boards.length) return null
  const sorted = [...boards].sort((a, b) => (b.count || 0) - (a.count || 0))
  const legacy = boards.find((board) => board.height >= 45 && board.height <= 90)
  const withFrames = sorted.filter((b) => (b.count ?? 0) >= 12)
  const pool = withFrames.length ? withFrames : sorted
  // If the densest tier is extreme, prefer the next one (often matches YT "M1" vs "M0").
  if (pool.length >= 2 && (pool[0].count ?? 0) >= 200) return pool[1]
  if (pool.length >= 1) return pool[0]
  return legacy ?? boards[0]
}

/** Consecutive storyboard frame indices centered on `centerIdx` (YouTube-style filmstrip). */
export function stripFrameIndices(sb: Storyboard, centerIdx: number, len: number): number[] {
  const c = Math.max(1, sb.count || 1)
  const n = Math.max(1, Math.min(len, c))
  const half = Math.floor((n - 1) / 2)
  const out: number[] = []
  for (let d = -half; d <= n - 1 - half; d++) {
    out.push(Math.min(c - 1, Math.max(0, centerIdx + d)))
  }
  return out
}

export function sbFrame(sb: Storyboard, frameIdx: number) {
  const framesPerSheet = sb.storyboardWidth * sb.storyboardHeight
  const sheetIdx = Math.floor(frameIdx / framesPerSheet)
  const local = frameIdx % framesPerSheet
  const col = local % sb.storyboardWidth
  const row = Math.floor(local / sb.storyboardWidth)
  const url = sb.templateUrl.replace('$M', String(sheetIdx))
  return { url, col, row }
}

/** Map playback time to a storyboard frame index (0 … count − 1). */
export function timeToFrameIndex(sb: Storyboard, timeSec: number, durationSec: number): number {
  if (!sb.count || durationSec <= 0 || !Number.isFinite(timeSec)) return 0
  const t = Math.max(0, Math.min(timeSec, durationSec))
  const idx = Math.floor((t / durationSec) * sb.count)
  return Math.min(sb.count - 1, Math.max(0, idx))
}

const sbCache = new Map<string, Storyboard | null>()

function is404(err: unknown): boolean {
  if (err instanceof Error) return /API error 404/.test(err.message)
  return false
}

/**
 * Fetch the storyboard for a video, retrying on 404 (generation in progress)
 * up to ~90 seconds with exponential back-off.  Pass an AbortSignal to cancel
 * when the component unmounts or the video changes.
 */
export async function fetchStoryboard(videoId: string, signal?: AbortSignal): Promise<Storyboard | null> {
  if (sbCache.has(videoId)) return sbCache.get(videoId) ?? null
  if (signal?.aborted) return null

  const RETRY_MS = [3000, 5000, 8000, 10000, 12000, 15000, 15000, 15000]
  let attempt = 0

  while (true) {
    if (signal?.aborted) return null
    try {
      const data = await api.storyboards(videoId)
      const boards = boardsFromPayload(data)
      const sb = pickPreviewSb(boards)
      sbCache.set(videoId, sb)
      if (sb) {
        try {
          const { url } = sbFrame(sb, 0)
          const img = new Image()
          img.decoding = 'async'
          img.src = url
        } catch {
          /* ignore preload failures */
        }
      }
      return sb
    } catch (err) {
      if (!is404(err) || attempt >= RETRY_MS.length) {
        // Permanent failure — cache null so we don't hammer the server
        if (!signal?.aborted) sbCache.set(videoId, null)
        return null
      }
      const delay = RETRY_MS[attempt++]
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, delay)
        signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted')) }, { once: true })
      }).catch(() => null)
    }
  }
}
