import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, catApi } from '../lib/api'
import { filterVideoModeCategoryTree, filterVideoModePlaylists, filterVideoModeTags, isMusicLabeledName } from '../lib/modeContentFilter'
import { useCategoryPanel } from '../stores/categoryPanel'
import CategoryPicker from './CategoryPicker'
import type { CategoryRef, CategoryTreeNode, TagInfo, Playlist } from '../types'

type LibraryTab = 'categories' | 'tags' | 'playlists'
type CreateMode = 'category' | 'playlist' | null
type SortMode = 'name' | 'count'

function annotateTree(nodes: CategoryTreeNode[], prefix = ''): CategoryTreeNode[] {
  return nodes.map((node) => {
    const path = prefix ? `${prefix}/${node.name}` : node.name
    return { ...node, path, children: annotateTree(node.children, path) }
  })
}

function totalVideos(node: CategoryTreeNode): number {
  return node.video_count + node.children.reduce((acc, child) => acc + totalVideos(child), 0)
}

function totalChannels(node: CategoryTreeNode): number {
  return node.channel_count + node.children.reduce((acc, child) => acc + totalChannels(child), 0)
}

function flattenTree(nodes: CategoryTreeNode[], depth = 0): Array<CategoryTreeNode & { depth: number }> {
  return nodes.flatMap((node) => [{ ...node, depth }, ...flattenTree(node.children, depth + 1)])
}

type FlatTagEntry = TagInfo & { depth: number; displayName: string; isVirtual: boolean }

function buildFlatTagTree(tags: TagInfo[]): FlatTagEntry[] {
  const byPath = new Map<string, TagInfo>()
  for (const tag of tags) byPath.set(tag.name, tag)

  const allPaths = new Set<string>()
  for (const tag of tags) {
    const parts = tag.name.split('/')
    for (let i = 1; i <= parts.length; i++) allPaths.add(parts.slice(0, i).join('/'))
  }

  const childrenOf = new Map<string, string[]>()
  const roots: string[] = []
  for (const path of [...allPaths].sort()) {
    const slash = path.lastIndexOf('/')
    if (slash === -1) {
      roots.push(path)
    } else {
      const parent = path.slice(0, slash)
      if (!childrenOf.has(parent)) childrenOf.set(parent, [])
      childrenOf.get(parent)!.push(path)
    }
  }

  function walk(path: string, depth: number): FlatTagEntry[] {
    const tag = byPath.get(path)
    const displayName = path.split('/').pop()!
    const entry: FlatTagEntry = tag
      ? { ...tag, depth, displayName, isVirtual: false }
      : { id: -1, name: path, displayName, depth, isVirtual: true }
    return [entry, ...(childrenOf.get(path) ?? []).flatMap((c) => walk(c, depth + 1))]
  }

  return roots.flatMap((r) => walk(r, 0))
}

function flattenExpanded(
  nodes: CategoryTreeNode[],
  expanded: Set<number>,
  sorter: (a: CategoryTreeNode, b: CategoryTreeNode) => number,
  depth = 0,
): Array<CategoryTreeNode & { depth: number }> {
  return [...nodes].sort(sorter).flatMap((node) => [
    { ...node, depth },
    ...(expanded.has(node.id) ? flattenExpanded(node.children, expanded, sorter, depth + 1) : []),
  ])
}

function findNode(nodes: CategoryTreeNode[], targetId: number): CategoryTreeNode | null {
  for (const node of nodes) {
    if (node.id === targetId) return node
    const found = findNode(node.children, targetId)
    if (found) return found
  }
  return null
}

function hasDescendant(node: CategoryTreeNode, targetId: number): boolean {
  if (node.id === targetId) return true
  return node.children.some((child) => hasDescendant(child, targetId))
}

