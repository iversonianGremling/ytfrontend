import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueueStore } from '../stores/queue'
import { useSearchModeStore } from '../stores/searchMode'
import { usePlayerStore } from '../stores/player'
import { useCategoryPanel } from '../stores/categoryPanel'
import { useMusicPanel } from '../stores/musicPanel'
import { getLibraryReturnTarget, isLibraryPathname, rememberLibraryReturnTarget } from '../lib/libraryNavigation'

interface NavbarProps {
  onToggleQueue: () => void
}

type ResolvedInput =
  | { kind: 'video'; videoId: string }
  | { kind: 'playlist'; playlistId: string }
  | { kind: 'search'; query: string }

const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
])

type SearchMode = 'video' | 'music'

function parseUrlInput(input: string): URL | null {
  const trimmed = input.trim()
  if (!trimmed) return null

  const candidates: string[] = []
  const hasProtocol = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)
  const isRelativePath = trimmed.startsWith('/')
  const looksLikeHost = /^(www\.|youtu\.be\/|(?:m\.|music\.)?youtube\.com\/|\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\/)/.test(trimmed)

  if (hasProtocol) candidates.push(trimmed)
  if (isRelativePath) candidates.push(`http://local${trimmed}`)
  if (looksLikeHost) {
    const prefix = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\//.test(trimmed) ? 'http://' : 'https://'
    candidates.push(`${prefix}${trimmed}`)
  }

  for (const value of candidates) {
    try {
      return new URL(value)
    } catch {
      // Ignore invalid candidates.
    }
  }

  return null
}

function resolveSearchTarget(input: string): ResolvedInput | null {
  const trimmed = input.trim()
  if (!trimmed) return null

  const parsed = parseUrlInput(trimmed)
  if (parsed) {
    const parts = parsed.pathname.split('/').filter(Boolean)
    const head = parts[0] || ''

    if (head === 'playlist' && parts[1]) {
      return { kind: 'playlist', playlistId: decodeURIComponent(parts[1]) }
    }

    if (head === 'watch') {
      const videoId = parsed.searchParams.get('v')
      const playlistId = parsed.searchParams.get('list')
      if (videoId) return { kind: 'video', videoId }
      if (playlistId) return { kind: 'playlist', playlistId }
    }

    const host = parsed.hostname.toLowerCase()
    if (host === 'youtu.be') {
      const videoId = parts[0]
      if (videoId) return { kind: 'video', videoId }
    }

    if (YT_HOSTS.has(host)) {
      if (head === 'playlist') {
        const playlistId = parsed.searchParams.get('list')
        if (playlistId) return { kind: 'playlist', playlistId }
      }

      if (head === 'shorts' && parts[1]) {
        return { kind: 'video', videoId: parts[1] }
      }

      if (head === 'embed' && parts[1]) {
        return { kind: 'video', videoId: parts[1] }
      }
    }
  }

  if (/^(PL|UU|LL|FL|RD|OLAK5uy_|RDCLAK5uy_)[A-Za-z0-9_-]{10,}$/.test(trimmed)) {
    return { kind: 'playlist', playlistId: trimmed }
  }

  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return { kind: 'video', videoId: trimmed }
  }

  return { kind: 'search', query: trimmed }
}

function navIconClass(isActive: boolean) {
  return isActive ? 'nav-chip nav-chip-active h-9 w-9 justify-center px-0 py-0' : 'nav-chip h-9 w-9 justify-center px-0 py-0'
}

