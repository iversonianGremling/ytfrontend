import type { MusicTagGroup, MusicTagNode } from '../types'

export type FlatMusicTagOption = {
  id: number
  name: string
  depth: number
  groupId: number
  groupName: string
  path: string
  searchValue: string
}

export function flattenMusicTagOptions(
  tags: MusicTagNode[],
  groupMap: Map<number, MusicTagGroup>,
  depth = 0,
  trail: string[] = [],
  acc: FlatMusicTagOption[] = [],
): FlatMusicTagOption[] {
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
    flattenMusicTagOptions(tag.children, groupMap, depth + 1, nextTrail, acc)
  }
  return acc
}
