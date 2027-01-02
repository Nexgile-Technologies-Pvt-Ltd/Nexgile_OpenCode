/** REG-2: what the page asks and offers about files whose texts say nearly the same, without React. */
import type { KnowledgeCopies, KnowledgeCopy, KnowledgeCopyGroup, KnowledgeFile } from '@nexgile/platform-client'
import { compareNames } from '../by-name'

/** While files wait to be compared, the groups are read again this often. */
export const COPIES_POLL_MS = 5_000

type Group = Pick<KnowledgeCopyGroup, 'files'>

/** The other files of the group as it is shown. */
export const othersOf = ({ files }: Group, file: Pick<KnowledgeCopy, 'id'>): string[] => files.filter((f) => f.id !== file.id).map((f) => f.id)

/**
 * The files that would be replaced if a person said that `chosen` counts; none when it does already, or when they may not
 * say so. A project's file replaces files of its project only: elsewhere nobody would find the one that counts.
 */
export function replacedIf({ files }: Group, chosen: KnowledgeCopy): string[] {
  if (chosen.replacedBy && !chosen.canReplace) return []
  return files
    .filter((f) => f.id !== chosen.id && f.canReplace && f.replacedBy?.id !== chosen.id && (chosen.projectId === null || chosen.projectId === f.projectId))
    .map((f) => f.id)
}

/** The file of the group that a person said counts instead of others of it. */
export function chosenOf({ files }: Group): KnowledgeCopy | null {
  const [first] = files
  return first && files.some((f) => f.replacedBy?.id === first.id) ? first : null
}

/** Whether the person may take that back: it changes each file that is replaced by it. */
export function mayUndo(group: Group): boolean {
  const chosen = chosenOf(group)
  return chosen !== null && group.files.every((f) => f.replacedBy?.id !== chosen.id || f.canReplace)
}

/** Whether "each of them counts" is offered: nobody chose one yet, and the person may change a file of the group. */
export const mayKeepAll = (group: Group): boolean => group.files.every((f) => !f.replacedBy) && group.files.some((f) => f.canReplace)

/** Whether "both count" is offered for this file: it counts beside the one that was chosen. */
export function mayKeepBoth(group: Group, file: KnowledgeCopy): boolean {
  const chosen = chosenOf(group)
  return chosen !== null && chosen.id !== file.id && !file.replacedBy && group.files.some((f) => f.canReplace)
}

/** Two files as they are compared: what the newer one took away and what it added. Files of one upload are as old as each other: their names say it ("2024", "2025"). */
export function olderFirst(one: KnowledgeCopy, other: KnowledgeCopy): [KnowledgeCopy, KnowledgeCopy] {
  const later = Date.parse(one.changedAt) - Date.parse(other.changedAt) || compareNames(one.name, other.name)
  return later > 0 ? [other, one] : [one, other]
}

/** The rows that change with a file that is replaced by another one now: the one that counts instead is not replaced itself any more. */
export const alsoChanged = <F extends Pick<KnowledgeFile, 'id'>>(files: readonly F[], now: Pick<KnowledgeFile, 'replacedBy'>): F[] => files.filter((f) => f.id === now.replacedBy?.id)

export interface CopyQuestion {
  group: KnowledgeCopyGroup
  file: KnowledgeCopy
  chosen: KnowledgeCopy
}

/** The files that were found to be like a chosen one later, by id: the page asks whether they replace it. */
export function questionsOf(copies: Pick<KnowledgeCopies, 'groups'> | null): Map<string, CopyQuestion> {
  const out = new Map<string, CopyQuestion>()
  for (const group of copies?.groups ?? []) {
    const chosen = chosenOf(group)
    if (!chosen) continue
    for (const file of group.files) if (file.joined && file.canReplace && replacedIf(group, file).length > 0) out.set(file.id, { group, file, chosen })
  }
  return out
}
