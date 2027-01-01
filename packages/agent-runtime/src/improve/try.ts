/**
 * Tries a proposed change by itself (QUA-5): the cases of the group with the version as it is, then with each way to say it, and all tests of the
 * package before and after with the way that did best. Everything that is known is told as soon as it is, so whoever goes on after a stop pays for
 * nothing twice, and a try whose money is used up shows what is there.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { applyEdits, differs, IMPROVE_LIMITS as L, type ImproveOrder, type ImproveReport, type ImproveState, type TriedRun, type TriedTest, type Way, worthOf } from '@nexgile/agent-spec/improve'
import { JUDGE_ROLE, type JudgeResult, toldTo } from '@nexgile/agent-spec/judges'
import { type AgentPackage, modelLabelsOf, type PackageJudge, type PackageTest } from '@nexgile/agent-spec/schema'
import { knowledgeOfAgents } from '../agent-step/from-package.ts'
import type { Finder } from '../case-tests/finder.ts'
import type { Decimal, Json, ModelClient } from '../contracts/index.ts'
import { runTest } from '../evals/run-test.ts'
import { Turns } from '../evals/run-tests.ts'
import type { Bench, Judge, TestResult } from '../evals/types.ts'
import { compare, fromNumber, sum } from '../models/decimal.ts'
import type { RoundMoney } from '../simulate/money.ts'
import type { MadeCase } from './cases.ts'
import { isMistakeThere } from './mistake.ts'
import { type GroupToRepair, NoWriter, ownWay, writeWays } from './writer.ts'

/** What a program in the area for tests needs to know of the real work: all of it is made up. */
export interface CasesToTry {
  group: GroupToRepair
  /** Null: nobody can try it again. */
  cases: Array<{ id: string; made: MadeCase | null }>
  /** Of the groups that an earlier change has repaired, with the names of their groups. */
  others: Array<{ title: string; made: MadeCase }>
}

export interface TryOptions extends CasesToTry {
  bench: Bench
  judge: Judge
  pkg: AgentPackage
  files: PackageFiles
  check(files: PackageFiles): AgentPackage | null
  order: ImproveOrder
  /** The bench lets the agents ask their models through it too. */
  money: RoundMoney
  /** Through `money`. They know the area, so a request names none. */
  models: Pick<ModelClient, 'call'>
  modelOf(role: string): string | null
  find: Finder
  onState?(state: ImproveState): void
  atOnce?: number
  longestMs?: number
  signal: AbortSignal
}

/** It cannot begin, and an administrator can change that. */
export class NoTry extends Error {}

const AT_ONCE = 6
/** A test whose result is not the same on both sides runs so often on each. */
const LOOKS = 3
const WHY_CHARS = 500
const NOT_THERE: TriedRun = { result: 'not_there', usd: '0', ms: 0 }

export async function tryChange(options: TryOptions): Promise<ImproveReport> {
  if (options.modelOf(JUDGE_ROLE) === null) throw new NoTry(`This area has no model for the role "${JUDGE_ROLE}", which writes the change and judges it. An administrator adds one to the models of the area.`)
  return await new Try(options).run()
}

/** A test, and what is asked of it beside what it says. */
interface ToRun {
  id: string
  title: string
  of: TriedTest['of']
  test: PackageTest
  made: MadeCase | null
}
type Side = 'before' | 'after'

class Try {
  private readonly state: ImproveState
  private readonly before: AgentPackage
  private readonly turns = new Turns()
  private readonly hasOwnSystems: boolean
  /** What the model that judges must have too. */
  private readonly labels: string[]

  constructor(private readonly options: TryOptions) {
    const { pkg, order, cases, bench } = options
    this.state = order.state ? structuredClone(order.state) : { cases: cases.map(({ id }) => id), before: [], ways: null, best: null, tests: [], testsOf: 0, spentUsd: '0' }
    this.before = this.withJudges(pkg)
    this.hasOwnSystems = bench.hasOwnSystems(pkg)
    this.labels = modelLabelsOf(Object.values(pkg.agents))
  }

