/** The words of findings (EVA-7, docs/agents/improve.md): what kind of mistake it is, how bad and why, how far somebody is with it, and each line of its history as a sentence. */
import type { TFunction } from 'i18next'
import type { StudioAgentFinding, StudioFindingEvent, StudioFindingKind, StudioFindingState, StudioMissingKind, StudioSeverityReason, StudioWatch, StudioWatchProblem, StudioWrongSign } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, dateTimeFormat, formatDateTime, formatDay, formatList, formatNumber, zoneName } from '../../format'
import { nameOr, percentWords } from '../release/words'
import { severityWord } from '../judges/Severity'

export const KINDS: Readonly<Record<StudioFindingKind, string>> = {
  goal: 'studio.findings.kind.goal', tool: 'studio.findings.kind.tool', value: 'studio.findings.kind.value', sources: 'studio.findings.kind.sources', outdated: 'studio.findings.kind.outdated',
  tone: 'studio.findings.kind.tone', slow: 'studio.findings.kind.slow', dear: 'studio.findings.kind.dear', other: 'studio.findings.kind.other',
}
export const STATES: Readonly<Record<StudioFindingState, string>> = {
  new: 'studio.findings.state.new', back: 'studio.findings.state.back', seen: 'studio.findings.state.seen', working: 'studio.findings.state.working', repaired: 'studio.findings.state.repaired', dismissed: 'studio.findings.state.dismissed',
}
const BECAUSE: Readonly<Record<StudioSeverityReason, string>> = {
  kind: 'studio.findings.because.kind', money: 'studio.findings.because.money', growing: 'studio.findings.because.growing', share: 'studio.findings.because.share', few: 'studio.findings.because.few', judge: 'studio.findings.because.judge',
}
/** "money, and more each day" */
export const becauseWords = (t: TFunction, because: readonly StudioSeverityReason[]): string => formatList(because.map((one) => t(BECAUSE[one])))

export const MISSES: Readonly<Record<StudioMissingKind, string>> = {
  document: 'studio.findings.misses.document', rule: 'studio.findings.misses.rule', system: 'studio.findings.misses.system', tool: 'studio.findings.misses.tool',
}
export const SIGNS: Readonly<Record<StudioWrongSign, string>> = {
  low_score: 'studio.findings.sign.lowScore', mark: 'studio.findings.sign.mark', repair: 'studio.findings.sign.repair', said_no: 'studio.findings.sign.saidNo', test: 'studio.findings.sign.test',
  error: 'studio.findings.sign.error', asked_again: 'studio.findings.sign.askedAgain', handed_over: 'studio.findings.sign.handedOver',
}

/** "8 Jan", with its year when that is another one than now, and with its time when it is asked for. */
export function dayWords(at: string, now: number, withTime = false): string {
  const day = new Date(at)
  const isThisYear = day.getFullYear() === new Date(now).getFullYear()
  return dateTimeFormat(activeLanguage(), { day: 'numeric', month: 'short', ...(!isThisYear && { year: 'numeric' }), ...(withTime && { hour: 'numeric', minute: '2-digit' }) }).format(day)
}

