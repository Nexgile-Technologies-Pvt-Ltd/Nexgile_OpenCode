/** The rows of the triggers of a package: they follow its active release, in the same transaction. */
import type { AgentPackage, Trigger } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/index.ts'
import { type AreaTx, endTriggers, type LineLimit, putTrigger, type TriggerRow } from '../store/index.ts'

/** The name of a trigger in its area, also in the address of an event: `refunds.refund.order-returned`. No id of a package holds a dot. */
export const triggerId = (packageName: string, workflow: string, trigger: string): string => `${packageName}.${workflow}.${trigger}`

/** The part of `triggerId` that the file of the workflow has. */
export const nameInFile = ({ id }: Pick<TriggerRow, 'id'>): string => id.slice(id.lastIndexOf('.') + 1)

function settingsOf(trigger: Trigger): JsonObject {
  const { at_once: atOnce, per_hour: perHour } = trigger.limit ?? {}
  return {
    ...(trigger.title !== undefined && { title: trigger.title }), ...(atOnce !== undefined && { atOnce }), ...(perHour !== undefined && { perHour }),
    ...(trigger.kind === 'event' && { proof: trigger.proof }),
  }
}

export function limitOf({ settings }: Pick<TriggerRow, 'settings'>): LineLimit {
  const { atOnce, perHour } = settings
  return { atOnce: typeof atOnce === 'number' ? atOnce : null, perHour: typeof perHour === 'number' ? perHour : null }
}

export const hasLimit = (row: Pick<TriggerRow, 'settings'>): boolean => Object.values(limitOf(row)).some((limit) => limit !== null)

/** New starts go by this package from now on. Null: no release of it is active any more. */
export async function followRelease(tx: AreaTx, packageName: string, pkg: AgentPackage | null, now: Date): Promise<void> {
  const stay: string[] = []
  for (const workflow of Object.values(pkg?.workflows ?? {})) {
    for (const trigger of workflow.triggers) {
      const id = triggerId(packageName, workflow.id, trigger.id)
      await putTrigger(tx, { id, package: packageName, workflow: workflow.id, kind: trigger.kind, settings: settingsOf(trigger), nextAt: null, at: now })
      stay.push(id)
    }
  }
  await endTriggers(tx, packageName, stay, now)
}
