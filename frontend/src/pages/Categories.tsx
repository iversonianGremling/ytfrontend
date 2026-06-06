import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { catApi } from '../lib/api'
import { tagColor } from '../components/TagPicker'
import CategoryView, { ConfirmModal } from '../components/CategoryView'
import type { CategoryTreeNode, TagInfo, TagItemsResponse } from '../types'
import { PageHero, SectionCard, SegmentedBar } from '../components/PageChrome'

// ── Folder SVG icons ──────────────────────────────────────────────────────────

function IconFolderClosed({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  )
}

function IconFolderOpen({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      <polyline points="2 12 12 7 22 12" />
    </svg>
  )
}

function IconPlus({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  )
}

function totalVideos(n: CategoryTreeNode): number {
  return n.video_count + n.children.reduce((s, c) => s + totalVideos(c), 0)
}
function totalChannels(n: CategoryTreeNode): number {
  return n.channel_count + n.children.reduce((s, c) => s + totalChannels(c), 0)
}

// ── Create card ───────────────────────────────────────────────────────────────

function CreateCard({ onCreated, parentId }: { onCreated: (id: number) => void; parentId?: number }) {
  const [active, setActive] = useState(false)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (active) inputRef.current?.focus()
  }, [active])

  async function create() {
    if (!name.trim() || saving) return
    setSaving(true)
    try {
      const created = await catApi.create(name.trim(), parentId)
      setName('')
      setActive(false)
      onCreated(created.id)
    } finally {
      setSaving(false)
    }
  }

  if (!active) {
    return (
      <button
        onClick={() => setActive(true)}
        className="group flex h-[130px] w-full flex-col items-center justify-center gap-2 rounded-panel border-2 border-dashed border-border/50 bg-transparent text-text-2 transition-all hover:border-accent/50 hover:text-accent"
      >
        <IconPlus size={28} className="transition-transform group-hover:scale-110" />
        <span className="text-[12px] font-medium">New Category</span>
      </button>
    )
  }

  return (
    <div className="flex h-[130px] w-full flex-col items-center justify-center gap-2 rounded-panel border border-accent/40 bg-accent/5 px-3">
      <input
        ref={inputRef}
        className="w-full rounded-card border border-border bg-bg-2 px-3 py-1.5 text-[13px] outline-none focus:border-accent"
        placeholder="Category name…"
        value={name}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') create(); if (e.key === 'Escape') { setActive(false); setName('') } }}
      />
      <div className="flex w-full gap-2">
        <button
          onClick={create}
          disabled={!name.trim() || saving}
          className="flex-1 !rounded-card !border !border-accent/50 !bg-accent/15 !py-1.5 text-[12px] !text-accent hover:!bg-accent/25 disabled:opacity-40"
        >
          {saving ? 'Creating…' : 'Create'}
        </button>
        <button
          onClick={() => { setActive(false); setName('') }}
          className="!rounded-card !border !border-border/60 !bg-bg-3 !px-3 !py-1.5 text-[12px] !text-text-2 hover:!text-text"
        >✕</button>
      </div>
    </div>
  )
}

// ── Category card ─────────────────────────────────────────────────────────────

interface CategoryCardProps {
  node: CategoryTreeNode
  expanded: boolean
  onExpand: (cardEl: HTMLElement) => void
  onOpen: () => void
}

