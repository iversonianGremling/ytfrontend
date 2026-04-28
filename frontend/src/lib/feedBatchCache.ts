import { api } from './api'
import type { FeedItem } from '../types'

export type FeedBatchSort = 'score' | 'date' | 'title' | 'channel' | 'duration'

interface FeedBatchRecord {
  slot: number
  offset: number
  items: FeedItem[]
  updatedAt: number
}

interface FeedBatchEntry {
  version: number
  nextSlot: number
  batches: FeedBatchRecord[]
}

interface FeedBatchPreferences {
  category: string | null
  sort: FeedBatchSort
}

export const FEED_BATCH_SIZE = 100
/** Prefetch ring: five background batches rotate FIFO (oldest slot refreshed first when stale). */
export const FEED_BATCH_COUNT = 5

const FEED_BATCH_CACHE_VERSION = 1
const FEED_BATCH_CACHE_PREFIX = 'ytfront-feed-batches-v1'
const FEED_BATCH_PREFS_KEY = 'ytfront-feed-batches-prefs-v1'
const FEED_BATCH_DIRTY_KEY = 'ytfront-feed-batches-dirty-v1'
const FEED_BATCH_STALE_MS = 15 * 60 * 1000

const inflightBatchLoads = new Map<string, Promise<FeedBatchRecord>>()

function canUseStorage() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function normalizeCategory(category: string | null | undefined) {
  const value = category?.trim()
  return value ? value : null
}

function cacheKey(category: string | null | undefined, sort: FeedBatchSort) {
  const normalizedCategory = normalizeCategory(category)
  return `${FEED_BATCH_CACHE_PREFIX}:${sort}:${encodeURIComponent(normalizedCategory ?? '')}`
}

function readJson<T>(key: string): T | null {
  if (!canUseStorage()) return null
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T : null
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown) {
  if (!canUseStorage()) return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage write failures.
  }
}

function readEntry(category: string | null | undefined, sort: FeedBatchSort): FeedBatchEntry {
  const stored = readJson<FeedBatchEntry>(cacheKey(category, sort))
  if (!stored || stored.version !== FEED_BATCH_CACHE_VERSION) {
    return { version: FEED_BATCH_CACHE_VERSION, nextSlot: 0, batches: [] }
  }
  return {
    version: FEED_BATCH_CACHE_VERSION,
    nextSlot: Math.max(0, Math.min(FEED_BATCH_COUNT - 1, stored.nextSlot || 0)),
    batches: Array.isArray(stored.batches) ? stored.batches : [],
  }
}

function writeEntry(category: string | null | undefined, sort: FeedBatchSort, entry: FeedBatchEntry) {
  writeJson(cacheKey(category, sort), {
    version: FEED_BATCH_CACHE_VERSION,
    nextSlot: entry.nextSlot,
    batches: entry.batches
      .filter((batch) => batch.slot >= 0 && batch.slot < FEED_BATCH_COUNT)
      .sort((a, b) => a.slot - b.slot),
  })
}

function readBatch(entry: FeedBatchEntry, slot: number) {
  return entry.batches.find((batch) => batch.slot === slot) ?? null
}

function isFresh(batch: FeedBatchRecord | null, dirtyAt: number) {
  if (!batch) return false
  if (batch.updatedAt < dirtyAt) return false
  return (Date.now() - batch.updatedAt) < FEED_BATCH_STALE_MS
}

function setBatch(entry: FeedBatchEntry, batch: FeedBatchRecord) {
  const nextBatches = entry.batches.filter((item) => item.slot !== batch.slot)
  nextBatches.push(batch)
  entry.batches = nextBatches
}

export function getFeedBatchDirtyAt() {
  if (!canUseStorage()) return 0
  const raw = window.localStorage.getItem(FEED_BATCH_DIRTY_KEY)
  const value = raw ? Number(raw) : 0
  return Number.isFinite(value) ? value : 0
}

export function markFeedBatchesDirty(at = Date.now()) {
  if (!canUseStorage()) return at
  try {
    window.localStorage.setItem(FEED_BATCH_DIRTY_KEY, String(at))
  } catch {
    // Ignore storage write failures.
  }
  return at
}

