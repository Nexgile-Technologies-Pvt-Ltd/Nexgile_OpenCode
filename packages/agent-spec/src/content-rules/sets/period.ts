/**
 * How it stood with the rules of a ready set in a time (GRD-1, docs/agents/rules-for-laws.md#the-report-for-a-time), out of what the Runtimes told of each
 * day: how many events their records hold, how many of those were an exception, and the least and the most that each setting was. A rule holds in the whole
 * time or it does not: a day on which it was broken is named, and a day of which nobody told is not proven.
 */
import type { AreaFactId } from './facts.ts'
import { isWithin } from './facts.ts'
import { answerTo, howItStands, type SeenOutside, type SetInUse, type SetRuleReason, wantedOf } from './in-use.ts'
import { hasExceptions, type LawRule, type LawSet, type ProofId } from './law-set.ts'
import { answerOfPoint, type PointList, pointsOfSet } from './points.ts'

/**
 * - `held`: on every day, in every area, and the record holds no exception
 * - `exceptions`: it held, and the record holds cases that somebody should look at
 * - `broken`: a setting, a version of the rules or an answer was not as the rule wants it, on at least one day
 * - `not_proven`: nobody told of at least one day
 * - `said`: only a person can answer it, and somebody did
 */
export const PERIOD_VERDICTS = ['broken', 'not_proven', 'needs_answer', 'exceptions', 'said', 'held', 'not_ours'] as const
export type PeriodVerdict = (typeof PERIOD_VERDICTS)[number]
export type PeriodReason =
  | 'wrong_days' | 'days_missing' | 'nothing_told'
  | Extract<SetRuleReason, 'no_area' | 'said_no' | 'not_answered' | 'answer_old' | 'different' | 'not_compared' | 'no_project'>

/** What a Runtime told of one day of one area. Every number as in `StudioLinkProofDay`. */
export interface PeriodDay {
  /** Any word for the area: the same as in `areas`. */
  area: string
  day: string
  counts: Readonly<Record<string, readonly [count: number, exceptions: number | null]>> | null
  facts: Readonly<Record<string, readonly [least: number | null, most: number | null]>> | null
  whole: boolean
}

export interface PeriodArea {
  area: string
  /** The first day that counts: before it the set was not in use, or nobody knew of the area. */
  from: string
  /** From here on every day has to be there and be told as a whole, and the area has to have the rules. */
  settled: string
  /** The last day that is over everywhere. */
  last: string
}

export interface PeriodOf {
  set: LawSet
  /** The answers of the last version that held in this time, and the numbers of the organisation in them. */
  answers: SetInUse['answers']
  /** The number of the first version in this time that has the set. While an area is not settled yet, the ones before it say nothing against it. */
  firstVersion: number
  areas: readonly PeriodArea[]
  /** Whether a version of the rules has what this rule switches on. 0: the area takes none. Null: nobody knows that version. */
  keepsIn(version: number, rule: LawRule): boolean | null
  /** For the answers of people and the tests of projects: how they stand at the end of the time. */
  seen: SeenOutside
}

export interface ProofSum {
  kind: ProofId
  count: number
  /** Null: nothing in the record could be one. */
  exceptions: number | null
}
export interface RuleInArea {
  area: string
  proof: ProofSum[]
  /** Days on which it was as the rule wants it, and on which it was not. */
  right: number
  wrong: number
  /** Of these days nobody told what this rule needs. */
  missing: number
  /** The first days on which it was wrong, `WRONG_DAYS` at most. */
  wrongDays: string[]
  /** What the setting was in this time. Left out: the rule looks at none. Null in it: without end. */
  value?: [least: number | null, most: number | null]
}
export interface RuleInPeriod {
  rule: LawRule
  verdict: PeriodVerdict
  why: PeriodReason | null
  /** The areas or projects that `why` is about. */
  where: string[]
  proof: ProofSum[]
  areas: RuleInArea[]
}
/** So many days on which something was wrong are named. The others are counted. */
export const WRONG_DAYS = 31
/** Nobody signs more versions on one day. If somebody does, the first ones and the last one are looked at. */
const VERSIONS_OF_A_DAY = 200

const DAY_MS = 86_400_000
const timeOf = (day: string): number => Date.parse(`${day}T00:00:00Z`)
export const dayAfter = (day: string, days = 1): string => new Date(timeOf(day) + days * DAY_MS).toISOString().slice(0, 10)
/** Both ends count. 0 when the second one is earlier. */
export const daysBetween = (first: string, last: string): number => Math.max(0, Math.round((timeOf(last) - timeOf(first)) / DAY_MS) + 1)

