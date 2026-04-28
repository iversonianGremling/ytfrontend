import { create } from 'zustand'

interface MusicPanelState {
  sidebarOpen: boolean
  selectedTagId: number | null
  tagOrganizerOpen: boolean
  toggleSidebar(): void
  setSidebarOpen(v: boolean): void
  setSelectedTagId(id: number | null): void
  setTagOrganizerOpen(v: boolean): void
}

export const useMusicPanel = create<MusicPanelState>((set) => ({
  sidebarOpen: false,
  selectedTagId: null,
  tagOrganizerOpen: false,

  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: (v) => set({ sidebarOpen: v }),
  setSelectedTagId: (id) => set({ selectedTagId: id }),
  setTagOrganizerOpen: (v) => set({ tagOrganizerOpen: v }),
}))
