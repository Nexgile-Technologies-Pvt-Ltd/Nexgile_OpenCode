/** What the rules of the organisation and of the units above a project say about its releases (ORG-3, docs/agents/units.md#rules-from-above). */
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import type { OrgTx } from '@nexgile/db'
import type { StudioUnitHolds } from '@nexgile/platform-client'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { LocksEnv } from '../locks/check.ts'
import type { ProjectRow } from '../projects/store.ts'
import { peopleOf } from '../units/people-store.ts'
import { EVERYTHING, mayConnect } from '../units/rules-store.ts'
import { rulesFor } from '../units/rules.ts'
import { namesOf } from '../units/store.ts'
import type { ReleaseFacts } from './needs.ts'

export interface UnitSays {
  holds: StudioUnitHolds
  /** Somebody with a place in this unit or below it approves. `name` null: the reader does not see the unit. */
  approverOf: { id: string; name: string | null } | null
}

export async function saysOf({ orgRulesHold }: Pick<LocksEnv, 'orgRulesHold'>, tx: OrgTx, { unitId }: Pick<ProjectRow, 'unitId'>): Promise<UnitSays> {
  const holds = orgRulesHold(tx.orgId) ? await rulesFor(tx, unitId) : EVERYTHING
  return { holds, approverOf: holds.approverOf && { id: holds.approverOf.id, name: (await namesOf(tx, [holds.approverOf.id]))[0]?.name ?? null } }
}

/** Whether the person has a place in the unit of which somebody has to approve. Yes, when there is no such rule. */
export async function isOfUnit(tx: OrgTx, userId: string, unit: UnitSays['approverOf']): Promise<boolean> {
  if (!unit) return true
  const [row] = await tx.named('studio.releases.is_of_unit')`select 1 from ${peopleOf(tx, unit.id)} people where people.id = ${userId}`
  return row !== undefined
}

export async function requireOfUnit(tx: OrgTx, userId: string, unit: UnitSays['approverOf'], target: Record<string, string>): Promise<void> {
  if (await isOfUnit(tx, userId, unit)) return
  throw new AuthzRefusal('studio.release.approve', 'other_unit', 'forbidden', {
    message: `A rule wants somebody of ${unit!.name ? `"${unit!.name}"` : 'the unit of this project'} to approve this, and you have no place there.`, details: { reason: 'other_unit' }, target,
  })
}

const NAMES: ReadonlyMap<string, string> = new Map(SUMMARIES.map(({ id, name }) => [id, name]))

/** The ready connections of a package that are not allowed. Null: it has none, or nobody made a rule about connections. */
export function connectionsIn({ holds }: UnitSays, apps: readonly string[]): ReleaseFacts['connections'] {
  if (apps.length === 0 || (holds.connections.only === null && holds.connections.not.length === 0)) return null
  return { refused: apps.filter((id) => !mayConnect(holds, id)).map((id) => NAMES.get(id) ?? id), total: apps.length }
}
