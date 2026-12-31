/** What a report says of the variants of a decision table (STP-2): in which of them a case went wrong. */
import type { ReportCase } from './report.ts'

export interface WrongVariant {
  /** The id of the variant, or "basis". */
  variant: string
  title: string | null
  /** In so many of its runs it passed. */
  passed: number
  runs: number
  /** The first reason why it did not pass. */
  why: string | null
}

/** Null: the case is about one variant alone, or the report does not say it. */
export function variantsOf({ runs }: Pick<ReportCase, 'runs'>): { all: number; wrong: WrongVariant[] } | null {
  const each = new Map<string, WrongVariant>()
  for (const { variant, title, result, message = null } of runs.flatMap(({ variants = [] }) => variants)) {
    const one = each.get(variant) ?? { variant, title, passed: 0, runs: 0, why: null }
    one.runs++
    if (result === 'passed') one.passed++
    else one.why ??= message
    each.set(variant, one)
  }
  return each.size === 0 ? null : { all: each.size, wrong: [...each.values()].filter(({ passed, runs: of }) => passed < of) }
}
