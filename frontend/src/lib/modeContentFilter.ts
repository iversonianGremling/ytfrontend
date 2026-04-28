import type { CategoryTreeNode, TagInfo } from '../types'

const MUSIC_WORD_RE = /\bmusic\b/i

function textHasMusicLabel(value: string | null | undefined): boolean {
  if (!value) return false
  return MUSIC_WORD_RE.test(value.trim())
}

export function isMusicLabeledName(value: string | null | undefined): boolean {
  return textHasMusicLabel(value)
}

export function isMusicLabeledCategoryNode(node: Pick<CategoryTreeNode, 'name' | 'path'>): boolean {
  return textHasMusicLabel(node.name) || textHasMusicLabel(node.path)
}

export function filterVideoModeCategoryTree(nodes: CategoryTreeNode[]): CategoryTreeNode[] {
  const filtered: CategoryTreeNode[] = []
  for (const node of nodes) {
    if (isMusicLabeledCategoryNode(node)) continue
    const nextChildren = filterVideoModeCategoryTree(node.children ?? [])
    filtered.push({ ...node, children: nextChildren })
  }
  return filtered
}

export function filterVideoModePlaylists<T>(
  rows: T[],
  readLabel: (row: T) => string | null | undefined = (row: T) => {
    const typed = row as unknown as { title?: string; name?: string }
    return typed.title ?? typed.name
  },
): T[] {
  return rows.filter((row) => !textHasMusicLabel(readLabel(row)))
}

export function filterVideoModeTags(tags: TagInfo[]): TagInfo[] {
  return tags.filter((tag) => !textHasMusicLabel(tag.name))
}
