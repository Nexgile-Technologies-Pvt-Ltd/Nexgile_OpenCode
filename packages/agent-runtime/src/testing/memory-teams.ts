/** What the agents of a case share, in memory (TMS-1): the budgets, and the right to change an object. */
import { type Budgets, type CallUse, fits, type SharedBudget, type Taken, together } from '../agent-step/budget.ts'
import type { RunScope } from '../contracts/index.ts'
import type { RightAnswer, WriteRights, Writer } from '../teams/rights.ts'

export class MemoryBudgets implements Budgets {
  /** The calls of each budget, by `<run> <key>`: what each one took, and what it used once it is settled. */
  readonly calls = new Map<string, Map<string, { most: CallUse; until: number; used: CallUse | null }>>()

  constructor(private readonly clock: { now(): Date }) {}

  async take({ budgets, most, lastsMs }: Parameters<Budgets['take']>[0]): Promise<Taken> {
    const now = this.clock.now().getTime()
    const no = together(budgets.map((budget) => fits(budget, this.stateOf(budget, now), most)))
    if (no) return no
    const id = Bun.randomUUIDv7()
    for (const budget of budgets) this.of(budget).set(id, { most: { ...most }, until: now + lastsMs, used: null })
    return { kind: 'taken', id }
  }

  async settle(_areaId: string, id: string, used: CallUse): Promise<void> {
    for (const calls of this.calls.values()) {
      const call = calls.get(id)
      if (call) call.used ??= used
    }
  }

  /** What was taken from a budget, and what of that belongs to calls at work. */
  stateOf(budget: Pick<SharedBudget, 'runId' | 'key'>, now = this.clock.now().getTime()): Parameters<typeof fits>[1] {
    const state = { cost: 0, tokens: 0, open: { cost: 0, tokens: 0 } }
    for (const { most, until, used } of this.of(budget).values()) {
      state.cost += (used ?? most).cost
      state.tokens += (used ?? most).tokens
      if (used !== null || until <= now) continue
      state.open.cost += most.cost
      state.open.tokens += most.tokens
    }
    return state
  }

  private of({ runId, key }: Pick<SharedBudget, 'runId' | 'key'>) {
    const place = `${runId} ${key}`
    if (!this.calls.has(place)) this.calls.set(place, new Map())
    return this.calls.get(place)!
  }
}

/** Knows no end of a step or of a run: `free` says that a case is over. */
export class MemoryRights implements WriteRights {
  /** By `<case> <object>`. */
  private readonly rows = new Map<string, { agentId: string; step: string; given: { agentId: string; step: string } | null }>()

  async take({ scope, step, agentId, calledBy }: Writer, object: string): Promise<RightAnswer> {
    const row = this.rows.get(`${scope.caseId} ${object}`)
    if (calledBy !== null) return row?.given?.step === step && row.given.agentId === agentId ? { has: true } : { has: false, object, holder: holderOf(row) }
    if (row && (row.agentId !== agentId || row.given)) return { has: false, object, holder: holderOf(row) }
    if (!row) this.rows.set(`${scope.caseId} ${object}`, { agentId, step, given: null })
    return { has: true }
  }

  async give({ scope, step, agentId }: Writer, to: { agentId: string; step: string }, objects: readonly string[]): Promise<RightAnswer> {
    for (const object of objects) {
      const row = this.rows.get(`${scope.caseId} ${object}`)
      if (row && (row.agentId !== agentId || (row.given && row.given.step !== to.step))) return { has: false, object, holder: holderOf(row) }
    }
    for (const object of objects) this.rows.set(`${scope.caseId} ${object}`, { agentId, step, given: { ...to } })
    return { has: true }
  }

  async takeBack({ caseId }: RunScope, helperStep: string): Promise<void> {
    for (const [place, row] of this.rows) if (place.startsWith(`${caseId} `) && row.given?.step === helperStep) row.given = null
  }

  free(caseId: string): void {
    for (const place of this.rows.keys()) if (place.startsWith(`${caseId} `)) this.rows.delete(place)
  }
}

const holderOf = (row: { agentId: string; given: { agentId: string } | null } | undefined): string | null => row?.given?.agentId ?? row?.agentId ?? null
