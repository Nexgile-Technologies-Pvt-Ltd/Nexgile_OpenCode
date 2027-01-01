/**
 * How sure it is what a machine proposes, and what is decided by itself (GRF-3): in the company map several proposals may be accepted with one press when nothing speaks against
 * any of them. Whoever accepts one by itself has read it. Whoever accepts fifty has read a line of each.
 */
import type { MapEntry } from './entry.ts'
import type { OpenPoint, Risk } from './open.ts'
import { aloneBecause, riskOf, type Alone } from './review.ts'

/** From here on a guess counts as sure. */
export const SURE = 0.9

/**
 * Why an entry is decided by itself. `action`, `money`: what it does. `risk`: a mistake in it can do much harm. `against`: something speaks against it, a check failed, or it was right once
 * and somebody said that it is not any more. `asks`: only a person knows something that it needs. `unsure`: a machine guessed, and is not sure enough, or nothing says how sure it is.
 */
export const KEEPS = ['action', 'money', 'risk', 'against', 'asks', 'unsure'] as const
export type Keeps = (typeof KEEPS)[number]
/** What one look at the entry answers, when it stands first and the others belong to it. */
export const ANSWERED_BY_A_LOOK: ReadonlySet<Keeps> = new Set(['asks', 'unsure'])

/** A warning that says how something was looked at, and nothing against it. */
const ONLY_TO_KNOW: ReadonlySet<string> = new Set(['only_a_part'])
/** What speaks against an entry, or has to be looked at before somebody approves it. */
export const againstIn = (open: readonly OpenPoint[] | undefined): OpenPoint[] => (open ?? []).filter(({ kind, code }) => kind === 'warning' && !ONLY_TO_KNOW.has(code))

type Proposed = Pick<MapEntry, 'kind' | 'content' | 'open' | 'ofMoney' | 'state' | 'checks'>

const guessesIn = (open: readonly OpenPoint[] | undefined): OpenPoint[] => (open ?? []).filter(({ kind }) => kind === 'guess')
/** What the source of an entry says about how many values agreed. Drafts of before have only this. */
function shareIn(source: unknown): number | null {
  const shares = (Array.isArray(source) ? source : [source]).flatMap((one: { found_by?: { share?: unknown } } | null | undefined) => (typeof one?.found_by?.share === 'number' ? [one.found_by.share] : []))
  return shares.length === 0 ? null : Math.min(...shares) / 100
}
/** From 0 to 1, as sure as the guess in it that is the least sure. Null: nothing was guessed, or nobody can say how sure it is. */
export function sureOf({ content, open }: Pick<MapEntry, 'content' | 'open'>): number | null {
  const guesses = guessesIn(open)
  if (guesses.length === 0) return null
  const said = guesses.flatMap(({ evidence }) => evidence?.sure ?? [])
  return said.length > 0 ? Math.min(...said) : shareIn(content.source)
}

/** What is known of an entry without all that it says. */
export interface Weighed extends Pick<MapEntry, 'open' | 'state'> {
  risk: Risk
  alone: Alone | null
  hasFailed: boolean
  source: unknown
}
export function keepsOf({ risk, alone, state, open, hasFailed, source }: Weighed): Keeps | null {
  if (alone === 'action' || alone === 'money') return alone
  if (risk === 'high') return 'risk'
  if (hasFailed || state === 'outdated' || againstIn(open).length > 0) return 'against'
  if (open?.some(({ kind }) => kind === 'question')) return 'asks'
  const guesses = guessesIn(open)
  const older = guesses.length === 1 ? shareIn(source) : null
  return guesses.some(({ evidence }) => ((evidence ? evidence.sure : older) ?? 0) < SURE) ? 'unsure' : null
}
/** Why this one is decided by itself. Null: it may be accepted together with others. */
export const keepsAlone = (entry: Proposed): Keeps | null => keepsOf({
  risk: riskOf(entry), alone: aloneBecause(entry), state: entry.state, open: entry.open, source: entry.content.source, hasFailed: entry.checks?.results.some(({ outcome }) => outcome === 'failed') ?? false,
})
