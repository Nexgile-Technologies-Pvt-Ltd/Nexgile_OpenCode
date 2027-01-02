/**
 * Whether the tests say that easy requests of a role may go to a cheaper model (MDL-3). The same cases ran twice, with the model of the role
 * alone and with the levels, so what is different comes from them. Pure, so the Runtime, the page and Studio say the same.
 */
import type { AgentPackage } from '../schema/index.ts'
import { type ModelHere, nameOf, otherValues, ranWith, valuesOf, withDecisions } from './check.ts'
import { type ReportNumbers, runNumbersOf } from './numbers.ts'
import { type LevelsPart, mainPart, type TestReportFile } from './report.ts'

/** What an area has for a role now. */
export interface LevelsHere {
  /** The model of the role: it answers what is neither easy nor hard, and everything nobody is sure of. */
  normal: ModelHere
  easy: ModelHere
  hard?: ModelHere
  decides?: ModelHere
  sureFrom: number
  /** So many percent of the cases may be right without levels and not with them. */
  mayFall: number
}

export interface LevelsCompared {
  /** Right answers, cost and time with the model of the role alone, and with the levels. */
  without: ReportNumbers
  with: ReportNumbers
  /** How many percent of the cases are right less. Below 0: more are right. */
  fell: number
  /** How many steps each model did. */
  requests: LevelsPart['requests']
}

/** The words are stored nowhere. A page has its own sentence for each. */
export type LevelsRefusal = 'not_tested' | 'other_model' | 'less_sure' | 'nothing_easy' | 'failed' | 'fell'
export type LevelsAnswer = { ok: true; compared: LevelsCompared } | { ok: false; why: LevelsRefusal; message: string; compared: LevelsCompared | null }

export const levelsPartOf = ({ levels = [] }: Pick<TestReportFile, 'levels'>, role: string): LevelsPart | undefined => levels.find((part) => part.role === role)

/** Right answers, cost and time side by side. Null: the cases did not run with levels for this role. */
export function comparedLevels(report: TestReportFile, role: string): LevelsCompared | null {
  const part = levelsPartOf(report, role)
  if (!part) return null
  const [before, after] = [runNumbersOf(mainPart(report).cases), runNumbersOf(part.cases)]
  return { without: before, with: after, fell: before.tests === 0 ? 0 : (100 * (before.right - after.right)) / before.tests, requests: part.requests }
}

/**
 * Whether the easy requests of this role may go to these models here. What must pass has to pass with them too, nothing forbidden may be done,
 * and of the rest no more may fall than the area allows. `pkg`: to look at the values that its agents ask for.
 */
export function checkLevels(given: TestReportFile, role: string, here: LevelsHere, pkg: Pick<AgentPackage, 'agents'> = { agents: {} }): LevelsAnswer {
  // the word "passed" in the file is not believed
  const report = withDecisions(given)
  const compared = comparedLevels(report, role)
  const no = (why: LevelsRefusal, message: string): LevelsAnswer => ({ ok: false, why, message, compared })
  const part = levelsPartOf(report, role)
  if (!part || !compared) return no('not_tested', `The tests ran only with the model of "${role}". Run them once more with the model for easy requests.`)
  for (const [level, title] of [['normal', 'the role'], ['easy', 'easy requests'], ['hard', 'hard requests'], ['decides', 'the question how hard a request is']] as const) {
    const [now, then] = [here[level], part.models[level]]
    const say = (name: string | undefined) => name ?? 'none of its own'
    if (nameOf(now) !== then?.name && !ranWith(then, nameOf(now))) return no('other_model', `The model for ${title} is ${say(nameOf(now))} here, and the tests ran with ${say(then?.name)}. Run them again.`)
    const [other] = otherValues(pkg, role, valuesOf(now), then?.values)
    if (other) return no('other_model', `The model for ${title} has ${other}. Run the tests again.`)
  }
  // whoever wants to be surer sends fewer requests to the small model than the tests did
  if (here.sureFrom < part.sure_from) return no('less_sure', `A request is easy here from ${here.sureFrom} on, and in the tests from ${part.sure_from} on. Run them again.`)
  if (part.requests.easy === 0) return no('nothing_easy', 'No request of the tests was an easy one, so they say nothing about the model for these.')
  if (part.decision.result === 'failed') return no('failed', part.decision.rules.filter(({ outcome }) => outcome === 'broken').map(({ message }) => message).join(' '))
  if (compared.fell > here.mayFall) return no('fell', `${compared.with.right} of ${compared.with.tests} cases are right with the levels, and ${compared.without.right} without them. The area allows ${here.mayFall} percent less.`)
  return { ok: true, compared }
}