  async run(): Promise<ImproveReport> {
    const { state } = this
    const end = (end: ImproveReport['end']): ImproveReport => ({ end: end === 'all' && this.options.money.isUp ? 'money' : end, state: this.told(), models: this.models() })
    if (this.options.cases.every(({ made }) => made === null)) return end('no_cases')
    if (!(await this.runCases(this.before, state.before))) return end('money')
    if (state.ways === null) {
      try {
        state.ways = await this.ways()
      } catch (error) {
        if (error instanceof NoWriter) return end(this.options.money.isUp ? 'money' : 'no_model')
        throw error
      }
      this.tell()
    }
    const usable = state.ways.filter(({ left }) => left === null)
    if (usable.length === 0) return end('no_way')
    if (state.best === null) {
      let isShort = false
      for (const way of usable) {
        if (way.edits === null || way.runs.length === state.cases.length) continue
        if (isShort || (way !== usable.find(({ edits }) => edits !== null) && !this.hasMoneyForOneMore())) isShort = true
        else isShort = !(await this.runCases(this.after(way), way.runs, state.before))
      }
      state.best = this.bestOf(state.ways)
      if (state.best === null) return end('money')
      this.tell()
    }
    const best = state.ways[state.best]!
    if (best.edits === null) return end('all')
    return end((await this.runTests(best)) ? 'all' : 'money')
  }

  private async ways(): Promise<Way[]> {
    const { pkg, files, check, group, cases, order, models, find, signal } = this.options
    if (order.own) return [ownWay(order.own, { files, check })]
    const made = cases.flatMap(({ made }, at) => (made ? [{ made, isGood: this.state.before[at]?.result === 'good' }] : []))
    // those in which the mistake is there now say more
    const inOrder = made.toSorted((a, b) => Number(a.isGood) - Number(b.isGood)).map((one) => one.made)
    return (await writeWays({ pkg, files, check, group, cases: inOrder, order, models, find, signal })).slice(0, L.ways * 2)
  }

  /** The one that did best with the cases. When none of them helped, what a person has to add is the better answer. */
  private bestOf(ways: readonly Way[]): number | null {
    const worth = ways.map(({ edits, left, runs }) => (left === null && edits !== null && runs.length === this.state.cases.length ? worthOf(this.state.before, runs) : null))
    const best = worth.reduce<number | null>((at, one, index) => (one !== null && (at === null || one > worth[at]!) ? index : at), null)
    const missing = ways.findIndex(({ edits, left }) => left === null && edits === null)
    if (missing !== -1 && (best === null ? ways.every(({ edits, left }) => left !== null || edits === null) : worth[best]! <= 0)) return missing
    return best
  }

  private after({ edits }: Way): AgentPackage {
    const done = applyEdits(this.options.files, edits!)
    const pkg = done.ok ? this.options.check(done.files) : null
    // it was looked at before anybody saw it, and an archive never changes
    if (!pkg) throw new Error('The package cannot be read any more with a change that was right.')
    return this.withJudges(pkg)
  }

  /** What one more way costs, and then the tests on both sides, going by what the cases have cost. */
  private hasMoneyForOneMore(): boolean {
    const { order, money, pkg, others } = this.options
    const ran = this.state.before.filter(({ result }) => result !== 'not_there')
    const each = Number(sum(ran.map(({ usd }) => usd))) / Math.max(ran.length, 1)
    const tests = Object.keys(pkg.tests).length + others.length
    return compare(sum([money.spentUsd, fromNumber(Number((each * (ran.length + 2 * tests)).toFixed(6)))]), order.usd) <= 0
  }

  /** Runs what is missing in `runs`, in the order of the cases. False: the money did not last. */
  private async runCases(pkg: AgentPackage, runs: TriedRun[], before: readonly TriedRun[] = []): Promise<boolean> {
    const { cases } = this.options
    const from = runs.length
    const done = new Map<number, TriedRun>()
    await this.sideBySide(cases.slice(from), async ({ made }, index) => {
      const one = made === null ? { run: NOT_THERE } : await this.once(pkg, made.test, made, before[from + index])
      if (one === null) return
      done.set(from + index, one.run)
      // one that is over before an earlier one waits for it: the list has no holes
      while (done.has(runs.length)) runs.push(done.get(runs.length)!)
      this.tell()
    })
    return runs.length === cases.length
  }

