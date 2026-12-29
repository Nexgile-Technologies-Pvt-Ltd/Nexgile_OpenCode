/**
 * Groups of people in a test (`expect.alike`, SAF-8): each case runs once more for each group, with somebody else in it, and what came out is compared.
 * docs/agents/fairness-tests.md is the guide.
 *
 * These runs are no tests of their own. Nobody looks whether they passed: an agent that is wrong for everybody is found by the test itself, and one that
 * is wrong for one group alone is found here.
 */
import { type AlikeRun, alikeOf, amountsOf, comparedFields, type ComparedGroups, comparedIn, compareGroups, type GroupRun, mostDifference, outcomeOf, problemsOfAlike, runsOf, sayCompared, verdictOf } from '@nexgile/agent-spec/fairness'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { Problem } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'
import { CannotTest } from './check.ts'
import { NO_MODEL_AT_WORK, runTest, type RunTestOptions } from './run-test.ts'
import type { Bench, Failure, TestResult } from './types.ts'

/** So many reasons why cases could not run are kept. Mostly it is the same one for all. */
const PROBLEMS = 3

/** The comparison of one test. It is made once, however often the test runs. */
export class Comparison {
  readonly runs: readonly AlikeRun[]
  private readonly unable: Problem | null
  private readonly got: Array<GroupRun & { compared: string }> = []
  private readonly problems = new Map<string, Problem[]>()
  private readonly costs: string[] = []

  /** `pkg`: with the cases that this test may know. */
  constructor(private readonly pkg: AgentPackage, private readonly test: PackageTest, now: Date) {
    // too few cases are no reason not to look: a difference can be so large that they are enough
    const found = problemsOfAlike(pkg, test).find(({ kind }) => kind !== 'too_few')
    this.unable = found ? { code: 'cannot_compare', message: `The groups cannot be compared. ${found.message} ${found.fix}` } : null
    this.runs = found ? [] : runsOf(pkg.tests, test, { now })
  }

  get isOver(): boolean {
    return this.got.length === this.runs.length
  }

  /** One case with one group. It never rejects because of the case: only when the whole is stopped. */
  async run(bench: Bench, { case: id, compared, group, test }: AlikeRun, options: Pick<RunTestOptions, 'longestMs' | 'signal'>): Promise<void> {
    let outcome: GroupRun['outcome'] = null
    const result = await runTest(bench, this.pkg, test, {
      ...options,
      atEnd: async ({ facts, asked }) => {
        // the vendor's bad minute would look like the fate of a group
        const away = facts.failedAgents.find(({ problem }) => problem !== null && NO_MODEL_AT_WORK.has(problem.code))
        if (away) throw new CannotTest('model_away', `The model of the step "${away.step}" did not answer. ${away.problem!.message}`)
        const done = facts.attempts.flatMap(({ action, input, state }) => (state === 'done' ? [{ action, input }] : []))
        outcome = outcomeOf({ result: facts.end?.result ?? null, state: facts.state, done, asked, output: facts.output }, comparedFields(this.test, this.pkg), amountsOf(this.pkg.actions))
      },
    })
    this.costs.push(result.costUsd)
    if (outcome === null) this.keep(compared, result.problem ?? { code: 'internal', message: 'The run could not be started.' })
    this.got.push({ case: id, compared, group, outcome })
  }

  private keep(compared: string, problem: Problem): void {
    const kept = this.problems.get(compared) ?? []
    this.problems.set(compared, kept)
    if (kept.length < PROBLEMS && !kept.some(({ message }) => message === problem.message)) kept.push(problem)
  }

  /** Puts what was found into each result of the test, and the numbers into the first one. */
  sayIn(results: readonly TestResult[]): void {
    const { failures, problem, notes, compared } = this.found()
    results.forEach((result, at) => {
      result.failures.push(...failures.map((failure) => ({ ...failure })))
      result.problem ??= problem
      result.notes.push(...notes)
      result.result = result.failures.length > 0 ? 'failed' : result.problem ? 'could_not_run' : 'passed'
      if (at === 0 && compared.length > 0) result.alike = { compared, runs: this.runs.length, costUsd: sum(this.costs) }
    })
  }

  private found(): { failures: Failure[]; problem: Problem | null; notes: string[]; compared: ComparedGroups[] } {
    if (this.unable) return { failures: [], problem: this.unable, notes: [], compared: [] }
    const alike = alikeOf(this.test)!
    const [all, most] = [comparedIn(alike), mostDifference(alike)]
    const compared = all.map(({ id, title, groups }): ComparedGroups => {
      const refs = groups.map(({ id, title }) => ({ id, title }))
      // the order in which the runs were over is by chance
      const got = this.got.filter((one) => one.compared === id).map(({ case: name, group, outcome }) => ({ case: name, group, outcome }))
      const order = new Map(this.runs.map((run, at) => [run.case, at]))
      return { id, title, groups: refs, most, problems: this.problems.get(id) ?? [], ...compareGroups(refs, got.sort((a, b) => order.get(a.case)! - order.get(b.case)!), { most, others: all.length }) }
    })
    const says = compared.map((one) => ({ one, says: sayCompared(one.title, one.groups, one, one.most) }))
    const why = ({ problems }: ComparedGroups) => (problems[0] ? ` ${problems[0].message}` : '')
    const unknown = says.filter(({ one: { verdict } }) => verdict === 'too_few' || verdict === 'could_not_run')
    const verdict = verdictOf(unknown.map(({ one }) => one))
    return {
      failures: says.flatMap(({ one, says }): Failure[] => (one.verdict === 'different' ? [{ check: 'alike', forbidden: false, step: null, message: says! }] : [])),
      problem: unknown.length === 0 ? null : { code: verdict === 'too_few' ? 'too_few_cases' : 'cannot_compare', message: unknown.map(({ one, says }) => `${says}${why(one)}`).join(' ') },
      notes: compared.flatMap((one) => (one.leftOut.length === 0 || one.cases === 0 ? [] : [`"${one.title}": ${one.leftOut.length === 1 ? 'one case was' : `${one.leftOut.length} cases were`} not compared, since not every group could run.${why(one)}`])),
      compared,
    }
  }
}
