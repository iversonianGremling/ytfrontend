import { create } from 'zustand'

import { useSearchModeStore } from './searchMode'

const preferMusicChromeKey = 'ytfront-prefer-music-chrome' as const

function preferMusicChromeApplies(): boolean {
  return useSearchModeStore.getState().mode === 'music'
}

function readPreferMusicChrome(): boolean {
  if (typeof window === 'undefined') return false
  return window.localStorage.getItem(preferMusicChromeKey) === 'true'
}

/** Sentinel `videoId`: Player loads audio from `/music/fallback` (Bandcamp) instead of YouTube/Invidious. */
export const BANDCAMP_DIRECT_VIDEO_ID = '__bandcamp_direct__'

interface PlayerInfo {
  title?: string
  thumbnail?: string
  duration?: number
  /** Initial playback offset in seconds (e.g. virtual track inside a full-album video). */
  position?: number
  mediaKind?: 'video' | 'music'
  isMusicVideo?: boolean
  artist?: string
  album?: string
  track?: string
  coverArtOrigin?: string
  /**
   * When true (e.g. playback started from album/library with known track/artist/cover),
   * Invidious/video-info sync must not replace title/artist/album/track/thumbnail with raw upload metadata.
   */
  preferClientNowPlaying?: boolean
}

interface PlaybackSnapshot extends PlayerInfo {
  position?: number
}

/** Bandcamp page + Patreon URLs computed on /watch; surfaced in player Settings / Links menu. */
export interface WatchExternalLinksState {
  bandcampUrl?: string
  patreonUrl?: string
  otherLinks?: { label: string; url: string }[]
}

/** A single timestamp/chapter entry parsed from the video description. */
export interface WatchTimestampEntry {
  time: number
  label: string
}

interface PlayerState {
  videoId: string | null
  title: string
  thumbnail: string
  duration: number
  position: number
  active: boolean
  mediaKind: 'video' | 'music'
  isMusicVideo: boolean
  artist: string
  album: string
  track: string
  coverArtOrigin: string
  /** When true, keep client-provided now-playing text/art over API/video metadata for this `videoId`. */
  preferClientNowPlaying: boolean
  /** When true, do not force the compact music dock on /watch (user chose full player). */
  preferFullWatchOverride: boolean
  /** User prefers Spotify-style music chrome even when Invidious metadata is plain video (non–music-video). */
  preferMusicChrome: boolean
  /** Spotify-style now-playing sheet (e.g. re-tap track in list or expand from bottom dock). */
  musicNowPlayingOpen: boolean
  /** DOM node inside the player where Watch page portals quick actions (mark MV / YouTube / rating). */
  watchPageActionsHost: HTMLElement | null
  /** Creator links for the current watch video (Bandcamp / Patreon). */
  watchExternalLinks: WatchExternalLinksState | null
  /** Chapter timestamps parsed from the video description. */
  watchTimestamps: WatchTimestampEntry[] | null
  /** CSS-based fullscreen (navbar stays visible). */
  cssFullscreen: boolean

  activatePlayer: (id: string, info?: PlayerInfo) => void
  syncPlayback: (id: string, snapshot: PlaybackSnapshot) => void
  setPreferFullWatchOverride: (value: boolean) => void
  setPreferMusicChrome: (value: boolean) => void
  setMusicNowPlayingOpen: (value: boolean) => void
  setWatchPageActionsHost: (el: HTMLElement | null) => void
  setWatchExternalLinks: (links: WatchExternalLinksState | null) => void
  setWatchTimestamps: (ts: WatchTimestampEntry[] | null) => void
  setCssFullscreen: (v: boolean) => void
  deactivatePlayer: () => void
}

