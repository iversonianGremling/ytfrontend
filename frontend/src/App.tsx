import { useEffect, useMemo, useRef, useState } from 'react'
import { Routes, Route, useNavigate, useLocation, type Location } from 'react-router-dom'
import { flushSync } from 'react-dom'
import Navbar from './components/Navbar'
import QueuePanel from './components/QueuePanel'
import Home from './pages/Home'
import Search from './pages/Search'
import Watch from './pages/Watch'
import Channel from './pages/Channel'
import Playlist from './pages/Playlist'
import Feed from './pages/Feed'
import Music from './pages/Music'
import MusicArtist from './pages/MusicArtist'
import MusicAlbum from './pages/MusicAlbum'
import Library from './pages/Library'
import CategoryPage from './pages/CategoryPage'
import MusicLibrary from './pages/MusicLibrary'
import MusicStats from './pages/MusicStats'
import MixDetailPage, { MixesListPage } from './pages/Mixes'
import Player from './components/Player'
import { useQueueStore } from './stores/queue'
import { useMusicPanel } from './stores/musicPanel'
import CategorySidebar from './components/CategorySidebar'
import MusicSidebar from './components/MusicSidebar'
import { usePlayerStore } from './stores/player'
import { useSearchModeStore } from './stores/searchMode'
import { api } from './lib/api'

const cinemaViewKey = 'ytfront_cinema_view'

function readStoredCinemaView() {
  if (typeof window === 'undefined') return false
  return window.localStorage.getItem(cinemaViewKey) === 'true'
}