/** The day of the calendar where the person is, "2026-12-31". */
export function localDay(now: number): string {
  const day = new Date(now)
  return [String(day.getFullYear()).padStart(4, '0'), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-')
}

export const agentName = ({ agent, agentTitle }: Pick<StudioAgentFinding, 'agent' | 'agentTitle'>): string | null => (agentTitle ?? agent) && written((agentTitle ?? agent)!)

/** "31 of 412 runs (7.5%)". When nobody knows how many runs there were, only how often it was there. */
export function shareWords(t: TFunction, { cases, runs }: Pick<StudioAgentFinding, 'cases' | 'runs'>): string {
  const number = formatNumber(cases)
  return runs === 0 ? t('studio.improve.cases', { count: cases, number }) : t('studio.findings.share', { count: runs, cases: number, number: formatNumber(runs), percent: percentWords((cases / runs) * 100) })
}

/** "Something else" says nothing beside the sentence of a finding, so it is only a choice of the filter. */
export const isNamedKind = (kind: StudioFindingKind): boolean => kind !== 'other'

/** `Refunds · kind “wrong value” · first on 8 Jan, last on 12 Jan, 08:40 · 31 of 412 runs (7.5%)` */
export function factWords(t: TFunction, finding: StudioAgentFinding, now: number): string {
  return [
    agentName(finding) ?? t('studio.findings.noAgent'), ...(isNamedKind(finding.kind) ? [t('studio.findings.ofKind', { kind: t(KINDS[finding.kind]) })] : []),
    t('studio.findings.firstAndLast', { first: dayWords(finding.firstAt, now), last: dayWords(finding.lastAt, now, true) }), shareWords(t, finding),
  ].join(' · ')
}

const SAID: Readonly<Record<StudioFindingState, string | null>> = {
  new: null, back: null, seen: 'studio.findings.event.seen', working: 'studio.findings.event.working', repaired: 'studio.findings.event.repaired', dismissed: 'studio.findings.event.dismissed',
}
/** "Adam Admin gave it to Mia Member, until 14 Jan 2027". */
function givenWords(t: TFunction, { to, until, by }: StudioFindingEvent, name: string): string {
  const day = until ? formatDay(until) : ''
  // somebody whose account is gone has no name any more
  if (to === undefined) return t('studio.findings.event.givenAway', { name })
  if (to === null) return t(until ? 'studio.findings.event.dayOnly' : 'studio.findings.event.nobody', { name, day })
  if (by?.id === to.id) return t(until ? 'studio.findings.event.takenOnUntil' : 'studio.findings.event.takenOn', { name, day })
  return t(until ? 'studio.findings.event.givenUntil' : 'studio.findings.event.given', { name, person: nameOr(t, to), day })
}
/** One line of the history. What a person wrote stands under it, not in it. */
export function eventWords(t: TFunction, event: StudioFindingEvent): string {
  const cases = { count: event.cases ?? 0, number: formatNumber(event.cases ?? 0) }
  const name = nameOr(t, event.by)
  switch (event.what) {
    case 'opened': return t('studio.findings.event.opened', { ...cases, time: dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(new Date(event.at)) })
    case 'severity': return t('studio.findings.event.severity', { severity: severityWord(t, event.severity!), because: becauseWords(t, event.because ?? []) })
    case 'back': {
      if (event.back === 'release' && event.release !== undefined) return t('studio.findings.event.backRelease', { ...cases, release: event.release })
      if (event.back === 'taken_back' && event.release !== undefined) return t('studio.findings.event.backTakenBack', { ...cases, release: event.release })
      return t(event.back === 'grew' ? 'studio.findings.event.backGrew' : 'studio.findings.event.backTime', cases)
    }
    case 'joined': return t('studio.findings.event.joined', { name: written(event.name ?? '') })
    case 'state': {
      if (event.state === 'repaired' && event.version !== undefined) return t('studio.findings.event.repairedIn', { name, version: formatNumber(event.version) })
      return t(SAID[event.state ?? 'seen'] ?? 'studio.findings.event.seen', { name })
    }
    case 'proposal': return t('studio.findings.event.proposal')
    case 'nothing_helped': return t('studio.findings.event.nothingHelped')
    case 'needs': return t('studio.findings.event.needs')
    case 'taken': return t(event.branch === undefined ? 'studio.findings.event.taken' : 'studio.findings.event.takenInto', { name, version: formatNumber(event.version ?? 0), branch: event.branch })
    case 'arrived': return t('studio.findings.event.arrived', { version: formatNumber(event.version ?? 0), branch: event.branch })
    case 'refused': return t('studio.findings.event.refused', { name })
    case 'given': return givenWords(t, event, name)
    case 'note': return t('studio.findings.event.note', { name })
  }
}

// ── the look at an agent ─────────────────────────────────────────────────────

/** How often, as one choice: `day 20` is every day, or after 20 low marks. */
export interface Rhythm {
  every: StudioWatch['every']
  afterLow: number | null
}
export const rhythmKey = ({ every, afterLow }: Rhythm): string => `${every ?? '-'} ${afterLow ?? '-'}`
const EVERY: Readonly<Record<NonNullable<Rhythm['every']>, readonly [alone: string, orAfter: string]>> = {
  hour: ['studio.findings.watch.hour', 'studio.findings.watch.hourOrLow'], day: ['studio.findings.watch.day', 'studio.findings.watch.dayOrLow'], week: ['studio.findings.watch.week', 'studio.findings.watch.weekOrLow'],
}
export function rhythmWords(t: TFunction, { every, afterLow }: Rhythm): string {
  if (afterLow === null) return every === null ? '' : t(EVERY[every][0])
  const low = { count: afterLow, number: formatNumber(afterLow) }
  return t(every === null ? 'studio.findings.watch.low' : EVERY[every][1], low)
}
const LOW = 20
/** Every choice, with what is set now among them. */
export function rhythms({ afterLow }: Rhythm): Rhythm[] {
  const low = [...new Set([LOW, afterLow ?? LOW])].sort((a, b) => a - b)
  return [...(['hour', 'day', 'week'] as const).flatMap((every) => [{ every, afterLow: null }, ...low.map((one) => ({ every, afterLow: one }))]), ...low.map((one) => ({ every: null, afterLow: one }))]
}
/** A look is under way, or due: it begins within a minute. */
export const isSoon = ({ isOn, isLooking, nextAt }: Pick<StudioWatch, 'isOn' | 'isLooking' | 'nextAt'>, now: number): boolean => isLooking || (isOn && nextAt !== null && Date.parse(nextAt) <= now)
/** When the next look begins. One whose time is over begins now, unless something keeps it from it: that has a sentence of its own, which says when it goes on. */
export function nextLookWords(t: TFunction, watch: Pick<StudioWatch, 'isOn' | 'isLooking' | 'nextAt' | 'problem' | 'timeZone'>, now: number): string | null {
  if (!watch.isOn || watch.isLooking || watch.nextAt === null) return null
  if (!isSoon(watch, now)) return t('studio.findings.watch.next', { time: formatDateTime(watch.nextAt), zone: zoneName(watch.timeZone) })
  return watch.problem === null ? t('studio.findings.watch.nextSoon') : null
}
const AMOUNTS = [5, 10, 20, 50, 100, 200, 500, 1_000]
export const amounts = (set: string): string[] => [...new Set([...AMOUNTS, Number(set)])].sort((a, b) => a - b).map(String)

export const PROPOSES = ['critical', 'high', 'medium', 'low'] as const
export const PROPOSE_FROM: Readonly<Record<(typeof PROPOSES)[number], string>> = {
  critical: 'studio.findings.watch.from.critical', high: 'studio.findings.watch.from.high', medium: 'studio.findings.watch.from.medium', low: 'studio.findings.watch.from.low',
}
/** For a line of a table. Only the first three are a look that began and came to nothing; with the others none begins. */
export const watchProblemInShort = (problem: StudioWatchProblem): string =>
  (problem === 'failed' || problem === 'no_model' || problem === 'not_taken' ? 'studio.findings.all.hasProblem' : problem === 'money' ? 'studio.findings.all.noMoney' : 'studio.findings.all.isHeld')
export const WATCH_PROBLEMS: Readonly<Record<StudioWatchProblem, string>> = {
  money: 'studio.findings.watch.problem.money', not_allowed: 'studio.findings.watch.problem.notAllowed', no_package: 'studio.findings.watch.problem.noPackage', not_connected: 'studio.findings.watch.problem.notConnected',
  silent: 'studio.findings.watch.problem.silent', too_old: 'studio.findings.watch.problem.tooOld', too_many: 'studio.findings.watch.problem.tooMany', not_taken: 'studio.findings.watch.problem.notTaken',
  no_model: 'studio.findings.watch.problem.noModel', failed: 'studio.findings.watch.problem.failed',
}
