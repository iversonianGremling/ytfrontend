import { create } from 'zustand'

const STORAGE_KEY = 'ytfront-search-mode' as const

export type GlobalSearchMode = 'video' | 'music'

function readStoredMode(): GlobalSearchMode {
  if (typeof window === 'undefined') return 'video'
  return window.localStorage.getItem(STORAGE_KEY) === 'music' ? 'music' : 'video'
}

interface SearchModeState {
  mode: GlobalSearchMode
  setSearchMode(mode: GlobalSearchMode): void
}

export const useSearchModeStore = create<SearchModeState>((set) => ({
  mode: readStoredMode(),
  setSearchMode: (mode) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, mode)
    }
    set({ mode })
  },
}))
