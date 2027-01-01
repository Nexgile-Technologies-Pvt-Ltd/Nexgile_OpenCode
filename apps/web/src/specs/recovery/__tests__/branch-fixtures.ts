/** WHL-3 test data: a run whose tree is written by several agents at once, and the service that answers for it. */
import type { RecoveryArea, RecoveryRun } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { EDDIE, uid } from '../../parity/__tests__/fixtures'
import { area, AT, run } from './fixtures'
import { refusedWith } from './tree-fixtures'

type Branch = NonNullable<RecoveryArea['branch']>
export const branchOf = (over: Partial<Branch> = {}): Branch => ({ features: 3, pages: { all: 6, written: 2 }, now: { title: 'Returns', kind: 'feature', begun: true }, workedMs: 540_000, maxCostUsd: null, ...over })
/** A branch that an agent writes now. */
export const branch = (n: number, over: Partial<RecoveryArea> = {}, of: Partial<Branch> = {}): RecoveryArea =>
  area(n, { state: 'running', name: `Part ${n}`, costUsd: 0.4, documents: 2, chatId: uid(300 + n), chatOf: EDDIE, startedAt: AT, branch: branchOf(of), ...over })
export const branchRun = (over: Partial<RecoveryRun> = {}): RecoveryRun => run({ way: 'tree', treeVersion: 3, atOnce: { now: 6, most: 6, why: null }, ...over })

export class BranchService {
  areas: RecoveryArea[] = [
    branch(1),
    branch(2, {}, { now: { title: 'Orders', kind: 'system_design', begun: false } }),
    branch(3, { state: 'waiting', costUsd: 0, documents: 0, startedAt: null }, { pages: { all: 4, written: 0 }, now: { title: 'Search', kind: 'feature', begun: false }, workedMs: 0 }),
    branch(4, { state: 'failed', lastError: 'branch_budget', costUsd: 0.5, tries: 1 }, { maxCostUsd: 0.5, now: { title: 'Stock', kind: 'feature', begun: false } }),
  ]
  over: Partial<RecoveryRun> = {}
  readonly calls: Array<{ name: string; body?: unknown }> = []
  /** What the next change of a branch waits for, or how it is refused. */
  before: () => Promise<void> | void = () => {}

  /** What somebody else made of the run a moment before the next press of Pause or Continue. */
  faster: Partial<RecoveryRun> | null = null

  constructor(private readonly mayPlan = true) {}

  get now(): RecoveryRun {
    const count = (state: RecoveryArea['state']) => this.areas.filter((a) => a.state === state).length
    const areas = { waiting: count('waiting'), running: count('running'), done: count('done'), failed: count('failed'), left_out: count('left_out') }
    return branchRun({ areas, areasMark: this.areas.map((a) => a.version).join('.'), allowed: this.mayPlan ? ['plan', 'pause', 'stop'] : [], ...this.over })
  }
  set(position: number, over: Partial<RecoveryArea>): void {
    this.areas = this.areas.map((a) => (a.position === position ? { ...a, ...over, version: a.version + 1 } : a))
  }

  private async answer(name: string, params: Record<string, string>, body: Record<string, unknown>): Promise<unknown> {
    if (name === 'specs.recovery.get') return this.now
    if (name === 'specs.recovery.areas') return { items: this.areas, next: null }
    if (name === 'specs.recovery.pause' || name === 'specs.recovery.continue' || name === 'specs.recovery.stop') {
      await this.before()
      if (this.faster) {
        this.over = this.faster
        this.faster = null
        throw refusedWith('conflict', 'recovery_state')
      }
      this.over = name === 'specs.recovery.pause' ? { state: 'paused', pause: 'person', allowed: ['continue', 'stop'] } : name === 'specs.recovery.stop' ? { state: 'stopped', allowed: [] } : {}
      return this.now
    }
    if (name === 'specs.recovery.setBudget') {
      this.over = { ...this.over, budgetUsd: body.budgetUsd as number }
      return this.now
    }
    // what else the page reads is not of this test
    if (name !== 'specs.recovery.updateArea') return new Promise(() => {})
    await this.before()
    const one = this.areas.find((a) => a.id === params.areaId)!
    if (body.version !== one.version) throw refusedWith('version_conflict')
    const limit = body.maxCostUsd as number | null | undefined
    if (limit != null && limit <= one.costUsd) throw refusedWith('conflict', 'recovery_branch_budget')
    this.set(one.position, {
      ...(body.stopped ? { state: 'failed', lastError: 'canceled' } : body.leftOut === false ? { state: 'waiting', lastError: null, tries: 0 } : {}),
      ...(limit === undefined ? {} : { branch: { ...one.branch!, maxCostUsd: limit } }),
    })
    return this.areas.find((a) => a.id === params.areaId)
  }
  readonly client = {
    call: (name: string, input: { params: Record<string, string>; body?: Record<string, unknown> }) => {
      this.calls.push({ name, body: input.body })
      return this.answer(name, input.params, input.body ?? {})
    },
  } as unknown as SpecsClient
}