export default function Navbar({ onToggleQueue }: NavbarProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const queueLength = useQueueStore((s) => s.queue.length)
  const categorySidebarOpen = useCategoryPanel((s) => s.sidebarOpen)
  const toggleCategorySidebar = useCategoryPanel((s) => s.toggleSidebar)
  const setCategorySidebarOpen = useCategoryPanel((s) => s.setSidebarOpen)
  const musicSidebarOpen = useMusicPanel((s) => s.sidebarOpen)
  const toggleMusicSidebar = useMusicPanel((s) => s.toggleSidebar)
  const setMusicSidebarOpen = useMusicPanel((s) => s.setSidebarOpen)
  const [searchQuery, setSearchQuery] = useState('')
  const searchMode = useSearchModeStore((s) => s.mode) as SearchMode
  const setSearchMode = useSearchModeStore((s) => s.setSearchMode)
  const setPreferMusicChrome = usePlayerStore((s) => s.setPreferMusicChrome)
  const [searchPending, setSearchPending] = useState(false)
  const pendingSearchTimeoutRef = useRef<number | null>(null)
  const routeQuery = new URLSearchParams(location.search).get('q') || ''
  const isLibraryRoute = isLibraryPathname(location.pathname)

  function clearPendingSearchNavigation() {
    if (pendingSearchTimeoutRef.current !== null) {
      window.clearTimeout(pendingSearchTimeoutRef.current)
      pendingSearchTimeoutRef.current = null
    }
  }

  useEffect(() => {
    const pathname = location.pathname
    if (pathname === '/music') {
      setSearchMode('music')
      setPreferMusicChrome(true)
      return
    }
    if (pathname === '/' || pathname === '/feed' || pathname === '/home' || pathname === '/search') {
      setSearchMode('video')
      setPreferMusicChrome(false)
    }
  }, [location.pathname, setSearchMode, setPreferMusicChrome])

  useEffect(() => {
    if (location.pathname === '/search' || location.pathname === '/music') {
      setSearchQuery(routeQuery)
      return
    }
    if (location.pathname === '/' || location.pathname === '/feed' || location.pathname === '/home') {
      setSearchQuery('')
    }
  }, [location.pathname, routeQuery])

  useEffect(() => {
    if (isLibraryRoute) return
    rememberLibraryReturnTarget(`${location.pathname}${location.search}${location.hash}`)
  }, [isLibraryRoute, location.pathname, location.search, location.hash])

  useEffect(() => {
    clearPendingSearchNavigation()
    setSearchPending(false)
  }, [location.pathname, location.search])

  useEffect(() => {
    return () => {
      if (pendingSearchTimeoutRef.current !== null) {
        window.clearTimeout(pendingSearchTimeoutRef.current)
      }
    }
  }, [])

  function scheduleSearchNavigation(nextQuery: string, nextMode: SearchMode) {
    clearPendingSearchNavigation()

    const trimmed = nextQuery.trim()
    const resolved = resolveSearchTarget(trimmed)
    const baseTarget = nextMode === 'music' ? '/music' : '/feed'
    const searchTargetPath = nextMode === 'music' ? '/music' : '/search'
    const nextRouteQuery = new URLSearchParams(location.search).get('q') || ''

    if (!trimmed || (resolved?.kind === 'search' && trimmed.length < 3)) {
      if (!nextRouteQuery) {
        setSearchPending(false)
        return
      }

      setSearchPending(true)
      pendingSearchTimeoutRef.current = window.setTimeout(() => {
        pendingSearchTimeoutRef.current = null
        navigate(baseTarget, { replace: true })
      }, 500)
      return
    }

    if (!resolved || resolved.kind !== 'search') {
      setSearchPending(false)
      return
    }

    if (location.pathname === searchTargetPath && nextRouteQuery === trimmed) {
      setSearchPending(false)
      return
    }

    setSearchPending(true)
    pendingSearchTimeoutRef.current = window.setTimeout(() => {
      pendingSearchTimeoutRef.current = null
      navigate(`${searchTargetPath}?q=${encodeURIComponent(trimmed)}`, { replace: true })
    }, 500)
  }

  function setMode(nextMode: SearchMode) {
    clearPendingSearchNavigation()
    setSearchMode(nextMode)
    setPreferMusicChrome(nextMode === 'music')
    if (nextMode === 'music') {
      setCategorySidebarOpen(false)
    } else {
      setMusicSidebarOpen(false)
    }

    const typedQuery = searchQuery.trim()
    const resolvedTyped = resolveSearchTarget(typedQuery)
    const query = routeQuery || (resolvedTyped?.kind === 'search' && typedQuery.length >= 3 ? typedQuery : '')
    const pathname = location.pathname

    if (nextMode === 'music') {
      if (query) {
        navigate(`/music?q=${encodeURIComponent(query)}`)
        return
      }
      if (pathname === '/' || pathname === '/feed' || pathname === '/home' || pathname === '/search') {
        navigate('/music')
        return
      }
      return
    }

    if (pathname === '/music') {
      if (query) {
        navigate(`/search?q=${encodeURIComponent(query)}`)
      } else {
        navigate('/feed')
      }
    }
  }

  function handleClearSearch() {
    clearPendingSearchNavigation()
    setSearchPending(false)
    setSearchQuery('')
    navigate(searchMode === 'music' ? '/music' : '/feed', { replace: true })
  }

  function handleSearchInputChange(e: ChangeEvent<HTMLInputElement>) {
    const nextQuery = e.target.value
    setSearchQuery(nextQuery)
    scheduleSearchNavigation(nextQuery, searchMode)
  }

  function handleSearch(e: FormEvent) {
    e.preventDefault()
    clearPendingSearchNavigation()
    const resolved = resolveSearchTarget(searchQuery)
    if (!resolved) return

    if (resolved.kind === 'video') {
      setSearchPending(false)
      navigate(`/watch?v=${encodeURIComponent(resolved.videoId)}`)
    } else if (resolved.kind === 'playlist') {
      setSearchPending(false)
      navigate(`/playlist/${encodeURIComponent(resolved.playlistId)}`)
    } else {
      if (resolved.query.trim().length < 3) {
        if (!resolved.query.trim()) {
          handleClearSearch()
        }
        return
      }
      setSearchPending(true)
      navigate(
        searchMode === 'music'
          ? `/music?q=${encodeURIComponent(resolved.query)}`
          : `/search?q=${encodeURIComponent(resolved.query)}`
      )
    }
  }

  function handleLibraryToggle() {
    clearPendingSearchNavigation()
    if (isLibraryRoute) {
      navigate(getLibraryReturnTarget(), { replace: true })
      return
    }
    rememberLibraryReturnTarget(`${location.pathname}${location.search}${location.hash}`)
    navigate(searchMode === 'music' ? '/music/library' : '/library')
  }

  function handleSidebarToggle() {
    if (searchMode === 'music') {
      toggleMusicSidebar()
      return
    }
    toggleCategorySidebar()
  }

  function handleHomeNavigation() {
    clearPendingSearchNavigation()
    setSearchPending(false)
    navigate(searchMode === 'music' ? '/music' : '/feed')
  }

  return (
    <nav className="sticky top-0 z-[120] border-b border-border/70 bg-[rgba(6,10,18,0.94)] backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1680px] items-center gap-1 px-3 py-2 sm:px-4 lg:px-5">
        <button
          type="button"
          className={(searchMode === 'music' ? musicSidebarOpen : categorySidebarOpen) ? 'nav-chip nav-chip-active h-9 w-9 justify-center px-0 py-0' : navIconClass(false)}
          onClick={handleSidebarToggle}
          aria-label={searchMode === 'music'
            ? (musicSidebarOpen ? 'Close music library' : 'Open music library')
            : (categorySidebarOpen ? 'Close categories' : 'Open categories')}
          aria-pressed={searchMode === 'music' ? musicSidebarOpen : categorySidebarOpen}
          title={searchMode === 'music'
            ? (musicSidebarOpen ? 'Close music library' : 'Music library')
            : (categorySidebarOpen ? 'Close categories' : 'Categories and tags')}
        >
          <svg viewBox="0 0 24 24" className="h-[20px] w-[20px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 8a2 2 0 0 1 2-2h4l2 2h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8z" />
          </svg>
        </button>

        <button
          type="button"
          className="inline-flex h-9 w-9 items-center justify-center border-none bg-transparent p-0 text-red-500 shadow-none outline-none transition-colors duration-200 hover:text-red-400 focus:outline-none focus:ring-0"
          onClick={handleHomeNavigation}
          aria-label={searchMode === 'music' ? 'Go to music home' : 'Go to video feed'}
          title={searchMode === 'music' ? 'Music home' : 'Video feed'}
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor" aria-hidden="true">
            <path d="M8 6l10 6-10 6V6z" />
          </svg>
        </button>

        <form className="min-w-0 flex-1" onSubmit={handleSearch}>
          <div className="group flex h-10 w-full items-center gap-2 rounded-[16px] border border-border/80 bg-bg-2 px-3 transition-colors duration-200 focus-within:border-accent/45">
            {searchPending ? (
              <span className="h-3.5 w-3.5 rounded-full border-2 border-text-2/20 border-t-accent animate-spin" />
            ) : searchMode === 'music' ? (
              <span className="text-base leading-none text-text-2 transition-colors duration-200 group-focus-within:text-accent" aria-hidden="true">
                ♪
              </span>
            ) : (
              <span className="inline-flex shrink-0 text-text-2 transition-colors duration-200 group-focus-within:text-accent" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  className="h-[17px] w-[17px]"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
              </span>
            )}
            <input
              value={searchQuery}
              onChange={handleSearchInputChange}
              placeholder={searchMode === 'music' ? 'Search music or paste a playlist' : 'Search videos or paste a YouTube URL'}
              type="search"
              className="min-w-0 flex-1 border-none bg-transparent px-0 py-0 text-[14px] shadow-none focus:ring-0"
              aria-label={searchMode === 'music' ? 'Search music' : 'Search videos'}
            />
          </div>
        </form>

        <button
          type="button"
          className={searchMode === 'music' ? 'nav-chip nav-chip-active h-9 w-9 justify-center px-0 py-0' : 'nav-chip h-9 w-9 justify-center px-0 py-0'}
          onClick={() => setMode(searchMode === 'video' ? 'music' : 'video')}
          aria-label={`Switch to ${searchMode === 'music' ? 'video' : 'music'} search`}
          title={searchMode === 'music' ? 'Music mode — switch to video' : 'Video mode — switch to music'}
        >
          {searchMode === 'music' ? (
            <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="2" y="7" width="15" height="12" rx="2" />
              <path d="M17 11l5-3v8l-5-3z" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className={navIconClass(isLibraryRoute)}
          onClick={handleLibraryToggle}
          aria-label={isLibraryRoute ? 'Close library' : 'Open library'}
          title={isLibraryRoute ? 'Close library' : 'Open library'}
        >
          <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4.5 5.5a2 2 0 0 1 2-2H10v16H6.5a2 2 0 0 0-2 2z" />
            <path d="M19.5 5.5a2 2 0 0 0-2-2H14v16h3.5a2 2 0 0 1 2 2z" />
            <path d="M10 4h4" />
          </svg>
        </button>

        {queueLength > 0 ? (
          <button
            type="button"
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-border bg-bg-3 text-text-2 transition-colors duration-200 hover:border-accent hover:text-text"
            onClick={onToggleQueue}
            title="Queue"
            aria-label={`Queue with ${queueLength} items`}
          >
            <span className="text-[15px] leading-none">≣</span>
            <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-accent px-1 py-[1px] text-center text-[10px] font-semibold leading-none text-white">
              {queueLength}
            </span>
          </button>
        ) : null}
      </div>
    </nav>
  )
}