export default function App() {
  const navigate = useNavigate()
  const location = useLocation()
  const [showQueue, setShowQueue] = useState(false)
  const [queueExpanded, setQueueExpanded] = useState(true)
  const [cinemaView, setCinemaView] = useState(readStoredCinemaView)
  const [backgroundLocation, setBackgroundLocation] = useState<Location | null>(null)
  const mainRef = useRef<HTMLElement>(null)

  // Drag-to-minimize state
  const [playerDragY, setPlayerDragY] = useState(0)
  const [playerDragSnapping, setPlayerDragSnapping] = useState(false)
  const playerDragRef = useRef<{ active: boolean; started: boolean; startX: number; startY: number }>({
    active: false, started: false, startX: 0, startY: 0,
  })

  const toggleMusicSidebar = useMusicPanel(s => s.toggleSidebar)
  const searchMode = useSearchModeStore((s) => s.mode)
  const isMusicRoute = location.pathname.startsWith('/music')
  const queue = useQueueStore((s) => s.queue)
  const queueIndex = useQueueStore((s) => s.queueIndex)
  const setQueueIndex = useQueueStore((s) => s.setQueueIndex)
  const hasQueue = queue.length > 0
  const queuedVideoId = queueIndex >= 0 ? (queue[queueIndex]?.videoId || null) : null

  const playerActive = usePlayerStore((s) => s.active)
  const playerVideoId = usePlayerStore((s) => s.videoId)
  const playerMediaKind = usePlayerStore((s) => s.mediaKind)
  const playerIsMusicVideo = usePlayerStore((s) => s.isMusicVideo)
  const preferFullWatchOverride = usePlayerStore((s) => s.preferFullWatchOverride)
  const deactivatePlayer = usePlayerStore((s) => s.deactivatePlayer)
  const setPreferFullWatchOverride = usePlayerStore((s) => s.setPreferFullWatchOverride)
  const navSearchMusic = useSearchModeStore((s) => s.mode === 'music')

  const isWatchRoute = location.pathname === '/watch'
  const routeVideoId = isWatchRoute ? new URLSearchParams(location.search).get('v') : null
  /** Pasted / new-tab `/watch?v=…` — no prior route, so `backgroundLocation` was never set. */
  const watchDeeplinkExpanded = Boolean(isWatchRoute && routeVideoId && backgroundLocation === null)
  /** Blurred page under the watch overlay for deep links (music home behind the overlay). */
  const watchDeeplinkBackdrop = useMemo<Location>(
    () => ({
      pathname: '/music',
      search: '',
      hash: '',
      state: null,
      key: 'watch-deeplink-bg',
    }),
    [],
  )
  const resolvedBackgroundLocation = backgroundLocation
    ?? (watchDeeplinkExpanded ? watchDeeplinkBackdrop : null)
  const shouldForceMiniMusic = Boolean(
    isWatchRoute
      && routeVideoId
      && playerActive
      && !playerIsMusicVideo
      && (playerMediaKind === 'music' || navSearchMusic)
      && !preferFullWatchOverride
      && !watchDeeplinkExpanded,
  )
  const overlayWatch = isWatchRoute && !shouldForceMiniMusic && !!resolvedBackgroundLocation && !!routeVideoId
  const routeContentLocation = (overlayWatch || shouldForceMiniMusic) && resolvedBackgroundLocation ? resolvedBackgroundLocation : location
  const persistentVideoId = isWatchRoute ? routeVideoId : (playerActive ? playerVideoId : null)
  const showMiniPlayer = Boolean(playerActive && playerVideoId && (!isWatchRoute || shouldForceMiniMusic))
  const cinemaActive = !overlayWatch && isWatchRoute && cinemaView
  const miniAsBottomBar = showMiniPlayer
    && !playerIsMusicVideo
    && (
      isMusicRoute
      || shouldForceMiniMusic
      || navSearchMusic
      || playerMediaKind === 'music'
    )
  const overlayQueueOffsetClass = hasQueue
    ? (queueExpanded ? 'xl:right-[340px]' : 'xl:right-[56px]')
    : 'xl:right-0'
  const playerRootClass = overlayWatch
    ? `fixed left-0 right-0 ${overlayQueueOffsetClass} bottom-0 top-[calc(3.5rem+1px)] z-[110] flex min-h-0 flex-col overflow-y-auto overscroll-y-contain bg-[rgb(6,10,18)]`
    : showMiniPlayer
      ? miniAsBottomBar
        ? 'fixed inset-x-0 bottom-0 z-[220]'
        : 'fixed bottom-3 right-2 z-[200] w-[min(360px,calc(100vw-1rem))] sm:bottom-4 sm:right-4 sm:w-[360px]'
      : `${cinemaActive ? 'w-full px-0 pt-2 sm:px-3 lg:px-4' : 'page-container'} ${hasQueue && queueExpanded ? 'xl:pr-[380px]' : ''}`
  const playerInnerClass = overlayWatch ? 'flex w-full flex-col px-0 pb-6 pt-0' : ''
  const playerShellClass = showMiniPlayer
    ? miniAsBottomBar
      ? 'player-shell player-shell-mini overflow-hidden bg-black shadow-[0_-12px_30px_rgba(0,0,0,0.55)]'
      : 'player-shell player-shell-mini overflow-hidden bg-bg-2/96 shadow-[0_18px_48px_rgba(0,0,0,0.42)]'
    : `player-shell player-shell-full ${
        overlayWatch
          ? 'overflow-hidden bg-bg-2/96 shadow-[0_26px_72px_rgba(0,0,0,0.38)]'
          : cinemaActive
            ? 'overflow-hidden bg-bg-2/92 shadow-[0_26px_72px_rgba(0,0,0,0.38)]'
            : ''
      }`

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(cinemaViewKey, String(cinemaView))
  }, [cinemaView])

  useEffect(() => {
    if (routeVideoId) api.prefetch(routeVideoId).catch(() => {})
  }, [routeVideoId])

  useEffect(() => {
    if (location.pathname !== '/watch') {
      setBackgroundLocation(location)
    }
  }, [location])

  /** Full-screen watch overlay: keep the frozen background route from scrolling under the fixed player. */
  useEffect(() => {
    if (!overlayWatch) return
    const el = mainRef.current
    if (el) el.scrollTop = 0
  }, [overlayWatch, location.pathname, location.search])

  /** Prevent a second (window) scrollbar beside the overlay's own `overflow-y-auto` scroller. */
  useEffect(() => {
    if (!overlayWatch) return
    const html = document.documentElement
    const body = document.body
    const prevHtmlOverflow = html.style.overflow
    const prevBodyOverflow = body.style.overflow
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    return () => {
      html.style.overflow = prevHtmlOverflow
      body.style.overflow = prevBodyOverflow
    }
  }, [overlayWatch])

  /** Reset drag state on route change so stale drag offsets don't carry over. */
  useEffect(() => {
    setPlayerDragY(0)
    setPlayerDragSnapping(false)
    playerDragRef.current.active = false
    playerDragRef.current.started = false
  }, [location.pathname])

  useEffect(() => {
    if (!queuedVideoId) return

    const params = new URLSearchParams(location.search)
    if (location.pathname === '/watch' && params.get('v') !== queuedVideoId) {
      navigate(`/watch?v=${queuedVideoId}`, { replace: true })
    }
    /** Do not redirect away from /music, /channel, etc. while a queue is playing — that breaks in-app links (e.g. artist/album from Watch). */
  }, [location.pathname, location.search, navigate, queuedVideoId])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'q') handleQueueToggle()
      if (e.key === 'm') {
        if (searchMode === 'music') toggleMusicSidebar()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [toggleMusicSidebar, hasQueue, queueExpanded, searchMode])

  useEffect(() => {
    if (!hasQueue) {
      setShowQueue(false)
      setQueueExpanded(true)
    }
  }, [hasQueue])

  function handleQueueToggle() {
    if (!hasQueue) return

    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1280px)').matches) {
      setQueueExpanded((value) => !value)
      return
    }

    setShowQueue((value) => !value)
  }

  function runPlayerTransition(action: () => void) {
    if (document.startViewTransition) {
      document.startViewTransition(() => {
        flushSync(action)
      })
      return
    }

    action()
  }

  function snapPlayerBack() {
    setPlayerDragSnapping(true)
    setPlayerDragY(0)
    setTimeout(() => setPlayerDragSnapping(false), 350)
  }

  function onPlayerContainerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!(overlayWatch || showMiniPlayer)) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, input, [role="slider"], a, [data-controls]')) return
    // In overlay-watch mode only allow drag from within the player video area.
    if (overlayWatch && !(e.target as HTMLElement).closest('[data-player-drag-zone]')) return
    playerDragRef.current = { active: true, started: false, startX: e.clientX, startY: e.clientY }
  }

  function onPlayerContainerPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = playerDragRef.current
    if (!drag.active) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (!drag.started) {
      if (Math.abs(dy) < 8) return
      // Cancel if horizontal motion dominates (e.g. seek scrub).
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
    const threshold = overlayWatch ? 120 : 60
    if (dy > threshold) {
      if (overlayWatch) {
        // Snap transform to 0 before view transition captures the snapshot.
        flushSync(() => setPlayerDragY(0))
        handleMinimizePlayer()
      } else {
        setPlayerDragY(0)
        deactivatePlayer()
      }
    } else {
      snapPlayerBack()
    }
  }

  function handleMinimizePlayer() {
    setPreferFullWatchOverride(false)
    const target = backgroundLocation
      ? `${backgroundLocation.pathname}${backgroundLocation.search}${backgroundLocation.hash}`
      : playerMediaKind === 'music' && !playerIsMusicVideo ? '/music' : '/feed'
    runPlayerTransition(() => {
      navigate(target, backgroundLocation ? { replace: true } : undefined)
    })
  }

  function handleOpenFullPlayer() {
    if (!playerVideoId) return
    setPreferFullWatchOverride(true)
    runPlayerTransition(() => {
      navigate(`/watch?v=${playerVideoId}`)
    })
  }

  return (
    <div className="flex min-h-screen min-h-[100dvh] flex-col">
      <Navbar onToggleQueue={handleQueueToggle} />

      <div className="flex w-full flex-1 min-h-0">
        {!cinemaActive && searchMode === 'video' ? <CategorySidebar /> : null}
        {!cinemaActive && searchMode === 'music' ? <MusicSidebar /> : null}
        <div
          className={`flex w-full min-w-0 flex-1 px-0 ${
            hasQueue ? (cinemaActive ? 'gap-0' : 'gap-3') : ''
          } ${cinemaActive ? 'pb-4 sm:px-3 lg:px-4' : 'pb-5'}`}
        >
        <div className="flex min-h-0 min-w-0 flex-1 justify-center">
        <main
          ref={mainRef}
          className={`relative w-full min-w-0 flex-1 overflow-x-hidden ${
            cinemaActive ? 'max-w-[1860px]' : 'max-w-[1680px]'
          } ${
            overlayWatch
              ? 'overflow-y-hidden overscroll-y-none'
              : 'overflow-y-visible sm:overflow-y-auto'
          } ${showMiniPlayer ? (miniAsBottomBar ? 'pb-[5.25rem] sm:pb-20' : 'pb-44 sm:pb-36') : ''}`}
        >
          {persistentVideoId ? (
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
              {/* Drag handle pill shown above the mini bar */}
              {showMiniPlayer && (
                <div className="pointer-events-none absolute inset-x-0 -top-3 z-10 flex justify-center">
                  <div className="h-[3px] w-9 rounded-full bg-white/30" />
                </div>
              )}
              <div className={playerInnerClass}>
                <div
                  className={playerShellClass}
                  style={{ viewTransitionName: 'player-shell', touchAction: overlayWatch ? 'pan-x' : 'none' }}
                  data-player-drag-zone=""
                >
                  <Player
                    videoId={persistentVideoId}
                    mini={showMiniPlayer}
                    bottomBar={showMiniPlayer && miniAsBottomBar}
                    embeddedWatchOverlay={overlayWatch}
                    onMinimize={showMiniPlayer ? undefined : handleMinimizePlayer}
                    onMaximize={showMiniPlayer ? handleOpenFullPlayer : undefined}
                    onOpenQueue={miniAsBottomBar && hasQueue ? () => setShowQueue(true) : undefined}
                    onClose={showMiniPlayer ? deactivatePlayer : undefined}
                    cinemaView={!overlayWatch && !showMiniPlayer && cinemaActive}
                    showCinemaToggle={!overlayWatch && !showMiniPlayer && isWatchRoute}
                    onToggleCinema={!overlayWatch && !showMiniPlayer ? () => setCinemaView((value) => !value) : undefined}
                  />
                </div>

                {overlayWatch ? (
                  <div className="pt-0">
                    <Routes location={location}>
                      <Route
                        path="/watch"
                        element={
                          <Watch
                            cinemaView={false}
                            watchDeeplinkExpanded={watchDeeplinkExpanded}
                            playerOverlayMode
                          />
                        }
                      />
                    </Routes>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <Routes location={routeContentLocation}>
            <Route path="/" element={<Feed actualLocation={location} />} />
            <Route path="/home" element={<Home />} />
            <Route path="/search" element={<Search />} />
            <Route path="/watch" element={<Watch cinemaView={cinemaActive} watchDeeplinkExpanded={watchDeeplinkExpanded} />} />
            <Route path="/channel/:id" element={<Channel />} />
            <Route path="/playlist/:id" element={<Playlist />} />
            <Route path="/feed" element={<Feed actualLocation={location} />} />
            <Route path="/library" element={<Library />} />
            <Route
              path="/liked"
              element={<Library initialPrimary="activity" initialHistoryLikedOnly initialHistoryOrderBy="score" />}
            />
            <Route path="/history" element={<Library initialPrimary="activity" />} />
            <Route path="/subscriptions" element={<Library initialPrimary="collections" initialCollection="subscriptions" />} />
            <Route path="/playlists" element={<Library initialPrimary="collections" initialCollection="playlists" />} />
            <Route path="/explore" element={<Feed initialMode="explore" actualLocation={location} />} />
            <Route path="/categories" element={<Library initialPrimary="collections" initialCollection="categories" />} />
            <Route path="/library/category/:id" element={<CategoryPage />} />
            <Route path="/music/library" element={<MusicLibrary />} />
            <Route path="/music/artist/:artistName" element={<MusicArtist />} />
            <Route path="/music/album/:albumKey" element={<MusicAlbum />} />
            <Route path="/music" element={<Music />} />
            <Route path="/stats" element={<MusicStats />} />
            <Route path="/mixes" element={<MixesListPage />} />
            <Route path="/mixes/:mixId" element={<MixDetailPage />} />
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
                  <QueuePanel onSelectVideo={(i) => { setQueueIndex(i) }} />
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
                  <span className="mt-3 rounded-full bg-accent px-2 py-1 text-[10px] font-semibold leading-none text-white">
                    {queue.length}
                  </span>
                </div>
              )}
            </aside>

            {showQueue ? (
              <>
                <div
                  className={`fixed inset-0 bg-black/55 backdrop-blur-sm xl:hidden ${miniAsBottomBar ? 'z-[380]' : 'z-[150]'}`}
                  onClick={() => setShowQueue(false)}
                />
                <aside
                  className={`
                  fixed right-0 top-0 h-screen w-full overflow-y-auto
                  border-l border-border/80 bg-[rgba(8,12,22,0.96)] backdrop-blur-xl
                  sm:w-[360px] xl:hidden
                  ${miniAsBottomBar ? 'z-[390]' : 'z-[160]'}
                `}
                >
                  <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border/80 bg-[rgba(8,12,22,0.92)] px-4 py-3">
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
                  <QueuePanel onSelectVideo={(i) => { setQueueIndex(i); setShowQueue(false) }} />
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