function CategoryCard({ node, expanded, onExpand, onOpen }: CategoryCardProps) {
  const hasChildren = node.children.length > 0
  const tv = totalVideos(node)
  const tc = totalChannels(node)
  const hasContent = tv > 0 || tc > 0

  function handleClick(e: React.MouseEvent<HTMLButtonElement>) {
    if (hasChildren) {
      onExpand(e.currentTarget)
    } else {
      onOpen()
    }
  }

  return (
    <div className="group relative">
      <button
        onClick={handleClick}
        className={`flex h-[130px] w-full flex-col items-start justify-between rounded-panel border px-4 py-3 text-left transition-all duration-150 ${
          expanded
            ? 'border-accent/50 bg-accent/8 text-text shadow-lg shadow-accent/5'
            : 'border-border/60 bg-bg-3/40 text-text hover:border-accent/40 hover:bg-bg-3/80 hover:shadow-md'
        }`}
      >
        {/* Top row: icon + expand indicator */}
        <div className="flex w-full items-start justify-between">
          {hasChildren
            ? <IconFolderOpen size={30} className={expanded ? 'text-accent' : 'text-text-2 group-hover:text-text'} />
            : <IconFolderClosed size={30} className="text-text-2 group-hover:text-text" />
          }
          {hasChildren && (
            <svg
              width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
              className={`mt-1 flex-shrink-0 transition-transform duration-200 ${expanded ? 'rotate-90 text-accent' : 'text-text-2/50'}`}
            >
              <path d="M9 18l6-6-6-6" />
            </svg>
          )}
        </div>

        {/* Name */}
        <div className="w-full">
          <div className="truncate text-[13px] font-semibold leading-tight">{node.name}</div>

          {/* Stats */}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-text-2">
            {hasChildren && (
              <span>{node.children.length} {node.children.length === 1 ? 'folder' : 'folders'}</span>
            )}
            {tv > 0 && <span>{tv}v</span>}
            {tc > 0 && <span>{tc}ch</span>}
            {!hasChildren && !hasContent && <span className="text-text-2/50">empty</span>}
          </div>

          {/* Tag pills */}
          {node.tags.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {node.tags.slice(0, 2).map(tag => (
                <span
                  key={tag.id}
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${tagColor(tag.name)} 18%, transparent)`,
                    color: tagColor(tag.name),
                  }}
                >
                  {tag.name}
                </span>
              ))}
              {node.tags.length > 2 && (
                <span className="rounded-full px-1.5 py-0.5 text-[10px] text-text-2/60">
                  +{node.tags.length - 2}
                </span>
              )}
            </div>
          )}
        </div>
      </button>

      {/* "Open contents" secondary button when card has both children and content */}
      {hasChildren && hasContent && (
        <button
          onClick={e => { e.stopPropagation(); onOpen() }}
          className="absolute right-2 top-2 !hidden !rounded-control !border !border-border/50 !bg-bg-2 !px-2 !py-0.5 text-[10px] !text-text-2 hover:!text-text group-hover:!flex"
          title="View contents"
        >
          View
        </button>
      )}
    </div>
  )
}

// ── Category card grid (recursive, with inline accordion expansion) ────────────

interface CategoryCardGridProps {
  nodes: CategoryTreeNode[]
  depth?: number
  onOpen: (id: number) => void
  onRefresh: () => void
  showCreate?: boolean
  parentId?: number
}

function SubfolderPanel({
  node, triangleX, isClosing, onClose, onOpen, onRefresh, depth,
}: {
  node: CategoryTreeNode
  triangleX: number
  isClosing: boolean
  onClose: () => void
  onOpen: (id: number) => void
  onRefresh: () => void
  depth: number
}) {
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(id)
  }, [])

  const shown = entered && !isClosing

  return (
    <div
      style={{
        opacity: shown ? 1 : 0,
        transform: shown ? 'translateY(0)' : 'translateY(-10px)',
        transition: 'opacity 0.2s ease, transform 0.2s cubic-bezier(0.22,1,0.36,1)',
      }}
    >
      {/* Triangle + stem as one SVG shape (z:2). The stem (rect below the triangle) slides
          under the panel via a negative margin-top on the panel, so it's never exposed
          against the page background — it's always on top of the panel. */}
      <div className="relative z-[2] h-[38px]">
        <svg
          width="28" height="38" viewBox="0 0 28 38" aria-hidden
          className="absolute text-bg-3"
          style={{ left: triangleX - 14 }}
        >
          <defs>
            <linearGradient id="tri-shadow" x1="0.5" y1="0" x2="0.5" y2="0.37">
              <stop offset="0%"   stopColor="rgba(0,0,0,0.30)" />
              <stop offset="60%"  stopColor="rgba(0,0,0,0.10)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0)" />
            </linearGradient>
            <clipPath id="tri-clip">
              <path d="M0,14 L14,0 L28,14 Z" />
            </clipPath>
          </defs>
          {/* Triangle + stem — one continuous filled shape */}
          <path d="M0,14 L14,0 L28,14 L28,38 L0,38 Z" fill="currentColor" />
          {/* Shadow overlay on triangle portion only */}
          <rect x="0" y="0" width="28" height="14" fill="url(#tri-shadow)" clipPath="url(#tri-clip)" />
        </svg>
      </div>

      {/* Panel — z:1, negative margin slides it under the SVG's stem so the two merge flush */}
      <div
        className="relative z-[1] -mt-[24px] rounded-panel bg-bg-3 p-4"
        style={{ boxShadow: 'inset 0 3px 18px rgba(0,0,0,0.28), inset 0 1px 4px rgba(0,0,0,0.12)' }}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <IconFolderOpen size={15} className="text-accent flex-shrink-0" />
            <span className="text-[13px] font-semibold">{node.name}</span>
            <span className="rounded-full bg-bg-2/50 px-2 py-0.5 text-[10px] text-text-2">
              {node.children.length} {node.children.length === 1 ? 'folder' : 'folders'}
            </span>
          </div>
          <button
            onClick={onClose}
            className="!flex !h-7 !w-7 flex-shrink-0 !items-center !justify-center !rounded-full !bg-bg-2/50 text-[13px] !text-text-2 hover:!bg-bg-2 hover:!text-text"
            title="Close"
          >✕</button>
        </div>

        <CategoryCardGrid
          nodes={node.children}
          depth={depth + 1}
          onOpen={onOpen}
          onRefresh={onRefresh}
          showCreate
          parentId={node.id}
        />
      </div>
    </div>
  )
}

function CategoryCardGrid({ nodes, depth = 0, onOpen, onRefresh, showCreate = false, parentId }: CategoryCardGridProps) {
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [closingId, setClosingId]   = useState<number | null>(null)
  const [triangleX, setTriangleX]   = useState(0)
  const gridRef    = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // The node whose panel is visible (either open or playing close animation)
  const activePanelId = expandedId ?? closingId
  const activeNode    = activePanelId !== null ? nodes.find(n => n.id === activePanelId) ?? null : null

  function startClose() {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setClosingId(expandedId)
    setExpandedId(null)
    closeTimer.current = setTimeout(() => setClosingId(null), 220)
  }

  function toggleExpand(id: number, cardEl: HTMLElement) {
    if (expandedId === id) { startClose(); return }
    if (closeTimer.current) { clearTimeout(closeTimer.current); setClosingId(null) }
    if (gridRef.current) {
      const cr = cardEl.getBoundingClientRect()
      const gr = gridRef.current.getBoundingClientRect()
      setTriangleX(cr.left - gr.left + cr.width / 2)
    }
    setExpandedId(id)
  }

  const gridItems: React.ReactNode[] = []

  if (showCreate) {
    gridItems.push(
      <CreateCard key="__create" parentId={parentId} onCreated={(newId) => { onRefresh(); onOpen(newId) }} />
    )
  }

  for (const node of nodes) {
    gridItems.push(
      <CategoryCard
        key={node.id}
        node={node}
        expanded={node.id === expandedId}
        onExpand={(el) => toggleExpand(node.id, el)}
        onOpen={() => onOpen(node.id)}
      />
    )
    if (node.id === activePanelId && activeNode) {
      gridItems.push(
        <div key={`panel-${node.id}`} className="col-span-full">
          <SubfolderPanel
            node={activeNode}
            triangleX={triangleX}
            isClosing={node.id === closingId}
            onClose={startClose}
            onOpen={onOpen}
            onRefresh={onRefresh}
            depth={depth}
          />
        </div>
      )
    }
  }

  if (nodes.length === 0 && !showCreate) {
    gridItems.push(
      <p key="empty" className="col-span-full py-4 text-[13px] text-text-2">No categories yet.</p>
    )
  }

  return (
    <div ref={gridRef} className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]">
      {gridItems}
    </div>
  )
}

// ── Bottom drawer ─────────────────────────────────────────────────────────────

function BottomDrawer({ catId, open, onClose, onRefresh }: {
  catId: number | null
  open: boolean
  onClose: () => void
  onRefresh: () => void
}) {
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden'
      return () => { document.body.style.overflow = '' }
    }
  }, [open])

  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 z-40 transition-opacity duration-300 ${open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
        style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}
        onClick={onClose}
      />

      {/* Drawer */}
      <div
        className={`fixed bottom-0 left-0 right-0 z-50 flex h-[82dvh] flex-col rounded-t-sheet bg-bg-2 shadow-2xl transition-transform duration-300 ${open ? 'translate-y-0' : 'translate-y-full'}`}
      >
        {/* Drag handle only — close button is inside CategoryView header */}
        <div className="flex-shrink-0 pt-3 pb-1">
          <div className="h-1 w-10 rounded-full bg-border/50 mx-auto" />
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto">
          {catId !== null && open && (
            <CategoryView
              key={catId}
              catId={catId}
              onBack={onClose}
              onClose={onClose}
              onRefresh={onRefresh}
              drawerMode
            />
          )}
        </div>
      </div>
    </>
  )
}

// ── Tag inspect modal (full breakdown: videos / channels / categories) ──────────

function TagInspectModal({ tag, onClose }: { tag: TagInfo; onClose: () => void }) {
  const navigate = useNavigate()
  const [data, setData] = useState<TagItemsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    setLoading(true)
    catApi.tagItems(tag.id)
      .then(d => { if (alive) { setData(d); setLoading(false) } })
      .catch(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [tag.id])
  const color = tagColor(tag.name)
  const empty = !data || (data.videos.length + data.channels.length + data.categories.length === 0)
  function go(path: string) { onClose(); navigate(path) }
  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-border bg-bg-2 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-border/70 px-4 py-3">
          <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: color }} />
          <h3 className="flex-1 truncate font-semibold text-[15px]">{tag.name}</h3>
          <button onClick={onClose} className="rounded-card px-2 py-1 text-text-2 hover:bg-bg-3" aria-label="Close">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="py-10 text-center text-[13px] text-text-2">Loading…</div>
          ) : empty ? (
            <div className="py-10 text-center text-[13px] text-text-2">Nothing is tagged with “{tag.name}” yet.</div>
          ) : (
            <div className="flex flex-col gap-5">
              {data!.categories.length > 0 && (
                <section>
                  <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-text-2">Categories ({data!.categories.length})</h4>
                  <div className="flex flex-wrap gap-2">
                    {data!.categories.map(c => (
                      <button key={c.id} onClick={() => go(`/library/category/${c.id}`)} className="rounded-full border border-border bg-bg-3/60 px-3 py-1 text-[12px] hover:border-accent hover:text-accent">{c.name}</button>
                    ))}
                  </div>
                </section>
              )}
              {data!.channels.length > 0 && (
                <section>
                  <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-text-2">Channels ({data!.channels.length})</h4>
                  <div className="flex flex-col gap-1">
                    {data!.channels.map(ch => (
                      <button key={ch.channel_id} onClick={() => go(`/channel/${ch.channel_id}`)} className="flex items-center gap-2 rounded-card px-2 py-1.5 text-left hover:bg-bg-3">
                        {ch.thumbnail ? <img src={ch.thumbnail} alt="" className="h-7 w-7 flex-shrink-0 rounded-full object-cover" /> : <span className="h-7 w-7 flex-shrink-0 rounded-full bg-bg-3" />}
                        <span className="truncate text-[13px]">{ch.channel_name}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {data!.videos.length > 0 && (
                <section>
                  <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-text-2">Videos ({data!.videos.length})</h4>
                  <div className="flex flex-col gap-1">
                    {data!.videos.map(v => (
                      <button key={v.video_id} onClick={() => go(`/watch?v=${v.video_id}`)} className="flex items-center gap-2.5 rounded-card px-2 py-1.5 text-left hover:bg-bg-3">
                        {v.thumbnail ? <img src={v.thumbnail} alt="" className="h-10 w-[72px] flex-shrink-0 rounded object-cover" /> : <span className="flex h-10 w-[72px] flex-shrink-0 items-center justify-center rounded bg-bg-3 text-[9px] text-text-2/60">no art</span>}
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-[13px]">{v.title}</span>
                          {v.author ? <span className="truncate text-[11px] text-text-2">{v.author}</span> : null}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Tags panel ────────────────────────────────────────────────────────────────

function TagsPanel() {
  const [tags, setTags] = useState<TagInfo[]>([])
  const [search, setSearch] = useState('')
  const [newTag, setNewTag] = useState('')
  const [conflicts, setConflicts] = useState<string[]>([])
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<{ id: number; name: string } | null>(null)
  const [inspect, setInspect] = useState<TagInfo | null>(null)
  const longTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    const next = await catApi.allTags()
    setTags(next)
  }, [])

  useEffect(() => { load().catch(() => {}) }, [load])

  useEffect(() => {
    const trimmed = newTag.trim()
    if (!trimmed) { setConflicts([]); setError(''); return }
    const t = setTimeout(() => {
      catApi.conflicts(trimmed)
        .then((result) => setConflicts(result.conflicts))
        .catch(() => setConflicts([]))
    }, 250)
    return () => clearTimeout(t)
  }, [newTag])

  const filtered = tags.filter(t => t.name.toLowerCase().includes(search.toLowerCase()))
  const trimmedNewTag = newTag.trim()
  const existingTag = trimmedNewTag
    ? tags.find(tag => tag.name.toLowerCase() === trimmedNewTag.toLowerCase())
    : null

  async function del(id: number, _name: string) {
    await catApi.deleteTag(id)
    load().catch(() => {})
  }

  async function createTag() {
    if (!trimmedNewTag || creating) return
    if (existingTag) { setError(`"${existingTag.name}" already exists.`); setSearch(existingTag.name); return }
    setCreating(true); setError('')
    try {
      await catApi.createTag(trimmedNewTag)
      setNewTag(''); setConflicts([]); setSearch(trimmedNewTag)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create tag.')
    } finally {
      setCreating(false) }
  }

  function startLongPress(id: number, name: string) {
    longTimerRef.current = setTimeout(() => setConfirmDelete({ id, name }), 500)
  }
  function cancelLongPress() {
    if (longTimerRef.current) { clearTimeout(longTimerRef.current); longTimerRef.current = null }
  }

  return (
    <div className="flex h-full min-h-0 flex-col p-4">
      {/* Header */}
      <div className="border-b border-border/70 pb-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-semibold text-[15px]">Tags</h3>
          <span className="rounded-full border border-border/50 bg-bg-3/60 px-2 py-0.5 text-[11px] text-text-2">{tags.length} tags</span>
        </div>
        <p className="mt-1 text-[12px] text-text-2 leading-relaxed">
          Reusable labels — assign them to categories, videos, or channels to power recommendations.
        </p>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            className="flex-1 rounded-card border border-border bg-bg-2 px-3 py-2 text-[13px] outline-none placeholder:text-text-2 focus:border-accent"
            placeholder="Create a new tag…"
            value={newTag}
            onChange={e => { setNewTag(e.target.value); setError('') }}
            onKeyDown={e => { if (e.key === 'Enter') createTag() }}
          />
          <button
            type="button"
            onClick={createTag}
            disabled={!trimmedNewTag || creating}
            className="btn-primary px-4 py-2 text-[12px] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {creating ? 'Creating…' : 'Create'}
          </button>
        </div>

        {existingTag ? (
          <p className="mt-2 text-[11px] text-text-2">This tag already exists — highlighted below.</p>
        ) : null}
        {conflicts.length > 0 && trimmedNewTag ? (
          <p className="mt-2 text-[11px] text-yellow-400">Shares words with categories: {conflicts.join(', ')}</p>
        ) : null}
        {error ? <p className="mt-2 text-[11px] text-red-300">{error}</p> : null}

        <input
          className="mt-3 w-full rounded-card border border-border bg-bg-2 px-3 py-2 text-[13px] outline-none placeholder:text-text-2 focus:border-accent"
          placeholder="Search tags…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      {/* Tag cards */}
      <div className="mt-3 flex-1 overflow-y-auto pr-1">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
          {filtered.map(tag => {
            const color = tagColor(tag.name)
            const isHighlighted = existingTag?.id === tag.id
            return (
              <div
                key={tag.id}
                onClick={() => setInspect(tag)}
                className={`group relative flex cursor-pointer flex-col gap-1 rounded-panel border-l-[3px] px-3 py-2.5 transition-all ${
                  isHighlighted
                    ? 'border-accent/60 bg-accent/8 shadow-md'
                    : 'border-border/40 bg-bg-3/50 hover:bg-bg-3/80'
                }`}
                style={{ borderLeftColor: color }}
                onTouchStart={() => startLongPress(tag.id, tag.name)}
                onTouchEnd={cancelLongPress}
                onTouchMove={cancelLongPress}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 flex-shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <span className="flex-1 truncate text-[13px] font-medium">{tag.name}</span>
                  <button
                    onClick={(e) => { e.stopPropagation(); setConfirmDelete({ id: tag.id, name: tag.name }) }}
                    className="!hidden !border-0 !bg-transparent !p-0.5 text-[11px] !text-text-2/50 hover:!text-red-400 group-hover:!flex"
                    title="Delete tag"
                  >✕</button>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-text-2">
                  <span>{tag.video_count ?? 0}v</span>
                  <span>·</span>
                  <span>{tag.channel_count ?? 0}ch</span>
                  {(tag.category_count ?? 0) > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-accent/70">{tag.category_count}cat</span>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {filtered.length === 0 && (
          <div className="rounded-panel border border-dashed border-border/70 px-4 py-6 text-center">
            <p className="text-[13px] text-text-2">
              {search.trim() ? 'No tags match this search.' : 'No tags yet — create the first one above.'}
            </p>
          </div>
        )}

        {filtered.length > 0 && (
          <p className="mt-3 text-[11px] text-text-2/50 text-center">
            Long-press a tag on mobile to delete it
          </p>
        )}
      </div>

      {inspect && <TagInspectModal tag={inspect} onClose={() => setInspect(null)} />}

      {/* Confirm delete modal */}
      {confirmDelete && (
        <ConfirmModal
          title="Delete tag?"
          message={`Delete "${confirmDelete.name}"? It will be removed from all videos, channels, and categories.`}
          confirmLabel="Delete"
          onConfirm={() => { del(confirmDelete.id, confirmDelete.name); setConfirmDelete(null) }}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

interface CategoriesProps {
  embedded?: boolean
}

export default function Categories({ embedded = false }: CategoriesProps) {
  const [tree, setTree] = useState<CategoryTreeNode[]>([])
  const [view, setView] = useState<'categories' | 'tags'>('categories')
  const [drawerCatId, setDrawerCatId] = useState<number | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [categoryQuery, setCategoryQuery] = useState('')

  const loadTree = useCallback(() => {
    catApi.tree().then(setTree).catch(() => {})
  }, [])

  useEffect(() => { loadTree() }, [loadTree])

  function openDrawer(id: number) {
    setDrawerCatId(id)
    setDrawerOpen(true)
  }

  function closeDrawer() {
    setDrawerOpen(false)
  }

  const hasCategoryQuery = categoryQuery.trim().length > 0

  function filterTree(nodes: CategoryTreeNode[], q: string): CategoryTreeNode[] {
    const query = q.trim().toLowerCase()
    if (!query) return nodes
    return nodes.flatMap(node => {
      const children = filterTree(node.children, q)
      const haystack = [node.name, node.path ?? '', node.description ?? '', ...node.tags.map(t => t.name)].join(' ').toLowerCase()
      if (!haystack.includes(query) && children.length === 0) return []
      return [{ ...node, children }]
    })
  }

  const visibleTree = hasCategoryQuery ? filterTree(tree, categoryQuery) : tree

  const content = (
    <>
      {!embedded ? (
        <PageHero
          title="Categories"
          stats={[
            { label: 'Folders', value: tree.length },
            { label: 'View', value: view === 'categories' ? 'Structure' : 'Tags', tone: 'accent' },
          ]}
        />
      ) : null}

      <SectionCard className={!embedded ? 'mt-4' : ''}>
        <SegmentedBar
          value={view}
          onChange={setView}
          options={[
            { id: 'categories', label: 'Categories' },
            { id: 'tags', label: 'Tags' },
          ]}
        />
      </SectionCard>

      {view === 'categories' ? (
        <SectionCard className="mt-4">
          {/* Search */}
          <div className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
            <div className="relative flex-1">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-text-2/60" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                className="w-full rounded-card border border-border bg-bg-2 py-2 pl-8 pr-3 text-[13px] outline-none placeholder:text-text-2 focus:border-accent"
                placeholder="Search categories…"
                value={categoryQuery}
                onChange={e => setCategoryQuery(e.target.value)}
              />
            </div>
            {hasCategoryQuery && (
              <button
                onClick={() => setCategoryQuery('')}
                className="!rounded-card !border !border-border !bg-bg-3 !px-3 !py-2 text-[12px] !text-text-2 hover:!text-text"
              >Clear</button>
            )}
          </div>

          {/* Card grid */}
          <div className="px-4 py-4">
            {hasCategoryQuery ? (
              visibleTree.length === 0
                ? <p className="py-4 text-[13px] text-text-2">No categories match this search.</p>
                : <CategoryCardGrid nodes={visibleTree} onOpen={openDrawer} onRefresh={loadTree} />
            ) : (
              <CategoryCardGrid nodes={tree} onOpen={openDrawer} onRefresh={loadTree} showCreate parentId={undefined} />
            )}
          </div>
        </SectionCard>
      ) : (
        <SectionCard className="mt-4 min-h-[60vh]">
          <TagsPanel />
        </SectionCard>
      )}

      {/* Bottom drawer */}
      <BottomDrawer
        catId={drawerCatId}
        open={drawerOpen}
        onClose={closeDrawer}
        onRefresh={loadTree}
      />
    </>
  )

  return embedded ? content : <div className="page-container">{content}</div>
}
