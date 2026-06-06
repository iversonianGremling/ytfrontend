/**
 * Pure function that resolves which chrome mode the player should use.
 *
 * Extracted from Player.tsx so it can be unit-tested independently of React
 * and used as the single source of truth when the music/video apps are split
 * into separate players.
 */

export interface PlayerModeInput {
  /** Hard constraint from the mount site: 'music' always shows music chrome,
   *  'video' never shows music chrome. Undefined = auto-detect. */
  forceMode?: 'music' | 'video'
  /** playback_kind field returned by the video-info API ('music', 'video', …). */
  playbackKind?: string | null
  /** True when the content is a proper music video (has visible video track). */
  isMusicVideo?: boolean
  /** User-level preference: they clicked "music layout" toggle in the player. */
  preferMusicChrome?: boolean
  /** User-level override: they clicked "video layout" toggle in the player. */
  forceVideoChrome?: boolean
  /** Whether video info has been fetched yet (needed for preferMusicChrome). */
  hasVideoInfo?: boolean
}

export interface PlayerModeResult {
  /** Master flag: show music listening shell (cover art, dock controls). */
  showMusicShell: boolean
  /** Set when API metadata triggered the music shell. */
  shellFromMetadata: boolean
  /** Set when user preference or forceMode triggered the music shell. */
  forcedMusicChrome: boolean
}

export function resolvePlayerMode(input: PlayerModeInput): PlayerModeResult {
  const {
    forceMode,
    playbackKind,
    isMusicVideo = false,
    preferMusicChrome = false,
    forceVideoChrome = false,
    hasVideoInfo = false,
  } = input

  const shellFromMetadata = Boolean(
    forceMode !== 'video' &&
    !forceVideoChrome &&
    playbackKind === 'music' &&
    !isMusicVideo,
  )

  const forcedMusicChrome = Boolean(
    forceMode === 'music' ||
    (forceMode !== 'video' && preferMusicChrome && hasVideoInfo && !isMusicVideo),
  )

  return {
    showMusicShell: shellFromMetadata || forcedMusicChrome,
    shellFromMetadata,
    forcedMusicChrome,
  }
}