/** Which number a rule needs of each day. Null: only the counts of the record. */
function factNeeded(rule: LawRule): AreaFactId | 'rules_version' | null {
  const { held } = rule
  return held.by === 'texts' ? 'rules_version' : held.by === 'days' ? 'record_days' : held.by === 'fact' ? held.fact : null
}

class AreaCount {
  private readonly days = new Map<string, string>()
  private readonly rules: Array<Omit<RuleInArea, 'area' | 'proof' | 'missing' | 'value'> & { told: number; least: number | null | undefined; most: number | null | undefined }>
  private readonly sums = new Map<string, [number, number | null]>()

  private readonly of: PeriodOf
  private readonly area: PeriodArea

  constructor(of: PeriodOf, area: PeriodArea) {
    this.of = of
    this.area = area
    this.rules = of.set.rules.map(() => ({ right: 0, wrong: 0, wrongDays: [], told: 0, least: undefined, most: undefined }))
  }

  add({ day, counts, facts, whole }: PeriodDay): void {
    const { from, settled, last } = this.area
    if (this.days.has(day) || day < from) return
    const { set } = this.of
    const isAsked = day >= settled && day <= last
    // one that is still going on says how it stands until now
    const isProven = whole || !isAsked
    this.days.set(day, isProven && counts !== null ? 'counted' : 'open')
    for (const [kind, [count, exceptions]] of Object.entries(counts ?? {})) {
      const [before, wrong] = this.sums.get(kind) ?? [0, null]
      this.sums.set(kind, [before + count, exceptions === null ? wrong : (wrong ?? 0) + exceptions])
    }
    for (const [at, rule] of set.rules.entries()) {
      const sum = this.rules[at]!
      const needs = factNeeded(rule)
      const range = needs === null ? undefined : facts?.[needs]
      if (range && needs !== 'rules_version') {
        sum.least = sum.least === undefined ? range[0] : lesser(sum.least, range[0])
        sum.most = sum.most === undefined ? range[1] : greater(sum.most, range[1])
      }
      const isRight = needs === null ? counts !== null : range ? this.isRight(rule, range, day < settled) : null
      if (isRight === false) {
        sum.wrong++
        if (sum.wrongDays.length < WRONG_DAYS) sum.wrongDays.push(day)
      }
      if (isRight === null || (needs === null && !isRight) || !isProven || counts === null) continue
      if (isRight) sum.right++
      if (isAsked) sum.told++
    }
  }

  /** On the whole day. Null: nobody knows the version that held. */
  private isRight(rule: LawRule, [least, most]: readonly [number | null, number | null], isNew: boolean): boolean | null {
    const { held } = rule
    if (held.by === 'texts') {
      const { firstVersion, keepsIn } = this.of
      const first = isNew ? Math.max(least ?? 0, firstVersion) : least
      if (first === null || most === null || most < first) return null
      const versions = Array.from({ length: Math.min(most - first, VERSIONS_OF_A_DAY) + 1 }, (_, at) => (at === VERSIONS_OF_A_DAY ? keepsIn(most, rule) : keepsIn(first + at, rule)))
      return versions.includes(false) ? false : versions[0] === null || versions.at(-1) === null ? null : true
    }
    if (held.by === 'days' && 'ends' in held) return least !== null && most !== null
    const { bound } = wantedOf(rule, this.of.answers)!
    return isWithin(bound, least) && isWithin(bound, most)
  }

  private proofOf({ proof }: LawRule): ProofSum[] {
    return proof.map((kind) => ({ kind, count: this.sums.get(kind)?.[0] ?? 0, exceptions: hasExceptions(kind) ? (this.sums.get(kind)?.[1] ?? 0) : null }))
  }

  result(): RuleInArea[] {
    const { settled, last } = this.area
    const asked = daysBetween(settled, last)
    return this.of.set.rules.map((rule, at): RuleInArea => {
      const { told, least, most, right, wrong, wrongDays } = this.rules[at]!
      return { area: this.area.area, proof: this.proofOf(rule), right, wrong, missing: asked - told, wrongDays: wrongDays.toSorted(), ...(least !== undefined && { value: [least, most ?? null] as [number | null, number | null] }) }
    })
  }

