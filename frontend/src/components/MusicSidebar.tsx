import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { musicAlbumPath, musicArtistPath } from '../lib/musicNavigation'
import { useMusicPanel } from '../stores/musicPanel'

import type { MusicLibraryItem, MusicTagNode, MusicTopAlbumStat, MusicTopArtistStat } from '../types'

type MusicSidebarTab = 'folders' | 'artists' | 'albums' | 'songs'
type SortMode = 'name' | 'count'

type FlatTagRow = {
  id: number
  name: string
  depth: number
  itemCount: number
  groupName: string
  hasChildren: boolean
  parentId: number | null
}

function flattenExpandedTags(
  nodes: MusicTagNode[],
  expanded: Set<number>,
  depth = 0,
  acc: FlatTagRow[] = [],
  sorter?: (a: MusicTagNode, b: MusicTagNode) => number,
  parentId: number | null = null,
): FlatTagRow[] {
  const ordered = sorter ? [...nodes].sort(sorter) : nodes
  for (const node of ordered) {
    acc.push({
      id: node.id,
      name: node.name,
      depth,
      itemCount: node.item_count,
      groupName: node.group_name,
      hasChildren: node.children.length > 0,
      parentId,
    })
    if (expanded.has(node.id)) flattenExpandedTags(node.children, expanded, depth + 1, acc, sorter, node.id)
  }
  return acc
}

function findSiblings(nodes: MusicTagNode[], parentId: number | null): MusicTagNode[] {
  if (parentId === null) return nodes
  for (const node of nodes) {
    if (node.id === parentId) return node.children
    const found = findSiblings(node.children, parentId)
    if (found !== node.children) return found
  }
  return []
}

