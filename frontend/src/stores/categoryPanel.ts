import { create } from 'zustand'
import { catApi } from '../lib/api'

export interface SelectedCategory {
  id: number
  path: string
  name: string
}

interface CategoryPanelState {
  sidebarOpen: boolean
  selected: SelectedCategory | null
  filterActive: boolean
  excluded: Map<number, string>   // id → path
  videoIds: Set<string>
  channelIds: Set<string>
  loadingAssignments: boolean

  toggleSidebar(): void
  setSidebarOpen(v: boolean): void
  selectCategory(cat: SelectedCategory | null): void
  toggleFilter(): void
  toggleExclude(id: number, path: string): void
  isExcluded(id: number): boolean
  excludedPaths(): string[]
  loadAssignments(catId: number): Promise<void>
  addVideoId(id: string): void
  removeVideoId(id: string): void
  addChannelId(id: string): void
  removeChannelId(id: string): void
}

export const useCategoryPanel = create<CategoryPanelState>((set, get) => ({
  sidebarOpen: false,
  selected: null,
  filterActive: false,
  excluded: new Map(),
  videoIds: new Set(),
  channelIds: new Set(),
  loadingAssignments: false,

  toggleSidebar: () => set(s => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: v => set({ sidebarOpen: v }),

  selectCategory: cat => {
    set({ selected: cat, videoIds: new Set(), channelIds: new Set() })
    if (cat) get().loadAssignments(cat.id)
  },

  toggleFilter: () => set(s => ({ filterActive: !s.filterActive })),

  toggleExclude: (id, path) => set(s => {
    const next = new Map(s.excluded)
    if (next.has(id)) next.delete(id)
    else next.set(id, path)
    return { excluded: next }
  }),

  isExcluded: id => get().excluded.has(id),
  excludedPaths: () => Array.from(get().excluded.values()),

  loadAssignments: async catId => {
    set({ loadingAssignments: true })
    try {
      const [vids, chans] = await Promise.all([
        catApi.videoIds(catId),
        catApi.channelIds(catId),
      ])
      set({ videoIds: new Set(vids), channelIds: new Set(chans), loadingAssignments: false })
    } catch {
      set({ loadingAssignments: false })
    }
  },

  addVideoId: id => set(s => ({ videoIds: new Set([...s.videoIds, id]) })),
  removeVideoId: id => set(s => { const n = new Set(s.videoIds); n.delete(id); return { videoIds: n } }),
  addChannelId: id => set(s => ({ channelIds: new Set([...s.channelIds, id]) })),
  removeChannelId: id => set(s => { const n = new Set(s.channelIds); n.delete(id); return { channelIds: n } }),
}))