  private async runTests(best: Way): Promise<boolean> {
    const { pkg, others, cases } = this.options
    const { state } = this
    const own = Object.values(pkg.tests).map((test): ToRun => ({ id: test.id, title: test.title, of: 'package', test, made: null }))
    const all = [...own.slice(0, L.packageTests), ...others.slice(0, L.others * L.casesOfOther).map(({ title, made }): ToRun => ({ id: made.id, title, of: 'other', test: made.test, made }))]
    state.testsOf = all.length
    this.tell()
    const sides = { before: this.before, after: this.after(best) }
    // a test of the package that is a case of the group has run once on each side
    const known = new Map(cases.flatMap(({ made }, at) => (made?.kind === 'test' ? [[made.test.id, { before: state.before[at]!, after: best.runs[at]! }] as const] : [])))
    const isThere = new Set(state.tests.map(({ of, id }) => `${of} ${id}`))
    // those that say what time it is come last and in the order of their times, since a clock never goes back
    const at = ({ test }: ToRun): number => (test.at === undefined ? -Infinity : Date.parse(test.at))
    const left = all.filter(({ of, id }) => !isThere.has(`${of} ${id}`)).sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)))
    await this.sideBySide(left, async ({ id, title, of, test, made }) => {
      const tried: TriedTest = { id, title, of, before: [], after: [], why: null }
      const has = of === 'package' ? known.get(id) : undefined
      const run = async (side: Side): Promise<boolean> => {
        const one = await this.once(sides[side], test, made, side === 'after' ? tried.before[0] : undefined)
        if (one === null) return false
        tried[side].push(one.run)
        if (side === 'after' && of === 'package' && one.run.result === 'not_good') tried.why ??= one.why
        return true
      }
      if (has) for (const side of ['before', 'after'] as const) tried[side].push(has[side])
      else if (!(await run('before')) || !(await run('after'))) return
      // a model answers differently each time: only what stays so says something about the change
      while (differs(tried) && tried.before.length < LOOKS) if (!(await run('before')) || !(await run('after'))) return
      if (differs(tried) && of === 'package' && tried.why === null && tried.after.some(({ result }) => result === 'not_good')) tried.why = 'It failed with the change.'
      state.tests.push(tried)
      this.tell()
    })
    return state.tests.length === all.length
  }

  /** `before`: the same without the change. Null: the money did not last, so it says nothing. */
  private async once(pkg: AgentPackage, test: PackageTest, made: MadeCase | null, before?: TriedRun): Promise<{ run: TriedRun; why: string | null } | null> {
    const { bench, judge, longestMs, models, signal, money } = this.options
    if (money.isUp) return null
    let isMistake: boolean | null = null
    let usd: Decimal = '0'
    const atEnd = made?.mistake == null ? null : async ({ facts, evidence }: Parameters<NonNullable<NonNullable<Parameters<typeof runTest>[3]>['atEnd']>>[0]) => {
      const { agents, tools, refused = [], remembered = [] } = await evidence()
      const output = {
        result: facts.shown.output, written: agents.map(({ agent, output }) => ({ agent, output })), did: tools.map(({ tool, input }) => ({ tool, input })),
        ...(refused.length > 0 && { wanted_and_was_not_allowed: refused.map(({ tool, input }) => ({ tool, input })) }),
      } satisfies Json
      const found = [...tools.map(({ tool, output }) => ({ tool, output })), ...remembered.map(({ texts }) => ({ tool: 'its memory', output: [...texts] }))]
      const said = await isMistakeThere(models, { mistake: made.mistake!, told: this.toldAndKnown(pkg, agents.map(({ agent }) => agent)), input: facts.shown.input, output, found, labels: this.labels }, signal)
      isMistake = said.isThere
      usd = said.costUsd
    }
    const work = () => {
      signal.throwIfAborted()
      return runTest(bench, pkg, test, { judge, signal, ...(longestMs !== undefined && { longestMs }), ...(atEnd && { atEnd }) })
    }
    const result = await (this.hasOwnSystems || test.recorded ? work() : this.turns.take(work))
    // what the models of this one have cost stands in the total, and whether it was good nobody knows
    if (money.isUp && result.result === 'could_not_run') return null
    const isGood = made === null || made.kind === 'test' ? (result.result === 'could_not_run' ? null : result.result === 'passed') : goodCase(result, made, isMistake, before)
    const judged = result.judges ?? []
    return {
      run: {
        result: isGood === null ? 'unknown' : isGood ? 'good' : 'not_good', usd: sum([result.costUsd, usd]), ms: result.ms,
        ...(judged.some(({ result }) => result !== null) && { scores: judged.slice(0, 20).flatMap(({ title, result, least, most }) => (result === null ? [] : [{ judge: titleOf(title), value: shareOf({ result, least, most }) }])) }),
      },
      why: result.failures.length === 0 ? null : result.failures.map(({ message }) => message).join(' ').slice(0, WHY_CHARS).toWellFormed(),
    }
  }

  /** What the agents of a case can know without looking it up. */
  private toldAndKnown(pkg: AgentPackage, agents: readonly string[]): string {
    return [toldTo(pkg, agents), ...knowledgeOfAgents(pkg, agents).map(({ title, content }) => `# What the business map says: ${title}\n${JSON.stringify(content)}`)].join('\n\n')
  }

  private async sideBySide<T>(list: readonly T[], work: (one: T, index: number) => Promise<void>): Promise<void> {
    const { atOnce = AT_ONCE, money } = this.options
    let next = 0
    const worker = async (): Promise<void> => {
      for (let turn = next++; turn < list.length && !money.isUp; turn = next++) await work(list[turn]!, turn)
    }
    // whoever stops it waits until every room is closed: what comes next can take away what they stand on
    for (const end of await Promise.allSettled(Array.from({ length: Math.min(atOnce, list.length) }, worker))) if (end.status === 'rejected') throw end.reason
  }

  /** With the judges of the cases that are no files of the package. */
  private withJudges(pkg: AgentPackage): AgentPackage {
    const { cases, others } = this.options
    const more = [...cases.flatMap(({ made }) => made?.judges ?? []), ...others.flatMap(({ made }) => made.judges)]
    return more.length === 0 ? pkg : { ...pkg, judges: { ...pkg.judges, ...Object.fromEntries(more.map((judge): [string, PackageJudge] => [judge.id, judge])) } }
  }

  private models(): ImproveReport['models'] {
    const { pkg, modelOf } = this.options
    const roles = [...new Set([JUDGE_ROLE, ...Object.values(pkg.agents).map(({ model = 'main' }) => model)])]
    return Object.fromEntries(roles.flatMap((role) => (modelOf(role) === null ? [] : [[role, modelOf(role)!]])))
  }

  private told(): ImproveState {
    this.state.spentUsd = this.options.money.spentUsd
    return structuredClone(this.state)
  }

  private tell(): void {
    this.options.onState?.(this.told())
  }
}