  /** The days that have to be there and of which nobody told the whole. */
  missingDays(): string[] {
    const { settled, last } = this.area
    return Array.from({ length: daysBetween(settled, last) }, (_, at) => dayAfter(settled, at)).filter((day) => this.days.get(day) !== 'counted')
  }
}
const lesser = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b))
const greater = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : Math.max(a, b))

/** Takes the days one after the other, those of an area in their order: a year of many areas never stands in memory at once. */
export class PeriodCount {
  private readonly areas: Map<string, AreaCount>
  private readonly of: PeriodOf

  constructor(of: PeriodOf) {
    this.of = of
    this.areas = new Map(of.areas.map((area) => [area.area, new AreaCount(of, area)]))
  }

  add(day: PeriodDay): void {
    this.areas.get(day.area)?.add(day)
  }

  /** Of an area, the days of which nobody told, from the first to the last of those that follow each other. */
  missing(area: string): Array<{ from: string; to: string }> {
    return (this.areas.get(area)?.missingDays() ?? []).reduce<Array<{ from: string; to: string }>>((all, day) => {
      const last = all.at(-1)
      if (last && dayAfter(last.to) === day) last.to = day
      else all.push({ from: day, to: day })
      return all
    }, [])
  }

  rules(): RuleInPeriod[] {
    const areas = [...this.areas.values()].map((area) => area.result())
    return this.of.set.rules.map((rule, at) => {
      const inAreas = areas.map((area) => area[at]!)
      const proof = rule.proof.map((kind, one): ProofSum => ({
        kind, count: inAreas.reduce((sum, area) => sum + area.proof[one]!.count, 0), exceptions: hasExceptions(kind) ? inAreas.reduce((sum, area) => sum + (area.proof[one]!.exceptions ?? 0), 0) : null,
      }))
      return { rule, ...this.verdict(rule, inAreas, proof), proof, areas: inAreas }
    })
  }

  private verdict(rule: LawRule, areas: readonly RuleInArea[], proof: readonly ProofSum[]): Pick<RuleInPeriod, 'verdict' | 'why' | 'where'> {
    const { answers, seen } = this.of
    const is = (verdict: PeriodVerdict, why: PeriodReason | null = null, where: string[] = []) => ({ verdict, why, where })
    if (rule.held.by === 'person' || rule.held.by === 'groups') {
      const { state, why, where } = howItStands(rule, {}, answers, seen)
      const verdict = ({ kept: rule.held.by === 'person' || answerTo(answers, rule.id) ? 'said' : 'held', not_kept: 'broken', needs_answer: 'needs_answer', old: 'needs_answer', not_ours: 'not_ours', not_known: 'not_proven' } as const)[state]
      return is(verdict, why as PeriodReason | null, where)
    }
    if (answerTo(answers, rule.id)?.says === 'not_ours') return is('not_ours')
    if (areas.length === 0) return is('not_proven', 'no_area')
    const those = (which: (area: RuleInArea) => boolean) => areas.filter(which).map(({ area }) => area)
    const wrong = those((area) => area.wrong > 0)
    if (wrong.length > 0) return is('broken', 'wrong_days', wrong)
    const missing = those((area) => area.missing > 0)
    if (missing.length > 0) return is('not_proven', 'days_missing', missing)
    const silent = those((area) => area.right === 0)
    if (silent.length > 0) return is('not_proven', 'nothing_told', silent)
    return is(proof.some(({ exceptions }) => (exceptions ?? 0) > 0) ? 'exceptions' : 'held')
  }
}

export interface PointInPeriod {
  id: string
  list: PointList
  /** The worst of its rules. Null: it has nothing to do with agents. */
  verdict: PeriodVerdict | null
}
/** Every point of a standard with how it stood. A point of yours without a rule stands as somebody has written it. */
export function pointsInPeriod(set: LawSet, rules: readonly RuleInPeriod[], answers: SetInUse['answers']): PointInPeriod[] {
  const byId = new Map(rules.map(({ rule, verdict }) => [rule.id, verdict]))
  return pointsOfSet(set).map(({ id, list, rules: of }) => {
    if (list === 'not_touched') return { id, list, verdict: null }
    if (of.length > 0) {
      const all = of.map((rule) => byId.get(rule)!)
      return { id, list, verdict: PERIOD_VERDICTS.find((verdict) => all.includes(verdict))! }
    }
    const says = answerTo(answers, answerOfPoint(id))?.says
    return { id, list, verdict: says === undefined ? 'needs_answer' : says === 'yes' ? 'said' : says === 'no' ? 'broken' : 'not_ours' }
  })
}
