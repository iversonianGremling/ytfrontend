import { useState, useEffect, useRef } from 'react'
import { catApi } from '../lib/api'
import type { TagInfo } from '../types'

// Deterministic hue from tag name
export function tagColor(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  const hue = hash % 360
  return `hsl(${hue}, 60%, 62%)`
}

interface Props {
  tags: TagInfo[]
  onChange: (tags: TagInfo[]) => void
  contextCategoryId?: number
  contextVideoId?: string
  contextChannelId?: string
  placeholder?: string
  className?: string
}

export default function TagPicker({ tags, onChange, contextCategoryId, contextVideoId, contextChannelId, placeholder = 'Add tag…', className = '' }: Props) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [suggestions, setSuggestions] = useState<TagInfo[]>([])
  const [warning, setWarning] = useState<string[]>([])
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const t = setTimeout(() => {
      catApi.suggestTags({
        q: query,
        category_id: contextCategoryId,
        video_id: contextVideoId,
        channel_id: contextChannelId,
        limit: 18,
      }).then(setSuggestions).catch(() => {})
    }, 150)
    return () => clearTimeout(t)
  }, [query, contextCategoryId, contextVideoId, contextChannelId])

  useEffect(() => {
    if (!query.trim()) { setWarning([]); return }
    const t = setTimeout(() => {
      catApi.conflicts(query).then(r => setWarning(r.conflicts)).catch(() => {})
    }, 400)
    return () => clearTimeout(t)
  }, [query])

  useEffect(() => {
    function h(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  function addTag(tag: TagInfo) {
    if (tags.find(t => t.id === tag.id)) return
    onChange([...tags, tag])
    setQuery('')
    setOpen(false)
    setWarning([])
  }

  function removeTag(id: number) {
    onChange(tags.filter(t => t.id !== id))
  }

  async function createAndAdd() {
    if (!query.trim()) return
    try {
      const created = await catApi.createTag(query.trim())
      addTag(created)
    } catch (e: any) {
      if (e.message?.includes('UNIQUE')) {
        const found = suggestions.find(s => s.name.toLowerCase() === query.trim().toLowerCase())
        if (found) addTag(found)
      }
    }
  }

  const existingIds = new Set(tags.map(t => t.id))
  const filtered = suggestions.filter(s => !existingIds.has(s.id))

  // Group suggestions by source
  const fromCategory = filtered.filter(s => s.source === 'category')
  const fromPeer = filtered.filter(s => s.source === 'peer')
  const fromGlobal = filtered.filter(s => s.source !== 'category' && s.source !== 'peer')

  // Flat ordered list for number shortcuts
  const orderedSuggestions = [...fromCategory, ...fromPeer, ...fromGlobal].slice(0, 9)

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') { e.preventDefault(); createAndAdd(); return }
    if (e.key === 'Escape') { setOpen(false); return }
    // Number shortcuts 1-9
    if (open && /^[1-9]$/.test(e.key)) {
      const idx = parseInt(e.key) - 1
      if (orderedSuggestions[idx]) {
        e.preventDefault()
        addTag(orderedSuggestions[idx])
      }
    }
  }

  function renderSuggestionGroup(items: TagInfo[], startIdx: number) {
    return items.map((s, i) => {
      const shortcutN = startIdx + i + 1
      const shortcut = shortcutN <= 9 ? shortcutN : null
      return (
        <button
          key={s.id}
          onClick={() => addTag(s)}
          className="w-full text-left px-3 py-1.5 hover:bg-bg-3 flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              className="inline-block w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: tagColor(s.name) }}
            />
            <span className="text-[12px] truncate">{s.name}</span>
          </span>
          <span className="flex items-center gap-1.5 flex-shrink-0">
            {(s.video_count ?? 0) > 0 && (
              <span className="text-[10px] text-text-2">{s.video_count}v</span>
            )}
            {shortcut && (
              <kbd className="text-[9px] text-text-2 border border-border rounded px-1 py-0.5 leading-none">{shortcut}</kbd>
            )}
          </span>
        </button>
      )
    })
  }

  const showDropdown = open && (filtered.length > 0 || query.trim())

  return (
    <div ref={ref} className={`flex flex-col gap-1 ${className}`}>
      {/* Tag chips */}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.map(tag => {
            const color = tagColor(tag.name)
            return (
              <span
                key={tag.id}
                className="inline-flex items-center gap-0.5 text-[11px] px-1.5 py-0.5 rounded-full"
                style={{ backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)`, color }}
              >
                {tag.name}
                <button
                  onClick={() => removeTag(tag.id)}
                  className="ghost ml-0.5 text-[10px] opacity-70 hover:opacity-100"
                >✕</button>
              </span>
            )
          })}
        </div>
      )}

      {/* Input */}
      <div className="relative">
        <input
          ref={inputRef}
          className="w-full bg-bg-2 border border-border rounded px-2 py-1 text-[12px] outline-none placeholder:text-text-2"
          placeholder={placeholder}
          value={query}
          onChange={e => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
        />

        {showDropdown && (
          <div className="absolute z-50 top-full left-0 mt-1 w-64 max-h-64 overflow-y-auto bg-bg-2 border border-border rounded shadow-lg">
            {fromCategory.length > 0 && (
              <>
                <p className="px-3 pt-2 pb-0.5 text-[9px] uppercase tracking-[0.14em] text-accent/70">Category tags</p>
                {renderSuggestionGroup(fromCategory, 0)}
              </>
            )}
            {fromPeer.length > 0 && (
              <>
                <p className="px-3 pt-2 pb-0.5 text-[9px] uppercase tracking-[0.14em] text-yellow-400/70">Related tags</p>
                {renderSuggestionGroup(fromPeer, fromCategory.length)}
              </>
            )}
            {fromGlobal.length > 0 && (
              <>
                {(fromCategory.length > 0 || fromPeer.length > 0) && (
                  <p className="px-3 pt-2 pb-0.5 text-[9px] uppercase tracking-[0.14em] text-text-2/60">All tags</p>
                )}
                {renderSuggestionGroup(fromGlobal, fromCategory.length + fromPeer.length)}
              </>
            )}
            {query.trim() && !filtered.find(s => s.name.toLowerCase() === query.trim().toLowerCase()) && (
              <button
                onClick={createAndAdd}
                className="w-full justify-start text-left px-3 py-1.5 hover:bg-bg-3 text-[12px] text-accent border-t border-border"
              >
                Create "{query.trim()}"
              </button>
            )}
          </div>
        )}
      </div>

      {/* Conflict warning */}
      {warning.length > 0 && query.trim() && (
        <p className="text-[11px] text-yellow-400">
          ⚠ Shares words with: {warning.join(', ')}
        </p>
      )}
    </div>
  )
}