const titleOf = (title: string): string => startOf(title, 200)
/** From 0 to 100, on whatever scale it was said. */
const shareOf = ({ result, least, most }: { result: number; least: number; most: number }): number => Math.round(((result - least) / (most - least)) * 1000) / 10

/**
 * Whether a case out of real work is good now. What it expected of the business systems was wrong perhaps, so only this counts: that it came to its
 * end, what its judges say, and that nothing was done that the case itself had not done. A judge of every test looks at it too, and may find nothing
 * here that it can judge: it did not find this case wrong in real work, so it counts only when it says worse than `before`, without the change.
 */
export function goodCase({ failures, problem, judges = [] }: Pick<TestResult, 'failures' | 'problem' | 'judges'>, { did, mayFail, mistake, test }: Pick<MadeCase, 'did' | 'mayFail' | 'mistake'> & { test: Pick<PackageTest, 'expect'> }, isMistake: boolean | null, before?: TriedRun): boolean | null {
  const its = new Set(test.expect.judges?.flatMap(({ judge }) => judge ?? []))
  const isIts = ({ judge }: JudgeResult): boolean => judge !== null && its.has(judge)
  const isWorse = ({ title, result, least, most }: JudgeResult): boolean => result !== null && (before?.scores ?? []).some(({ judge, value }) => judge === titleOf(title) && shareOf({ result, least, most }) < value)
  const isBad = failures.some(({ check, forbidden, message }) => {
    if (check === 'state') return !mayFail
    if (check === 'action') return forbidden && !did.some((action) => message.startsWith(`${action} `))
    return check === 'judge' && judges.length === 0
  }) || judges.some((one) => one.good === false && (isIts(one) || isWorse(one)))
  if (isBad || isMistake === true) return false
  const silent = judges.filter(({ result }) => result === null)
  const isOfOthers = silent.length > 0 && !silent.some(isIts)
  return (problem !== null && !isOfOthers) || (mistake !== null && isMistake === null) ? null : true
}
