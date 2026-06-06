import { create } from 'zustand'
import { dismissedFeedVideoIds } from '../lib/feedDismissed'
import type { QueueItem, QueueSource } from '../types'

type RepeatMode = 'off' | 'all' | 'one'

interface QueueState {
  queue: QueueItem[]
  queueIndex: number
  queueSource: QueueSource | null
  shuffleMode: boolean
  repeatMode: RepeatMode

  playQueue: (videos: QueueItem[], startIndex?: number, source?: QueueSource | null) => void
  addToQueue: (video: QueueItem) => void
  playNext: (video: QueueItem) => void
  removeFromQueue: (index: number) => void
  clearQueue: () => void
  setQueueIndex: (i: number) => void
  goToNext: () => void
  goToPrev: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
}

export const useQueueStore = create<QueueState>((set, get) => ({
  queue: [],
  queueIndex: -1,
  queueSource: null,
  shuffleMode: false,
  repeatMode: 'off',

  playQueue: (videos, startIndex = 0, source = null) => set({ queue: videos, queueIndex: startIndex, queueSource: source }),

  addToQueue: (video) => set((s) => ({ queue: [...s.queue, video] })),

  playNext: (video) => set((s) => {
    const copy = [...s.queue]
    copy.splice(s.queueIndex + 1, 0, video)
    return { queue: copy }
  }),

  removeFromQueue: (index) => set((s) => {
    const copy = [...s.queue]
    if (index < 0 || index >= copy.length) return s
    copy.splice(index, 1)
    let nextIndex = s.queueIndex
    if (copy.length === 0) nextIndex = -1
    else if (index < s.queueIndex) nextIndex = s.queueIndex - 1
    else if (index === s.queueIndex) nextIndex = Math.min(s.queueIndex, copy.length - 1)
    return { queue: copy, queueIndex: nextIndex }
  }),

  clearQueue: () => set({ queue: [], queueIndex: -1, queueSource: null }),
  setQueueIndex: (i) => set({ queueIndex: i }),

  goToNext: () => {
    const { queue, queueIndex, repeatMode } = get()
    if (repeatMode === 'one') return
    let next = queueIndex + 1
    while (next < queue.length && dismissedFeedVideoIds.has(queue[next].videoId)) {
      next++
    }
    if (next < queue.length) {
      set({ queueIndex: next })
    } else if (repeatMode === 'all' && queue.length > 0) {
      set({ queueIndex: 0 })
    }
  },

  goToPrev: () => {
    const { queueIndex } = get()
    if (queueIndex > 0) set({ queueIndex: queueIndex - 1 })
  },

  toggleShuffle: () => set((s) => ({ shuffleMode: !s.shuffleMode })),

  cycleRepeat: () => set((s) => ({
    repeatMode: s.repeatMode === 'off' ? 'all' : s.repeatMode === 'all' ? 'one' : 'off',
  })),
}))
