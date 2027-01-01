/**
 * What becomes of the groups of a look (EVA-7, docs/agents/improve.md): each one is a finding with a severity, a state and a history. A program alone
 * decides here, out of numbers, so the same report gives the same findings. No model has a say in how bad something is.
 */
import { rankOf, type Severity } from '../severity/index.ts'
import type { Cause, FindingKind, GroupsReport, MoreOfGroup, WrongGroup } from './orders.ts'

/**
 * - `new`: nobody has looked at it yet;
 * - `seen`: somebody who may change the agent has;
 * - `working`: a proposal waits for a person, or somebody says that they are at it;
 * - `repaired`: a version has the repair, or somebody says that it is repaired. It is watched;
 * - `dismissed`: somebody says that it does not matter, and why;
 * - `back`: it was repaired or did not matter, and that is not true any more.
 */
export const FINDING_STATES = ['new', 'seen', 'working', 'repaired', 'dismissed', 'back'] as const
export type FindingState = (typeof FINDING_STATES)[number]
/** Those that wait for somebody. */
export const OPEN_STATES = ['new', 'back', 'seen', 'working'] as const satisfies readonly FindingState[]
export const isOpen = (state: FindingState): boolean => (OPEN_STATES as readonly FindingState[]).includes(state)

/**
 * Why a finding is as bad as it is. `kind`: only for what it is, nothing more speaks for or against it. `money`: the agent moves amounts. `growing`:
 * more in the last days than in those before. `share`: it is in many of all runs. `few`: there are only one or two cases. `judge`: a judge says it.
 */
export const SEVERITY_REASONS = ['kind', 'money', 'growing', 'share', 'few', 'judge'] as const
export type SeverityReason = (typeof SEVERITY_REASONS)[number]

const DAY_MS = 24 * 60 * 60_000
/** From this share of the runs on, it counts as much. */
const MUCH = 0.1
/** Fewer cases than this say little. */
const FEW = 3
/** The last days that are held against as many before them, and how much more it has to be. */
const LAST_DAYS = 3
const MORE = 1.5

/** What only looks bad, and what also is: a wrong value does harm, a wrong tone does not. */
const WEIGHT: Record<FindingKind, 1 | 2> = { goal: 2, tool: 2, value: 2, sources: 2, outdated: 2, other: 2, tone: 1, slow: 1, dear: 1 }
const WITH_POINTS: readonly Severity[] = ['low', 'low', 'medium', 'high', 'high', 'critical']

export interface HowBad {
  kind: FindingKind
  cases: number
  /** Runs of the agent since the finding was there first. 0: nobody has told them. */
  runs: number
  isGrowing: boolean
  isMoney: boolean
  worst: Severity | null
}

/** How bad a finding is, and what speaks for it, the strongest first. */
export function findingSeverity({ kind, cases, runs, isGrowing, isMoney, worst }: HowBad): { severity: Severity; because: SeverityReason[] } {
  const because: SeverityReason[] = []
  // a slow or a rude answer is no worse where the agent pays
  if (isMoney && WEIGHT[kind] === 2) because.push('money')
  if (isGrowing) because.push('growing')
  if (runs > 0 && cases >= FEW && cases / runs >= MUCH) because.push('share')
  const isFew = cases < FEW
  const own = WITH_POINTS[Math.max(0, WEIGHT[kind] + because.length - (isFew ? 1 : 0))]!
  if (worst !== null && rankOf(worst) < rankOf(own)) return { severity: worst, because: ['judge', ...because] }
  if (isFew) because.push('few')
  return { severity: own, because: because.length === 0 ? ['kind'] : because }
}

export interface DayOfCases {
  day: string
  cases: number
}
/** Whether there is more of it in the last days up to `today` than in those before. */
export function isGrowing(days: readonly DayOfCases[], today: string): boolean {
  const back = (n: number) => new Date(Date.parse(today) - n * DAY_MS).toISOString().slice(0, 10)
  const between = (after: string, until: string) => days.reduce((sum, { day, cases }) => (day > after && day <= until ? sum + cases : sum), 0)
  const last = between(back(LAST_DAYS), today)
  return last >= FEW && last > MORE * between(back(2 * LAST_DAYS), back(LAST_DAYS))
}

