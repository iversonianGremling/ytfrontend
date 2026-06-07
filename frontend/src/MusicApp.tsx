import { useEffect, useRef, useState } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import QueuePanel from './components/QueuePanel'
import Music from './pages/Music'
import MusicArtist from './pages/MusicArtist'
import MusicAlbum from './pages/MusicAlbum'
import MusicLibrary from './pages/MusicLibrary'
import MusicStats from './pages/MusicStats'
import MixDetailPage, { MixesListPage } from './pages/Mixes'
import MusicCategories from './pages/MusicCategories'
import MusicClassify from './pages/MusicClassify'
import MusicPlayer from './components/MusicPlayer'
import { useQueueStore } from './stores/queue'
import MusicSidebar from './components/MusicSidebar'
import { usePlayerStore } from './stores/player'
import MusicNavbar from './components/MusicNavbar'
import { api } from './lib/api'
import { useRadioAutoExtend } from './lib/useRadioAutoExtend'
import { activateQueueItem } from './lib/queueNav'

/** Jump to a queue index and start playing that track (music has no queue→player bridge). */
function selectQueueIndex(i: number) {
  useQueueStore.getState().setQueueIndex(i)
  activateQueueItem(useQueueStore.getState().queue[i])
}

// How often to poll recommenderr's music feed generation to detect recomputes.
const MUSIC_VERSION_POLL_MS = 30 * 1000