export default function MusicSidebar() {
  const navigate = useNavigate()
  const { sidebarOpen, setSidebarOpen, selectedTagId, setSelectedTagId, setTagOrganizerOpen } = useMusicPanel()
  const [tab, setTab] = useState<MusicSidebarTab>('folders')
  const [query, setQuery] = useState('')
  const [tags, setTags] = useState<MusicTagNode[]>([])
  const [artists, setArtists] = useState<MusicTopArtistStat[]>([])
  const [albums, setAlbums] = useState<MusicTopAlbumStat[]>([])
  const [songs, setSongs] = useState<MusicLibraryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [sortMode, setSortMode] = useState<SortMode>('name')
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [dragId, setDragId] = useState<number | null>(null)
  const [dragOverId, setDragOverId] = useState<number | null>(null)
  const [groupFilter, setGroupFilter] = useState<string | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{ tag: FlatTagRow; x: number; y: number } | null>(null)
  const [ctxRename, setCtxRename] = useState<{ id: number; name: string } | null>(null)
  const [ctxMergeTarget, setCtxMergeTarget] = useState<{ sourceId: number; sourceName: string } | null>(null)
  const [ctxBusy, setCtxBusy] = useState(false)
  const ctxMenuRef = useRef<HTMLDivElement>(null)
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const stored = localStorage.getItem('music-sidebar-width')
    return stored ? Math.max(200, Math.min(520, Number(stored))) : 280
  })
  const sidebarWidthRef = useRef(sidebarWidth)
  sidebarWidthRef.current = sidebarWidth
  const addMenuRef = useRef<HTMLDivElement>(null)

  const loadData = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.musicTags().then((res) => {
        const tagData: MusicTagNode[] = res.tags ?? []
        setTags(tagData)
        setExpanded((prev) => prev)
      }),
      api.musicLibraryArtists({ limit: 140 }).then((res) => setArtists(res.artists ?? [])),
      api.musicLibraryAlbums({ limit: 140 }).then((res) => setAlbums(res.albums ?? [])),
      api.musicLibrary({ per_page: 140, page: 1 }).then((res) => setSongs(res.items ?? [])),
    ]).finally(() => setLoading(false))
  }, [])

  const toggleExpand = (id: number) => setExpanded((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  // Close context menu on outside click
  useEffect(() => {
    if (!ctxMenu) return
    function onDown(e: MouseEvent) {
      if (ctxMenuRef.current && !ctxMenuRef.current.contains(e.target as Node)) {
        setCtxMenu(null)
        setCtxRename(null)
        setCtxMergeTarget(null)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [ctxMenu])

  async function handleCtxRename() {
    if (!ctxRename || ctxBusy) return
    setCtxBusy(true)
    try {
      await api.renameMusicTag(ctxRename.id, ctxRename.name)
      setCtxMenu(null); setCtxRename(null)
      loadData()
    } finally { setCtxBusy(false) }
  }

  async function handleCtxDelete(tagId: number) {
    if (ctxBusy) return
    setCtxBusy(true)
    try {
      await api.deleteMusicTag(tagId)
      setCtxMenu(null)
      if (selectedTagId === tagId) setSelectedTagId(null)
      loadData()
    } finally { setCtxBusy(false) }
  }

  async function handleCtxMerge(targetId: number) {
    if (!ctxMergeTarget || ctxBusy) return
    setCtxBusy(true)
    try {
      await api.mergeMusicTag(ctxMergeTarget.sourceId, { target_id: targetId, preserve_source: false })
      setCtxMenu(null); setCtxMergeTarget(null)
      loadData()
    } finally { setCtxBusy(false) }
  }

  async function handleDrop(draggedId: number, targetId: number, targetParentId: number | null) {
    const draggedRow = flattenExpandedTags(tags, new Set()).find((r) => r.id === draggedId)
    if (!draggedRow) return
    const siblings = findSiblings(tags, targetParentId)
    // When reordering within the same parent, exclude the dragged item before computing
    // position so indices don't shift. When reparenting, the dragged item isn't in
    // the target siblings yet so no exclusion needed.
    const sameParent = draggedRow.parentId === targetParentId
    const siblingsForPosition = sameParent ? siblings.filter((s) => s.id !== draggedId) : siblings
    const position = siblingsForPosition.findIndex((s) => s.id === targetId)
    if (position === -1) return
    setDragId(null)
    setDragOverId(null)
    await api.moveMusicTag(draggedId, { parent_id: targetParentId, position })
    loadData()
  }

  function handleResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = sidebarWidthRef.current
    function onMove(ev: PointerEvent) {
      const w = Math.max(200, Math.min(520, startWidth + ev.clientX - startX))
      sidebarWidthRef.current = w
      setSidebarWidth(w)
    }
    function onEnd() {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onEnd)
      localStorage.setItem('music-sidebar-width', String(sidebarWidthRef.current))
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onEnd)
  }

  useEffect(() => {
    if (sidebarOpen) loadData()
  }, [sidebarOpen, loadData])

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (addMenuRef.current && !addMenuRef.current.contains(event.target as Node)) setAddMenuOpen(false)
    }
    if (addMenuOpen) document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [addMenuOpen])

  const allTagGroups = useMemo(() => {
    const groups = new Set<string>()
    function collect(nodes: MusicTagNode[]) {
      for (const n of nodes) {
        if (n.group_name) groups.add(n.group_name)
        collect(n.children)
      }
    }
    collect(tags)
    return [...groups].sort()
  }, [tags])

  const nodeSorter = useMemo(
    () => sortMode === 'name'
      ? (a: MusicTagNode, b: MusicTagNode) => a.name.localeCompare(b.name)
      : (a: MusicTagNode, b: MusicTagNode) => b.item_count - a.item_count,
    [sortMode],
  )
  const flatTags = useMemo(() => flattenExpandedTags(tags, expanded, 0, [], nodeSorter), [tags, expanded, nodeSorter])
  const q = query.trim().toLowerCase()
  const filteredTags = q
    ? flattenExpandedTags(tags, new Set(tags.map((n) => n.id)), 0, [], nodeSorter).filter((tag) => `${tag.groupName} ${tag.name}`.toLowerCase().includes(q))
    : flatTags
  const filteredArtists = (q ? artists.filter((artist) => artist.artist.toLowerCase().includes(q)) : artists)
    .sort((a, b) => sortMode === 'name' ? a.artist.localeCompare(b.artist) : b.track_count - a.track_count)
  const filteredAlbums = (q ? albums.filter((album) => `${album.title} ${album.artist || ''}`.toLowerCase().includes(q)) : albums)
    .sort((a, b) => sortMode === 'name' ? a.title.localeCompare(b.title) : b.track_count - a.track_count)
  const filteredSongs = (q ? songs.filter((song) => `${song.track || song.title || ''} ${song.artist || ''}`.toLowerCase().includes(q)) : songs)
    .sort((a, b) => sortMode === 'name'
      ? (a.track || a.title || '').localeCompare(b.track || b.title || '')
      : (b.listen_count || 0) - (a.listen_count || 0))

  if (!sidebarOpen) return null

  return (
    <>
      <aside
        className="sticky top-[62px] flex h-[calc(100vh-62px)] shrink-0 flex-col overflow-hidden border-r border-border/80 bg-[rgba(8,12,22,0.97)] relative"
        style={{ width: sidebarWidth }}
      >
        {/* Resize handle */}
        <div
          onPointerDown={handleResizeStart}
          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize z-10 hover:bg-accent/30 transition-colors"
          title="Drag to resize"
        />
        <div className="border-b border-border/80 px-3 pb-2 pt-3">
          <div className="mb-2 flex items-center gap-2">
            <h2 className="flex-1 text-[22px] font-semibold tracking-[-0.02em] text-text">Library</h2>
            <button type="button" onClick={() => setSortMode((prev) => prev === 'name' ? 'count' : 'name')} className="rounded-full border border-border px-2 py-1 text-[10px] text-text-2 hover:text-text">
              {sortMode === 'name' ? 'A-Z' : 'Top'}
            </button>
            <button
              type="button"
              title="Organize tags"
              className="flex h-8 w-8 items-center justify-center rounded-full text-text-2 hover:text-text"
              onClick={() => setTagOrganizerOpen(true)}
            >
              <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 5h14M3 10h10M3 15h6" />
                <circle cx="16" cy="14" r="2.5" />
                <path d="M16 11.5V8" />
              </svg>
            </button>
            <div className="relative" ref={addMenuRef}>
              <button type="button" className="flex h-8 w-8 items-center justify-center rounded-full bg-bg-3 text-[18px] text-text-2 hover:text-text" onClick={() => setAddMenuOpen((prev) => !prev)}>+</button>
              {addMenuOpen ? (
                <div className="absolute right-0 top-9 z-[210] w-40 rounded-[10px] border border-border/80 bg-bg-2 py-1 shadow-lg">
                  <button type="button" onClick={() => { setAddMenuOpen(false); navigate('/music/library') }} className="block w-full px-3 py-2 text-left text-[12px] text-text hover:bg-bg-3">Manage folders/tags</button>
                  <button type="button" onClick={() => { setAddMenuOpen(false); navigate('/mixes') }} className="block w-full px-3 py-2 text-left text-[12px] text-text hover:bg-bg-3">New mix</button>
                </div>
              ) : null}
            </div>
            <button type="button" onClick={() => setSidebarOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full text-[18px] text-text-2 hover:text-text">×</button>
          </div>

          <div className="mb-2 flex gap-1">
            {([
              ['folders', 'Folders/Tags', (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                </svg>
              )],
              ['artists', 'Artists', (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
                </svg>
              )],
              ['albums', 'Albums', (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )],
              ['songs', 'Songs', (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
              )],
            ] as Array<[MusicSidebarTab, string, React.ReactNode]>).map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                title={label}
                className={`flex h-8 w-8 items-center justify-center rounded-full border-none transition-colors ${tab === id ? 'bg-accent text-white' : 'text-text-2 hover:bg-bg-3 hover:text-text'}`}
              >
                {icon}
              </button>
            ))}
          </div>

          <div className="rounded-[10px] border border-border/70 bg-bg-2/70 px-2">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tab === 'folders' ? 'Search folders and tags' : `Search ${tab}`}
              className="w-full border-none bg-transparent py-1.5 text-[12px] shadow-none focus:ring-0"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex flex-1 items-center justify-center text-[12px] text-text-2">Loading…</div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {tab === 'folders' ? (
              <>
                {/* Group (metatag) filter chips */}
                {allTagGroups.length > 1 && (
                  <div className="mb-1.5 flex flex-wrap gap-1 px-1">
                    {allTagGroups.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGroupFilter(groupFilter === g ? null : g)}
                        className={`rounded-full px-2 py-0.5 text-[11px] transition-colors border-none ${
                          groupFilter === g
                            ? 'bg-accent text-white hover:text-white'
                            : 'bg-bg-3 text-text-2 hover:text-text'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                )}

                {/* Root drop zone — visible while dragging, lets you reparent to root */}
                {dragId !== null && (
                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragOverId(-1) }}
                    onDragLeave={() => setDragOverId(null)}
                    onDrop={(e) => {
                      e.preventDefault()
                      if (dragId !== null) {
                        setDragId(null)
                        setDragOverId(null)
                        void api.moveMusicTag(dragId, { parent_id: null, position: 0 }).then(loadData)
                      }
                    }}
                    className={`mb-2 flex items-center justify-center rounded-[8px] border-2 border-dashed py-1.5 text-[11px] transition-colors ${
                      dragOverId === -1 ? 'border-accent bg-accent/10 text-accent' : 'border-border/40 text-text-2/40'
                    }`}
                  >
                    Drop here → move to root
                  </div>
                )}

                {(() => {
                  const displayedTags = groupFilter
                    ? filteredTags.filter((t) => t.groupName === groupFilter)
                    : filteredTags
                  return displayedTags.length === 0 ? (
                    <p className="px-2 py-2 text-[12px] text-text-2">No folders/tags found.</p>
                  ) : (
                    displayedTags.map((tag) => (
                      <div
                        key={tag.id}
                        draggable={!q}
                        onDragStart={() => setDragId(tag.id)}
                        onDragEnd={() => { setDragId(null); setDragOverId(null) }}
                        onDragOver={(e) => { e.preventDefault(); setDragOverId(tag.id) }}
                        onDragLeave={() => setDragOverId(null)}
                        onDrop={(e) => { e.preventDefault(); if (dragId !== null && dragId !== tag.id) void handleDrop(dragId, tag.id, tag.parentId) }}
                        onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ tag, x: e.clientX, y: e.clientY }); setCtxRename(null); setCtxMergeTarget(null) }}
                        className={`relative flex items-center gap-2 rounded-[8px] pr-2 py-2 transition-colors ${selectedTagId === tag.id ? 'bg-accent/15' : 'hover:bg-bg-3'} ${dragId === tag.id ? 'opacity-40' : ''}`}
                        style={{ paddingLeft: `${8 + tag.depth * 16}px` }}
                      >
                        {dragOverId === tag.id && dragId !== tag.id && (
                          <div className="pointer-events-none absolute inset-x-2 top-0 h-[2px] rounded-full bg-accent" />
                        )}
                        {!q && (
                          <span className="mr-[-4px] cursor-grab text-[11px] text-text-2/40 hover:text-text-2 active:cursor-grabbing">⠿</span>
                        )}
                        <button
                          type="button"
                          className="flex h-7 w-7 shrink-0 items-center justify-center border-none bg-transparent p-0 text-text-2 hover:text-text"
                          onClick={() => { if (tag.hasChildren) toggleExpand(tag.id) }}
                        >
                          <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M1 3.5A1.5 1.5 0 0 1 2.5 2h2.764c.958 0 1.76.56 2.311 1.184C7.985 3.648 8.48 4 9 4h4.5A1.5 1.5 0 0 1 15 5.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5z"/>
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="min-w-0 flex-1 items-start justify-start border-none bg-transparent p-0 text-left"
                          onClick={() => { setSelectedTagId(selectedTagId === tag.id ? null : tag.id); navigate('/music/library') }}
                        >
                          <p className={`truncate text-[13px] font-semibold leading-tight ${selectedTagId === tag.id ? 'text-accent' : 'text-text'}`}>{tag.name}</p>
                          <p className="mt-0.5 truncate text-[11px] leading-tight text-text-2">{tag.groupName} · {tag.itemCount} items</p>
                        </button>
                        {tag.hasChildren && (
                          <button
                            type="button"
                            onClick={() => toggleExpand(tag.id)}
                            className="shrink-0 border-none bg-transparent p-0 px-1 text-[10px] text-text-2 hover:text-text"
                          >
                            {expanded.has(tag.id) ? '▲' : '▼'}
                          </button>
                        )}
                      </div>
                    ))
                  )
                })()}
              </>
            ) : null}

            {tab === 'artists' ? (
              <>
                {filteredArtists.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-text-2">No artists found.</p>
                ) : (
                  filteredArtists.map((artist) => (
                    <button
                      key={artist.artist_key || artist.artist}
                      type="button"
                      className="mb-1 flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left hover:bg-bg-3"
                      onClick={() => navigate(musicArtistPath(artist.artist))}
                    >
                      {artist.thumbnail ? (
                        <img src={artist.thumbnail} alt={artist.artist} className="h-7 w-7 rounded-full object-cover" />
                      ) : (
                        <div className="flex h-7 w-7 items-center justify-center rounded-full border border-border/60 bg-bg-2/70 text-[10px] text-text-2">♪</div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] text-text">{artist.artist}</p>
                        <p className="text-[10px] text-text-2">{artist.track_count} tracks · {artist.listens} listens</p>
                      </div>
                    </button>
                  ))
                )}
              </>
            ) : null}

            {tab === 'albums' ? (
              <>
                {filteredAlbums.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-text-2">No albums found.</p>
                ) : (
                  filteredAlbums.map((album) => (
                    <button
                      key={album.album_key}
                      type="button"
                      className="mb-1 flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left hover:bg-bg-3"
                      onClick={() => navigate(musicAlbumPath({ album_key: album.album_key, title: album.title, artist: album.artist }))}
                    >
                      {album.thumbnail ? (
                        <img src={album.thumbnail} alt={album.title} className="h-7 w-7 rounded-[6px] object-cover" />
                      ) : (
                        <div className="h-7 w-7 rounded-[6px] border border-border/60 bg-bg-2/70" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] text-text">{album.title}</p>
                        <p className="truncate text-[10px] text-text-2">{album.artist || 'Unknown'} · {album.track_count} tracks</p>
                      </div>
                    </button>
                  ))
                )}
              </>
            ) : null}

            {tab === 'songs' ? (
              <>
                {filteredSongs.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-text-2">No songs found.</p>
                ) : (
                  filteredSongs.map((song) => (
                    <button
                      key={`${song.id}-${song.video_id}`}
                      type="button"
                      className="mb-1 flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left hover:bg-bg-3"
                      onClick={() => navigate(`/watch?v=${song.video_id}`)}
                    >
                      {song.thumbnail ? (
                        <img src={song.thumbnail} alt={song.track || song.title || song.video_id} className="h-7 w-12 rounded-[6px] object-cover" />
                      ) : (
                        <div className="h-7 w-12 rounded-[6px] border border-border/60 bg-bg-2/70" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] text-text">{song.track || song.title || song.video_id}</p>
                        <p className="truncate text-[10px] text-text-2">{song.artist || song.author || 'Unknown'}</p>
                      </div>
                    </button>
                  ))
                )}
              </>
            ) : null}
          </div>
        )}
      </aside>

      {/* Right-click context menu */}
      {ctxMenu && (
        <div
          ref={ctxMenuRef}
          className="fixed z-[300] min-w-[180px] rounded-[12px] border border-border/80 bg-bg-2 py-1 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
        >
          <p className="truncate px-3 py-1.5 text-[11px] font-semibold text-text">{ctxMenu.tag.name}</p>
          <div className="mx-2 my-1 border-t border-border/50" />

          {/* Rename */}
          {ctxRename?.id === ctxMenu.tag.id ? (
            <div className="px-2 py-1.5">
              <input
                autoFocus
                value={ctxRename.name}
                onChange={(e) => setCtxRename({ ...ctxRename, name: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleCtxRename(); if (e.key === 'Escape') setCtxRename(null) }}
                className="w-full rounded-[8px] border border-border bg-bg-3 px-2 py-1 text-[12px] text-text outline-none focus:border-accent/50"
                disabled={ctxBusy}
              />
              <div className="mt-1.5 flex gap-1.5">
                <button type="button" disabled={ctxBusy} onClick={() => void handleCtxRename()} className="flex-1 rounded-[7px] bg-accent px-2 py-1 text-[11px] text-white disabled:opacity-60">Save</button>
                <button type="button" onClick={() => setCtxRename(null)} className="rounded-[7px] border border-border px-2 py-1 text-[11px] text-text-2 hover:text-text">Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-text hover:bg-bg-3"
              onClick={() => setCtxRename({ id: ctxMenu.tag.id, name: ctxMenu.tag.name })}>
              <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-text-2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 2.5a1.414 1.414 0 0 1 2 2L5 13H3v-2L11 2.5z" />
              </svg>
              Rename
            </button>
          )}

          {/* Merge */}
          {ctxMergeTarget?.sourceId === ctxMenu.tag.id ? (
            <div className="px-2 py-1.5">
              <p className="mb-1.5 text-[11px] text-text-2">Merge into…</p>
              <div className="max-h-40 overflow-y-auto">
                {flatTags.filter((t) => t.id !== ctxMenu.tag.id).map((t) => (
                  <button key={t.id} type="button" disabled={ctxBusy}
                    className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1 text-left text-[11px] text-text hover:bg-bg-3 disabled:opacity-60"
                    onClick={() => void handleCtxMerge(t.id)}>
                    <span className="truncate">{t.name}</span>
                    <span className="ml-auto shrink-0 text-text-2/60">{t.groupName}</span>
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setCtxMergeTarget(null)} className="mt-1 w-full rounded-[7px] border border-border px-2 py-1 text-[11px] text-text-2 hover:text-text">Cancel</button>
            </div>
          ) : (
            <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-text hover:bg-bg-3"
              onClick={() => setCtxMergeTarget({ sourceId: ctxMenu.tag.id, sourceName: ctxMenu.tag.name })}>
              <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-text-2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 4h4l2 4H5m6-4h2v2M7 12h6m-3-3v6" />
              </svg>
              Merge into…
            </button>
          )}

          <div className="mx-2 my-1 border-t border-border/50" />

          {/* Delete */}
          <button type="button" disabled={ctxBusy}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-red-400 hover:bg-red-500/10 disabled:opacity-60"
            onClick={() => void handleCtxDelete(ctxMenu.tag.id)}>
            <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 4h8M6 4V3h4v1M5.5 4l.75 9h3.5l.75-9" />
            </svg>
            Remove
          </button>
        </div>
      )}
    </>
  )
}
