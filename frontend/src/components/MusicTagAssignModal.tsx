import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { flattenMusicTagOptions } from '../lib/musicTagFlat'
import type { MusicTagGroup, MusicTagNode, VideoRating } from '../types'

interface MusicTagAssignModalProps {
  open: boolean
  videoId: string | null
  albumName?: string
  artistName?: string
  artistChannelId?: string | null
  onClose: () => void
  onAssigned?: () => void
  /** When provided the modal renders as a dropdown anchored near this element instead of a centered overlay */
  anchorRef?: React.RefObject<HTMLElement>
  /** Video metadata forwarded to the backend so it can skip the Invidious fetch */
  videoTitle?: string
  videoThumbnail?: string
  videoDuration?: number
  videoAuthor?: string
  videoAuthorId?: string
}

type RatingTarget = 'song' | 'album' | 'artist'

function normalizeAlbumToken(value?: string) {
  if (!value) return ''
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function toAlbumKey(albumName?: string, artistName?: string) {
  const normalizedTitle = normalizeAlbumToken(albumName)
  const normalizedArtist = normalizeAlbumToken(artistName)
  if (normalizedArtist && normalizedTitle) return `${normalizedArtist}::${normalizedTitle}`
  return normalizedTitle || normalizedArtist
}

export default function MusicTagAssignModal({
  open,
  videoId,
  albumName,
  artistName,
  artistChannelId,
  onClose,
  onAssigned,
  anchorRef,
  videoTitle,
  videoThumbnail,
  videoDuration,
  videoAuthor,
  videoAuthorId,
}: MusicTagAssignModalProps) {
  const [groups, setGroups] = useState<MusicTagGroup[]>([])
  const [tags, setTags] = useState<MusicTagNode[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [ratings, setRatings] = useState<Record<RatingTarget, VideoRating | null>>({
    song: null,
    album: null,
    artist: null,
  })
  const [ratingBusy, setRatingBusy] = useState<Record<RatingTarget, boolean>>({
    song: false,
    album: false,
    artist: false,
  })
  const [ratingTarget, setRatingTarget] = useState<RatingTarget>('song')

  const albumKey = useMemo(() => toAlbumKey(albumName, artistName), [albumName, artistName])
  const availableTargets = useMemo(
    () => (
      [
        videoId ? { id: 'song' as const, label: 'Song' } : null,
        albumName && albumKey ? { id: 'album' as const, label: 'Album' } : null,
        artistChannelId ? { id: 'artist' as const, label: 'Artist' } : null,
      ].filter(Boolean) as { id: RatingTarget; label: string }[]
    ),
    [albumKey, albumName, artistChannelId, videoId],
  )

  useEffect(() => {
    if (!open) {
      setQuery('')
      setLoadError(null)
      setMessage(null)
      setBusyId(null)
      setRatingBusy({ song: false, album: false, artist: false })
      return
    }
    let cancelled = false
    Promise.all([
      api.musicTags().catch(() => null),
      videoId ? api.getRating(videoId).catch(() => null) : Promise.resolve(null),
      albumName && albumKey ? api.getAlbumRating(albumKey).catch(() => null) : Promise.resolve(null),
      artistChannelId ? api.getChannelRating(artistChannelId).catch(() => null) : Promise.resolve(null),
    ]).then(([tagData, songRating, albumRating, artistRating]) => {
      if (cancelled) return
      if (!tagData) {
        setLoadError('Could not load tags.')
      } else {
        setGroups(tagData.groups)
        setTags(tagData.tags)
      }
      setRatings({
        song: songRating?.rating ?? null,
        album: albumRating?.rating ?? null,
        artist: artistRating?.rating ?? null,
      })
      if (availableTargets.length > 0) setRatingTarget(availableTargets[0].id)
    })
    return () => {
      cancelled = true
    }
  }, [albumKey, albumName, artistChannelId, availableTargets, open, videoId])

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  const flatOptions = useMemo(() => flattenMusicTagOptions(tags, groupMap), [tags, groupMap])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return flatOptions
    return flatOptions.filter((o) => o.searchValue.includes(q))
  }, [flatOptions, query])

  async function handleRate(nextRating: number) {
    if (ratingBusy[ratingTarget]) return
    const current = ratings[ratingTarget]
    const resolved = (current === nextRating ? null : nextRating) as VideoRating | null
    setRatingBusy((prev) => ({ ...prev, [ratingTarget]: true }))
    setMessage(null)
    try {
      if (ratingTarget === 'song' && videoId) {
        if (resolved == null) await api.removeRating(videoId)
        else await api.setRating(videoId, resolved)
      } else if (ratingTarget === 'album' && albumName && albumKey) {
        if (resolved == null) await api.removeAlbumRating(albumKey)
        else {
          await api.setAlbumRating(albumKey, {
            rating: resolved,
            album_title: albumName,
            album_artist: artistName || undefined,
          })
        }
      } else if (ratingTarget === 'artist' && artistChannelId) {
        if (resolved == null) await api.removeChannelRating(artistChannelId)
        else await api.setChannelRating(artistChannelId, resolved, artistName || '')
      } else {
        return
      }
      setRatings((prev) => ({ ...prev, [ratingTarget]: resolved }))
      onAssigned?.()
    } catch {
      setMessage('Could not save rating.')
    } finally {
      setRatingBusy((prev) => ({ ...prev, [ratingTarget]: false }))
    }
  }

  async function handlePick(tagId: number) {
    if (!videoId) return
    setBusyId(tagId)
    setMessage(null)
    try {
      await api.musicLibraryManualAssign({
        video_id: videoId,
        tag_id: tagId,
        title: videoTitle,
        thumbnail: videoThumbnail,
        duration: videoDuration,
        author: videoAuthor,
        author_id: videoAuthorId,
      })
      setMessage('Saved.')
      onAssigned?.()
      window.setTimeout(() => {
        onClose()
      }, 450)
    } catch {
      setMessage('Could not assign tag.')
    } finally {
      setBusyId(null)
    }
  }

  if (!open) return null

  const pos = anchorRef?.current
    ? (() => {
        const rect = anchorRef.current!.getBoundingClientRect()
        const cardWidth = Math.min(416, window.innerWidth - 24)
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - cardWidth - 8))
        return { bottom: window.innerHeight - rect.top + 8, left }
      })()
    : null
  const isDropdown = pos !== null

  const card = (
    <div
      className="flex max-h-[min(88vh,40rem)] w-[min(26rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[22px] border border-border bg-[rgba(10,14,24,0.98)] shadow-[0_28px_80px_rgba(0,0,0,0.55)]"
      onClick={(e) => e.stopPropagation()}
    >
        <div className="border-b border-border/80 px-4 py-3">
          <h2 id="music-tag-assign-title" className="text-sm font-semibold text-text">
            Add
          </h2>
        </div>

        {availableTargets.length > 0 ? (
          <div className="border-b border-border/60 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {availableTargets.map((target) => {
                const selected = target.id === ratingTarget
                const value = ratings[target.id]
                return (
                  <button
                    key={target.id}
                    type="button"
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      selected
                        ? 'border-accent/45 bg-accent/12 text-accent'
                        : 'border-border bg-bg-3/70 text-text-2 hover:text-text'
                    }`}
                    onClick={() => setRatingTarget(target.id)}
                  >
                    {target.label}{value != null ? ` ${value}` : ''}
                  </button>
                )
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((value) => {
                const active = ratings[ratingTarget] === value
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={ratingBusy[ratingTarget]}
                    className={`h-7 min-w-7 rounded-[9px] border px-1 text-[11px] font-semibold ${
                      active
                        ? 'border-accent/45 bg-accent/12 text-accent'
                        : 'border-border bg-bg-3/80 text-text-2 hover:border-accent/35 hover:text-text'
                    } disabled:opacity-45`}
                    onClick={() => void handleRate(value)}
                  >
                    {value}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        <div className="border-b border-border/60 px-3 py-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a tag"
            className="w-full rounded-[12px] border border-border bg-bg-3/80 px-3 py-2 text-[13px] text-text outline-none ring-0 placeholder:text-text-2 focus:border-accent/40"
            autoFocus
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {loadError ? <p className="px-2 py-4 text-[12px] text-red-300/90">{loadError}</p> : null}
          {!loadError && filtered.length === 0 ? (
            <p className="px-2 py-6 text-center text-[12px] text-text-2">No tags match.</p>
          ) : null}
          <ul className="space-y-0.5">
            {filtered.map((opt) => (
              <li key={opt.id}>
                <button
                  type="button"
                  disabled={busyId != null || !videoId}
                  onClick={() => void handlePick(opt.id)}
                  className="flex w-full items-start gap-2 rounded-[12px] px-2.5 py-2.5 text-left text-[12px] text-text transition-colors hover:bg-bg-3/90 disabled:opacity-50"
                >
                  <span
                    className="mt-0.5 inline-block w-2 shrink-0 rounded-full bg-accent/55"
                    style={{ marginLeft: `${opt.depth * 10}px` }}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium leading-snug">{opt.name}</span>
                    <span className="mt-0.5 block truncate text-[10px] text-text-2">{opt.path}</span>
                  </span>
                  {busyId === opt.id ? <span className="shrink-0 text-[10px] text-text-2">…</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>

        {message ? <p className="border-t border-border/60 px-4 py-2 text-center text-[11px] text-text-2">{message}</p> : null}

        <div className="border-t border-border/80 px-3 py-2">
          <button type="button" className="secondary w-full py-2 text-[12px]" onClick={onClose}>
            Cancel
          </button>
        </div>
    </div>
  )

  if (isDropdown && pos) {
    return createPortal(
      <>
        {/* transparent click-catcher to dismiss */}
        <div className="fixed inset-0 z-[400]" onClick={onClose} />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="music-tag-assign-title"
          className="fixed z-[401]"
          style={{ bottom: pos.bottom, left: pos.left }}
        >
          {card}
        </div>
      </>,
      document.body,
    )
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[400] flex items-center justify-center bg-black/72 px-3 py-6 backdrop-blur-sm sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="music-tag-assign-title"
      onClick={onClose}
    >
      {card}
    </div>,
    document.body,
  )
}