export default function MusicApp() {
  useRadioAutoExtend()
  const location = useLocation()
  // Last music feed generation seen; a change means recommenderr recomputed
  // music recs, so recommended views should re-fetch (see Music.tsx listeners).
  const musicVersionRef = useRef<number | null>(null)
  const [showQueue, setShowQueue] = useState(false)
  const [queueExpanded, setQueueExpanded] = useState(true)
  const mainRef = useRef<HTMLElement>(null)

  const [playerDragY, setPlayerDragY] = useState(0)
  const [playerDragSnapping, setPlayerDragSnapping] = useState(false)
  const playerDragRef = useRef<{ active: boolean; started: boolean; startX: number; startY: number }>({
    active: false, started: false, startX: 0, startY: 0,
  })

  const queue = useQueueStore((s) => s.queue)
  const setQueueIndex = useQueueStore((s) => s.setQueueIndex)
  const hasQueue = queue.length > 0

  const playerActive = usePlayerStore((s) => s.active)
  const playerVideoId = usePlayerStore((s) => s.videoId)
  const playerIsMusicVideo = usePlayerStore((s) => s.isMusicVideo)
  const deactivatePlayer = usePlayerStore((s) => s.deactivatePlayer)
  const setCssFullscreen = usePlayerStore((s) => s.setCssFullscreen)

  const [playerExpanded, setPlayerExpanded] = useState(false)

  const persistentVideoId = playerActive ? playerVideoId : null
  const showMiniPlayer = Boolean(playerActive && playerVideoId)
  const miniAsBottomBar = showMiniPlayer && !playerIsMusicVideo

  // Poll recommenderr's music feed generation; on a bump (any music recompute),
  // broadcast so the recommended views re-fetch in place.
  useEffect(() => {
    let cancelled = false

    function poll() {
      if (document.visibilityState !== 'visible') return
      api.musicFeedVersion()
        .then(({ generation }) => {
          if (cancelled || generation == null) return
          const prev = musicVersionRef.current
          musicVersionRef.current = generation
          if (prev !== null && generation !== prev) {
            window.dispatchEvent(new CustomEvent('ytmusic:recomputed'))
          }
        })
        .catch(() => {})
    }

    poll()
    const id = window.setInterval(poll, MUSIC_VERSION_POLL_MS)
    function onVisibility() {
      if (document.visibilityState === 'visible') poll()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const effectiveMini = showMiniPlayer && !playerExpanded
  const effectiveBottomBar = miniAsBottomBar && !playerExpanded

  const overlayQueueOffsetClass = hasQueue
    ? (queueExpanded ? 'xl:right-[340px]' : 'xl:right-[56px]')
    : 'xl:right-0'

  // Expanded: a dimmed modal (backdrop sibling below) so the page chrome stays
  // visible behind it. flex-col so player (flex-1) sits above the queue (shrink-0).
  const playerRootClass = playerExpanded
    ? 'fixed inset-x-2 top-[calc(3.5rem+0.5rem)] bottom-2 z-[490] flex flex-col overflow-hidden rounded-2xl border border-border bg-bg shadow-[0_24px_80px_rgba(0,0,0,0.6)] sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-h-[88vh] sm:w-[min(94vw,1040px)] sm:-translate-x-1/2 sm:-translate-y-1/2'
    : effectiveMini
      ? effectiveBottomBar
        ? 'fixed inset-x-0 bottom-0 z-[220]'
        : `fixed left-0 right-0 ${overlayQueueOffsetClass} bottom-0 top-[calc(3.5rem+1px)] z-[110] flex min-h-0 flex-col overflow-y-auto overscroll-y-contain bg-bg`
      : 'page-container'

  // When expanded, flex-1 min-h-0 lets player-wrap use h-full against the flex container height
  const playerShellClass = effectiveMini
    ? effectiveBottomBar
      ? 'player-shell player-shell-mini overflow-hidden bg-black shadow-[0_-12px_30px_rgba(0,0,0,0.55)]'
      : 'player-shell player-shell-mini overflow-hidden bg-bg-2/96 shadow-[0_18px_48px_rgba(0,0,0,0.42)]'
    : 'player-shell player-shell-full flex-1 min-h-0'

  function expandPlayer() {
    setPlayerExpanded(true)
  }

  function collapsePlayer() {
    setPlayerExpanded(false)
    setCssFullscreen(false)
  }

  useEffect(() => {
    if (!playerActive) { setPlayerExpanded(false); setCssFullscreen(false) }
  }, [playerActive])

  useEffect(() => {
    setPlayerDragY(0)
    setPlayerDragSnapping(false)
    playerDragRef.current.active = false
    playerDragRef.current.started = false
  }, [location.pathname])

  useEffect(() => {
    if (!hasQueue) {
      setShowQueue(false)
      setQueueExpanded(true)
    }
  }, [hasQueue])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'q') handleQueueToggle()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [hasQueue, queueExpanded])

  function handleQueueToggle() {
    if (!hasQueue) return
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1280px)').matches) {
      setQueueExpanded((v) => !v)
      return
    }
    setShowQueue((v) => !v)
  }

  function snapPlayerBack() {
    setPlayerDragSnapping(true)
    setPlayerDragY(0)
    setTimeout(() => setPlayerDragSnapping(false), 350)
  }

  function onPlayerContainerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!effectiveMini) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, input, [role="slider"], a, [data-controls]')) return
    playerDragRef.current = { active: true, started: false, startX: e.clientX, startY: e.clientY }
  }

  function onPlayerContainerPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = playerDragRef.current
    if (!drag.active) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (!drag.started) {
      if (Math.abs(dy) < 8) return
      if (Math.abs(dx) >= Math.abs(dy)) { drag.active = false; return }
      drag.started = true
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    if (dy > 0) setPlayerDragY(dy)
  }

  function onPlayerContainerPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const drag = playerDragRef.current
    if (!drag.active) return
    const wasStarted = drag.started
    drag.active = false
    drag.started = false
    if (!wasStarted) return
    const dy = e.clientY - drag.startY
    if (dy > 60) {
      setPlayerDragY(0)
      deactivatePlayer()
    } else {
      snapPlayerBack()
    }
  }

  return (
    <div className="flex min-h-screen min-h-[100dvh] flex-col">
      <MusicNavbar onToggleQueue={handleQueueToggle} hideQueueButton={playerExpanded} />

      <div className="flex w-full flex-1 min-h-0">
        <MusicSidebar />
        <div
          className={`flex w-full min-w-0 flex-1 px-0 ${hasQueue ? 'gap-3' : ''} pb-5`}
        >
          <div className="flex min-h-0 min-w-0 flex-1 justify-center">
            <main
              ref={mainRef}
              className={`relative w-full min-w-0 flex-1 overflow-x-hidden max-w-[1680px] overflow-y-visible sm:overflow-y-auto ${
                effectiveMini ? (effectiveBottomBar ? 'pb-[5.25rem] sm:pb-20' : 'pb-44 sm:pb-36') : ''
              }`}
            >
              {persistentVideoId ? (
                <>
                {playerExpanded ? (
                  <div
                    className="fixed inset-0 z-[480] bg-black/70 backdrop-blur-sm"
                    onClick={collapsePlayer}
                    aria-hidden="true"
                  />
                ) : null}
                <div
                  className={playerRootClass}
                  style={
                    playerDragY > 0
                      ? { transform: `translateY(${playerDragY}px)`, transition: 'none' }
                      : playerDragSnapping
                        ? { transform: 'translateY(0)', transition: 'transform 0.35s cubic-bezier(0.32, 0.72, 0, 1)' }
                        : undefined
                  }
                  onPointerDown={onPlayerContainerPointerDown}
                  onPointerMove={onPlayerContainerPointerMove}
                  onPointerUp={onPlayerContainerPointerUp}
                  onPointerCancel={() => {
                    if (!playerDragRef.current.active) return
                    playerDragRef.current.active = false
                    playerDragRef.current.started = false
                    snapPlayerBack()
                  }}
                >
                  {effectiveMini && (
                    <div className="pointer-events-none absolute inset-x-0 -top-3 z-10 flex justify-center">
                      <div className="h-[3px] w-9 rounded-full bg-white/30" />
                    </div>
                  )}
                  <div
                    className={playerShellClass}
                    style={{ viewTransitionName: 'player-shell', touchAction: 'none' }}
                    data-player-drag-zone=""
                  >
                    <MusicPlayer
                      videoId={persistentVideoId}
                      mini={effectiveMini}
                      bottomBar={effectiveBottomBar}
                      onMinimize={!effectiveMini ? collapsePlayer : undefined}
                      onMaximize={effectiveMini ? expandPlayer : undefined}
                      onOpenQueue={effectiveBottomBar && hasQueue ? () => setShowQueue(true) : undefined}
                      onClose={effectiveMini ? deactivatePlayer : undefined}
                    />
                  </div>

                  {playerExpanded && hasQueue && (
                    <div className="flex flex-shrink-0 flex-col overflow-hidden border-t border-border/80 bg-bg" style={{ height: '280px' }}>
                      <div className="flex flex-shrink-0 items-center gap-3 border-b border-border/80 px-4 py-3">
                        <p className="text-sm font-semibold tracking-[-0.02em] text-text">Queue</p>
                        <p className="text-[11px] text-text-2">
                          {queue.length} track{queue.length === 1 ? '' : 's'}
                        </p>
                      </div>
                      <div className="flex-1 overflow-hidden">
                        <QueuePanel onSelectVideo={(i) => { selectQueueIndex(i) }} />
                      </div>
                    </div>
                  )}
                </div>
                </>
              ) : null}

              <Routes>
                <Route path="/music" element={<Music />} />
                <Route path="/music/library" element={<MusicLibrary />} />
                <Route path="/music/artist/:artistName" element={<MusicArtist />} />
                <Route path="/music/album/:albumKey" element={<MusicAlbum />} />
                <Route path="/music/stats" element={<MusicStats />} />
                <Route path="/music/categories" element={<MusicCategories />} />
                <Route path="/music/classify" element={<MusicClassify />} />
                <Route path="/music/categories/:kind/:id" element={<MusicCategories />} />
                <Route path="/music/mixes" element={<MixesListPage />} />
                <Route path="/music/mixes/:mixId" element={<MixDetailPage />} />
                <Route path="*" element={<Navigate to="/music" replace />} />
              </Routes>
            </main>
          </div>

          {hasQueue ? (
            <>
              <aside
                className={`
                  hidden xl:flex xl:sticky xl:top-3 xl:h-[calc(100vh-1.5rem)] xl:flex-shrink-0
                  transition-[width] duration-200
                  ${queueExpanded ? 'xl:w-[340px]' : 'xl:w-[56px]'}
                `}
              >
                {queueExpanded ? (
                  <div className="flex h-full w-full flex-col overflow-hidden border border-border/80 bg-bg-2">
                    <div className="flex items-center justify-between border-b border-border/80 px-3 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold tracking-[-0.02em] text-text">Queue</p>
                        <p className="mt-1 text-[11px] text-text-2">
                          {queue.length} item{queue.length === 1 ? '' : 's'}
                        </p>
                      </div>
                      <button
                        className="h-9 w-9 rounded-full px-0 py-0 text-lg text-text-2"
                        onClick={() => setQueueExpanded(false)}
                        aria-label="Collapse queue"
                        title="Collapse queue"
                      >
                        <span className="block transition-transform duration-200">›</span>
                      </button>
                    </div>
                    <QueuePanel onSelectVideo={(i) => { selectQueueIndex(i) }} />
                  </div>
                ) : (
                  <div className="flex h-full w-full flex-col items-center border border-border/80 bg-bg-2 px-2 py-3">
                    <button
                      className="h-9 w-9 rounded-full px-0 py-0 text-lg text-text-2"
                      onClick={() => setQueueExpanded(true)}
                      aria-label="Expand queue"
                      title="Expand queue"
                    >
                      <span className="block transition-transform duration-200">‹</span>
                    </button>
                    <span className="mt-3 text-[15px] text-text-2">≣</span>
                    <span className="mt-3 rounded-full bg-accent px-2 py-1 text-[10px] font-semibold leading-none text-on-accent">
                      {queue.length}
                    </span>
                  </div>
                )}
              </aside>

              {showQueue ? (
                <>
                  <div
                    className="fixed inset-0 bg-black/55 backdrop-blur-sm xl:hidden z-[380]"
                    onClick={() => setShowQueue(false)}
                  />
                  <aside
                    className="fixed right-0 top-0 h-screen w-full overflow-y-auto border-l border-border/80 bg-bg-2/96 backdrop-blur-xl sm:w-[360px] xl:hidden z-[390]"
                  >
                    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border/80 bg-bg-2/92 px-4 py-3">
                      <span className="text-sm font-semibold tracking-[-0.02em] text-text">Queue</span>
                      <button
                        className="h-9 w-9 rounded-full px-0 py-0 text-lg text-text-2"
                        onClick={() => setShowQueue(false)}
                        aria-label="Collapse queue"
                        title="Collapse queue"
                      >
                        <span className="block transition-transform duration-200">›</span>
                      </button>
                    </div>
                    <QueuePanel onSelectVideo={(i) => { selectQueueIndex(i); setShowQueue(false) }} />
                  </aside>
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
