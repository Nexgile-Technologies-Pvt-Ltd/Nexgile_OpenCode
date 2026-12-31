/** How the pages of the desktop app keep the list of all work (CLI-8) that its main process has: whole once, then only what changed. */
import type { AnswerRefusal } from './cloud.ts'
import type { WorkAnswerResult, WorkItem, WorkSource } from './types.ts'

/** What every window knows, also one that does not show the list. */
export interface WorkNews {
  /** False: switched off everywhere, so that nothing names it. */
  isOffered: boolean
  /** How many wait for the person. */
  waiting: number
}

/** The answer of `allWork:list`. `n`: the changes up to this one are in it. */
export interface WorkList extends WorkNews {
  n: number
  /** The computer is signed in to no cloud, or has to sign in again. */
  isSignedOut: boolean
  sources: WorkSource[]
  items: WorkItem[]
}

/** The push `allWork:changed`. `list` is null while no page shows it. */
export interface WorkChange extends WorkNews {
  list: { n: number; isSignedOut: boolean; sources: WorkSource[]; items: WorkItem[]; gone: string[] } | null
}

/** The answer of `allWork:reply`. An error of the main process would reach a window as text only. */
export type WorkReply = { result: WorkAnswerResult } | { refused: AnswerRefusal }

export const NO_WORK: WorkList = { n: 0, isOffered: false, isSignedOut: false, waiting: 0, sources: [], items: [] }

/** What `after` has other than `before`; null when nothing. */
export function changeOf(before: ReadonlyMap<string, WorkItem>, after: ReadonlyMap<string, WorkItem>): { items: WorkItem[]; gone: string[] } | null {
  const items = [...after.values()].filter(item => {
    const known = before.get(item.key)
    return known !== item && JSON.stringify(known) !== JSON.stringify(item)
  })
  const gone = [...before.keys()].filter(key => !after.has(key))
  return items.length > 0 || gone.length > 0 ? { items, gone } : null
}

/** The list after a change; null when one before it was missed, so that the whole list has to be read again. */
export function withChange(list: WorkList, { list: change, ...news }: WorkChange): WorkList | null {
  if (!change) return { ...list, ...news }
  if (change.n <= list.n) return list
  if (change.n !== list.n + 1) return null
  const { n, isSignedOut, sources } = change
  if (change.items.length === 0 && change.gone.length === 0) return { ...list, ...news, n, isSignedOut, sources }
  const items = new Map(list.items.map(item => [item.key, item]))
  for (const item of change.items) items.set(item.key, item)
  for (const key of change.gone) items.delete(key)
  return { ...news, n, isSignedOut, sources, items: [...items.values()] }
}
