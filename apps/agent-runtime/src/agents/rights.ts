/** What an agent may do, as facts of its package. The pages make sentences of them, in the language of the reader. */
import { type Action, addedUpIn, type Approval, connectionsOfRead, durationMs, knownPlaceIn, needsApproval, promptReadsOf, toolOf } from '@nexgile/agent-spec/schema'
import { canEverAllow, policyHeads } from '@nexgile/agent-spec/policy'
import type { AgentInUse, Named } from './in-use.ts'
import type { ShownLimit, UsedLimits } from './limits.ts'

export interface ToolRight extends Named {
  kind: 'read' | 'action' | 'rule'
  description: string | null
  /** The connection by the name of the package, and the one of the area behind it. Null for a rule, and `account` for a connection that nobody gave it. */
  connection: string | null
  account: string | null
  /** The further sources of a read that asks several in one question, each with the same two names. */
  also: Array<{ connection: string; account: string | null }>
  /** Only for its helpers: it cannot use it itself. */
  isForHelpers: boolean
  /** No policy of the package allows it, so the gateway refuses it always. */
  isRefused: boolean
  /** Of an action. */
  change: {
    effect: Action['effect']
    /** The action that takes it back. */
    undo: Named | null
    /** Null: nobody has to say yes. `when`: `always`, or the condition of the package. */
    approval: { when: string; by: string; people: number; inParts: PartsInUse | null; asBefore: PlaceInUse | null; neverBy: string[] } | null
    limits: ShownLimit[]
    /** Why it has no limit. */
    noLimit: string | null
  } | null
}

/** Small ones are added up, and a person is asked when they are more than `over` together. `same`: what belongs together, as the package has it. */
interface PartsInUse {
  over: string
  currency: string | null
  withinMs: number
  same: string[]
}

/** Somebody is asked when it goes somewhere else than before. `to` and `for`: where it goes and for whom, as the package has it. */
interface PlaceInUse {
  to: string[]
  for: string[]
  withinMs: number
  /** Somebody is asked about the first one too. */
  asksFirst: boolean
}

const placeOf = (approval: Approval): PlaceInUse | null => {
  const place = knownPlaceIn(approval)
  return place ? { to: place.to, for: place.for, withinMs: durationMs(place.within)!, asksFirst: place.first !== 'fine' } : null
}
const partsOf = (approval: Approval): PartsInUse | null => {
  const parts = addedUpIn(approval)
  return parts ? { over: parts.over, currency: parts.currency ?? null, withinMs: durationMs(parts.within)!, same: parts.same } : null
}
const approvalOf = (approval: Approval) => (needsApproval(approval) ? { when: approval.when, by: approval.by, people: approval.people ?? 1, inParts: partsOf(approval), asBefore: placeOf(approval), neverBy: approval.never_by ?? [] } : null)
const roleOf = (by: string): string => by.replace(/^role:/, '')

export function rightsOf(one: AgentInUse, limits: UsedLimits, accounts: Readonly<Record<string, string>> | null): ToolRight[] {
  const { agent, pkg } = one
  const heads = Object.values(pkg.policies).flatMap((text) => {
    const read = policyHeads(text)
    return read.ok ? read.policies : []
  })
  const own = new Set([...agent.tools, ...promptReadsOf(agent)])
  return [...new Set([...own, ...(agent.team?.tools ?? [])])].flatMap((ref): ToolRight[] => {
    const { kind, id } = toolOf(ref)
    const isForHelpers = !own.has(ref)
    if (kind === 'rule') {
      const rule = pkg.rules[id]
      return rule ? [{ kind, id, title: rule.title, description: rule.description ?? null, connection: null, account: null, also: [], isForHelpers, isRefused: false, change: null }] : []
    }
    const tool = kind === 'read' ? pkg.reads[id] : pkg.actions[id]
    if (!tool) return []
    const at = (connection: string) => ({ connection, account: accounts && Object.hasOwn(accounts, connection) ? accounts[connection]! : null })
    const base = {
      id, title: tool.title, description: tool.description ?? null, isForHelpers, ...at(tool.connection),
      also: kind === 'read' ? connectionsOfRead(pkg.reads[id]!).filter((connection) => connection !== tool.connection).map(at) : [],
      isRefused: canEverAllow(heads, { type: 'Agent', id: agent.id }, id).isRefused,
    }
    if (kind === 'read') return [{ kind, ...base, change: null }]
    const action = pkg.actions[id]!
    const undo = action.undo === null ? null : pkg.actions[action.undo]
    const approval = approvalOf(action.approval)
    return [{
      kind, ...base,
      change: {
        effect: action.effect,
        undo: undo ? { id: undo.id, title: undo.title } : null,
        approval: approval && { ...approval, by: roleOf(approval.by) },
        limits: limits.of(one, action),
        noLimit: !Array.isArray(action.limit) && 'reason' in action.limit ? action.limit.reason : null,
      },
    }]
  })
}
