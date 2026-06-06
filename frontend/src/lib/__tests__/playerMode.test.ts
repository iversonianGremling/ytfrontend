import { describe, it, expect } from 'vitest'
import { resolvePlayerMode } from '../playerMode'

// ---------------------------------------------------------------------------
// These tests pin the chrome-selection logic that separates the music app
// (always music shell) from the video app (never auto-switch to music shell).
// They act as a regression baseline for the music/video player reengineering.
// ---------------------------------------------------------------------------

describe('forceMode="video" — video app must never show music chrome', () => {
  it('stays video when API returns playback_kind=music', () => {
    const { showMusicShell } = resolvePlayerMode({ forceMode: 'video', playbackKind: 'music' })
    expect(showMusicShell).toBe(false)
  })

  it('stays video even when preferMusicChrome user flag is set', () => {
    const { showMusicShell } = resolvePlayerMode({
      forceMode: 'video',
      preferMusicChrome: true,
      hasVideoInfo: true,
    })
    expect(showMusicShell).toBe(false)
  })

  it('stays video for a regular video track', () => {
    const { showMusicShell } = resolvePlayerMode({ forceMode: 'video', playbackKind: 'video' })
    expect(showMusicShell).toBe(false)
  })
})

describe('forceMode="music" — music app must always show music chrome', () => {
  it('shows music shell even with no metadata loaded yet', () => {
    const { showMusicShell, forcedMusicChrome } = resolvePlayerMode({ forceMode: 'music' })
    expect(showMusicShell).toBe(true)
    expect(forcedMusicChrome).toBe(true)
  })

  it('shows music shell when API returns non-music playback_kind', () => {
    const { showMusicShell } = resolvePlayerMode({ forceMode: 'music', playbackKind: 'video' })
    expect(showMusicShell).toBe(true)
  })

  it('shows music shell even for music-video content', () => {
    const { showMusicShell } = resolvePlayerMode({ forceMode: 'music', isMusicVideo: true })
    expect(showMusicShell).toBe(true)
  })

  it('shows music shell even when forceVideoChrome local toggle is on', () => {
    // forceMode is a hard mount-site constraint; local toggle cannot override it
    const { showMusicShell } = resolvePlayerMode({ forceMode: 'music', forceVideoChrome: true })
    expect(showMusicShell).toBe(true)
  })
})

describe('auto-detect (no forceMode) — legacy /watch page behaviour', () => {
  it('activates music shell when API returns playback_kind=music', () => {
    const { showMusicShell, shellFromMetadata } = resolvePlayerMode({ playbackKind: 'music' })
    expect(showMusicShell).toBe(true)
    expect(shellFromMetadata).toBe(true)
  })

  it('stays video when API returns non-music kind', () => {
    const { showMusicShell } = resolvePlayerMode({ playbackKind: 'video' })
    expect(showMusicShell).toBe(false)
  })

  it('stays video for music videos even when playback_kind=music', () => {
    const { showMusicShell } = resolvePlayerMode({ playbackKind: 'music', isMusicVideo: true })
    expect(showMusicShell).toBe(false)
  })

  it('activates music shell via preferMusicChrome once video info is loaded', () => {
    const { showMusicShell, forcedMusicChrome } = resolvePlayerMode({
      preferMusicChrome: true,
      hasVideoInfo: true,
    })
    expect(showMusicShell).toBe(true)
    expect(forcedMusicChrome).toBe(true)
  })

  it('does not activate preferMusicChrome before video info is loaded', () => {
    const { showMusicShell } = resolvePlayerMode({
      preferMusicChrome: true,
      hasVideoInfo: false,
    })
    expect(showMusicShell).toBe(false)
  })

  it('local forceVideoChrome toggle suppresses shellFromMetadata', () => {
    const { showMusicShell } = resolvePlayerMode({
      playbackKind: 'music',
      forceVideoChrome: true,
    })
    expect(showMusicShell).toBe(false)
  })

  it('shellFromMetadata and forcedMusicChrome are both false for a plain video', () => {
    const { shellFromMetadata, forcedMusicChrome, showMusicShell } = resolvePlayerMode({
      playbackKind: 'video',
    })
    expect(shellFromMetadata).toBe(false)
    expect(forcedMusicChrome).toBe(false)
    expect(showMusicShell).toBe(false)
  })
})

describe('VideoPlayer contract — forceMode="video" is hardcoded', () => {
  it('can never activate music shell regardless of metadata', () => {
    expect(resolvePlayerMode({ forceMode: 'video', playbackKind: 'music' }).showMusicShell).toBe(false)
  })

  it('can never activate music shell regardless of preferMusicChrome', () => {
    expect(resolvePlayerMode({ forceMode: 'video', preferMusicChrome: true, hasVideoInfo: true }).showMusicShell).toBe(false)
  })
})

describe('MusicPlayer contract — forceMode="music" is hardcoded', () => {
  it('always shows music shell regardless of metadata', () => {
    expect(resolvePlayerMode({ forceMode: 'music', playbackKind: 'video' }).showMusicShell).toBe(true)
  })

  it('always shows music shell even with no metadata', () => {
    expect(resolvePlayerMode({ forceMode: 'music' }).showMusicShell).toBe(true)
  })
})
