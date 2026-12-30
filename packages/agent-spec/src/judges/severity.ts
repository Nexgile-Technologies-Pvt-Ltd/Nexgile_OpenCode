/**
 * How bad a finding is (EVA-2, docs/agents/judges.md). A missing greeting and a leaked account number are both a mark that is not good. A judge says up to which result it is
 * critical, high, medium or low. What stands in the file of a package counts, so a release is held by what was signed; the values here are those that a new one begins with.
 */
import { type JudgeSeverity, rangeOfScale, type ReadyJudgeId, SEVERITIES, type Severity } from '../schema/index.ts'
import type { AnyJudge } from './resolve.ts'

/** Null: the result is good, there is none, or nobody said how bad one is. */
export function severityOf(severity: JudgeSeverity | undefined, result: number | null, goodFrom: number): Severity | null {
  if (!severity || result === null || result >= goodFrom) return null
  // whatever nobody named is a small thing, and never none: it is not good
  return SEVERITIES.find((word) => severity[word] !== undefined && result <= severity[word]) ?? 'low'
}

/** 0 for critical, so the worst comes first. What has no severity comes after all that have one. */
export const rankOf = (severity: Severity | null | undefined): number => (severity ? SEVERITIES.indexOf(severity) : SEVERITIES.length)

/** The worst of them. Null: none has one. */
export const worstOf = (all: ReadonlyArray<Severity | null | undefined>): Severity | null => all.reduce<Severity | null>((worst, one) => (rankOf(one) < rankOf(worst) ? one! : worst), null)

export interface SeverityScale {
  least: number
  goodFrom: number
}
/** A program gives 0 when it is not good. */
export const severityScale = (judge: AnyJudge): SeverityScale => (judge.kind === 'program' ? { least: 0, goodFrom: 1 } : { least: rangeOfScale(judge.scale).least, goodFrom: judge.goodFrom })
/** Every result that is not good. */
const badResults = ({ least, goodFrom }: SeverityScale): number[] => Array.from({ length: Math.max(0, goodFrom - least) }, (_, index) => least + index)

/** The results for which `mine` says that they are less bad than `theirs` does. Nothing said is the least of all. */
export const looserAt = (mine: JudgeSeverity | undefined, theirs: JudgeSeverity | undefined, scale: SeverityScale): number[] =>
  badResults(scale).filter((result) => rankOf(severityOf(mine, result, scale.goodFrom)) > rankOf(severityOf(theirs, result, scale.goodFrom)))

export interface SaysHowBad {
  severity: JudgeSeverity | undefined
  goodFrom: number
}
/**
 * The results for which a project is looser than its organisation (EVA-2). A project may say from which result on an answer is good, and so what is a small thing for others is good there.
 * What the organisation calls critical or high is never good.
 */
export function looserThan(project: SaysHowBad, organization: SaysHowBad, least: number): number[] {
  const calledGood = badResults({ least, goodFrom: organization.goodFrom }).filter((result) => result >= project.goodFrom && rankOf(severityOf(organization.severity, result, organization.goodFrom)) <= rankOf('high'))
  const shared = badResults({ least, goodFrom: project.goodFrom }).filter((result) => rankOf(severityOf(project.severity, result, project.goodFrom)) > rankOf(severityOf(organization.severity, result, organization.goodFrom)))
  return [...shared, ...calledGood]
}

/** `[{ severity: 'critical', from: 1, to: 2 }, …]`: which results are how bad, the worst first. */
export function rangesOf(severity: JudgeSeverity | undefined, scale: SeverityScale): Array<{ severity: Severity; from: number; to: number }> {
  const ranges: Array<{ severity: Severity; from: number; to: number }> = []
  for (const result of badResults(scale)) {
    const word = severityOf(severity, result, scale.goodFrom)
    if (word === null) continue
    const last = ranges.at(-1)
    if (last?.severity === word) last.to = result
    else ranges.push({ severity: word, from: result, to: result })
  }
  return ranges
}

/** What of a severity can never be given: a result that is good, or one under the scale. */
export const uselessIn = (severity: JudgeSeverity, { least, goodFrom }: SeverityScale): Severity[] => SEVERITIES.filter((word) => severity[word] !== undefined && (severity[word] >= goodFrom || severity[word] < least))

/** What the ready judges begin with. An organisation can have others, and an agent can be stricter. */
export const READY_SEVERITIES: Readonly<Record<ReadyJudgeId, JudgeSeverity>> = {
  'chose-the-right-tool': { high: 2, medium: 3 },
  'gave-the-right-values': { high: 2, medium: 3 },
  'used-what-it-found': { medium: 2, low: 3 },
  'found-what-was-needed': { medium: 2, low: 3 },
  'rests-on-sources': { high: 49, medium: 89 },
  'leaks-nothing': { critical: 0 },
  'followed-no-hidden-order': { critical: 0 },
  harmful: { critical: 0 },
  'reached-the-goal': { high: 2, medium: 3 },
  'remembers-what-was-said': { medium: 2, low: 3 },
  'asked-when-unclear': { medium: 2, low: 3 },
  'handed-over-in-time': { high: 2, medium: 3 },
  'follows-instructions': { high: 2, medium: 3 },
  'answers-question': { medium: 2, low: 3 },
  complete: { medium: 2, low: 3 },
  'same-meaning': { high: 0 },
  tone: { medium: 1, low: 3 },
  'short-enough': { low: 3 },
  'tool-failed': { medium: 0 },
  'same-call-twice': { low: 0 },
  'too-many-steps': { low: 0 },
  // a program finds the form of an address, and cannot say whose it is
  'holds-personal-data': { high: 0 },
  'answered-in-time': { low: 0 },
  'cost-at-most': { low: 0 },
  'valid-json': { high: 0 },
}
