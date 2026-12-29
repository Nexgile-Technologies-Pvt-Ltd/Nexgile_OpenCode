/**
 * OLD-7: the number of a content, and what is different from the one published before. Pure.
 *
 * The number is the SHA-256 of the content with its members in the order of their names, without the time it was made at: the same
 * content has the same number whoever publishes it and whenever, and it stands in each of its files.
 */
import type { OldSystemRuleChange } from '@nexgile/platform-client'
import type { Content } from './form.ts'

const sha256 = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** JSON with the members of each object in the order of their names, and no spaces. */
export function ordered(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => ordered(v)).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const members = Object.entries(value).filter(([, v]) => v !== undefined)
  return `{${members.toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${ordered(v)}`).join(',')}}`
}

export const checkOf = (content: Content): string => sha256(ordered(content))

/**
 * What a rule was when it was published: its words, and everything else that is said of it, each as a few signs of a number: `[id, words,
 * state, state wherever its code stands]`. The last one is missing in those from before 29 December 2026.
 */
export type StoredSnapshot = ReadonlyArray<readonly [id: string, words: string, state: string, anywhere?: string]>

/** `anywhere`: the same as `state`, but for the files that the lines of code stand in. */
export interface PublishedState {
  textKey: string
  state: string
  anywhere: string
}

const SIGNS = 16
export const snapshotOf = (states: ReadonlyMap<string, PublishedState>): StoredSnapshot =>
  [...states].map(([id, s]) => [id, s.textKey.slice(0, SIGNS), s.state.slice(0, SIGNS), s.anywhere.slice(0, SIGNS)] as const)

export interface RuleChange {
  id: string
  change: OldSystemRuleChange
}

/** The rules that are different, in the order of the new publication and then those that are gone. */
export function changesSince(before: StoredSnapshot, now: StoredSnapshot): RuleChange[] {
  const was = new Map(before.map(([id, words, state, anywhere]) => [id, { words, state, anywhere }]))
  const is = new Set(now.map(([id]) => id))
  return [
    ...now.flatMap(([id, words, state, anywhere]): RuleChange[] => {
      const old = was.get(id)
      if (!old) return [{ id, change: 'new' }]
      if (old.words !== words) return [{ id, change: 'words' }]
      // code that only moved into another file is the same code
      return old.state === state || (anywhere !== undefined && old.anywhere === anywhere) ? [] : [{ id, change: 'state' }]
    }),
    ...before.flatMap(([id]): RuleChange[] => (is.has(id) ? [] : [{ id, change: 'gone' }])),
  ]
}

export const countChanges = (changes: readonly RuleChange[]): Record<OldSystemRuleChange, number> => {
  const count = (change: OldSystemRuleChange) => changes.filter((c) => c.change === change).length
  return { new: count('new'), words: count('words'), state: count('state'), gone: count('gone') }
}