function ActionBar() {
  const { selected, filterActive, toggleFilter, toggleExclude, isExcluded, selectCategory } = useCategoryPanel()
  if (!selected) return null
  const excluded = isExcluded(selected.id)

  return (
    <div className="border-t border-border/80 bg-bg-2 px-3 py-2">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="truncate text-[11px] text-text-2">{selected.path}</p>
        <button type="button" onClick={() => selectCategory(null)} className="ghost text-[11px] text-text-2 hover:text-text">×</button>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={toggleFilter}
          className={`flex-1 rounded-full border px-2 py-1 text-[11px] ${filterActive ? 'border-accent bg-accent text-on-accent' : 'border-border text-text-2 hover:text-text'}`}
        >
          {filterActive ? 'Filter on' : 'Filter'}
        </button>
        <button
          type="button"
          onClick={() => toggleExclude(selected.id, selected.path)}
          className={`flex-1 rounded-full border px-2 py-1 text-[11px] ${excluded ? 'border-red-500 bg-red-500/80 text-white' : 'border-border text-text-2 hover:text-red-300'}`}
        >
          Exclude
        </button>
      </div>
    </div>
  )
}

function ContentsPanel({ catId, catPath, onClose }: { catId: number; catPath: string; onClose: () => void }) {
  const navigate = useNavigate()
  const [tab, setTab] = useState<'videos' | 'channels' | 'playlists'>('videos')
  const [videos, setVideos] = useState<any[]>([])
  const [channels, setChannels] = useState<any[]>([])
  const [playlists, setPlaylists] = useState<Array<{ id: number; overlap_count: number; total_count: number; title?: string; name?: string }>>([])
  const [moveTarget, setMoveTarget] = useState<CategoryRef | null>(null)
  const [movingId, setMovingId] = useState<string | null>(null)
  const { removeVideoId, removeChannelId } = useCategoryPanel()

  useEffect(() => {
    catApi.videos(catId, false, 100, 0).then(setVideos).catch(() => {})
    catApi.channels(catId, false, 100, 0).then(setChannels).catch(() => {})
    catApi.playlistOverlap(catId, false).then((items) => setPlaylists(filterVideoModePlaylists(items))).catch(() => {})
  }, [catId])

  async function removeVideo(videoId: string) {
    await catApi.removeVideoCategory(videoId)
    setVideos((prev) => prev.filter((item) => item.video_id !== videoId))
    removeVideoId(videoId)
  }

  async function removeChannel(channelId: string) {
    await catApi.removeChannelCategory(channelId)
    setChannels((prev) => prev.filter((item) => item.channel_id !== channelId))
    removeChannelId(channelId)
  }

  async function moveVideo(videoId: string) {
    if (!moveTarget) return
    await catApi.setVideoCategory(videoId, moveTarget.id)
    setVideos((prev) => prev.filter((item) => item.video_id !== videoId))
    setMovingId(null)
  }

  async function moveChannel(channelId: string) {
    if (!moveTarget) return
    await catApi.setChannelCategory(channelId, moveTarget.id)
    setChannels((prev) => prev.filter((item) => item.channel_id !== channelId))
    setMovingId(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border/80 px-3 py-2">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to library list"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-2 hover:bg-bg-3 hover:text-text"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <span className="truncate text-[11px] text-text-2">{catPath}</span>
      </div>
      <div className="flex border-b border-border/80">
        {(['videos', 'channels', 'playlists'] as const).map((entry) => (
          <button key={entry} type="button" onClick={() => setTab(entry)} className={`flex-1 py-1.5 text-[11px] ${tab === entry ? 'border-b-2 border-accent text-accent' : 'text-text-2'}`}>
            {entry}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tab === 'videos' && videos.map((video) => (
          <div key={video.video_id} className="group mb-1 flex items-center gap-2 rounded-card px-2 py-1 hover:bg-bg-3">
            {video.thumbnail ? <img src={video.thumbnail} className="h-8 w-14 rounded object-cover" loading="lazy" /> : <div className="h-8 w-14 rounded bg-bg-3" />}
            <span className="flex-1 truncate cursor-pointer text-[11px] hover:text-accent" onClick={() => navigate(`/watch?v=${video.video_id}`)}>{video.title || video.video_id}</span>
            {movingId === video.video_id ? (
              <div className="flex items-center gap-1">
                <CategoryPicker value={moveTarget} onChange={setMoveTarget} placeholder="Move…" />
                <button type="button" onClick={() => void moveVideo(video.video_id)} className="text-[10px] text-accent">✓</button>
                <button type="button" onClick={() => setMovingId(null)} className="ghost text-[10px] text-text-2">✕</button>
              </div>
            ) : (
              <div className="hidden items-center gap-1 group-hover:flex">
                <button type="button" onClick={() => { setMovingId(video.video_id); setMoveTarget(null) }} className="ghost text-[10px] text-text-2 hover:text-accent">→</button>
                <button type="button" onClick={() => void removeVideo(video.video_id)} className="ghost text-[10px] text-text-2 hover:text-red-400">✕</button>
              </div>
            )}
          </div>
        ))}
        {tab === 'channels' && channels.map((channel) => (
          <div key={channel.channel_id} className="group mb-1 flex items-center gap-2 rounded-card px-2 py-1 hover:bg-bg-3">
            {channel.thumbnail ? <img src={channel.thumbnail} className="h-6 w-6 rounded-full object-cover" loading="lazy" /> : <div className="h-6 w-6 rounded-full bg-bg-3" />}
            <span className="flex-1 truncate cursor-pointer text-[11px] hover:text-accent" onClick={() => navigate(`/channel/${channel.channel_id}`)}>{channel.channel_name || channel.channel_id}</span>
            {movingId === channel.channel_id ? (
              <div className="flex items-center gap-1">
                <CategoryPicker value={moveTarget} onChange={setMoveTarget} placeholder="Move…" />
                <button type="button" onClick={() => void moveChannel(channel.channel_id)} className="text-[10px] text-accent">✓</button>
                <button type="button" onClick={() => setMovingId(null)} className="ghost text-[10px] text-text-2">✕</button>
              </div>
            ) : (
              <div className="hidden items-center gap-1 group-hover:flex">
                <button type="button" onClick={() => { setMovingId(channel.channel_id); setMoveTarget(null) }} className="ghost text-[10px] text-text-2 hover:text-accent">→</button>
                <button type="button" onClick={() => void removeChannel(channel.channel_id)} className="ghost text-[10px] text-text-2 hover:text-red-400">✕</button>
              </div>
            )}
          </div>
        ))}
        {tab === 'playlists' && playlists.map((playlist) => (
          <div key={playlist.id} className="mb-1 flex items-center gap-2 rounded-card px-2 py-1 hover:bg-bg-3">
            <span className="flex-1 truncate text-[11px]">{playlist.title || `Playlist #${playlist.id}`}</span>
            <span className="text-[10px] text-accent">{playlist.overlap_count}/{playlist.total_count}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function CategorySidebar() {
  const navigate = useNavigate()
  const { sidebarOpen, setSidebarOpen, selected, selectCategory, isExcluded } = useCategoryPanel()
  const [tab, setTab] = useState<LibraryTab>('categories')
  const [tree, setTree] = useState<CategoryTreeNode[]>([])
  const [tags, setTags] = useState<TagInfo[]>([])
  const [libPlaylists, setLibPlaylists] = useState<Playlist[]>([])
  const [query, setQuery] = useState('')
  const [createMode, setCreateMode] = useState<CreateMode>(null)
  const [createName, setCreateName] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [showContents, setShowContents] = useState(false)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [dragOverId, setDragOverId] = useState<number | null>(null)
  const [newTag, setNewTag] = useState('')
  const [sortMode, setSortMode] = useState<SortMode>('name')
  const menuRef = useRef<HTMLDivElement>(null)

  const loadData = useCallback(() => {
    catApi.tree().then((nodes) => {
      const filtered = filterVideoModeCategoryTree(annotateTree(nodes as CategoryTreeNode[]))
      setTree(filtered)
      setExpanded((prev) => (prev.size ? prev : new Set(filtered.map((node) => node.id))))
    }).catch(() => {})
    catApi.allTags(300).then((items) => setTags(filterVideoModeTags(items))).catch(() => {})
    api.localPlaylists().then((items) => setLibPlaylists(filterVideoModePlaylists(items))).catch(() => {})
  }, [])

  useEffect(() => {
    if (sidebarOpen) loadData()
  }, [sidebarOpen, loadData])

  useEffect(() => {
    function onClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    if (menuOpen) document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [menuOpen])

  useEffect(() => {
    if (!selected) return
    if (isMusicLabeledName(selected.name) || isMusicLabeledName(selected.path)) {
      selectCategory(null)
      setShowContents(false)
    }
  }, [selected, selectCategory])

  const filteredTree = useMemo(() => {
    const q = query.trim().toLowerCase()
    const sorter = (a: CategoryTreeNode, b: CategoryTreeNode) => sortMode === 'name'
      ? a.name.localeCompare(b.name)
      : (totalVideos(b) + totalChannels(b)) - (totalVideos(a) + totalChannels(a))
    if (!q) return flattenExpanded(tree, expanded, sorter)
    const flat = flattenTree(tree).filter((node) => (node.path || node.name).toLowerCase().includes(q))
    return [...flat].sort((a, b) => sorter(a, b))
  }, [tree, query, sortMode, expanded])

  const filteredTags = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q ? tags.filter((tag) => tag.name.toLowerCase().includes(q)) : tags
    return [...base].sort((a, b) => sortMode === 'name' ? a.name.localeCompare(b.name) : (b.video_count ?? 0) - (a.video_count ?? 0))
  }, [tags, query, sortMode])

  const filteredPlaylists = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q ? libPlaylists.filter((p) => p.title.toLowerCase().includes(q)) : libPlaylists
    return [...base].sort((a, b) => sortMode === 'name' ? a.title.localeCompare(b.title) : b.video_count - a.video_count)
  }, [libPlaylists, query, sortMode])

  if (!sidebarOpen) return null

  async function runCreate() {
    const next = createName.trim()
    if (!next) return
    if (createMode === 'category') await catApi.create(next)
    if (createMode === 'playlist') await api.createPlaylist(next)
    setCreateMode(null)
    setCreateName('')
    loadData()
  }

  async function addTag() {
    const next = newTag.trim()
    if (!next) return
    await catApi.createTag(next)
    setNewTag('')
    loadData()
  }

  async function moveCategory(dragId: number, parentId: number) {
    const dragNode = findNode(tree, dragId)
    if (!dragNode) return
    if (dragId === parentId) return
    if (hasDescendant(dragNode, parentId)) return
    await catApi.update(dragId, { parent_id: parentId })
    setDragOverId(null)
    loadData()
  }

  return (
    <>
      <div className="fixed inset-0 z-[600] bg-black/60 backdrop-blur-sm fade-in md:hidden" onClick={() => setSidebarOpen(false)} />
      <aside className="fixed inset-y-0 left-0 z-[601] flex w-[280px] shrink-0 flex-col overflow-hidden border-r border-border/80 bg-bg-2 backdrop-blur-xl drawer-in md:sticky md:top-[62px] md:h-[calc(100vh-62px)] md:inset-y-[unset] md:left-[unset] md:z-auto">
        <div className="border-b border-border/80 px-3 pb-2 pt-3">
          <div className="mb-2 flex items-center gap-2">
            <h2 className="flex-1 text-[22px] font-semibold text-text">Your Library</h2>
            <button type="button" onClick={() => setSortMode((prev) => prev === 'name' ? 'count' : 'name')} className="rounded-full border border-border px-2 py-1 text-[10px] text-text-2 hover:text-text">{sortMode === 'name' ? 'A-Z' : 'Top'}</button>
            <div className="relative" ref={menuRef}>
              <button type="button" onClick={() => setMenuOpen((prev) => !prev)} className="flex h-8 w-8 items-center justify-center rounded-full bg-bg-3 text-[18px] text-text-2 hover:text-text">+</button>
              {menuOpen ? (
                <div className="absolute right-0 top-9 z-[210] w-44 rounded-card border border-border/80 bg-bg-2 py-1 shadow-lg">
                  <button type="button" onClick={() => { setMenuOpen(false); setCreateMode('category'); setCreateName('') }} className="block w-full px-3 py-2 text-left text-[12px] hover:bg-bg-3">Create category/folder</button>
                  <button type="button" onClick={() => { setMenuOpen(false); setCreateMode('playlist'); setCreateName('') }} className="block w-full px-3 py-2 text-left text-[12px] hover:bg-bg-3">Create playlist</button>
                </div>
              ) : null}
            </div>
            <button type="button" onClick={() => setSidebarOpen(false)} className="ghost flex h-8 w-8 items-center justify-center rounded-full text-[18px] text-text-2 hover:text-text">×</button>
          </div>

          <div className="mb-2 flex gap-2">
            <button type="button" onClick={() => setTab('categories')} className={`rounded-full border-none px-3 py-1 text-[12px] ${tab === 'categories' ? 'bg-accent text-on-accent' : 'bg-bg-3 text-text-2 hover:text-text'}`}>Categories</button>
            <button type="button" onClick={() => setTab('tags')} className={`rounded-full border-none px-3 py-1 text-[12px] ${tab === 'tags' ? 'bg-accent text-on-accent' : 'bg-bg-3 text-text-2 hover:text-text'}`}>Tags</button>
            <button type="button" onClick={() => setTab('playlists')} className={`rounded-full border-none px-3 py-1 text-[12px] ${tab === 'playlists' ? 'bg-accent text-on-accent' : 'bg-bg-3 text-text-2 hover:text-text'}`}>Playlists</button>
          </div>

          <div className="rounded-card border border-border/70 bg-bg-2/70 px-2">
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tab === 'categories' ? 'Search categories' : tab === 'tags' ? 'Search tags' : 'Search playlists'} className="w-full border-none bg-transparent py-1.5 text-[12px] shadow-none focus:ring-0" />
          </div>
        </div>

        {createMode ? (
          <div className="border-b border-border/80 px-3 py-2">
            <div className="flex items-center gap-2">
              <input autoFocus value={createName} onChange={(event) => setCreateName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void runCreate(); if (event.key === 'Escape') { setCreateMode(null); setCreateName('') } }} placeholder={createMode === 'category' ? 'Category/folder name' : 'Playlist name'} className="flex-1 rounded border border-border bg-bg-2 px-2 py-1 text-[12px]" />
              <button type="button" onClick={() => void runCreate()} className="rounded-full bg-accent px-3 py-1 text-[11px] text-on-accent">Create</button>
              <button type="button" onClick={() => { setCreateMode(null); setCreateName('') }} className="rounded-full border border-border px-2 py-1 text-[11px] text-text-2">✕</button>
            </div>
          </div>
        ) : null}

        {showContents && selected ? (
          <ContentsPanel catId={selected.id} catPath={selected.path} onClose={() => setShowContents(false)} />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {tab === 'categories' ? (
              <>
                {filteredTree.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-text-2">No categories found.</p>
                ) : (
                  filteredTree.map((node: any) => (
                    <div
                      key={node.id}
                      draggable
                      onDragStart={(event: DragEvent<HTMLDivElement>) => {
                        event.dataTransfer.setData('text/plain', String(node.id))
                        event.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragOver={(event) => {
                        event.preventDefault()
                        event.dataTransfer.dropEffect = 'move'
                        setDragOverId(node.id)
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        const dragId = Number(event.dataTransfer.getData('text/plain'))
                        if (!dragId) return
                        void moveCategory(dragId, node.id)
                      }}
                      className={`flex items-center gap-2 rounded-control pr-2 py-2 transition-colors ${selected?.id === node.id ? 'bg-accent/15' : isExcluded(node.id) ? 'opacity-45' : 'hover:bg-bg-3'} ${dragOverId === node.id ? 'ring-1 ring-accent/70 bg-accent/10' : ''}`}
                      style={{ paddingLeft: `${8 + node.depth * 16}px` }}
                    >
                      <button
                        type="button"
                        className="flex h-7 w-7 shrink-0 items-center justify-center border-none bg-transparent p-0 text-text-2 hover:text-text"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (node.children.length > 0) {
                            setExpanded((prev) => {
                              const next = new Set(prev)
                              if (next.has(node.id)) next.delete(node.id)
                              else next.add(node.id)
                              return next
                            })
                          }
                        }}
                      >
                        <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
                          <path d="M1 3.5A1.5 1.5 0 0 1 2.5 2h2.764c.958 0 1.76.56 2.311 1.184C7.985 3.648 8.48 4 9 4h4.5A1.5 1.5 0 0 1 15 5.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5z"/>
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="min-w-0 flex-1 items-start justify-start border-none bg-transparent p-0 text-left"
                        onClick={() => {
                          if (selected?.id === node.id) {
                            selectCategory(null)
                            navigate('/library')
                          } else {
                            selectCategory({ id: node.id, path: node.path || node.name, name: node.name })
                            navigate(`/library/category/${node.id}`)
                          }
                        }}
                      >
                        <p className={`truncate text-[13px] font-semibold leading-tight ${selected?.id === node.id ? 'text-accent' : 'text-text'}`}>{node.name}</p>
                        <p className="mt-0.5 truncate text-[11px] leading-tight text-text-2">{totalVideos(node)} videos · {totalChannels(node)} channels</p>
                      </button>
                      {node.children.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setExpanded((prev) => {
                              const next = new Set(prev)
                              if (next.has(node.id)) next.delete(node.id)
                              else next.add(node.id)
                              return next
                            })
                          }}
                          className="shrink-0 border-none bg-transparent p-0 px-1 text-[10px] text-text-2 hover:text-text"
                        >
                          {expanded.has(node.id) ? '▲' : '▼'}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </>
            ) : tab === 'tags' ? (
              <>
                <div className="mb-2 flex gap-2">
                  <input value={newTag} onChange={(event) => setNewTag(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void addTag() }} placeholder="New tag" className="flex-1 rounded border border-border bg-bg-2 px-2 py-1 text-[12px]" />
                  <button type="button" onClick={() => void addTag()} className="rounded-full bg-accent px-3 py-1 text-[11px] text-on-accent">Add</button>
                </div>
                {filteredTags.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-text-2">No tags found.</p>
                ) : (
                  buildFlatTagTree(filteredTags).map((entry) => {
                    if (entry.isVirtual) {
                      return (
                        <div key={`virtual:${entry.name}`} className="flex items-center gap-2 rounded-control pr-2 py-1.5" style={{ paddingLeft: `${8 + entry.depth * 16}px` }}>
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center text-text-2/50">
                            <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                              <path d="M2 1a1 1 0 0 0-1 1v4.586a1 1 0 0 0 .293.707l7 7a1 1 0 0 0 1.414 0l4.586-4.586a1 1 0 0 0 0-1.414l-7-7A1 1 0 0 0 6.586 1zm4 3.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0"/>
                            </svg>
                          </div>
                          <p className="truncate text-[12px] font-semibold leading-tight text-text-2">{entry.displayName}</p>
                        </div>
                      )
                    }
                    const desc = entry.description?.trim()
                    const videoCount = entry.video_count ?? 0
                    const countLine = `${videoCount} video${videoCount === 1 ? '' : 's'}`
                    return (
                      <div key={entry.id} className="flex items-center gap-2 rounded-control pr-2 py-2 hover:bg-bg-3" style={{ paddingLeft: `${8 + entry.depth * 16}px` }}>
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center text-text-2">
                          <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M2 1a1 1 0 0 0-1 1v4.586a1 1 0 0 0 .293.707l7 7a1 1 0 0 0 1.414 0l4.586-4.586a1 1 0 0 0 0-1.414l-7-7A1 1 0 0 0 6.586 1zm4 3.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0"/>
                          </svg>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold leading-tight text-text">{entry.displayName}</p>
                          {desc ? <p className="mt-0.5 line-clamp-1 text-[11px] leading-tight text-text-2">{desc}</p> : null}
                          <p className="mt-0.5 truncate text-[11px] leading-tight text-text-2">{countLine}</p>
                        </div>
                      </div>
                    )
                  })
                )}
              </>
            ) : (
              <>
                {filteredPlaylists.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-text-2">No playlists yet — use + to create one.</p>
                ) : (
                  filteredPlaylists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => { navigate(`/playlist/${pl.id}`); setSidebarOpen(false) }}
                      className="flex w-full items-center justify-start gap-2 rounded-control px-2 py-2 text-left hover:bg-bg-3"
                    >
                      {pl.first_thumb ? (
                        <img src={pl.first_thumb} alt="" className="h-9 w-16 flex-shrink-0 rounded object-cover" />
                      ) : (
                        <span className="flex h-9 w-16 flex-shrink-0 items-center justify-center rounded bg-bg-3 text-text-2">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 6h13M3 12h13M3 18h9M17 12l5 3-5 3z"/></svg>
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold leading-tight text-text">{pl.title}</span>
                        <span className="mt-0.5 block truncate text-[11px] leading-tight text-text-2">{pl.video_count} video{pl.video_count === 1 ? '' : 's'}</span>
                      </span>
                    </button>
                  ))
                )}
              </>
            )}
          </div>
        )}

        <ActionBar />
      </aside>
    </>
  )
}