// ── a report changes the findings ────────────────────────────────────────────

export interface Finding {
  /** The number that Studio gave it. */
  id: string
  /** The group of the Runtime. */
  group: string
  name: string
  kind: FindingKind
  cause: Cause
  /** Null: nobody knows in whose work it is. */
  agent: string | null
  state: FindingState
  severity: Severity
  because: SeverityReason[]
  first: string
  last: string
  /** All that were ever told, also those whose record the Runtime has deleted since. */
  days: DayOfCases[]
  versions: MoreOfGroup['versions']
  examples: MoreOfGroup['examples']
  worst: Severity | null
  isMoney: boolean
  /** While `state` is `dismissed`: how it was then. */
  dismissed: { cases: number; severity: Severity } | null
  /** While `state` is `repaired`. `version`: of the project, or null when somebody repaired it elsewhere, such as in a document. `seen`: the releases in which it was until then. */
  repaired: { at: string; version: number | null; seen: string[] } | null
}

/** One line of the history that a look writes. What people do has lines of its own. */
export type LookStep =
  | { what: 'opened'; cases: number }
  | { what: 'severity'; severity: Severity; because: SeverityReason[] }
  /**
   * `release`: it is in a release that has the repair. `time`: it is there after the moment of the repair. `taken_back`: every release with the repair was taken back, and the older one that works
   * again does it. `grew`: it did not matter, and is much more now.
   */
  | { what: 'back'; because: 'release' | 'time' | 'taken_back' | 'grew'; version: string | null; cases: number }
  | { what: 'joined'; name: string }

export interface Taken {
  finding: Finding
  isNew: boolean
  steps: LookStep[]
  /** Findings that turned out to be this one. Their days are in it now. */
  joined: string[]
}

export interface ReportWork {
  /** `2027-01-12`, in the time zone of the area. */
  today: string
  newId(): string
  /** Whether this release is made of a version of the project that has the repair. Null: nobody knows where it comes from. */
  hasVersion(release: string, version: number): boolean | null
  /** Since when no release has this version of the project any more, because every one that had it was taken back. Null: one has it, or none was ever made. */
  takenBack(version: number): string | null
  /** Runs of an agent from this day on. */
  runsSince(agent: string | null, day: string): number
}

export const casesOf = ({ days }: Pick<Finding, 'days'>): number => days.reduce((sum, { cases }) => sum + cases, 0)

/** How much more of something that does not matter makes it matter again. */
const TWICE = 2
const AT_LEAST_MORE = 5

/** What a report makes of the findings that are there. Only those that changed come back. */
export function takeReport(there: readonly Finding[], { groups, joined = [] }: Pick<GroupsReport, 'groups' | 'joined'>, work: ReportWork): Taken[] {
  const byGroup = new Map(there.map((one) => [one.group, one]))
  // a group can go into one that goes into another one
  const goesInto = (group: string): string => {
    let now = group
    for (const _ of joined) now = joined.find(({ from }) => from === now)?.into ?? now
    return now
  }
  return groups.flatMap((group) => {
    if (!group.more) return []
    const gone = there.filter((one) => one.group !== group.id && goesInto(one.group) === group.id)
    const was = byGroup.get(group.id) ?? null
    return [takeGroup(was, gone, group, group.more, work)]
  })
}

