/**
 * What a machine could not know when it drafted an entry: what it guessed and why, what only a person can answer, and what a reviewer has
 * to look at.
 *
 * A point stands beside the content and is no part of what somebody approves. When a person writes the field that it is about, it is
 * answered. When the owner approves the entry, all of them are, because the owner saw the entry with its points.
 */
import { canonicalText } from './canonical.ts'
import type { EntryContent } from './entry.ts'

export const RISKS = ['high', 'middle', 'low'] as const
export type Risk = (typeof RISKS)[number]

/** What a program counted for a guess, for a person who decides: numbers, and keys that somebody made up. Nothing that a row holds. */
export interface Evidence {
  /** How sure it is, from 0 to 1. */
  sure?: number
  /** Of so many keys, so many have a partner. */
  keys?: { found: number; of: number }
  /** Keys in the same shape as the real ones, and none of them is there: here, on the other side, and what both become. At most three. */
  examples?: { here: string; there: string; common: string }[]
}

export interface OpenPoint {
  /**
   * `guess`: the draft holds a value, or proposes one, that nothing proves. `question`: only a person knows the answer, and the draft
   * leaves the field out or holds the most careful value. `warning`: something in the source that a reviewer has to look at.
   */
  kind: 'guess' | 'question' | 'warning'
  /** The same word for the same sort of point: `who_approves`. A page can have texts of its own for it. */
  code: string
  /** The field of the entry, with points for a field of a field: `approval`, `check.expect`. None: the entry as a whole. */
  field?: string
  risk: Risk
  /** One or more whole sentences, in plain words, for the person who is responsible. */
  text: string
  /** For a guess: the value. When another one stands in the field, this one is only proposed. */
  value?: unknown
  /** For a guess: what made the machine think so. */
  reason?: string
  /** For a guess: what was counted. */
  evidence?: Evidence
}

/** The value of a field that is named with points, or `undefined`. */
export function fieldOf(content: EntryContent, field: string): unknown {
  let value: unknown = content
  for (const name of field.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, name)) return undefined
    value = (value as Record<string, unknown>)[name]
  }
  return value
}

const textOf = (content: EntryContent, field: string): string => { const value = fieldOf(content, field); return value === undefined ? '' : canonicalText(value) }

/** The points that are still open after a person changed the content: those whose field is as it was. */
export function stillOpen(points: readonly OpenPoint[], before: EntryContent, after: EntryContent): OpenPoint[] {
  return points.filter(({ field }) => field === undefined || textOf(before, field) === textOf(after, field))
}

/** High risks first. Points of the same risk stay in the order in which they came. */
export const byRisk = (left: { risk: Risk }, right: { risk: Risk }): number => RISKS.indexOf(left.risk) - RISKS.indexOf(right.risk)
