import { useEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react'

import { api } from '../lib/api'
import type { MusicTagGroup, MusicTagNode, MusicTagsResponse } from '../types'

type DropMode = 'before' | 'inside' | 'after'

type DropTarget =
  | { type: 'tag'; tagId: number; mode: DropMode }
  | { type: 'group'; groupId: number }
  | { type: 'create-root'; groupId: number }
  | { type: 'new-group' }
  | null

type FlatTagOption = {
  id: number
  name: string
  depth: number
  groupId: number
  groupName: string
  path: string
  searchValue: string
}

type PickerTarget = {
  key: string
  tagId: number | null
  groupId: number
  label: string
  searchValue: string
  isRoot: boolean
}

type CreateTarget = {
  groupId: number
  parentId: number | null
  droppedTagId: number | null
} | null

type GroupEditor = {
  mode: 'create' | 'rename'
  groupId: number | null
  name: string
  droppedTagId: number | null
  slotIndex: number | null
} | null

function flattenTagOptions(
  tags: MusicTagNode[],
  groupMap: Map<number, MusicTagGroup>,
  depth = 0,
  trail: string[] = [],
  acc: FlatTagOption[] = [],
) {
  for (const tag of tags) {
    const nextTrail = [...trail, tag.name]
    const path = nextTrail.join(' / ')
    const groupName = groupMap.get(tag.group_id)?.name ?? tag.group_name
    acc.push({
      id: tag.id,
      name: tag.name,
      depth,
      groupId: tag.group_id,
      groupName,
      path,
      searchValue: `${tag.name} ${path} ${groupName}`.toLowerCase(),
    })
    flattenTagOptions(tag.children, groupMap, depth + 1, nextTrail, acc)
  }
  return acc
}

function findTagNode(tags: MusicTagNode[], tagId: number): MusicTagNode | null {
  for (const tag of tags) {
    if (tag.id === tagId) return tag
    const child = findTagNode(tag.children, tagId)
    if (child) return child
  }
  return null
}

function findTagContext(
  tags: MusicTagNode[],
  tagId: number,
  parentId: number | null = null,
): { node: MusicTagNode; parentId: number | null; siblingIds: number[] } | null {
  for (const tag of tags) {
    if (tag.id === tagId) {
      return { node: tag, parentId, siblingIds: tags.map((item) => item.id) }
    }
    const child = findTagContext(tag.children, tagId, tag.id)
    if (child) return child
  }
  return null
}

function descendantIds(tag: MusicTagNode, acc: number[] = []) {
  acc.push(tag.id)
  for (const child of tag.children) descendantIds(child, acc)
  return acc
}

function collectExpandableIds(tags: MusicTagNode[], acc: number[] = []) {
  for (const tag of tags) {
    if (tag.children.length > 0) acc.push(tag.id)
    collectExpandableIds(tag.children, acc)
  }
  return acc
}

function countNodes(tags: MusicTagNode[]) {
  let total = 0
  for (const tag of tags) total += 1 + countNodes(tag.children)
  return total
}

function rootInsertPosition(tags: MusicTagNode[], groupId: number, excludeId?: number) {
  return tags.filter((tag) => tag.group_id === groupId && tag.id !== excludeId).length
}

function dropModeFromPointer(event: DragEvent<HTMLDivElement>): DropMode {
  const rect = event.currentTarget.getBoundingClientRect()
  const offset = (event.clientY - rect.top) / Math.max(rect.height, 1)
  if (offset < 0.28) return 'before'
  if (offset > 0.72) return 'after'
  return 'inside'
}

function buildPickerTargets(
  tags: MusicTagNode[],
  groups: MusicTagGroup[],
  sourceTag: MusicTagNode | null,
  includeRoots: boolean,
) {
  if (!sourceTag) return [] as PickerTarget[]

  const groupMap = new Map(groups.map((group) => [group.id, group]))
  const blocked = new Set(descendantIds(sourceTag))
  const targets = flattenTagOptions(tags, groupMap)
    .filter((option) => !blocked.has(option.id))
    .map((option) => ({
      key: `tag-${option.id}`,
      tagId: option.id,
      groupId: option.groupId,
      label: `[${option.groupName}] ${option.path}`,
      searchValue: option.searchValue,
      isRoot: false,
    }))

  if (!includeRoots) return targets

  const roots = groups
    .filter((group) => !(sourceTag.parent_id == null && sourceTag.group_id === group.id))
    .map((group) => ({
      key: `root-${group.id}`,
      tagId: null,
      groupId: group.id,
      label: `${group.name} root`,
      searchValue: `${group.name} root meta tag`.toLowerCase(),
      isRoot: true,
    }))

  return [...roots, ...targets]
}

function normalizeVisibleGroupIds(
  groups: MusicTagGroup[],
  current: [number | null, number | null],
): [number | null, number | null] {
  const availableIds = groups.map((group) => group.id)
  const used = new Set<number>()
  const next: [number | null, number | null] = [null, null]

  for (const [index, preferredId] of current.entries()) {
    if (preferredId != null && availableIds.includes(preferredId) && !used.has(preferredId)) {
      next[index] = preferredId
      used.add(preferredId)
      continue
    }

    const replacementId = availableIds.find((groupId) => !used.has(groupId))
    if (replacementId != null) {
      next[index] = replacementId
      used.add(replacementId)
    }
  }

  return next
}

function InlineEditorForm({
  inputRef,
  name,
  placeholder,
  busy,
  helperText,
  submitLabel,
  onChange,
  onSubmit,
  onCancel,
}: {
  inputRef?: RefObject<HTMLInputElement | null>
  name: string
  placeholder: string
  busy: boolean
  helperText?: string
  submitLabel: string
  onChange: (value: string) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  return (
    <div className="rounded-[14px] bg-bg-1/85 p-2 ring-1 ring-border/70">
      <input
        ref={inputRef as React.LegacyRef<HTMLInputElement>}
        className="w-full rounded-[10px] bg-transparent px-2 py-1 text-[12px] outline-none placeholder:text-text-3"
        value={name}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={busy}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSubmit()
          if (event.key === 'Escape') onCancel()
        }}
      />
      {helperText ? (
        <p className="mt-1.5 px-2 text-[10px] leading-4 text-text-2">{helperText}</p>
      ) : null}
      <div className="mt-2 flex items-center justify-end gap-1.5 px-1">
        <button
          type="button"
          className="rounded-full bg-bg-3/75 px-2.5 py-1 text-[11px] text-text-2 transition-colors hover:bg-bg-3 hover:text-text"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="rounded-full bg-accent px-2.5 py-1 text-[11px] text-white transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy || name.trim().length === 0}
          onClick={onSubmit}
        >
          {busy ? 'Saving…' : submitLabel}
        </button>
      </div>
    </div>
  )
}

