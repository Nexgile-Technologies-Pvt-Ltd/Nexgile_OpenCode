/**
 * Two people have the same words open: a workstream's instructions, a rule, a hook, a scheduled task. What one saves
 * comes to the other's page while they type. Their words stay, they are told, and nothing of either is lost: the save
 * says what they began from (`begun`), and whoever stores it refuses when something else is there by then. The rules
 * stand here and the React part in `hooks/useMeanwhile.ts`. In all of it null is "it was deleted".
 */
import { merge3 } from '@nexgile/shared/artifacts/merge3'
import { sameSaved } from '@nexgile/shared/utils/same-saved'

/** The workspace's refusal: nothing was saved, and the newer version is on its way to the page. */
export const isChangedMeanwhile = (error: unknown): boolean =>
  !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'CHANGED_MEANWHILE'

export type Same<T> = (a: T, b: T) => boolean

export interface MeanwhileState<T> {
  /** What the person began to change from, as their save says it. */
  begun: T | null
  /** Somebody else saved this while the person was typing: nothing is saved until they chose. */
  theirs: { value: T | null } | null
  /** What the person's own save sent: it comes back to the page as news, too. */
  sent: { value: T } | null
}

export const beginFrom = <T>(now: T | null): MeanwhileState<T> => ({ begun: now, theirs: null, sent: null })

/** What is saved is `now` another one. `draft`: what the page shows instead, when nothing was typed yet. */
export function savedElsewhere<T>(state: MeanwhileState<T>, now: T | null, draft: T, same: Same<T>): { state: MeanwhileState<T>; draft?: T } {
  const begin = { state: { ...state, begun: now, theirs: null } }
  if (now === null || state.begun === null ? now === state.begun : same(now, state.begun)) return begin
  if (now !== null) {
    // Their own save came back, or both wrote the same
    if (same(now, draft) || (state.sent && same(now, state.sent.value))) return begin
    if (state.begun !== null && same(draft, state.begun)) return { ...begin, draft: now }
  }
  return { state: { ...state, theirs: { value: now } } }
}

/** The person's own save went through: from now on they change what they sent. What came in before this answer can already be somebody's change of it. */
export function ownSaved<T>(state: MeanwhileState<T>, sent: T, draft: T, same: Same<T>): { state: MeanwhileState<T>; draft?: T } {
  const begun = { ...state, begun: sent, sent: { value: sent } }
  return state.theirs ? savedElsewhere(begun, state.theirs.value, draft, same) : { state: begun }
}

// ── Both in one ─────────────────────────────────────────────────────────────────────

/** Two changes of a text that do not touch the same lines, in one text; null: they do. */
export function bothTexts(begun: string, mine: string, theirs: string): string | null {
  // A last line without an end is changed by whoever adds a line below it
  const ended = (text: string) => (text === '' || text.endsWith('\n') ? text : `${text}\n`)
  const { text, conflicts } = merge3(ended(begun), ended(mine), ended(theirs))
  if (conflicts > 0) return null
  return mine.endsWith('\n') || theirs.endsWith('\n') ? text : text.replace(/\n$/, '')
}

/** Two changes of one value: whoever changed it, wins; null: both did, and not to the same. */
export function bothValues<V>(begun: V, mine: V, theirs: V): { value: V } | null {
  if (sameSaved(mine, theirs) || sameSaved(theirs, begun)) return { value: mine }
  return sameSaved(mine, begun) ? { value: theirs } : null
}

/** Field by field; those of `texts` line by line. */
export function bothFields<T extends object>(begun: T, mine: T, theirs: T, texts: readonly (keyof T)[] = []): T | null {
  const both = { ...theirs }
  for (const key of new Set([...Object.keys(begun), ...Object.keys(mine), ...Object.keys(theirs)]) as Set<keyof T & string>) {
    const value = bothValues(begun[key], mine[key], theirs[key])
    if (value) {
      both[key] = value.value
      continue
    }
    if (!texts.includes(key)) return null
    const text = bothTexts(String(begun[key] ?? ''), String(mine[key] ?? ''), String(theirs[key] ?? ''))
    if (text === null) return null
    both[key] = text as T[keyof T & string]
  }
  return both
}

/** A list of things with a name: each one counts for itself. The order is the newer one's, with the person's own new ones below. */
export function bothLists<V>(begun: readonly V[], mine: readonly V[], theirs: readonly V[], nameOf: (value: V) => string): V[] | null {
  const byName = (list: readonly V[]) => new Map(list.map(value => [nameOf(value), value]))
  const [was, own, other] = [byName(begun), byName(mine), byName(theirs)]
  // A name that stands twice: one of the two would go without a word
  if (was.size < begun.length || own.size < mine.length || other.size < theirs.length) return null
  const both: V[] = []
  for (const name of new Set([...other.keys(), ...own.keys(), ...was.keys()])) {
    const value = bothValues<V | undefined>(was.get(name), own.get(name), other.get(name))
    if (!value) return null
    if (value.value !== undefined) both.push(value.value)
  }
  return both
}
