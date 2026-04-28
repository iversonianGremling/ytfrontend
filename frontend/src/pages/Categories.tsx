import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { catApi } from '../lib/api'
import TagPicker from '../components/TagPicker'
import CategoryView from '../components/CategoryView'
import type { CategoryTreeNode, CategoryDetail, TagInfo, CategoryRef } from '../types'
import { EmptyState, PageHero, SectionCard, SegmentedBar } from '../components/PageChrome'

function filterCategoryTree(nodes: CategoryTreeNode[], rawQuery: string): CategoryTreeNode[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return nodes

  return nodes.flatMap((node) => {
    const children = filterCategoryTree(node.children, query)
    const haystack = [
      node.name,
      node.path ?? '',
      node.description ?? '',
      ...node.tags.map((tag) => tag.name),
    ].join(' ').toLowerCase()

    if (!haystack.includes(query) && children.length === 0) {
      return []
    }

    return [{ ...node, children }]
  })
}

function countCategoryNodes(nodes: CategoryTreeNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countCategoryNodes(node.children), 0)
}

// ── Tree node component ─────────────────────────────────────

function TreeNode({
  node, depth, selectedId, onSelect, onRefresh, forceExpanded = false,
}: {
  node: CategoryTreeNode
  depth: number
  selectedId: number | null
  onSelect: (id: number) => void
  onRefresh: () => void
  forceExpanded?: boolean
}) {
  const [expanded, setExpanded] = useState(depth < 2)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const hasChildren = node.children.length > 0
  const isSelected = node.id === selectedId
  const displayExpanded = forceExpanded || expanded

  const totalVideos = (n: CategoryTreeNode): number =>
    n.video_count + n.children.reduce((s, c) => s + totalVideos(c), 0)
  const totalChannels = (n: CategoryTreeNode): number =>
    n.channel_count + n.children.reduce((s, c) => s + totalChannels(c), 0)

  const tv = totalVideos(node)
  const tc = totalChannels(node)

  async function addChild() {
    if (!newName.trim()) return
    await catApi.create(newName.trim(), node.id)
    setNewName(''); setAdding(false); onRefresh()
  }

  async function deleteNode() {
    if (!confirm(`Delete "${node.name}"? Children will be promoted to its parent.`)) return
    await catApi.remove(node.id)
    onRefresh()
  }

  return (
    <div>
      <div
        className={`flex items-center gap-1 px-2 py-1 rounded cursor-pointer group hover:bg-bg-3 ${isSelected ? 'bg-bg-3 text-accent' : ''}`}
        style={{ paddingLeft: `${8 + depth * 16}px` }}
        onClick={() => onSelect(node.id)}
      >
        <button
          className="w-4 h-4 flex-shrink-0 text-text-2 hover:text-text text-[10px]"
          onClick={e => {
            e.stopPropagation()
            if (!forceExpanded) setExpanded(v => !v)
          }}
        >
          {hasChildren ? (displayExpanded ? '▾' : '▸') : '·'}
        </button>
        <span className="flex-1 text-[13px] truncate">{node.name}</span>
        <span className="text-[10px] text-text-2 flex-shrink-0">
          {tv > 0 && <span className="mr-1">{tv}v</span>}
          {tc > 0 && <span>{tc}ch</span>}
        </span>
        {node.tags.length > 0 && (
          <span className="text-[9px] text-accent flex-shrink-0" title={node.tags.map(t => t.name).join(', ')}>
            {node.tags.length}t
          </span>
        )}
        <div className="hidden group-hover:flex items-center gap-0.5 ml-1">
          <button
            onClick={e => { e.stopPropagation(); setAdding(v => !v) }}
            className="text-[10px] text-text-2 hover:text-accent px-0.5"
            title="Add subcategory"
          >+</button>
          <button
            onClick={e => { e.stopPropagation(); deleteNode() }}
            className="text-[10px] text-text-2 hover:text-red-400 px-0.5"
            title="Delete"
          >×</button>
        </div>
      </div>

      {adding && (
        <div className="flex items-center gap-1 ml-2" style={{ paddingLeft: `${8 + (depth + 1) * 16}px` }}>
          <input
            autoFocus
            className="flex-1 bg-bg-2 border border-border rounded px-2 py-0.5 text-[12px] outline-none"
            placeholder="Subcategory name"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addChild(); if (e.key === 'Escape') setAdding(false) }}
          />
          <button onClick={addChild} className="text-[11px] text-accent px-1">✓</button>
          <button onClick={() => setAdding(false)} className="text-[11px] text-text-2 px-1">✕</button>
        </div>
      )}

      {displayExpanded && hasChildren && (
        <div>
          {node.children.map(child => (
            <TreeNode
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              onRefresh={onRefresh}
              forceExpanded={forceExpanded}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// ── Detail panel ─────────────────────────────────────────────

function CategoryDetailPanel({
  catId, onRefresh,
}: {
  catId: number
  onRefresh: () => void
}) {
  const [cat, setCat] = useState<CategoryDetail | null>(null)
  const [tab, setTab] = useState<'videos' | 'channels' | 'subcategories'>('videos')
  const [videos, setVideos] = useState<any[]>([])
  const [channels, setChannels] = useState<any[]>([])
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [c, vs, cs] = await Promise.all([
        catApi.get(catId),
        catApi.videos(catId, true, 50, 0),
        catApi.channels(catId, true, 50, 0),
      ])
      setCat(c)
      setVideos(vs)
      setChannels(cs)
      setEditName(c.name)
      setEditDesc(c.description)
    } finally { setLoading(false) }
  }, [catId])

  useEffect(() => { load() }, [load])

  async function saveEdit() {
    if (!cat) return
    await catApi.update(cat.id, { name: editName.trim(), description: editDesc })
    setEditing(false); load(); onRefresh()
  }

  async function handleTagAdd(tags: TagInfo[]) {
    if (!cat) return
    const prev = cat.tags
    const added = tags.find(t => !prev.find(p => p.id === t.id))
    if (added) {
      await catApi.addCategoryTag(cat.id, added.id)
      load()
    }
  }

  async function handleTagRemove(tags: TagInfo[]) {
    if (!cat) return
    const removed = cat.tags.find(p => !tags.find(t => t.id === p.id))
    if (removed) {
      await catApi.removeCategoryTag(cat.id, removed.id)
      load()
    }
  }

  function handleTagsChange(tags: TagInfo[]) {
    if (!cat) return
    if (tags.length > cat.tags.length) handleTagAdd(tags)
    else handleTagRemove(tags)
  }

  if (loading) return <div className="p-4 text-text-2 text-sm">Loading…</div>
  if (!cat) return null

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-border">
        <div className="text-[11px] text-text-2 mb-1">{cat.path}</div>

        {editing ? (
          <div className="flex flex-col gap-2">
            <input
              autoFocus
              className="bg-bg-2 border border-border rounded px-2 py-1 text-[14px] outline-none"
              value={editName}
              onChange={e => setEditName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') saveEdit() }}
            />
            <textarea
              className="bg-bg-2 border border-border rounded px-2 py-1 text-[12px] outline-none resize-none h-14"
              value={editDesc}
              onChange={e => setEditDesc(e.target.value)}
              placeholder="Description (optional)"
            />
            <div className="flex gap-2">
              <button onClick={saveEdit} className="btn text-[12px]">Save</button>
              <button onClick={() => setEditing(false)} className="btn-ghost text-[12px]">Cancel</button>
            </div>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-semibold">{cat.name}</h2>
              {cat.description && <p className="text-[12px] text-text-2 mt-0.5">{cat.description}</p>}
              {cat.parent && (
                <p className="text-[11px] text-text-2 mt-1">
                  Under: <span className="text-text">{cat.parent.path}</span>
                </p>
              )}
            </div>
            <button onClick={() => setEditing(true)} className="text-[11px] text-text-2 hover:text-text flex-shrink-0">✎ Edit</button>
          </div>
        )}

        {/* Tags */}
        <div className="mt-3">
          <div className="text-[11px] text-text-2 mb-1">Tags (used for recommendations)</div>
          <TagPicker
            tags={cat.tags}
            onChange={handleTagsChange}
            contextCategoryId={cat.id}
            placeholder="Add tag to category…"
          />
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-border px-2">
        {(['videos', 'channels', 'subcategories'] as const).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-2 text-[12px] border-b-2 ${tab === t ? 'border-accent text-accent' : 'border-transparent text-text-2 hover:text-text'}`}
          >
            {t === 'videos' ? `Videos (${videos.length})` : t === 'channels' ? `Channels (${channels.length})` : `Subcats (${cat.children?.length || 0})`}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-2">
        {tab === 'videos' && (
          videos.length === 0
            ? <p className="text-text-2 text-[12px] p-2">No videos assigned</p>
            : videos.map(v => (
              <Link
                key={v.video_id}
                to={`/watch?v=${v.video_id}`}
                className="flex items-center gap-2 p-1.5 rounded hover:bg-bg-3 group"
              >
                {v.thumbnail && (
                  <img src={v.thumbnail} alt="" className="w-20 h-12 object-cover rounded flex-shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-[12px] truncate">{v.title || v.video_id}</div>
                  {v.author && <div className="text-[11px] text-text-2 truncate">{v.author}</div>}
                </div>
              </Link>
            ))
        )}
        {tab === 'channels' && (
          channels.length === 0
            ? <p className="text-text-2 text-[12px] p-2">No channels assigned</p>
            : channels.map(c => (
              <Link
                key={c.channel_id}
                to={`/channel/${c.channel_id}`}
                className="flex items-center gap-2 p-1.5 rounded hover:bg-bg-3"
              >
                {c.thumbnail && (
                  <img src={c.thumbnail} alt="" className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
                )}
                <span className="text-[12px] truncate">{c.channel_name || c.channel_id}</span>
              </Link>
            ))
        )}
        {tab === 'subcategories' && (
          (cat.children?.length === 0)
            ? <p className="text-text-2 text-[12px] p-2">No subcategories</p>
            : (cat.children || []).map((c: any) => (
              <div key={c.id} className="p-1.5 rounded hover:bg-bg-3 text-[12px]">
                {c.name}
                <span className="text-text-2 text-[10px] ml-2">{c.video_count}v · {c.children?.length || 0} children</span>
              </div>
            ))
        )}
      </div>
    </div>
  )
}

// ── Tag management panel ──────────────────────────────────────

function TagsPanel() {
  const [tags, setTags] = useState<TagInfo[]>([])
  const [search, setSearch] = useState('')
  const [newTag, setNewTag] = useState('')
  const [conflicts, setConflicts] = useState<string[]>([])
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    const next = await catApi.allTags()
    setTags(next)
  }, [])

  useEffect(() => {
    load().catch(() => {})
  }, [load])

  useEffect(() => {
    const trimmed = newTag.trim()
    if (!trimmed) {
      setConflicts([])
      setError('')
      return
    }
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
    ? tags.find((tag) => tag.name.toLowerCase() === trimmedNewTag.toLowerCase())
    : null

  async function del(id: number, name: string) {
    if (!confirm(`Delete tag "${name}"? It will be removed from all videos and channels.`)) return
    await catApi.deleteTag(id)
    load().catch(() => {})
  }

  async function createTag() {
    if (!trimmedNewTag || creating) return
    if (existingTag) {
      setError(`"${existingTag.name}" already exists.`)
      setSearch(existingTag.name)
      return
    }

    setCreating(true)
    setError('')
    try {
      await catApi.createTag(trimmedNewTag)
      setNewTag('')
      setConflicts([])
      setSearch(trimmedNewTag)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create tag.')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col p-4">
      <div className="border-b border-border/70 pb-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-semibold text-[14px]">Tags</h3>
          <span className="text-[11px] text-text-2">{tags.length} total</span>
        </div>
        <p className="mt-1 text-[12px] text-text-2">
          Create reusable tags here, then assign them inside categories, videos, or channels.
        </p>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            className="flex-1 rounded-[12px] border border-border bg-bg-2 px-3 py-2 text-[12px] outline-none placeholder:text-text-2"
            placeholder="Create a new tag…"
            value={newTag}
            onChange={(e) => { setNewTag(e.target.value); setError('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') createTag() }}
          />
          <button
            type="button"
            onClick={createTag}
            disabled={!trimmedNewTag || creating}
            className="btn-primary px-4 py-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {creating ? 'Creating…' : 'Create tag'}
          </button>
        </div>

        {existingTag ? (
          <p className="mt-2 text-[11px] text-text-2">
            This tag already exists and is highlighted in the list below.
          </p>
        ) : null}
        {conflicts.length > 0 && trimmedNewTag ? (
          <p className="mt-2 text-[11px] text-yellow-400">
            Shares words with categories: {conflicts.join(', ')}
          </p>
        ) : null}
        {error ? (
          <p className="mt-2 text-[11px] text-red-300">{error}</p>
        ) : null}

        <input
          className="mt-3 w-full rounded-[12px] border border-border bg-bg-2 px-3 py-2 text-[12px] outline-none placeholder:text-text-2"
          placeholder="Search tags…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div className="mt-3 flex-1 overflow-y-auto pr-1">
        {filtered.map(tag => (
          <div
            key={tag.id}
            className={`mb-2 flex items-center gap-2 rounded-[14px] border px-3 py-2 ${
              existingTag?.id === tag.id
                ? 'border-accent/50 bg-accent/10'
                : 'border-border/60 bg-bg-3/55'
            }`}
          >
            <span className="flex-1 text-[12px]">{tag.name}</span>
            <span className="text-[10px] text-text-2">{tag.video_count}v · {tag.channel_count}ch</span>
            {tag.category_count != null && tag.category_count > 0 && (
              <span className="text-[10px] text-accent" title="Used in categories">{tag.category_count}cat</span>
            )}
            <button onClick={() => del(tag.id, tag.name)} className="text-[10px] text-text-2 hover:text-red-400">✕</button>
          </div>
        ))}
        {filtered.length === 0 && (
          <p className="rounded-[14px] border border-dashed border-border/70 px-3 py-4 text-[12px] text-text-2">
            {search.trim() ? 'No tags match this search.' : 'No tags yet. Create the first one above.'}
          </p>
        )}
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────

interface CategoriesProps {
  embedded?: boolean
}

export default function Categories({ embedded = false }: CategoriesProps) {
  const [tree, setTree] = useState<CategoryTreeNode[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [view, setView] = useState<'categories' | 'tags'>('categories')
  const [addingRoot, setAddingRoot] = useState(false)
  const [rootName, setRootName] = useState('')
  const [categoryQuery, setCategoryQuery] = useState('')

  const loadTree = useCallback(() => {
    catApi.tree().then(setTree).catch(() => {})
  }, [])

  useEffect(() => { loadTree() }, [loadTree])

  async function addRoot() {
    if (!rootName.trim()) return
    const created = await catApi.create(rootName.trim())
    setRootName(''); setAddingRoot(false)
    loadTree()
    setSelectedId(created.id)
  }
  const hasCategoryQuery = categoryQuery.trim().length > 0
  const visibleTree = hasCategoryQuery ? filterCategoryTree(tree, categoryQuery) : tree
  const visibleCategoryCount = countCategoryNodes(visibleTree)

  const content = (
    <>
      {!embedded ? (
        <PageHero
          title="Categories"
          stats={[
            { label: 'Roots', value: tree.length },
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
        <div className={`${embedded ? 'mt-4 flex flex-col gap-4 lg:flex-row' : 'mt-4 flex min-h-[58vh] flex-col gap-4 lg:flex-row'}`}>
          {/* Left sidebar: tree */}
          <SectionCard className="w-full flex-shrink-0 lg:w-[320px] lg:self-start">
            <div className="px-4 pt-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] font-medium uppercase tracking-[0.18em] text-text-2">Category Tree</span>
                {hasCategoryQuery ? (
                  <span className="text-[11px] text-text-2">{visibleCategoryCount} shown</span>
                ) : null}
              </div>
              <div className="mt-3 flex items-center gap-2">
                <input
                  className="w-full rounded-[12px] border border-border bg-bg-2 px-3 py-2 text-[12px] outline-none placeholder:text-text-2"
                  placeholder="Search categories…"
                  value={categoryQuery}
                  onChange={(e) => setCategoryQuery(e.target.value)}
                />
                {hasCategoryQuery ? (
                  <button
                    type="button"
                    onClick={() => setCategoryQuery('')}
                    className="rounded-[12px] border border-border bg-bg-3 px-3 py-2 text-[11px] text-text-2 hover:text-text"
                  >
                    Clear
                  </button>
                ) : null}
              </div>
            </div>

            <div className="mt-3 max-h-[calc(100dvh-18rem)] overflow-y-auto px-4 py-1 pr-3">
              {visibleTree.map(node => (
                <TreeNode
                  key={node.id}
                  node={node}
                  depth={0}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  onRefresh={loadTree}
                  forceExpanded={hasCategoryQuery}
                />
              ))}
              {visibleTree.length === 0 && (
                <p className="px-3 py-2 text-[12px] text-text-2">
                  {hasCategoryQuery ? 'No categories match this search.' : 'No categories yet'}
                </p>
              )}
            </div>

            {/* Add root */}
            <div className="mt-3 border-t border-border/70 px-4 py-3">
              {addingRoot ? (
                <div className="flex gap-2">
                  <input
                    autoFocus
                    className="flex-1 text-[12px]"
                    placeholder="Category name"
                    value={rootName}
                    onChange={e => setRootName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') addRoot(); if (e.key === 'Escape') setAddingRoot(false) }}
                  />
                  <button onClick={addRoot} className="btn-primary px-3 py-2 text-[11px]">Create</button>
                  <button onClick={() => setAddingRoot(false)} className="secondary px-3 py-2 text-[11px]">Cancel</button>
                </div>
              ) : (
                <button
                  onClick={() => setAddingRoot(true)}
                  className="w-full justify-center rounded-[18px] border border-dashed border-border bg-bg-3/55 py-3 text-[12px] text-text-2"
                >+ New category</button>
              )}
            </div>
          </SectionCard>

          {/* Right panel */}
          <SectionCard className="min-w-0 flex-1">
            {selectedId !== null ? (
              <CategoryView
                key={selectedId}
                catId={selectedId}
                onBack={() => setSelectedId(null)}
                onRefresh={loadTree}
              />
            ) : (
              <EmptyState
                title="Select a category"
                description="Choose a node from the left or create a new one."
                className="h-full border-none bg-transparent"
              />
            )}
          </SectionCard>
        </div>
      ) : (
        <SectionCard className="mt-4">
          <TagsPanel />
        </SectionCard>
      )}
    </>
  )

  return embedded ? content : <div className="page-container">{content}</div>
}
