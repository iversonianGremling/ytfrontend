import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueueStore } from '../stores/queue'
import { useMusicPanel } from '../stores/musicPanel'
import { isLibraryPathname, rememberLibraryReturnTarget } from '../lib/libraryNavigation'
import FetchStatusPanel from './FetchStatusPanel'

interface MusicNavbarProps {
  onToggleQueue: () => void
  /** Hide the queue toggle while the now-playing modal is open (it hosts its own queue). */
  hideQueueButton?: boolean
}

type ResolvedInput =
  | { kind: 'video'; videoId: string }
  | { kind: 'playlist'; playlistId: string }
  | { kind: 'search'; query: string }

const YT_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be',
])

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
    try { return new URL(value) } catch { /* ignore */ }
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
    if (head === 'playlist' && parts[1]) return { kind: 'playlist', playlistId: decodeURIComponent(parts[1]) }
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
      if (head === 'shorts' && parts[1]) return { kind: 'video', videoId: parts[1] }
      if (head === 'embed' && parts[1]) return { kind: 'video', videoId: parts[1] }
    }
  }
  if (/^(PL|UU|LL|FL|RD|OLAK5uy_|RDCLAK5uy_)[A-Za-z0-9_-]{10,}$/.test(trimmed)) {
    return { kind: 'playlist', playlistId: trimmed }
  }
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return { kind: 'video', videoId: trimmed }
  return { kind: 'search', query: trimmed }
}

function navIconClass(isActive: boolean) {
  return isActive
    ? 'nav-chip nav-chip-active h-9 w-9 justify-center px-0 py-0'
    : 'nav-chip h-9 w-9 justify-center px-0 py-0'
}

export default function MusicNavbar({ onToggleQueue, hideQueueButton }: MusicNavbarProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const queueLength = useQueueStore((s) => s.queue.length)
  const musicSidebarOpen = useMusicPanel((s) => s.sidebarOpen)
  const toggleMusicSidebar = useMusicPanel((s) => s.toggleSidebar)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchPending, setSearchPending] = useState(false)
  const pendingSearchTimeoutRef = useRef<number | null>(null)
  const routeQuery = new URLSearchParams(location.search).get('q') || ''
  const isLibraryRoute = isLibraryPathname(location.pathname)

  function clearPending() {
    if (pendingSearchTimeoutRef.current !== null) {
      window.clearTimeout(pendingSearchTimeoutRef.current)
      pendingSearchTimeoutRef.current = null
    }
  }

  useEffect(() => {
    if (location.pathname === '/music') {
      setSearchQuery(routeQuery)
      return
    }
  }, [location.pathname, routeQuery])

  useEffect(() => {
    if (isLibraryRoute) return
    rememberLibraryReturnTarget(`${location.pathname}${location.search}${location.hash}`)
  }, [isLibraryRoute, location.pathname, location.search, location.hash])

  useEffect(() => {
    clearPending()
    setSearchPending(false)
  }, [location.pathname, location.search])

  useEffect(() => {
    return () => {
      if (pendingSearchTimeoutRef.current !== null) window.clearTimeout(pendingSearchTimeoutRef.current)
    }
  }, [])

  function handleSearchInputChange(e: ChangeEvent<HTMLInputElement>) {
    setSearchQuery(e.target.value)
  }

  function handleSearch(e: FormEvent) {
    e.preventDefault()
    clearPending()
    const resolved = resolveSearchTarget(searchQuery)
    if (!resolved) return

    if (resolved.kind === 'video') {
      // Redirect YouTube video links to the video app
      setSearchPending(false)
      window.location.href = `/watch?v=${encodeURIComponent(resolved.videoId)}`
    } else if (resolved.kind === 'playlist') {
      setSearchPending(false)
      window.location.href = `/playlist/${encodeURIComponent(resolved.playlistId)}`
    } else {
      if (resolved.query.trim().length < 3) {
        if (!resolved.query.trim()) {
          clearPending(); setSearchPending(false); setSearchQuery('')
          navigate('/music', { replace: true })
        }
        return
      }
      setSearchPending(true)
      navigate(`/music?q=${encodeURIComponent(resolved.query)}`)
    }
  }

  function handleClearSearch() {
    clearPending(); setSearchPending(false); setSearchQuery('')
    navigate('/music', { replace: true })
  }

  return (
    <nav className="sticky top-0 z-[500] border-b border-border/70 bg-bg/95 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1680px] items-center gap-1 px-3 py-2 sm:px-4 lg:px-5">
        <button
          type="button"
          className={musicSidebarOpen ? 'nav-chip nav-chip-active h-9 w-9 justify-center px-0 py-0' : navIconClass(false)}
          onClick={toggleMusicSidebar}
          aria-label={musicSidebarOpen ? 'Close music library' : 'Open music library'}
          aria-pressed={musicSidebarOpen}
          title={musicSidebarOpen ? 'Close music library' : 'Music library'}
        >
          <svg viewBox="0 0 24 24" className="h-[20px] w-[20px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 8a2 2 0 0 1 2-2h4l2 2h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8z" />
          </svg>
        </button>

        <button
          type="button"
          className="inline-flex h-9 w-9 items-center justify-center border-none bg-transparent p-0 text-music shadow-none outline-none transition-colors duration-200 hover:text-music-hover focus:outline-none focus:ring-0"
          onClick={() => { clearPending(); setSearchQuery(''); navigate('/music') }}
          aria-label="Go to music home"
          title="Music home"
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor" aria-hidden="true">
            <path d="M8 6l10 6-10 6V6z" />
          </svg>
        </button>

        <form className="min-w-0 flex-1" onSubmit={handleSearch}>
          <div className="group flex h-10 w-full items-center gap-2 rounded-panel border border-border/80 bg-bg-2 px-3 transition-colors duration-200 focus-within:border-accent/45">
            {searchPending ? (
              <span className="h-3.5 w-3.5 rounded-full border-2 border-text-2/20 border-t-accent animate-spin" />
            ) : (
              <span className="text-base leading-none text-text-2 transition-colors duration-200 group-focus-within:text-accent" aria-hidden="true">
                ♪
              </span>
            )}
            <input
              value={searchQuery}
              onChange={handleSearchInputChange}
              placeholder="Search music or paste a playlist"
              type="search"
              className="min-w-0 flex-1 border-none bg-transparent px-0 py-0 text-[14px] shadow-none focus:ring-0"
              aria-label="Search music"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={handleClearSearch}
                className="shrink-0 border-0 bg-transparent p-0 text-text-2/60 hover:bg-transparent hover:text-text hover:brightness-100"
                aria-label="Clear search"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            )}
          </div>
        </form>

        <FetchStatusPanel />

        {queueLength > 0 && !hideQueueButton ? (
          <button
            type="button"
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-border bg-bg-3 text-text-2 transition-colors duration-200 hover:border-accent hover:text-text"
            onClick={onToggleQueue}
            title="Queue"
            aria-label={`Queue with ${queueLength} items`}
          >
            <span className="text-[15px] leading-none">≣</span>
            <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-accent px-1 py-[1px] text-center text-[10px] font-semibold leading-none text-on-accent">
              {queueLength}
            </span>
          </button>
        ) : null}
      </div>
    </nav>
  )
}
