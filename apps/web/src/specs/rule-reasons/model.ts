/** SOU-5: what the page **Why the rules are as they are** says and asks, apart from React. */
import type { TFunction } from 'i18next'
import { RULE_REASON_REVIEW_LIMITS, type RuleReasonCheckState, type RuleReasonPair, type RuleReasonPause, type RuleReasonRow, type RuleReasons, type RuleReasonsDecided, type RuleReasonsOfRule, type RuleWish } from '@nexgile/platform-client'
import { formatList, formatMonth, formatNumber } from '../../format'
import { codeOf, detailsOf, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { usd } from '../recovery/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

const L = RULE_REASON_REVIEW_LIMITS

export type Check = NonNullable<RuleReasons['check']>
export interface Words {
  key: string
  values?: Record<string, unknown>
}
export interface ReasonProblem extends SpecsProblem {
  /** What the page shows is not what is there any more: it reads it again. */
  stale?: true
}

/** The page asks again while it is compared, and does not wait for the project's events alone: they tell of the beginning and the end. */
export const AT_WORK_MS = 4_000
const AT_WORK: ReadonlySet<RuleReasonCheckState> = new Set(['reading', 'running'])
export const isAtWork = (check: Pick<Check, 'state'> | null): boolean => check !== null && AT_WORK.has(check.state)

// ---- what is shown ----

/** What a press on one of the four numbers lists: rules by how far their reason is known, or the tickets that fit no rule. */
export const SHOWS = ['', 'fits', 'maybe', 'none', 'waiting', 'wishes'] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_KEYS: Readonly<Record<Exclude<Show, ''>, string>> = {
  fits: 'specs.ruleReasons.show.fits',
  maybe: 'specs.ruleReasons.show.maybe',
  none: 'specs.ruleReasons.show.none',
  waiting: 'specs.ruleReasons.show.waiting',
  wishes: 'specs.ruleReasons.show.wishes',
}
/** The four numbers in the order of the page; `tone` is only beside the words, never in their place. */
export const NUMBERS = [
  { show: 'fits', tone: 'good', key: 'specs.ruleReasons.number.fits' },
  { show: 'maybe', tone: 'maybe', key: 'specs.ruleReasons.number.maybe' },
  { show: 'none', tone: 'quiet', key: 'specs.ruleReasons.number.none' },
  { show: 'wishes', tone: 'maybe', key: 'specs.ruleReasons.number.wishes' },
] as const
export function countOf(show: Exclude<Show, ''>, { rules, wishes }: Pick<RuleReasons, 'rules' | 'wishes'>): number {
  if (show === 'fits') return rules.kept + rules.reason
  return show === 'wishes' ? wishes.fitNone : rules[show]
}

/** The rule whose reasons are shown beside the list, or over it where there is no room. */
export const REASON_SHEET = 'rule-reason'

/** 80 and more is a reason that fits. The number says it too: the colour is only quicker to see. */
export const FITS = 80
export const toneOf = (fit: number): 'good' | 'maybe' => (fit >= FITS ? 'good' : 'maybe')

/** "ORD-014", or the beginning of a rule that has no id. */
const BEGINNING = 60
export function shortRule({ ref, text }: Pick<RuleReasonRow, 'ref' | 'text'>): string {
  if (ref) return ref
  const letters = Array.from(text)
  return letters.length > BEGINNING ? `${letters.slice(0, BEGINNING).join('').trimEnd()}…` : text
}
/** "SHP-77 Money back took nine days by hand": a wish without a title has its name alone, and one whose name is its title says it once. */
export const wishLine = ({ name, title }: Pick<RuleWish, 'name' | 'title'>): string => (title === '' || title === name ? name : `${name} ${title}`)

export const OUTCOME_KEYS: Readonly<Record<RuleWish['outcome'], string | null>> = { done: null, open: 'specs.ruleReasons.outcome.open', dropped: 'specs.ruleReasons.outcome.dropped' }
export const KIND_KEYS: Readonly<Record<RuleWish['kind'], string>> = {
  ticket: 'specs.ruleReasons.file.kind.ticket',
  request: 'specs.ruleReasons.file.kind.request',
  change: 'specs.ruleReasons.file.kind.change',
}

/** Since when a rule has its reason: the month in which it was done, or else asked for. */
export function sinceWords(wish: Pick<RuleWish, 'on' | 'done'> | null | undefined, locale: string): string {
  const day = wish?.done ?? wish?.on
  return day ? formatMonth(day.slice(0, 7), { locale }) : ''
}

/** "212 tickets and 96 change requests", or the merged work where nothing else was written down. */
export function comparedThings({ tickets, requests, changes }: RuleReasons['wishes'], t: TFunction, locale: string): string {
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const parts = [tickets > 0 && t('specs.ruleReasons.things.tickets', n(tickets)), requests > 0 && t('specs.ruleReasons.things.requests', n(requests)), changes > 0 && t('specs.ruleReasons.things.changes', n(changes))]
  return formatList(parts.filter((p) => p !== false), { locale })
}

// ---- why it fits ----

/** The three facts of a pair; the last of each says that nothing is known of it, which is no fault of the ticket. */
export function sameWords({ words }: Pick<RuleReasonPair, 'words'>, t: TFunction): string {
  return words.length === 0 ? t('specs.ruleReasons.why.noWords') : words.map((w) => t('specs.ruleReasons.why.quoted', { word: w })).join(', ')
}
const FILES_SHOWN = 3
export function sameLines({ files, lines, wish }: Pick<RuleReasonPair, 'files' | 'lines' | 'wish'>, t: TFunction, locale: string): string {
  if (files.length === 0) return t(lines ? 'specs.ruleReasons.why.linesOnly' : 'specs.ruleReasons.why.noLines')
  const more = files.length - FILES_SHOWN
  const names = formatList([...files.slice(0, FILES_SHOWN), ...(more > 0 ? [t('specs.ruleReasons.why.moreFiles', { count: more })] : [])], { locale })
  if (wish.kind === 'change') return t(lines ? 'specs.ruleReasons.why.linesItself' : 'specs.ruleReasons.why.filesItself', { files: names })
  return t(lines ? 'specs.ruleReasons.why.lines' : 'specs.ruleReasons.why.files', { files: names })
}
export function sameTime({ days }: Pick<RuleReasonPair, 'days'>, t: TFunction, locale: string): string {
  if (days === null) return t('specs.ruleReasons.why.noTime')
  if (days === 0) return t('specs.ruleReasons.why.timeSame')
  const count = Math.abs(days)
  return t(days > 0 ? 'specs.ruleReasons.why.timeBefore' : 'specs.ruleReasons.why.timeAfter', { count, number: formatNumber(count, { locale }) })
}

/** The reasons of a rule as its card shows them: what fits or was kept, what a person refused, and what was asked for and not done. */
export function partsOf({ pairs }: Pick<RuleReasonsOfRule, 'pairs'>): { fitting: RuleReasonPair[]; refused: RuleReasonPair[]; dropped: RuleReasonPair[] } {
  return {
    fitting: pairs.filter((p) => p.decision === 'kept' || (p.decision === null && p.wish.outcome !== 'dropped')),
    refused: pairs.filter((p) => p.decision === 'refused'),
    dropped: pairs.filter((p) => p.decision === null && p.wish.outcome === 'dropped'),
  }
}

// ---- how far it is ----

export const PAUSE_KEYS: Readonly<Record<RuleReasonPause, string>> = {
  budget: 'specs.ruleReasons.pause.budget',
  daily_limit: 'specs.ruleReasons.pause.dailyLimit',
  failures: 'specs.ruleReasons.pause.failures',
  agent_unavailable: 'specs.ruleReasons.pause.agentUnavailable',
}
/** How far the comparison is, or why it stands still; null when everything is compared and there is nothing to say of it. */
export function stateWords({ check, rules }: Pick<RuleReasons, 'check' | 'rules'>, locale: string): Words | null {
  const n = (value: number) => formatNumber(value, { locale })
  const waiting = { count: rules.waiting, number: n(rules.waiting) }
  switch (check?.state) {
    case undefined:
      return null
    case 'reading':
      return check.lines === null
        ? { key: 'specs.ruleReasons.state.reading' }
        : { key: 'specs.ruleReasons.state.readingLines', values: { count: check.lines.all, done: n(check.lines.done), all: n(check.lines.all) } }
    case 'running':
      return { key: 'specs.ruleReasons.state.running', values: { done: n(rules.all - rules.waiting), all: n(rules.all) } }
    case 'paused':
      return { key: PAUSE_KEYS[check.pause ?? 'failures'], values: { budget: usd(check.budgetUsd) } }
    case 'stopped':
      return { key: rules.waiting > 0 ? 'specs.ruleReasons.state.stoppedWaiting' : 'specs.ruleReasons.state.stopped', values: waiting }
    case 'done':
      return rules.waiting > 0 ? { key: 'specs.ruleReasons.state.doneWaiting', values: waiting } : null
  }
}

/** What the comparison may cost, as the field offers it: what was allowed, and more than that when more is expected. */
export function budgetOffered({ check, estimate }: Pick<RuleReasons, 'check' | 'estimate'>): number {
  const least = Math.ceil((estimate?.highUsd ?? 0) * 10) / 10
  return Math.min(L.budgetMaxUsd, Math.max(check?.budgetUsd ?? L.budgetUsd, least))
}

// ---- what people say of it ----

export type Decision = 'keep' | 'refuse' | 'take_back'
export interface PairOf {
  ruleId: string
  wishId: string
  seen: RuleReasonPair['decision']
}
export const pairOf = (ruleId: string, pair: Pick<RuleReasonPair, 'wish' | 'decision'>): PairOf => ({ ruleId, wishId: pair.wish.id, seen: pair.decision })
/** The best reason of each of these rules, for what is done with many at once. */
export const bestPairs = (rows: readonly Pick<RuleReasonRow, 'ruleId' | 'best'>[]): PairOf[] => rows.flatMap((r) => (r.best ? [pairOf(r.ruleId, r.best)] : []))

/** Requests hold a hundred pairs each. */
export function inHundreds(pairs: readonly PairOf[]): PairOf[][] {
  return Array.from({ length: Math.ceil(pairs.length / L.decide) }, (_, n) => pairs.slice(n * L.decide, (n + 1) * L.decide))
}

const NO_SOURCE_KEYS: Readonly<Record<RuleReasonsDecided['withoutSource'][number]['reason'], string>> = {
  document_locked: 'specs.ruleReasons.said.locked',
  no_place: 'specs.ruleReasons.said.noPlace',
  no_words: 'specs.ruleReasons.said.noWords',
  full: 'specs.ruleReasons.said.full',
  off: 'specs.ruleReasons.said.sourcesOff',
}
/** What came of a decision: how many rules, and for how many the reason could not be written among their sources, and why. */
export function saidOf(decision: Decision, answers: readonly RuleReasonsDecided[], t: TFunction, locale: string): string {
  const rules = new Set(answers.flatMap((a) => a.rules.map((r) => r.ruleId))).size
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const head = t(decision === 'keep' ? 'specs.ruleReasons.said.kept' : decision === 'refuse' ? 'specs.ruleReasons.said.refused' : 'specs.ruleReasons.said.takenBack', n(rules))
  const missing = answers.flatMap((a) => a.withoutSource)
  const reasons = [...new Set(missing.map((m) => m.reason))]
  return [head, ...reasons.map((reason) => t(NO_SOURCE_KEYS[reason], n(missing.filter((m) => m.reason === reason).length)))].join(' ')
}

export function ruleReasonProblem(error: unknown): ReasonProblem {
  const reason = reasonOf(error)
  if (reason === 'decided_meanwhile') {
    const { by, decision } = detailsOf(error)
    const name = typeof by === 'string' && by !== '' ? by : null
    if (name === null) return { key: 'specs.ruleReasons.refused.decided', stale: true }
    const key = decision === 'kept' ? 'specs.ruleReasons.refused.decidedKept' : decision === 'refused' ? 'specs.ruleReasons.refused.decidedRefused' : 'specs.ruleReasons.refused.decided'
    return { key, values: { name }, stale: true }
  }
  if (reason === 'no_rules') return { key: 'specs.ruleReasons.refused.noRules' }
  if (reason === 'nothing_to_compare') return { key: 'specs.ruleReasons.refused.nothing' }
  const code = codeOf(error)
  if (code === 'agent_not_ready') return agentProblem(error)
  if (code === 'not_found') return { key: 'specs.ruleReasons.refused.gone', stale: true }
  return specsProblem(error)
}