export function rememberFeedBatchPreferences(category: string | null | undefined, sort: FeedBatchSort) {
  writeJson(FEED_BATCH_PREFS_KEY, {
    category: normalizeCategory(category),
    sort,
  } satisfies FeedBatchPreferences)
}

export function readFeedBatchPreferences(): FeedBatchPreferences {
  const stored = readJson<FeedBatchPreferences>(FEED_BATCH_PREFS_KEY)
  return {
    category: normalizeCategory(stored?.category),
    sort: stored?.sort ?? 'score',
  }
}

export function getNextFeedBatchSlot(category: string | null | undefined, sort: FeedBatchSort) {
  return readEntry(category, sort).nextSlot
}

export function commitVisibleFeedBatch(category: string | null | undefined, sort: FeedBatchSort, slot: number) {
  const entry = readEntry(category, sort)
  entry.nextSlot = (slot + 1) % FEED_BATCH_COUNT
  writeEntry(category, sort, entry)
}

export function getCachedFeedBatch(
  category: string | null | undefined,
  sort: FeedBatchSort,
  slot: number,
  freshOnly = true,
) {
  const entry = readEntry(category, sort)
  const batch = readBatch(entry, slot)
  if (!batch) return null
  if (freshOnly && !isFresh(batch, getFeedBatchDirtyAt())) return null
  return batch
}

export function takeReadyFeedBatch(category: string | null | undefined, sort: FeedBatchSort) {
  const dirtyAt = getFeedBatchDirtyAt()
  const entry = readEntry(category, sort)

  for (let step = 0; step < FEED_BATCH_COUNT; step += 1) {
    const slot = (entry.nextSlot + step) % FEED_BATCH_COUNT
    const batch = readBatch(entry, slot)
    if (!isFresh(batch, dirtyAt)) continue
    entry.nextSlot = (slot + 1) % FEED_BATCH_COUNT
    writeEntry(category, sort, entry)
    return batch
  }

  return null
}

export async function refreshFeedBatch(category: string | null | undefined, sort: FeedBatchSort, slot: number) {
  const dirtyAt = getFeedBatchDirtyAt()
  const current = getCachedFeedBatch(category, sort, slot, true)
  if (current && isFresh(current, dirtyAt)) return current

  const offset = slot * FEED_BATCH_SIZE
  const key = `${cacheKey(category, sort)}:${slot}`
  const existing = inflightBatchLoads.get(key)
  if (existing) return existing

  const request = api.localFeed(FEED_BATCH_SIZE, offset, normalizeCategory(category) ?? undefined, sort)
    .then((items) => {
      const entry = readEntry(category, sort)
      const batch: FeedBatchRecord = {
        slot,
        offset,
        items,
        updatedAt: Date.now(),
      }
      setBatch(entry, batch)
      writeEntry(category, sort, entry)
      return batch
    })
    .finally(() => {
      inflightBatchLoads.delete(key)
    })

  inflightBatchLoads.set(key, request)
  return request
}

export async function warmFeedBatches(
  category: string | null | undefined,
  sort: FeedBatchSort,
  options: { excludeSlots?: number[] } = {},
) {
  const dirtyAt = getFeedBatchDirtyAt()
  const entry = readEntry(category, sort)
  const excluded = new Set(options.excludeSlots ?? [])
  const tasks: Promise<FeedBatchRecord>[] = []

  for (let slot = 0; slot < FEED_BATCH_COUNT; slot += 1) {
    if (excluded.has(slot)) continue
    const batch = readBatch(entry, slot)
    if (isFresh(batch, dirtyAt)) continue
    tasks.push(refreshFeedBatch(category, sort, slot))
  }

  if (!tasks.length) return
  await Promise.allSettled(tasks)
}

export async function warmPreferredFeedBatches(options: { excludeSlots?: number[] } = {}) {
  const prefs = readFeedBatchPreferences()
  await warmFeedBatches(prefs.category, prefs.sort, options)
}
