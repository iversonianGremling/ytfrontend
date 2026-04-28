const LIBRARY_RETURN_KEY = 'ytfront-library-return'

const LIBRARY_PATHS = new Set([
  '/library',
  '/liked',
  '/history',
  '/subscriptions',
  '/playlists',
  '/categories',
  '/music/library',
  '/stats',
])

function extractPathname(target: string) {
  return target.split('?')[0]?.split('#')[0] || target
}

export function isLibraryPathname(pathname: string) {
  return LIBRARY_PATHS.has(pathname)
}

export function rememberLibraryReturnTarget(target: string) {
  if (typeof window === 'undefined') return
  if (isLibraryPathname(extractPathname(target))) return
  window.sessionStorage.setItem(LIBRARY_RETURN_KEY, target)
}

export function getLibraryReturnTarget(fallback = '/feed') {
  if (typeof window === 'undefined') return fallback
  const stored = window.sessionStorage.getItem(LIBRARY_RETURN_KEY)
  if (!stored) return fallback
  return isLibraryPathname(extractPathname(stored)) ? fallback : stored
}
