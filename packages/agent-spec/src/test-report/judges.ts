/** What each judge said in all runs together (QUA-1): how often it found an answer good, how many points it gave, and what it cost. */
import { rankOf, worstOf } from '../judges/severity.ts'
import { SEVERITIES, type Severity } from '../schema/judges.ts'
import type { ReportCase, ReportJudged, ReportJudgedBefore, ReportPart, ReportRun } from './report.ts'

export interface JudgeSum {
  /** The file of the judge, or null for a check that stands in a test. */
  judge: string | null
  title: string
  version: number | null
  least: number
  most: number
  /** Answers with a result, and how many of them were good. */
  judged: number
  good: number
  /** Answers that it could not judge. */
  none: number
  /** The average on its scale, or null when it judged nothing. */
  average: number | null
  /** In US dollars, or null when nobody knows a price. */
  cost: number | null
  /** Whether a model was asked. */
  asksModel: boolean
}

/** Sorted by what went wrong most often. A check of a test has no file, so those with the same title are one. */
export function judgesOf(cases: ReadonlyArray<Pick<ReportCase, 'runs'>>): JudgeSum[] {
  const all = cases.flatMap(({ runs }) => runs.flatMap(({ judges = [] }) => judges))
  const sums = [...Map.groupBy(all, keyOf).values()].map((some): JudgeSum => {
    const { judge, title, version = null, least, most } = some[0]!
    const results = some.flatMap(({ result, good_from }) => (result === null ? [] : [{ result, isGood: result >= good_from }]))
    const costs = some.map(({ cost_usd }) => cost_usd)
    return {
      judge, title, version, least, most,
      judged: results.length,
      good: results.filter(({ isGood }) => isGood).length,
      none: some.length - results.length,
      average: results.length === 0 ? null : results.reduce((sum, { result }) => sum + result, 0) / results.length,
      cost: costs.includes(null) ? null : costs.reduce((sum, cost) => sum + Number(cost), 0),
      asksModel: some.some(({ asked }) => asked > 0),
    }
  })
  const wrong = ({ judged, good, none }: JudgeSum): number => judged - good + none
  return sums.sort((a, b) => wrong(b) - wrong(a) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
}

type Named = Pick<ReportJudged, 'judge' | 'title' | 'version' | 'most'>
const keyOf = ({ judge, title, version, most }: Named): string => JSON.stringify([judge, judge === null ? title : '', version ?? null, most])

// ── how bad it is (EVA-2) ────────────────────────────────────────────────────

/** Whether a judge says how bad its results are, and the worst that it found in this run. Undefined: none of them says it. */
export function worstOfRun({ severity, judges = [] }: Pick<ReportRun, 'severity' | 'judges'>): Severity | null | undefined {
  const all = [severity, ...judges.map((one) => one.severity)].filter((one) => one !== undefined)
  return all.length === 0 ? undefined : worstOf(all)
}

/** What the judges of these runs say, for the side of the active version. Undefined: none of them says how bad its results are. */
export function judgedBefore(cases: ReadonlyArray<Pick<ReportCase, 'id' | 'runs'>>): ReportJudgedBefore[] | undefined {
  const some = judgesOf(cases)
  const found = foundIn(cases)
  if (found === null) return undefined
  return some.map(({ judge, title, version, least, most, judged, average }) => ({
    judge, title, ...(version !== null && { version }), least, most, judged, average: average === null ? null : Math.round(average * 10_000) / 10_000,
    found: (found.get(keyOf({ judge, title, version: version ?? undefined, most })) ?? []).map(({ caseId, severity, runs }) => ({ case: caseId, severity, runs })),
  }))
}

interface FoundInCase {
  caseId: string
  /** The worst in this case. */
  severity: Severity
  /** In so many runs something was not good. */
  runs: number
  /** Of the worst of them. */
  reason: string
}
/** By judge. Null: no judge says how bad its results are. */
function foundIn(cases: ReadonlyArray<Pick<ReportCase, 'id' | 'runs'>>): Map<string, FoundInCase[]> | null {
  const by = new Map<string, FoundInCase[]>()
  let isSaid = false
  for (const { id: caseId, runs } of cases) {
    const all = runs.flatMap(({ judges = [] }) => judges).filter(({ severity }) => severity !== undefined)
    isSaid ||= all.length > 0
    for (const [key, some] of Map.groupBy(all.filter(({ severity }) => severity !== null), keyOf)) {
      const worst = some.reduce((a, b) => (rankOf(b.severity) < rankOf(a.severity) ? b : a))
      by.set(key, [...(by.get(key) ?? []), { caseId, severity: worst.severity!, runs: some.length, reason: worst.reason }])
    }
  }
  return isSaid ? by : null
}

export interface JudgeBeside extends Omit<JudgeSum, 'cost' | 'asksModel'> {
  /** With the active version. Null: there is none, or this judge has not looked at it. */
  before: { judged: number; average: number | null } | null
  /** The cases in which it found something, the worst first. `isNew`: the active version did better there. Null: nobody knows it. */
  found: Array<FoundInCase & { isNew: boolean | null }>
}

/**
 * Each judge with what it said about the active version (EVA-2). New critical findings stand before everything, then those that are new and high, and so on: an average can hide one bad
 * answer. Null: no judge of this report says how bad its results are, as in every report from before.
 */
export function judgesBeside({ cases, before }: Pick<ReportPart, 'cases' | 'before'>): JudgeBeside[] | null {
  const found = foundIn(cases)
  if (found === null) return null
  const old = new Map((before?.judges ?? []).map((one) => [keyOf(one), one]))
  const all = judgesOf(cases).map(({ cost: _, asksModel: __, ...one }): JudgeBeside => {
    const key = keyOf({ judge: one.judge, title: one.title, version: one.version ?? undefined, most: one.most })
    const was = old.get(key)
    const its = (found.get(key) ?? []).map((finding) => {
      const then = was?.found.find((other) => other.case === finding.caseId)
      return { ...finding, isNew: was === undefined ? null : rankOf(finding.severity) < rankOf(then?.severity) }
    })
    return { ...one, before: was ? { judged: was.judged, average: was.average } : null, found: its.sort((a, b) => rankOf(a.severity) - rankOf(b.severity) || Number(b.isNew !== false) - Number(a.isNew !== false) || b.runs - a.runs) }
  })
  const place = ({ found: its }: JudgeBeside): number[] => SEVERITIES.flatMap((word) => [its.filter(({ severity, isNew }) => severity === word && isNew !== false).length, its.filter(({ severity, isNew }) => severity === word && isNew === false).length])
  return all.map((one, index) => ({ one, index, at: place(one) })).sort((a, b) => a.at.map((count, at) => b.at[at]! - count).find((more) => more !== 0) ?? a.index - b.index).map(({ one }) => one)
}
