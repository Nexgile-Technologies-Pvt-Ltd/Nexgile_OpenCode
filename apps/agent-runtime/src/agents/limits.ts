/** How much of the limits of an action is used now. The counters are those of the ledger, so it is what the gateway goes by. */
import { limitNames } from '@nexgile/agent-runtime/gateway'
import { windowOf } from '@nexgile/agent-runtime/ledger'
import { type AreaTx, listUsedLimits } from '@nexgile/agent-runtime/store'
import { type Action, type CountLimit, limitsOf, type SumLimit } from '@nexgile/agent-spec/schema'
import type { AgentInUse } from './in-use.ts'

/** From this part on, people are told. */
const NEAR = 0.8

export interface ShownLimit {
  per: SumLimit['per']
  for: SumLimit['for']
  /** Null: it counts how often it happens. */
  currency: string | null
  max: string
  /** The most that one of them has used: this agent, one of its workflows, one person, the area. Null for the limit of a case, which has no time of its own. */
  used: string | null
  /** For a workflow, which one it is. */
  workflow: string | null
  /** When the count begins again. */
  until: Date | null
  isNear: boolean
  isFull: boolean
}

export interface UsedLimits {
  /** The limits of an action, as they are for this agent. */
  of(one: AgentInUse, action: Action): ShownLimit[]
}

const PER = ['hour', 'day', 'week', 'month'] as const

/** What the counters of the area say at this moment, read once for all its agents. */
export async function readUsedLimits(tx: AreaTx, now: Date, timeZone: string): Promise<UsedLimits> {
  const windows = new Map(PER.map((per) => [per, windowOf(per, now, timeZone, null)]))
  const used = new Map<string, string>()
  const byPeople = new Map<string, string>()
  for (const { limit, used: amount } of await listUsedLimits(tx, [...windows.values()].map(({ key }) => key))) {
    used.set(limit, amount)
    const at = limit.indexOf('/person:')
    if (at < 0) continue
    const name = limit.slice(0, at)
    if (Number(amount) > Number(byPeople.get(name) ?? '0')) byPeople.set(name, amount)
  }

  const most = (name: string, one: AgentInUse, whose: SumLimit['for']): { amount: string; workflow: string | null } => {
    if (whose === 'agent') return { amount: used.get(`${name}/agent:${one.agent.id}`) ?? '0', workflow: null }
    if (whose === 'area') return { amount: used.get(`${name}/area:${tx.area}`) ?? '0', workflow: null }
    if (whose === 'person') return { amount: byPeople.get(name) ?? '0', workflow: null }
    let found: { amount: string; workflow: string | null } = { amount: '0', workflow: null }
    for (const { id } of one.workflows) {
      const amount = used.get(`${name}/workflow:${id}`) ?? '0'
      if (Number(amount) > Number(found.amount)) found = { amount, workflow: id }
    }
    return found
  }
  const shown = (one: AgentInUse, limit: SumLimit | CountLimit, name: string): ShownLimit => {
    const base = { per: limit.per, for: limit.for, currency: 'currency' in limit ? limit.currency : null, max: String(limit.max) }
    if (limit.per === 'case') return { ...base, used: null, workflow: null, until: null, isNear: false, isFull: false }
    const { amount, workflow } = most(name, one, limit.for)
    // only for a warning; the ledger itself counts in whole decimals
    const part = Number(amount) / Number(limit.max)
    return { ...base, used: amount, workflow, until: windows.get(limit.per)!.end, isNear: part >= NEAR, isFull: part >= 1 }
  }
  return {
    of(one, action) {
      const limits = limitsOf(action)
      const names = limitNames(one.pkg.manifest.name, action.id, limits)
      return limits.map((limit, index) => shown(one, limit, names[index]!))
    },
  }
}
