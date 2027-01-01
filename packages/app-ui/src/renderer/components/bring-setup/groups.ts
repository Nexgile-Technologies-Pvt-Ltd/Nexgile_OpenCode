/**
 * How the page **Bring your setup** (CLI-9) puts together what a look found: one line for all commands, one for all sources, and so on, with what a person has to
 * look at beside it. A home folder can have a thousand entries; the page shows about ten lines, and every entry when a line is opened.
 */
import { SETUP_KINDS, type SetupItem, type SetupNote, type SetupNoteKey, type SetupScope } from '@nexgile/shared/setup-import/types'

export interface SetupGroup {
  id: string
  kind: SetupItem['kind']
  scope: SetupScope
  items: SetupItem[]
  /** What a tick can take over; the rest of the line is there because a person should know of it (a rule that asks here anyway) */
  takeable: SetupItem[]
}
/** What is not taken over, by its reason */
export interface SetupLeft { reason: SetupNoteKey; items: SetupItem[] }

export const canTake = (item: SetupItem): boolean => item.state === 'new' || item.state === 'changed' || item.state === 'exists'
export const hasNote = (item: SetupItem, key: SetupNoteKey): boolean => item.notes.some(note => note.key === key)
const noteOf = (item: SetupItem, key: SetupNoteKey): SetupNote | undefined => item.notes.find(note => note.key === key)

export function groupItems(items: readonly SetupItem[]): { groups: SetupGroup[]; here: SetupItem[]; left: SetupLeft[] } {
  const groups = new Map<string, SetupGroup>()
  const left = new Map<SetupNoteKey, SetupItem[]>()
  const here: SetupItem[] = []
  for (const item of items) {
    if (item.state === 'cannot') {
      const reason = item.notes[0]?.key ?? 'unknownFile'
      left.set(reason, [...(left.get(reason) ?? []), item])
    } else if (!canTake(item) && !hasNote(item, 'becomesAsk')) here.push(item)
    else {
      const id = `${item.kind}:${item.scope}`
      const group = groups.get(id) ?? { id, kind: item.kind, scope: item.scope, items: [], takeable: [] }
      group.items.push(item)
      if (canTake(item)) group.takeable.push(item)
      groups.set(id, group)
    }
  }
  const place = (group: SetupGroup): number => SETUP_KINDS.indexOf(group.kind) * 2 + (group.scope === 'repository' ? 0 : 1)
  return { groups: [...groups.values()].sort((a, b) => place(a) - place(b)), here, left: [...left].map(([reason, list]) => ({ reason, items: list })).sort((a, b) => b.items.length - a.items.length) }
}

/** `/fix` for a command, `CLAUDE.md` for a file of instructions, and everything else by its name. For a person: `titleOf` in words.ts. */
export const shownName = (item: Pick<SetupItem, 'kind' | 'name' | 'from' | 'part'>): string =>
  item.kind === 'command' ? `/${item.name}` : item.kind === 'instructions' && !item.part ? item.from.split('/').at(-1) || item.name : item.name

/** What is ticked now: the page's own choice, and what a person changed of it */
export const isTicked = (item: SetupItem, changed: ReadonlyMap<string, boolean>): boolean => canTake(item) && (changed.get(item.id) ?? item.isTicked)

/** Keys that the sources of a list had there */
export const keysOf = (items: readonly SetupItem[]): number => items.reduce((sum, item) => sum + (canTake(item) ? item.secrets?.length ?? 0 : 0), 0)

/** The few things of a line that a person should see without opening it */
export type Highlight =
  | { kind: 'exists'; item: SetupItem; count: number }
  | { kind: 'more' | 'fewer' }
  | { kind: 'changed'; count: number }
  | { kind: 'keyTaken'; key: string; count: number }
  | { kind: 'nameTaken'; name: string; count: number }

export function highlightsOf({ items }: Pick<SetupGroup, 'items'>): Highlight[] {
  const out: Highlight[] = []
  const exists = items.filter(item => item.state === 'exists' && !hasNote(item, 'keyTaken'))
  if (exists.length) out.push({ kind: 'exists', item: exists[0]!, count: exists.length })
  if (items.some(item => item.rights === 'more' && canTake(item))) out.push({ kind: 'more' })
  if (items.some(item => item.rights === 'fewer')) out.push({ kind: 'fewer' })
  const changed = items.filter(item => item.state === 'changed').length
  if (changed) out.push({ kind: 'changed', count: changed })
  const keys = items.flatMap(item => noteOf(item, 'keyTaken') ?? [])
  if (keys.length) out.push({ kind: 'keyTaken', key: keys[0]!.params?.key ?? '', count: keys.length })
  const names = items.flatMap(item => noteOf(item, 'nameTaken') ?? [])
  if (names.length) out.push({ kind: 'nameTaken', name: names[0]!.params?.name ?? '', count: names.length })
  return out
}

/** Whether an entry has the words that somebody looks for: its name, its file, or what it would run */
export function matches(item: SetupItem, words: string): boolean {
  const text = `${shownName(item)} ${item.from} ${item.becomes ?? ''} ${item.text ?? ''}`.toLowerCase()
  return words.toLowerCase().split(/\s+/).every(word => text.includes(word))
}