function TagTreeItem({
  node,
  depth,
  selectedTagId,
  expandedIds,
  dropTarget,
  draggedTagId,
  busy,
  mergeEnabled,
  activeCreateParentId,
  createName,
  createInputRef,
  onToggle,
  onSelect,
  onAction,
  onCreateChild,
  onCreateNameChange,
  onCreateSubmit,
  onCreateCancel,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  node: MusicTagNode
  depth: number
  selectedTagId: number | null
  expandedIds: Set<number>
  dropTarget: DropTarget
  draggedTagId: number | null
  busy: boolean
  mergeEnabled: boolean
  activeCreateParentId: number | null
  createName: string
  createInputRef: RefObject<HTMLInputElement | null>
  onToggle: (tagId: number) => void
  onSelect: (tagId: number) => void
  onAction: (tagId: number) => void
  onCreateChild: (groupId: number, parentId: number) => void
  onCreateNameChange: (value: string) => void
  onCreateSubmit: () => void
  onCreateCancel: () => void
  onDragStart: (tagId: number) => void
  onDragEnd: () => void
  onDragOver: (tagId: number, mode: DropMode, event: DragEvent<HTMLDivElement>) => void
  onDrop: (tagId: number, mode: DropMode) => void
}) {
  const expanded = expandedIds.has(node.id)
  const selected = selectedTagId === node.id
  const activeDrop = dropTarget?.type === 'tag' && dropTarget.tagId === node.id ? dropTarget.mode : null
  const showCreateChild = activeCreateParentId === node.id

  return (
    <div className="flex flex-col gap-1.5">
      <div
        draggable
        onDragStart={() => onDragStart(node.id)}
        onDragEnd={onDragEnd}
        onDragOver={(event) => {
          event.stopPropagation()
          onDragOver(node.id, dropModeFromPointer(event), event)
        }}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          if (dropTarget?.type === 'tag' && dropTarget.tagId === node.id) {
            onDrop(node.id, dropTarget.mode)
          }
        }}
        className={[
          'relative flex items-center gap-2 rounded-[13px] px-2.5 py-1.5 transition-colors',
          selected ? 'bg-accent/10 ring-1 ring-accent/35' : 'bg-bg-3/48 hover:bg-bg-3/70',
          draggedTagId === node.id ? 'opacity-55' : '',
          activeDrop === 'inside' ? 'ring-1 ring-accent/45' : '',
        ].join(' ')}
        style={{ marginLeft: `${depth * 12}px` }}
      >
        {activeDrop === 'before' ? <div className="absolute inset-x-2.5 top-0 h-0.5 rounded-full bg-accent" /> : null}
        {activeDrop === 'after' ? <div className="absolute inset-x-2.5 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
        {node.children.length > 0 ? (
          <button
            type="button"
            className="flex h-5 w-5 flex-none items-center justify-center rounded-full text-[10px] text-text-2 transition-colors hover:bg-bg-1/75 hover:text-text"
            onClick={(event) => {
              event.stopPropagation()
              onToggle(node.id)
            }}
            aria-label={expanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
          >
            {expanded ? '▾' : '▸'}
          </button>
        ) : (
          <span className="flex h-5 w-5 flex-none items-center justify-center text-[9px] text-text-3">•</span>
        )}

        <button
          type="button"
          className="min-w-0 flex-1 cursor-pointer text-left"
          onClick={() => onSelect(node.id)}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="flex-none text-[10px] text-text-3">⋮⋮</span>
            <span className="truncate text-[12px] font-medium text-text">{node.name}</span>
            {node.children.length > 0 ? (
              <span className="flex-none rounded-full bg-bg-1/80 px-1.5 py-0.5 text-[9px] text-text-2">
                {node.children.length}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1 text-[9px] text-text-2">
            <span className="rounded-full bg-bg-1/80 px-1.5 py-0.5">
              {node.item_count} song{node.item_count === 1 ? '' : 's'}
            </span>
            {node.playlist_count > 0 ? (
              <span className="rounded-full bg-bg-1/80 px-1.5 py-0.5">
                {node.playlist_count} playlist{node.playlist_count === 1 ? '' : 's'}
              </span>
            ) : null}
          </div>
        </button>

        <div className="flex flex-none items-center gap-1 pl-1">
          <button
            type="button"
            className="rounded-full bg-bg-1/85 px-2 py-1 text-[10px] text-text-2 transition-colors hover:bg-bg-1 hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation()
              onCreateChild(node.group_id, node.id)
            }}
            aria-label={`Create subtag under ${node.name}`}
          >
            +
          </button>

          <button
            type="button"
            className="rounded-full bg-bg-1/85 px-2 py-1 text-[10px] text-text-2 transition-colors hover:bg-bg-1 hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation()
              onAction(node.id)
            }}
          >
            {mergeEnabled ? 'Merge' : 'Move'}
          </button>
        </div>
      </div>

      {(showCreateChild || (expanded && node.children.length > 0)) ? (
        <div className="flex flex-col gap-1.5">
          {showCreateChild ? (
            <div style={{ marginLeft: `${(depth + 1) * 14}px` }}>
              <InlineEditorForm
                inputRef={createInputRef}
                name={createName}
                placeholder={`New subtag in ${node.name}`}
                busy={busy}
                submitLabel="Add"
                onChange={onCreateNameChange}
                onSubmit={onCreateSubmit}
                onCancel={onCreateCancel}
              />
            </div>
          ) : null}

          {node.children.map((child) => (
            <TagTreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedTagId={selectedTagId}
              expandedIds={expandedIds}
              dropTarget={dropTarget}
              draggedTagId={draggedTagId}
              busy={busy}
              mergeEnabled={mergeEnabled}
              activeCreateParentId={activeCreateParentId}
              createName={createName}
              createInputRef={createInputRef}
              onToggle={onToggle}
              onSelect={onSelect}
              onAction={onAction}
              onCreateChild={onCreateChild}
              onCreateNameChange={onCreateNameChange}
              onCreateSubmit={onCreateSubmit}
              onCreateCancel={onCreateCancel}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDragOver={onDragOver}
              onDrop={onDrop}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export default function MusicTagOrganizerModal({
  groups,
  tags,
  onClose,
  onChanged,
}: {
  groups: MusicTagGroup[]
  tags: MusicTagNode[]
  onClose: () => void
  onChanged: (data: MusicTagsResponse) => void
}) {
  const [groupList, setGroupList] = useState(groups)
  const [tree, setTree] = useState(tags)
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set(collectExpandableIds(tags)))
  const [selectedTagId, setSelectedTagId] = useState<number | null>(tags[0]?.id ?? null)
  const [draggedTagId, setDraggedTagId] = useState<number | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget>(null)
  const [createTarget, setCreateTarget] = useState<CreateTarget>(null)
  const [createName, setCreateName] = useState('')
  const [groupEditor, setGroupEditor] = useState<GroupEditor>(null)
  const [visibleGroupIds, setVisibleGroupIds] = useState<[number | null, number | null]>(() =>
    normalizeVisibleGroupIds(groups, [groups[0]?.id ?? null, groups[1]?.id ?? null]),
  )
  const [openGroupMenuSlot, setOpenGroupMenuSlot] = useState<number | null>(null)
  const [pickerSourceId, setPickerSourceId] = useState<number | null>(null)
  const [pickerQuery, setPickerQuery] = useState('')
  const [mergeMode, setMergeMode] = useState<Record<number, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [hasChanges, setHasChanges] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const createInputRef = useRef<HTMLInputElement | null>(null)
  const groupInputRef = useRef<HTMLInputElement | null>(null)
  const pickerInputRef = useRef<HTMLInputElement | null>(null)
  const groupMenuRefs = useRef<Array<HTMLDivElement | null>>([])

  useEffect(() => {
    setGroupList(groups)
    setTree(tags)
    setExpandedIds((current) => new Set([...current, ...collectExpandableIds(tags)]))
    setVisibleGroupIds((current) => normalizeVisibleGroupIds(groups, current))
    if (tags.length === 0) {
      setSelectedTagId(null)
      return
    }
    if (selectedTagId == null || !findTagNode(tags, selectedTagId)) {
      setSelectedTagId(tags[0].id)
    }
  }, [groups, selectedTagId, tags])

  useEffect(() => {
    setMergeMode((current) => {
      const next: Record<number, boolean> = {}
      let changed = false
      for (const group of groups) {
        next[group.id] = current[group.id] ?? false
        if (next[group.id] !== current[group.id]) changed = true
      }
      if (Object.keys(current).length !== Object.keys(next).length) changed = true
      return changed ? next : current
    })
  }, [groups])

  useEffect(() => {
    if (!createTarget) return
    const groupExists = groupList.some((group) => group.id === createTarget.groupId)
    const parentExists = createTarget.parentId == null || Boolean(findTagNode(tree, createTarget.parentId))
    if (!groupExists || !parentExists) {
      setCreateTarget(null)
      setCreateName('')
    }
  }, [createTarget, groupList, tree])

  useEffect(() => {
    if (groupEditor?.mode !== 'rename' || groupEditor.groupId == null) return
    if (!groupList.some((group) => group.id === groupEditor.groupId)) {
      setGroupEditor(null)
    }
  }, [groupEditor, groupList])

  useEffect(() => {
    setVisibleGroupIds((current) => normalizeVisibleGroupIds(groupList, current))
  }, [groupList])

  useEffect(() => {
    if (createTarget == null) return
    globalThis.setTimeout(() => createInputRef.current?.focus(), 0)
  }, [createTarget])

  useEffect(() => {
    if (groupEditor == null) return
    globalThis.setTimeout(() => groupInputRef.current?.focus(), 0)
  }, [groupEditor])

  useEffect(() => {
    if (pickerSourceId == null) return
    globalThis.setTimeout(() => pickerInputRef.current?.focus(), 0)
  }, [pickerSourceId])

  useEffect(() => {
    if (openGroupMenuSlot == null) return
    const slot = openGroupMenuSlot

    function handlePointerDown(event: MouseEvent) {
      const menuRef = groupMenuRefs.current[slot]
      if (!menuRef || !(event.target instanceof Node) || menuRef.contains(event.target)) return
      setOpenGroupMenuSlot(null)
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [openGroupMenuSlot])

  const draggedTag = useMemo(
    () => (draggedTagId == null ? null : findTagNode(tree, draggedTagId)),
    [draggedTagId, tree],
  )
  const pickerSourceTag = useMemo(
    () => (pickerSourceId == null ? null : findTagNode(tree, pickerSourceId)),
    [pickerSourceId, tree],
  )
  const pickerIsMerge = pickerSourceTag ? Boolean(mergeMode[pickerSourceTag.group_id]) : false
  const rootsByGroupId = useMemo(() => {
    const next = new Map<number, MusicTagNode[]>()
    for (const group of groupList) next.set(group.id, [])
    for (const tag of tree) next.get(tag.group_id)?.push(tag)
    return next
  }, [groupList, tree])
  const visibleColumns = useMemo(
    () => visibleGroupIds.map((groupId, slotIndex) => ({
      slotIndex,
      group: groupId == null ? null : groupList.find((item) => item.id === groupId) ?? null,
      roots: groupId == null ? [] : rootsByGroupId.get(groupId) ?? [],
    })),
    [groupList, rootsByGroupId, visibleGroupIds],
  )
  const pickerTargets = useMemo(
    () => buildPickerTargets(tree, groupList, pickerSourceTag, !pickerIsMerge),
    [groupList, pickerIsMerge, pickerSourceTag, tree],
  )
  const filteredPickerTargets = useMemo(() => {
    const query = pickerQuery.trim().toLowerCase()
    if (!query) return pickerTargets
    return pickerTargets.filter((target) => target.searchValue.includes(query))
  }, [pickerQuery, pickerTargets])

  async function refreshData(expandTagId?: number) {
    const next = await api.musicTags()
    setGroupList(next.groups)
    setTree(next.tags)
    onChanged(next)
    if (expandTagId != null) {
      setExpandedIds((current) => {
        const nextExpanded = new Set(current)
        nextExpanded.add(expandTagId)
        return nextExpanded
      })
    }
  }

  function toggleExpanded(tagId: number) {
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(tagId)) next.delete(tagId)
      else next.add(tagId)
      return next
    })
  }

  function clearDragState() {
    setDraggedTagId(null)
    setDropTarget(null)
  }

  function cancelCreate() {
    setCreateTarget(null)
    setCreateName('')
  }

  function cancelGroupEditor() {
    setGroupEditor(null)
  }

  function closePicker() {
    setPickerSourceId(null)
    setPickerQuery('')
  }

  function openPicker(tagId: number) {
    cancelCreate()
    cancelGroupEditor()
    setOpenGroupMenuSlot(null)
    setPickerSourceId(tagId)
    setSelectedTagId(tagId)
    setPickerQuery('')
    setError(null)
  }

  function openCreateTarget(groupId: number, parentId: number | null, droppedTagId: number | null = null) {
    closePicker()
    cancelGroupEditor()
    setOpenGroupMenuSlot(null)
    setCreateTarget({ groupId, parentId, droppedTagId })
    setCreateName('')
    setError(null)
    if (parentId != null) {
      setExpandedIds((current) => {
        const next = new Set(current)
        next.add(parentId)
        return next
      })
      setSelectedTagId(parentId)
    }
  }

  function openCreateGroup(slotIndex: number, droppedTagId: number | null = null) {
    closePicker()
    cancelCreate()
    setOpenGroupMenuSlot(null)
    setGroupEditor({
      mode: 'create',
      groupId: null,
      name: '',
      droppedTagId,
      slotIndex,
    })
    setError(null)
  }

  function openRenameGroup(group: MusicTagGroup, slotIndex: number) {
    closePicker()
    cancelCreate()
    setOpenGroupMenuSlot(null)
    setGroupEditor({
      mode: 'rename',
      groupId: group.id,
      name: group.name,
      droppedTagId: null,
      slotIndex,
    })
    setError(null)
  }

  function selectGroupForSlot(slotIndex: number, groupId: number) {
    setVisibleGroupIds((current) => {
      const next: [number | null, number | null] = [...current] as [number | null, number | null]
      const otherIndex = slotIndex === 0 ? 1 : 0
      const currentSlotId = next[slotIndex]
      if (next[otherIndex] === groupId) next[otherIndex] = currentSlotId
      next[slotIndex] = groupId
      return normalizeVisibleGroupIds(groupList, next)
    })
    setOpenGroupMenuSlot(null)
    setError(null)
  }

  async function handleDropOnTag(targetTagId: number, mode: DropMode) {
    if (draggedTagId == null || draggedTagId === targetTagId || !draggedTag) {
      clearDragState()
      return
    }

    const targetContext = findTagContext(tree, targetTagId)
    if (!targetContext) {
      clearDragState()
      return
    }

    if (descendantIds(draggedTag).includes(targetTagId)) {
      setError('Drop target cannot be inside the dragged tag.')
      clearDragState()
      return
    }

    setBusy(true)
    setError(null)
    try {
      if (mergeMode[draggedTag.group_id]) {
        await api.mergeMusicTag(draggedTag.id, { target_id: targetTagId, preserve_source: false })
        setSelectedTagId(targetTagId)
        await refreshData(targetTagId)
      } else {
        let parentId: number | null
        let position: number
        let groupId: number | undefined

        if (mode === 'inside') {
          parentId = targetTagId
          position = targetContext.node.children.length
        } else {
          parentId = targetContext.parentId
          const siblingIds = targetContext.siblingIds.filter((id) => id !== draggedTagId)
          const targetIndex = siblingIds.indexOf(targetTagId)
          position = mode === 'before' ? targetIndex : targetIndex + 1
          if (parentId == null) groupId = targetContext.node.group_id
        }

        await api.moveMusicTag(draggedTagId, {
          parent_id: parentId,
          position,
          group_id: groupId,
        })
        setSelectedTagId(draggedTagId)
        await refreshData(mode === 'inside' ? targetTagId : parentId ?? undefined)
      }
      setHasChanges(true)
    } catch (moveError) {
      setError(moveError instanceof Error ? moveError.message : 'Failed to update tag')
    } finally {
      setBusy(false)
      clearDragState()
    }
  }

  async function handleDropOnGroup(groupId: number) {
    if (draggedTagId == null || !draggedTag) {
      clearDragState()
      return
    }

    if (mergeMode[draggedTag.group_id]) {
      setError('Merge mode requires dropping onto another tag.')
      clearDragState()
      return
    }

    setBusy(true)
    setError(null)
    try {
      await api.moveMusicTag(draggedTagId, {
        parent_id: null,
        position: rootInsertPosition(tree, groupId, draggedTagId),
        group_id: groupId,
      })
      setSelectedTagId(draggedTagId)
      setHasChanges(true)
      await refreshData()
    } catch (moveError) {
      setError(moveError instanceof Error ? moveError.message : 'Failed to update tag')
    } finally {
      setBusy(false)
      clearDragState()
    }
  }

  function handleDropOnCreateRoot(groupId: number) {
    if (draggedTagId == null) {
      clearDragState()
      return
    }
    openCreateTarget(groupId, null, draggedTagId)
    clearDragState()
  }

  async function handlePickerTargetSelect(target: PickerTarget) {
    if (!pickerSourceTag) return

    setBusy(true)
    setError(null)
    try {
      if (pickerIsMerge) {
        if (target.tagId == null) {
          setError('Merge mode requires choosing another tag, not a meta-tag root.')
          return
        }
        await api.mergeMusicTag(pickerSourceTag.id, { target_id: target.tagId, preserve_source: false })
        setSelectedTagId(target.tagId)
        await refreshData(target.tagId)
      } else if (target.isRoot) {
        await api.moveMusicTag(pickerSourceTag.id, {
          parent_id: null,
          position: rootInsertPosition(tree, target.groupId, pickerSourceTag.id),
          group_id: target.groupId,
        })
        setSelectedTagId(pickerSourceTag.id)
        await refreshData()
      } else {
        const targetNode = findTagNode(tree, target.tagId as number)
        if (!targetNode) {
          setError('Target tag not found.')
          return
        }
        await api.moveMusicTag(pickerSourceTag.id, {
          parent_id: targetNode.id,
          position: targetNode.children.length,
        })
        setSelectedTagId(pickerSourceTag.id)
        await refreshData(targetNode.id)
      }
      setHasChanges(true)
      closePicker()
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Failed to update tag')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateTag() {
    if (!createTarget) return

    const trimmed = createName.trim()
    if (!trimmed) {
      setError('Enter a name for the new tag.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      const nextCreateTarget = createTarget
      const created = await api.createMusicTag({
        name: trimmed,
        parent_id: nextCreateTarget.parentId,
        group_id: nextCreateTarget.groupId,
      })
      if (nextCreateTarget.droppedTagId != null) {
        await api.moveMusicTag(nextCreateTarget.droppedTagId, {
          parent_id: created.id,
          position: 0,
        })
      }
      cancelCreate()
      setSelectedTagId(created.id)
      setHasChanges(true)
      await refreshData(nextCreateTarget.parentId ?? created.id)
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Failed to create tag')
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveGroupEditor() {
    if (!groupEditor) return

    const trimmed = groupEditor.name.trim()
    if (!trimmed) {
      setError('Enter a name for the meta-tag.')
      return
    }

    setBusy(true)
    setError(null)
    try {
      const nextGroupEditor = groupEditor
      let createdGroupId: number | null = null
      if (nextGroupEditor.mode === 'create') {
        const created = await api.createMusicTagGroup({ name: trimmed })
        createdGroupId = created.id
        if (nextGroupEditor.droppedTagId != null) {
          await api.moveMusicTag(nextGroupEditor.droppedTagId, {
            parent_id: null,
            position: rootInsertPosition(tree, created.id),
            group_id: created.id,
          })
          setSelectedTagId(nextGroupEditor.droppedTagId)
        }
      } else if (nextGroupEditor.groupId != null) {
        await api.updateMusicTagGroup(nextGroupEditor.groupId, { name: trimmed })
      }

      cancelGroupEditor()
      if (createdGroupId != null && nextGroupEditor.slotIndex != null) {
        setVisibleGroupIds((current) => {
          const next: [number | null, number | null] = [...current] as [number | null, number | null]
          next[nextGroupEditor.slotIndex as 0 | 1] = createdGroupId
          return next
        })
      }
      setHasChanges(true)
      await refreshData()
    } catch (groupError) {
      setError(groupError instanceof Error ? groupError.message : 'Failed to update meta-tag')
    } finally {
      setBusy(false)
    }
  }

  function renderCreateRow(group: MusicTagGroup) {
    const isActive = createTarget?.groupId === group.id && createTarget.parentId == null
    const createDropActive = dropTarget?.type === 'create-root' && dropTarget.groupId === group.id

    if (!isActive) {
      return (
        <button
          type="button"
          className={[
            'mt-2 flex h-9 w-full items-center justify-center gap-1 rounded-[12px] border border-dashed bg-bg-1/55 px-3 text-[11px] text-text-2 transition-colors',
            createDropActive ? 'border-accent/55 text-text' : 'border-border/70 hover:border-accent/35 hover:text-text',
          ].join(' ')}
          disabled={busy}
          onClick={() => openCreateTarget(group.id, null)}
          onDragOver={(event) => {
            if (draggedTagId == null) return
            event.preventDefault()
            event.stopPropagation()
            setDropTarget({ type: 'create-root', groupId: group.id })
          }}
          onDrop={(event) => {
            event.preventDefault()
            event.stopPropagation()
            handleDropOnCreateRoot(group.id)
          }}
          aria-label={`Create tag in ${group.name}`}
          title="Click to create a tag, or drop a tag here to wrap it in a new tag."
        >
          <span className="text-[14px] leading-none">+</span>
          <span>New root tag</span>
        </button>
      )
    }

    return (
      <div className="mt-2">
        <InlineEditorForm
          inputRef={createInputRef}
          name={createName}
          placeholder={`New tag in ${group.name}`}
          busy={busy}
          helperText={createTarget?.droppedTagId != null ? 'The dropped tag will be moved inside this new tag.' : undefined}
          submitLabel="Add tag"
          onChange={setCreateName}
          onSubmit={() => void handleCreateTag()}
          onCancel={cancelCreate}
        />
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 z-[320] flex items-center justify-center bg-black/70 px-4 py-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="relative flex h-[min(88vh,860px)] w-[min(1500px,97vw)] flex-col overflow-hidden rounded-[28px] border border-border bg-bg-2 shadow-[0_24px_80px_rgba(0,0,0,0.45)]">
        <div className="flex items-start justify-between gap-4 border-b border-border/80 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.2em] text-text-2">Tags</p>
            <h3 className="mt-1 text-[17px] font-semibold text-text">Organize music tags</h3>
            <p className="mt-1 max-w-4xl text-[12px] leading-5 text-text-2">
              Two meta-tag columns stay visible at once. Use the column title to switch which meta-tag is shown, create a new one from that same dropdown, drag between columns, and toggle merge only on the column you are working in.
            </p>
          </div>
          <button
            type="button"
            className="rounded-full border border-border px-3 py-1.5 text-[12px] text-text-2 hover:border-accent/35 hover:text-text"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden px-5 py-4">
          <div className="grid h-full min-h-0 grid-cols-2 gap-4">
            {visibleColumns.map(({ slotIndex, group, roots }) => {
              const totalNodes = countNodes(roots)
              const mergeEnabled = group ? Boolean(mergeMode[group.id]) : false
              const groupDropActive = group ? dropTarget?.type === 'group' && dropTarget.groupId === group.id : false
              const isRenaming = group != null && groupEditor?.mode === 'rename' && groupEditor.groupId === group.id
              const isCreating = groupEditor?.mode === 'create' && groupEditor.slotIndex === slotIndex

              return (
                <section
                  key={`slot-${slotIndex}-${group?.id ?? 'empty'}`}
                  className={[
                    'flex min-h-0 flex-col rounded-[22px] border bg-bg-3/35',
                    groupDropActive ? 'border-accent/45 ring-1 ring-accent/25' : 'border-border/80',
                  ].join(' ')}
                >
                  <div className="border-b border-border/70 px-4 py-3">
                    {(isRenaming || isCreating) ? (
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.18em] text-text-2">
                          {isRenaming ? 'Rename meta-tag' : 'New meta-tag'}
                        </p>
                        <div className="mt-2">
                          <InlineEditorForm
                            inputRef={groupInputRef}
                            name={groupEditor?.name ?? ''}
                            placeholder="Meta-tag name"
                            busy={busy}
                            helperText={groupEditor?.droppedTagId != null ? 'The dropped tag will be moved into this new meta-tag as a root tag.' : undefined}
                            submitLabel={isRenaming ? 'Save' : 'Create'}
                            onChange={(value) => setGroupEditor((current) => current ? { ...current, name: value } : current)}
                            onSubmit={() => void handleSaveGroupEditor()}
                            onCancel={cancelGroupEditor}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div ref={(element) => { groupMenuRefs.current[slotIndex] = element }} className="relative min-w-0">
                          <p className="text-[10px] uppercase tracking-[0.18em] text-text-2">Meta-tag</p>
                          <button
                            type="button"
                            className="mt-1 flex max-w-full items-center gap-2 rounded-full bg-bg-1/75 px-3 py-1.5 text-left transition-colors hover:bg-bg-1"
                            disabled={busy}
                            onClick={() => setOpenGroupMenuSlot((current) => current === slotIndex ? null : slotIndex)}
                          >
                            <span className="truncate text-[14px] font-semibold text-text">
                              {group?.name ?? 'Choose meta-tag'}
                            </span>
                            <span className="text-[10px] text-text-2">
                              {openGroupMenuSlot === slotIndex ? '▴' : '▾'}
                            </span>
                          </button>

                          {openGroupMenuSlot === slotIndex ? (
                            <div className="absolute left-0 top-full z-20 mt-2 w-[280px] rounded-[16px] border border-border bg-bg-2 p-2 shadow-[0_18px_40px_rgba(0,0,0,0.35)]">
                              <div className="max-h-[260px] overflow-y-auto">
                                {groupList.map((option) => {
                                  const selected = group?.id === option.id
                                  const shownElsewhere = visibleGroupIds.some((groupId, index) => index !== slotIndex && groupId === option.id)
                                  return (
                                    <button
                                      key={option.id}
                                      type="button"
                                      className={[
                                        'flex w-full items-center justify-between gap-3 rounded-[12px] px-3 py-2 text-left transition-colors',
                                        selected ? 'bg-accent/10 text-text' : 'text-text-2 hover:bg-bg-1/70 hover:text-text',
                                      ].join(' ')}
                                      disabled={busy}
                                      onClick={() => selectGroupForSlot(slotIndex, option.id)}
                                    >
                                      <span className="min-w-0">
                                        <span className="block truncate text-[12px] font-medium text-text">{option.name}</span>
                                        <span className="block text-[10px] text-text-2">{option.tag_count} tag{option.tag_count === 1 ? '' : 's'}</span>
                                      </span>
                                      {shownElsewhere ? (
                                        <span className="rounded-full bg-bg-1/75 px-1.5 py-0.5 text-[9px] text-text-2">
                                          shown
                                        </span>
                                      ) : null}
                                    </button>
                                  )
                                })}
                              </div>

                              <button
                                type="button"
                                className="mt-2 flex w-full items-center gap-2 rounded-[12px] bg-bg-1/80 px-3 py-2 text-[12px] text-text-2 transition-colors hover:bg-bg-1 hover:text-text"
                                disabled={busy}
                                onClick={() => openCreateGroup(slotIndex)}
                              >
                                <span className="text-[14px] leading-none">+</span>
                                <span>New meta-tag</span>
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {group ? (
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <span className="rounded-full bg-bg-1/75 px-2 py-1 text-[10px] text-text-2">
                              {totalNodes} tag{totalNodes === 1 ? '' : 's'}
                            </span>
                            <button
                              type="button"
                              className="rounded-full bg-bg-1/75 px-2 py-1 text-[10px] text-text-2 transition-colors hover:bg-bg-1 hover:text-text"
                              disabled={busy}
                              onClick={() => openRenameGroup(group, slotIndex)}
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              className={[
                                'rounded-full px-2 py-1 text-[10px] transition-colors',
                                mergeEnabled ? 'bg-accent text-white' : 'bg-bg-1/75 text-text-2 hover:bg-bg-1 hover:text-text',
                              ].join(' ')}
                              disabled={busy}
                              onClick={() => setMergeMode((current) => ({ ...current, [group.id]: !current[group.id] }))}
                            >
                              {mergeEnabled ? 'Merge' : 'Move'}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {group ? (
                    <div
                      className="flex min-h-0 flex-1 flex-col px-4 py-3"
                      onDragOver={(event) => {
                        if (draggedTagId == null || !draggedTag || mergeMode[draggedTag.group_id]) return
                        event.preventDefault()
                        setDropTarget({ type: 'group', groupId: group.id })
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        void handleDropOnGroup(group.id)
                      }}
                    >
                      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                        <div className="flex flex-col gap-1.5">
                          {roots.length > 0 ? (
                            roots.map((tag) => (
                              <TagTreeItem
                                key={tag.id}
                                node={tag}
                                depth={0}
                                selectedTagId={selectedTagId}
                                expandedIds={expandedIds}
                                dropTarget={dropTarget}
                                draggedTagId={draggedTagId}
                                busy={busy}
                                mergeEnabled={mergeEnabled}
                                activeCreateParentId={createTarget?.parentId ?? null}
                                createName={createName}
                                createInputRef={createInputRef}
                                onToggle={toggleExpanded}
                                onSelect={(tagId) => {
                                  setSelectedTagId(tagId)
                                  setError(null)
                                }}
                                onAction={openPicker}
                                onCreateChild={(groupId, parentId) => openCreateTarget(groupId, parentId)}
                                onCreateNameChange={setCreateName}
                                onCreateSubmit={() => void handleCreateTag()}
                                onCreateCancel={cancelCreate}
                                onDragStart={(tagId) => {
                                  setDraggedTagId(tagId)
                                  setError(null)
                                }}
                                onDragEnd={clearDragState}
                                onDragOver={(tagId, mode, event) => {
                                  if (draggedTagId == null || draggedTagId === tagId || !draggedTag) return
                                  event.preventDefault()
                                  setDropTarget({
                                    type: 'tag',
                                    tagId,
                                    mode: mergeMode[draggedTag.group_id] ? 'inside' : mode,
                                  })
                                }}
                                onDrop={(tagId, mode) => {
                                  void handleDropOnTag(tagId, mode)
                                }}
                              />
                            ))
                          ) : (
                            <div className="rounded-[14px] bg-bg-1/55 px-4 py-5 text-[12px] text-text-2">
                              No tags in this meta-tag yet.
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mt-2">{renderCreateRow(group)}</div>
                    </div>
                  ) : (
                    <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-3">
                      <div className="w-full rounded-[16px] bg-bg-1/55 px-4 py-5 text-center">
                        <p className="text-[12px] font-medium text-text">Choose a meta-tag</p>
                        <p className="mt-1 text-[11px] leading-5 text-text-2">
                          Click the name above to switch this column, or use `+ New meta-tag` from that dropdown.
                        </p>
                      </div>
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/80 px-5 py-4">
          <p className="text-[12px] text-text-2">
            {hasChanges ? 'Changes are already applied. Save changes closes the organizer.' : 'No changes yet.'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="secondary px-3 py-2 text-[12px]"
              onClick={onClose}
            >
              Close
            </button>
            <button
              type="button"
              className="btn-primary px-3 py-2 text-[12px] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!hasChanges}
              onClick={onClose}
            >
              Save changes
            </button>
          </div>
        </div>

        {pickerSourceTag ? (
          <div className="absolute inset-0 flex items-center justify-center bg-black/45 p-6">
            <div className="w-[min(520px,92vw)] rounded-[24px] border border-border bg-bg-2 shadow-[0_18px_56px_rgba(0,0,0,0.4)]">
              <div className="flex items-start justify-between gap-4 border-b border-border/80 px-4 py-4">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-[0.18em] text-text-2">
                    {pickerIsMerge ? 'Merge tag' : 'Move tag'}
                  </p>
                  <p className="mt-1 truncate text-[15px] font-semibold text-text">{pickerSourceTag.name}</p>
                  <p className="mt-1 text-[11px] text-text-2">{pickerSourceTag.group_name}</p>
                </div>
                <button
                  type="button"
                  className="rounded-full border border-border px-3 py-1.5 text-[12px] text-text-2 hover:border-accent/35 hover:text-text"
                  onClick={closePicker}
                >
                  Close
                </button>
              </div>
              <div className="px-4 py-4">
                <input
                  ref={pickerInputRef}
                  className="w-full text-[13px]"
                  value={pickerQuery}
                  onChange={(event) => setPickerQuery(event.target.value)}
                  placeholder={pickerIsMerge ? 'Search tags to merge into…' : 'Search tags or meta-tag roots…'}
                  disabled={busy}
                />
                <div className="mt-3 max-h-[48vh] overflow-y-auto rounded-[18px] border border-border/80 bg-bg-3/35 p-2">
                  {filteredPickerTargets.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                      {filteredPickerTargets.slice(0, 80).map((target) => (
                        <button
                          key={target.key}
                          type="button"
                          className="rounded-[14px] border border-transparent bg-bg-2/55 px-3 py-2 text-left text-[12px] text-text-2 transition-colors hover:border-accent/25 hover:text-text"
                          disabled={busy}
                          onClick={() => void handlePickerTargetSelect(target)}
                        >
                          <p className="truncate font-medium text-text">{target.label}</p>
                          <p className="mt-0.5 text-[10px] text-text-2">
                            {pickerIsMerge ? 'Merge into this tag' : target.isRoot ? 'Move to this meta-tag root' : 'Move under this tag'}
                          </p>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="px-2 py-3 text-[12px] text-text-2">No matching targets.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="pointer-events-none absolute bottom-20 right-5 max-w-sm rounded-[18px] border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-[12px] text-rose-200 shadow-[0_16px_36px_rgba(0,0,0,0.32)]">
            {error}
          </div>
        ) : null}
      </div>
    </div>
  )
}