function takeGroup(was: Finding | null, gone: readonly Finding[], group: WrongGroup, more: MoreOfGroup, work: ReportWork): Taken {
  // the oldest of those that turned out to be one goes on, so that what people said to it stays
  const [first, ...others] = [...(was ? [was] : []), ...gone].sort((a, b) => (a.first < b.first ? -1 : 1))
  const goesOn = first ?? null
  const days = daysTogether(more.days, [...(goesOn ? [goesOn] : []), ...others].map((one) => one.days))
  const cases = casesOf({ days })
  // when only one of them is done with, there is still something to do
  const open = goesOn && !isOpen(goesOn.state) ? others.find(({ state }) => isOpen(state)) : undefined
  const next: Finding = {
    ...(goesOn ?? { id: work.newId(), state: 'new' as const, dismissed: null, repaired: null, first: more.first }),
    ...(open && { state: open.state, dismissed: null, repaired: null }),
    group: group.id, name: group.name, cause: group.cause, agent: goesOn?.agent ?? group.agent,
    // what a model said once is not taken back because another one says less
    kind: more.kind === 'other' ? (goesOn?.kind ?? 'other') : more.kind,
    first: goesOn && goesOn.first < more.first ? goesOn.first : more.first,
    last: goesOn && goesOn.last > more.last ? goesOn.last : more.last,
    days, versions: more.versions, examples: more.examples,
    worst: rankOf(more.worst) < rankOf(goesOn?.worst) ? more.worst : (goesOn?.worst ?? null),
    isMoney: more.isMoney, severity: 'low', because: [],
  }
  Object.assign(next, findingSeverity({ kind: next.kind, cases, runs: work.runsSince(next.agent, next.first.slice(0, 10)), isGrowing: isGrowing(days, work.today), isMoney: next.isMoney, worst: next.worst }))
  const steps: LookStep[] = others.map(({ name }) => ({ what: 'joined', name }))
  if (!goesOn) steps.push({ what: 'opened', cases })
  if (!goesOn || goesOn.severity !== next.severity) steps.push({ what: 'severity', severity: next.severity, because: next.because })
  const back = goesOn && !open && cameBack(goesOn, next, cases, work)
  if (back) {
    steps.push({ what: 'back', ...back, cases })
    Object.assign(next, { state: 'back', dismissed: null, repaired: null })
  }
  return { finding: next, isNew: goesOn === null, steps, joined: others.map(({ id }) => id) }
}

/**
 * For each day that the Runtime tells, the larger number: it deletes old records, so it can say less than it has said before. Of the other days, what
 * was told once stays, and what was in several findings is added.
 */
function daysTogether(told: readonly DayOfCases[], known: ReadonlyArray<readonly DayOfCases[]>): DayOfCases[] {
  const all = new Map<string, number>()
  for (const days of known) for (const { day, cases } of days) all.set(day, (all.get(day) ?? 0) + cases)
  for (const { day, cases } of told) all.set(day, Math.max(cases, ...known.map((days) => days.find((one) => one.day === day)?.cases ?? 0)))
  return [...all].map(([day, cases]) => ({ day, cases })).sort((a, b) => (a.day < b.day ? -1 : 1))
}

function cameBack({ state, repaired, dismissed }: Finding, now: Finding, cases: number, { hasVersion, takenBack }: ReportWork): { because: 'release' | 'time' | 'taken_back' | 'grew'; version: string | null } | null {
  if (state === 'repaired' && repaired) {
    const { version, at, seen } = repaired
    // what an older release does until the new one is there is no surprise
    const wrong = now.versions.find((one) => Date.parse(one.last) > Date.parse(at) && (version === null || (hasVersion(one.version, version) ?? !seen.includes(one.version))))
    if (wrong) return { because: version === null ? 'time' : 'release', version: wrong.version }
    // … but nobody waits for a new one any more when it was taken back
    const since = version === null ? null : takenBack(version)
    const still = since !== null && now.versions.find((one) => Date.parse(one.last) > Math.max(Date.parse(at), Date.parse(since)))
    return still ? { because: 'taken_back', version: still.version } : null
  }
  if (state === 'dismissed' && dismissed && (rankOf(now.severity) < rankOf(dismissed.severity) || cases >= Math.max(TWICE * dismissed.cases, dismissed.cases + AT_LEAST_MORE))) return { because: 'grew', version: null }
  return null
}

// ── a proposal by itself ─────────────────────────────────────────────────────

/** Whether a proposal is made by itself for this finding: it is bad enough, nobody is at it, and there is enough to try it with. */
export const wantsProposal = (finding: Pick<Finding, 'state' | 'severity' | 'days'>, from: Severity): boolean =>
  (finding.state === 'new' || finding.state === 'seen' || finding.state === 'back') && rankOf(finding.severity) <= rankOf(from) && casesOf(finding) > 1