export const usePlayerStore = create<PlayerState>((set) => ({
  videoId: null,
  title: '',
  thumbnail: '',
  duration: 0,
  position: 0,
  active: false,
  mediaKind: 'video',
  isMusicVideo: false,
  artist: '',
  album: '',
  track: '',
  coverArtOrigin: '',
  preferClientNowPlaying: false,
  preferFullWatchOverride: false,
  preferMusicChrome: readPreferMusicChrome(),
  cssFullscreen: false,
  musicNowPlayingOpen: false,
  watchPageActionsHost: null,
  watchExternalLinks: null,
  watchTimestamps: null,

  setWatchPageActionsHost: (el) => set({ watchPageActionsHost: el }),

  setWatchExternalLinks: (links) => set({ watchExternalLinks: links }),

  setWatchTimestamps: (ts) => set({ watchTimestamps: ts }),

  activatePlayer: (id, info = {}) => set((state) => {
    const sameVideo = state.videoId === id
    const isMusicVideo = info.isMusicVideo ?? (sameVideo ? state.isMusicVideo : false)
    let mediaKind = info.mediaKind ?? (sameVideo ? state.mediaKind : 'video')
    if (state.preferMusicChrome && !isMusicVideo && preferMusicChromeApplies()) {
      mediaKind = 'music'
    }
    const nextPosition = info.position !== undefined
      ? info.position
      : (sameVideo ? state.position : 0)
    const preferClientNowPlaying = info.preferClientNowPlaying === true
      ? true
      : info.preferClientNowPlaying === false
        ? false
        : (sameVideo ? state.preferClientNowPlaying : false)
    /** Invidious `videoInfo` callbacks pass upload titles; skip those when we already have album/library metadata. */
    const preserveNowPlayingMeta = sameVideo && preferClientNowPlaying && info.preferClientNowPlaying !== true
    return {
      videoId: id,
      title: preserveNowPlayingMeta ? state.title : (info.title ?? (sameVideo ? state.title : '')),
      thumbnail: preserveNowPlayingMeta ? state.thumbnail : (info.thumbnail ?? (sameVideo ? state.thumbnail : '')),
      duration: info.duration ?? (sameVideo ? state.duration : 0),
      position: nextPosition,
      active: true,
      mediaKind,
      isMusicVideo,
      artist: preserveNowPlayingMeta ? state.artist : (info.artist ?? (sameVideo ? state.artist : '')),
      album: preserveNowPlayingMeta ? state.album : (info.album ?? (sameVideo ? state.album : '')),
      track: preserveNowPlayingMeta ? state.track : (info.track ?? (sameVideo ? state.track : '')),
      coverArtOrigin: preserveNowPlayingMeta ? state.coverArtOrigin : (info.coverArtOrigin ?? (sameVideo ? state.coverArtOrigin : '')),
      preferClientNowPlaying,
      preferFullWatchOverride: sameVideo ? state.preferFullWatchOverride : false,
      musicNowPlayingOpen: sameVideo ? state.musicNowPlayingOpen : false,
      watchExternalLinks: sameVideo ? state.watchExternalLinks : null,
      watchTimestamps: sameVideo ? state.watchTimestamps : null,
    }
  }),

  setPreferFullWatchOverride: (value) => set({ preferFullWatchOverride: value }),

  setPreferMusicChrome: (value) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(preferMusicChromeKey, String(value))
    }
    set({ preferMusicChrome: value })
  },

  setMusicNowPlayingOpen: (value) => set({ musicNowPlayingOpen: value }),

  syncPlayback: (id, snapshot) => set((state) => {
    if (state.videoId !== id) return state
    const isMusicVideo = snapshot.isMusicVideo ?? state.isMusicVideo
    let mediaKind = snapshot.mediaKind ?? state.mediaKind
    if (state.preferMusicChrome && !isMusicVideo && preferMusicChromeApplies()) {
      mediaKind = 'music'
    }
    if (state.preferClientNowPlaying) {
      return {
        ...state,
        duration: snapshot.duration ?? state.duration,
        position: snapshot.position ?? state.position,
        mediaKind,
        isMusicVideo,
      }
    }
    return {
      ...state,
      title: snapshot.title ?? state.title,
      thumbnail: snapshot.thumbnail ?? state.thumbnail,
      duration: snapshot.duration ?? state.duration,
      position: snapshot.position ?? state.position,
      mediaKind,
      isMusicVideo,
      artist: snapshot.artist ?? state.artist,
      album: snapshot.album ?? state.album,
      track: snapshot.track ?? state.track,
      coverArtOrigin: snapshot.coverArtOrigin ?? state.coverArtOrigin,
    }
  }),

  setCssFullscreen: (v) => set({ cssFullscreen: v }),

  deactivatePlayer: () => set({
    videoId: null,
    title: '',
    thumbnail: '',
    duration: 0,
    position: 0,
    active: false,
    mediaKind: 'video',
    isMusicVideo: false,
    artist: '',
    album: '',
    track: '',
    coverArtOrigin: '',
    preferClientNowPlaying: false,
    preferFullWatchOverride: false,
    musicNowPlayingOpen: false,
    watchPageActionsHost: null,
    watchExternalLinks: null,
    watchTimestamps: null,
  }),
}))
