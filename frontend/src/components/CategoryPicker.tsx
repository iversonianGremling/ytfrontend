import { useState, useEffect, useRef } from 'react'
import { catApi } from '../lib/api'
import { isMusicLabeledName } from '../lib/modeContentFilter'
import type { CategoryDetail, CategoryRef } from '../types'

interface Props {
  value: CategoryRef | null
  onChange: (cat: CategoryRef | null) => void
  placeholder?: string
}

function flattenTree(nodes: any[], prefix = ''): { id: number; name: string; path: string; depth: number }[] {
  const result: { id: number; name: string; path: string; depth: number }[] = []
  for (const n of nodes) {
    const path = prefix ? `${prefix}/${n.name}` : n.name
    const depth = (path.match(/\//g) || []).length
    result.push({ id: n.id, name: n.name, path, depth })
    if (n.children?.length) result.push(...flattenTree(n.children, path))
  }
  return result
}

export default function CategoryPicker({ value, onChange, placeholder = 'Search categories…' }: Props) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<CategoryDetail[]>([])
  const [allFlat, setAllFlat] = useState<{ id: number; name: string; path: string; depth: number }[]>([])
  const ref = useRef<HTMLDivElement>(null)

  // Load full tree once for flat list
  useEffect(() => {
    catApi.tree().then((tree) => {
      const flat = flattenTree(tree).filter((node) => !isMusicLabeledName(node.name) && !isMusicLabeledName(node.path))
      setAllFlat(flat)
    }).catch(() => {})
  }, [])

  // Search backend when query non-empty
  useEffect(() => {
    if (!query.trim()) { setResults([]); return }
    const t = setTimeout(() => {
      catApi.search(query, 20).then((items) => {
        setResults(items.filter((item) => !isMusicLabeledName(item.name) && !isMusicLabeledName(item.path)))
      }).catch(() => {})
    }, 180)
    return () => clearTimeout(t)
  }, [query])

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const displayed = query.trim()
    ? results
    : allFlat.map(f => ({ id: f.id, name: f.name, path: f.path || '', description: '', video_count: 0, channel_count: 0, tags: [], children: [], created_at: 0 } as CategoryDetail))

  function select(cat: { id: number; name: string; path?: string }) {
    onChange({ id: cat.id, name: cat.name, path: cat.path || cat.name })
    setQuery('')
    setOpen(false)
  }

  function clear(e: React.MouseEvent) {
    e.stopPropagation()
    onChange(null)
  }

  const triggerBaseClass = 'flex min-w-[180px] cursor-text items-center gap-1 bg-bg-2 px-2 py-1 transition-colors duration-200 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent'
  const triggerClass = open
    ? `${triggerBaseClass} rounded-t rounded-b-none border border-border border-b-transparent`
    : `${triggerBaseClass} rounded border border-border`

  return (
    <div ref={ref} className="relative">
      <div
        className={triggerClass}
        onClick={() => { setOpen(true) }}
      >
        {value ? (
          <span className="flex items-center gap-1 flex-1 min-w-0">
            <span className="text-[11px] text-accent truncate flex-1" title={value.path}>{value.path}</span>
            <button onClick={clear} className="ghost text-text-2 hover:text-text text-xs ml-1 flex-shrink-0">✕</button>
          </span>
        ) : (
          <input
            className="min-w-0 flex-1 border-0 bg-transparent px-0 py-0 text-[12px] text-text outline-none ring-0 placeholder:text-text-2 focus:border-0 focus:ring-0"
            placeholder={placeholder}
            value={query}
            onChange={e => { setQuery(e.target.value); setOpen(true) }}
            onFocus={() => setOpen(true)}
          />
        )}
      </div>

      {open && (
        <div className="absolute z-50 top-full left-0 w-72 max-h-64 overflow-y-auto rounded-b border border-border border-t-0 bg-bg-2 shadow-lg">
          {value && (
            <div className="px-2 py-1 border-b border-border">
              <input
                autoFocus
                className="w-full border-0 bg-transparent px-0 py-0 text-[12px] text-text outline-none ring-0 placeholder:text-text-2 focus:border-0 focus:ring-0"
                placeholder="Search…"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </div>
          )}
          {displayed.length === 0 && (
            <div className="px-3 py-2 text-[12px] text-text-2">
              {query ? 'No results' : 'No categories yet'}
            </div>
          )}
          {displayed.map(cat => {
            const depth = cat.path ? (cat.path.match(/\//g) || []).length : 0
            return (
              <button
                key={cat.id}
                onClick={() => select(cat)}
                className="w-full text-left px-3 py-1.5 hover:bg-bg-3 flex items-center justify-start gap-1"
                style={{ paddingLeft: `${12 + depth * 14}px` }}
              >
                {depth > 0 && <span className="text-text-2 text-[10px]">└</span>}
                <span className="text-[12px] truncate">{cat.name}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
