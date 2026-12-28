/** The rows of the triggers of a package, and of its agents that people can talk with: they follow its active release, in the same transaction. */
import { chatAgents } from '@nexgile/agent-spec/chats'
import type { AgentPackage, AppTrigger, Trigger } from '@nexgile/agent-spec/schema'
import type { AppStartWanted, JsonObject } from '../contracts/index.ts'
import { type AreaTx, endAppStarts, endTriggers, type LineLimit, goOnWithAppStart, listTriggers, putAppStart, putChatAgents, putTrigger, type TriggerRow } from '../store/index.ts'
import { nextTime, type Schedule } from './schedule.ts'

/** The name of a trigger in its area, also in the address of an event: `refunds.refund.order-returned`. No id of a package holds a dot. */
export const triggerId = (packageName: string, workflow: string, trigger: string): string => `${packageName}.${workflow}.${trigger}`

/** The part of `triggerId` that the file of the workflow has. */
export const nameInFile = ({ id }: Pick<TriggerRow, 'id'>): string => id.slice(id.lastIndexOf('.') + 1)

/** People have the role `employee`, and the files name it `role:employee`. */
const roleName = (role: string): string => role.replace(/^role:/, '')

function settingsOf(trigger: Trigger, zone: string, pkg: AgentPackage): JsonObject {
  const { at_once: atOnce, per_hour: perHour } = trigger.limit ?? {}
  return {
    ...(trigger.title !== undefined && { title: trigger.title }), ...(atOnce !== undefined && { atOnce }), ...(perHour !== undefined && { perHour }),
    ...(trigger.kind === 'manual' && trigger.open_to && { openTo: trigger.open_to.map(roleName) }),
    ...(trigger.kind === 'event' && { proof: trigger.proof }),
    ...(trigger.kind === 'app' && { app: appIn(trigger, pkg) as unknown as JsonObject }),
    ...(trigger.kind === 'schedule' && { cron: trigger.cron, timeZone: trigger.time_zone ?? zone, whenMissed: trigger.when_missed ?? 'once' }),
  }
}

const appIn = ({ connection, start, version, with: chosen = {} }: AppTrigger, pkg: AgentPackage): AppStartWanted => ({ connection, app: pkg.connections?.connections[connection]?.app ?? '', start, version, chosen: chosen as JsonObject })
/** What a start of the kind `app` waits for. Null for one of another kind. */
export const appStartOf = ({ kind, settings: { app } }: Pick<TriggerRow, 'kind' | 'settings'>): AppStartWanted | null => (kind === 'app' ? (app as unknown as AppStartWanted) : null)

/** The same thing has to happen for both, in the same place. */
const isSameApp = ({ version: _, ...a }: AppStartWanted, { version: __, ...b }: AppStartWanted): boolean => Bun.deepEquals(a, b, true)

export function limitOf({ settings }: Pick<TriggerRow, 'settings'>): LineLimit {
  const { atOnce, perHour } = settings
  return { atOnce: typeof atOnce === 'number' ? atOnce : null, perHour: typeof perHour === 'number' ? perHour : null }
}

/** The roles whose people may use this start beside the operators and the builders of the area. */
export function openToOf({ settings: { openTo } }: Pick<TriggerRow, 'settings'>): string[] {
  return Array.isArray(openTo) ? openTo.map(String) : []
}

export const isOpenToOne = (row: Pick<TriggerRow, 'settings'>, roles: Iterable<string>): boolean => {
  const open = openToOf(row)
  return [...roles].some((role) => open.includes(role))
}

export const hasLimit = (row: Pick<TriggerRow, 'settings'>): boolean => Object.values(limitOf(row)).some((limit) => limit !== null)

/** The times of a trigger of the kind `schedule`, and whether it starts nothing when the time is over. */
export function scheduleOf({ settings: { cron, timeZone, whenMissed } }: Pick<TriggerRow, 'settings'>): Schedule & { isNeverLate: boolean } {
  return { cron: String(cron), timeZone: String(timeZone), isNeverLate: whenMissed === 'never' }
}

/** New starts go by this package from now on. Null: no release of it is active any more. */
export async function followRelease(tx: AreaTx, packageName: string, pkg: AgentPackage | null, now: Date): Promise<void> {
  const stay: string[] = []
  const asked: string[] = []
  const before = new Map((await listTriggers(tx, packageName)).map((row) => [row.id, row]))
  for (const workflow of Object.values(pkg?.workflows ?? {})) {
    for (const trigger of workflow.triggers) {
      const id = triggerId(packageName, workflow.id, trigger.id)
      const settings = settingsOf(trigger, workflow.time_zone, pkg!)
      const nextAt = trigger.kind === 'schedule' ? nextOf({ settings }, before.get(id), now) : null
      await putTrigger(tx, { id, package: packageName, workflow: workflow.id, kind: trigger.kind, settings, nextAt, at: now })
      stay.push(id)
      if (trigger.kind !== 'app') continue
      const [old, wanted] = [before.get(id), appStartOf({ kind: 'app', settings })!]
      const had = old && appStartOf(old)
      // nothing of what happened before begins work, and nothing that happens while a new release comes is forgotten
      if (had && isSameApp(had, wanted)) await goOnWithAppStart(tx, { triggerId: id, isNewVersion: had.version !== wanted.version, at: now })
      else await putAppStart(tx, { triggerId: id, since: now })
      asked.push(id)
    }
  }
  await endAppStarts(tx, packageName, asked)
  await endTriggers(tx, packageName, stay, now)
  const talks = pkg ? chatAgents(pkg) : []
  await putChatAgents(tx, packageName, talks.map(({ id, title, description, chat }) => ({ agent: id, title, description: description ?? null, openTo: chat.open_to.map(roleName) })))
}

/** With the same times as before, a time that is due stays due: the program may just begin, with a new release. Other times count from now on. */
function nextOf(row: Pick<TriggerRow, 'settings'>, before: TriggerRow | undefined, now: Date): Date | null {
  const schedule = scheduleOf(row)
  const old = before?.kind === 'schedule' ? scheduleOf(before) : null
  return (old?.cron === schedule.cron && old.timeZone === schedule.timeZone ? before!.nextAt : null) ?? nextTime(schedule, now)
}
