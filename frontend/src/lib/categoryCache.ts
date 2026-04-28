import { catApi } from './api'
import type { CategoryTreeNode } from '../types'

// Slim shapes: short keys to keep the gzipped blob compact.
export interface SlimVideo {
  i: string  // video_id
  t?: string // title
  h?: string // thumbnail
  d?: number // duration
  a?: string // author
  A?: string // author_id
}

export interface SlimChannel {
  i: string  // channel_id
  n?: string // channel_name
  h?: string // thumbnail
}

interface CategoryEntry {
  v: SlimVideo[]
  c: SlimChannel[]
  ts: number
}

type Bundle = { [catId: number]: CategoryEntry }

const STORAGE_KEY = 'catcache.v1'
const MAX_AGE_MS = 24 * 60 * 60 * 1000     // 24h
const PREFETCH_COOLDOWN_MS = 30 * 60 * 1000 // 30 min between full prefetches
const LAST_PREFETCH_KEY = 'catcache.v1.lastPrefetch'

let memCache: Bundle = {}
let loadedOnce = false
let loadingPromise: Promise<Bundle> | null = null

// ── Compression (CompressionStream API) ────────────────────

async function gzip(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  const buf = await new Response(stream).arrayBuffer()
  // Encode binary as base64 (no large-string overflow for our sizes).
  let bin = ''
  const bytes = new Uint8Array(buf)
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

async function gunzip(b64: string): Promise<string> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return await new Response(stream).text()
}

// ── Public API ─────────────────────────────────────────────

export function loadCache(): Promise<Bundle> {
  if (loadingPromise) return loadingPromise
  if (loadedOnce) return Promise.resolve(memCache)
  loadingPromise = (async () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) { memCache = {}; loadedOnce = true; return memCache }
      const json = await gunzip(raw)
      memCache = JSON.parse(json) as Bundle
    } catch {
      memCache = {}
    }
    loadedOnce = true
    return memCache
  })()
  return loadingPromise
}

let saveQueued = false
async function saveCache(): Promise<void> {
  if (saveQueued) return
  saveQueued = true
  // Batch writes; localStorage + gzip is non-trivial work.
  await new Promise<void>((r) => setTimeout(r, 200))
  saveQueued = false
  try {
    const json = JSON.stringify(memCache)
    const blob = await gzip(json)
    localStorage.setItem(STORAGE_KEY, blob)
  } catch {
    // Quota exceeded — drop oldest half.
    const ids = Object.keys(memCache).map(Number)
      .sort((a, b) => (memCache[a]?.ts || 0) - (memCache[b]?.ts || 0))
    for (const id of ids.slice(0, Math.floor(ids.length / 2))) delete memCache[id]
    try {
      const json = JSON.stringify(memCache)
      const blob = await gzip(json)
      localStorage.setItem(STORAGE_KEY, blob)
    } catch {}
  }
}

export function getCached(catId: number): { videos: SlimVideo[]; channels: SlimChannel[] } | null {
  if (!loadedOnce) return null
  const e = memCache[catId]
  if (!e) return null
  if (Date.now() - e.ts > MAX_AGE_MS) return null
  return { videos: e.v, channels: e.c }
}

export function setCached(catId: number, videos: SlimVideo[], channels: SlimChannel[]): void {
  memCache[catId] = { v: videos, c: channels, ts: Date.now() }
  void saveCache()
}

function flatten(tree: CategoryTreeNode[]): CategoryTreeNode[] {
  const out: CategoryTreeNode[] = []
  function walk(ns: CategoryTreeNode[]) { for (const n of ns) { out.push(n); walk(n.children) } }
  walk(tree)
  return out
}

interface RawVideoRow { video_id: string; title?: string; thumbnail?: string; duration?: number; author?: string; author_id?: string }
interface RawChannelRow { channel_id: string; channel_name?: string; thumbnail?: string }

export async function prefetchAll(opts: { force?: boolean } = {}): Promise<void> {
  const last = Number(localStorage.getItem(LAST_PREFETCH_KEY) || 0)
  if (!opts.force && Date.now() - last < PREFETCH_COOLDOWN_MS) return

  await loadCache()
  let tree: CategoryTreeNode[]
  try { tree = await catApi.tree() } catch { return }
  const nodes = flatten(tree)

  // Sequential to avoid hammering the backend.
  for (const node of nodes) {
    try {
      const [vs, cs] = await Promise.all([
        catApi.videos(node.id, true, 200, 0) as Promise<unknown[]>,
        catApi.channels(node.id, true, 200, 0) as Promise<unknown[]>,
      ])
      const slimV: SlimVideo[] = (vs as RawVideoRow[]).map(v => ({
        i: v.video_id, t: v.title, h: v.thumbnail, d: v.duration, a: v.author, A: v.author_id,
      }))
      const slimC: SlimChannel[] = (cs as RawChannelRow[]).map(c => ({
        i: c.channel_id, n: c.channel_name, h: c.thumbnail,
      }))
      setCached(node.id, slimV, slimC)
    } catch {
      // ignore per-category failures
    }
  }
  localStorage.setItem(LAST_PREFETCH_KEY, String(Date.now()))
}
