/** The rows of the triggers of a package, and of its agents that people can talk with: they follow its active release, in the same transaction. */
import { chatAgentOf, chatAgents } from '@nexgile/agent-spec/chats'
import type { AgentPackage, AppTrigger, Trigger } from '@nexgile/agent-spec/schema'
import { personNeedOf } from '@nexgile/agent-spec/changes'
import { holdsFile } from '@nexgile/agent-spec/program-code'
import type { AppStartWanted, JsonObject } from '../contracts/index.ts'
import { type EventAddress, OLD_SECRET_MS } from '../event-addresses/setting.ts'
import { type AreaSchedule, CALL_PACKAGE, type CallTrouble, isCallId, isOwnSchedule, keyOfSchedule, type ScheduleCall, troubleInWords, wayOfCall } from '../schedules/index.ts'
import { releaseOfCall } from '../schedules/call-release.ts'
import { ofPackage } from '../series/setting.ts'
import {
  addRelease, addTrouble, type AreaTx, deleteEventSecrets, deleteTrouble, endAppStarts, endTriggers, findReleaseByDigest, type LineLimit, goOnWithAppStart, holdArea, holdEventAddresses, holdSchedules, isWorkflowThere, letEventSecretsEnd, listTriggers, putAppStart, putAreaSchedule, putChatAgents, putEventAddress, putTrigger, type ReleaseRow, type TriggerRow,
} from '../store/index.ts'
import { nextTime, type Schedule } from './schedule.ts'

/** The name of a trigger in its area, also in the address of an event: `refunds.refund.order-returned`. No id of a package holds a dot. */
export const triggerId = (packageName: string, workflow: string, trigger: string): string => `${packageName}.${workflow}.${trigger}`

/** The part of `triggerId` that the file of the workflow has. */
export const nameInFile = ({ id }: Pick<TriggerRow, 'id'>): string => id.slice(id.lastIndexOf('.') + 1)

/** People have the role `employee`, and the files name it `role:employee`. */
const roleName = (role: string): string => role.replace(/^role:/, '')

/** What stands in the row of a trigger: what its package says, as far as a start needs it at once. */
export function packageSettings(trigger: Trigger, zone: string, pkg: AgentPackage): JsonObject {
  const { at_once: atOnce, per_hour: perHour, in_a_row: inARow, per_sender: perSender } = (trigger.limit ?? {}) as NonNullable<AppTrigger['limit']>
  return {
    ...(trigger.title !== undefined && { title: trigger.title }), ...(atOnce !== undefined && { atOnce }), ...(perHour !== undefined && { perHour }), ...(inARow !== undefined && { inARow }), ...(perSender !== undefined && { perSender }),
    ...(trigger.kind === 'manual' && trigger.open_to && { openTo: trigger.open_to.map(roleName) }),
    ...(trigger.kind === 'event' && { proof: trigger.proof }),
    ...(trigger.kind === 'app' && { app: appIn(trigger, pkg) as unknown as JsonObject }),
    ...(trigger.kind === 'schedule' && { cron: trigger.cron, timeZone: trigger.time_zone ?? zone, whenMissed: trigger.when_missed ?? 'once' }),
    ...('thanks' in trigger && trigger.thanks === 'nothing' && { thanks: trigger.thanks }),
    ...('try_again' in trigger && trigger.try_again && { tryAgain: ofPackage(trigger.try_again) }),
  }
}

const appIn = ({ connection, start, version, with: chosen = {} }: AppTrigger, pkg: AgentPackage): AppStartWanted => ({ connection, app: pkg.connections?.connections[connection]?.app ?? '', start, version, chosen: chosen as JsonObject })
/** What a start of the kind `app` waits for. Null for one of another kind. */
export const appStartOf = ({ kind, settings: { app } }: Pick<TriggerRow, 'kind' | 'settings'>): AppStartWanted | null => (kind === 'app' ? (app as unknown as AppStartWanted) : null)

/** The same thing has to happen for both, in the same place. */
const isSameApp = ({ version: _, ...a }: AppStartWanted, { version: __, ...b }: AppStartWanted): boolean => Bun.deepEquals(a, b, true)

/** What the area says about a schedule. */
export const areaPartOf = ({ byArea }: Pick<TriggerRow, 'byArea'>): AreaSchedule | null => byArea as AreaSchedule | null
/** What the area says about the address of an event. */
export const addressPartOf = ({ byArea }: Pick<TriggerRow, 'byArea'>): EventAddress | null => byArea as EventAddress | null
/** One that the area has made: no file has a start of this name. */
export const isOwn = ({ id }: Pick<TriggerRow, 'id'>): boolean => isOwnSchedule(keyOfSchedule(id))

type WithLimit = Pick<TriggerRow, 'settings' | 'byArea'>
/** Of the package. An area that lets a start wait for the last run makes it stricter, and never looser. */
export function limitOf({ settings, byArea }: WithLimit): LineLimit {
  const { atOnce, perHour } = settings
  const waits = areaPartOf({ byArea })?.whileRunning === 'wait'
  return { atOnce: waits ? 1 : typeof atOnce === 'number' ? atOnce : null, perHour: typeof perHour === 'number' ? perHour : null, ...(waits && { keepsForTries: true }) }
}

/** The most runs in a row about the same thing, as the package says it. Null: it does not. */
export const inARowOf = ({ settings: { inARow } }: Pick<TriggerRow, 'settings'>): number | null => (typeof inARow === 'number' ? inARow : null)

/** The most starts in an hour from the same sender, before a person looks. Null: there is no limit. */
export const perSenderOf = ({ settings: { perSender } }: Pick<TriggerRow, 'settings'>): number | null => (typeof perSender === 'number' ? perSender : null)

/** The roles whose people may use this start beside the operators and the builders of the area. */
export function openToOf({ settings: { openTo } }: Pick<TriggerRow, 'settings'>): string[] {
  return Array.isArray(openTo) ? openTo.map(String) : []
}

export const isOpenToOne = (row: Pick<TriggerRow, 'settings'>, roles: Iterable<string>): boolean => {
  const open = openToOf(row)
  return [...roles].some((role) => open.includes(role))
}

export const hasLimit = (row: WithLimit): boolean => Object.values(limitOf(row)).some((limit) => limit !== null)

/** What becomes of starts that nobody made in time: none of them, the last one, or all up to a number. */
export type CatchUp = 'none' | 'last' | { all: number }

/** The times of a trigger of the kind `schedule`, as the area has them, and what becomes of those that were missed. */
export function scheduleOf({ settings: { cron, timeZone, whenMissed }, byArea }: Pick<TriggerRow, 'settings' | 'byArea'>): Schedule & { catchUp: CatchUp } {
  const own = areaPartOf({ byArea })
  return { cron: own?.at ?? String(cron), timeZone: own?.timeZone ?? String(timeZone), ...(own?.leaveOut && { leaveOut: own.leaveOut }), catchUp: own?.catchUp ?? (whenMissed === 'never' ? 'none' : 'last') }
}

/** That of a conversation begins with the words of a person, and nothing else can start it: no list has it. */
const isOfPackage = (pkg: AgentPackage, workflow: string): boolean => Object.hasOwn(pkg.workflows, workflow) && chatAgentOf(workflow) === null

/** Why the clock cannot start a workflow that the area has chosen for a schedule of its own, or null. */
export function whyNotByClock(pkg: AgentPackage, workflow: string): 'no_such_workflow' | 'only_by_events' | 'needs_person' | 'needs_file' | null {
  if (!isOfPackage(pkg, workflow)) return 'no_such_workflow'
  // what an event brings along, nobody can write into a form
  if (!pkg.workflows[workflow]!.triggers.some(({ kind }) => kind !== 'event' && kind !== 'app')) return 'only_by_events'
  if (personNeedOf(pkg, workflow) !== null) return 'needs_person'
  const { properties = {}, required = [] } = pkg.workflows[workflow]!.input ?? {}
  // nobody hands in a file when the time comes, and a form has none to keep
  return required.some((name) => properties[name]!.nullable !== true && holdsFile(properties[name]!)) ? 'needs_file' : null
}

/** Why no event can start a workflow that the area has chosen for an address of its own, or null. */
export function whyNotByEvent(pkg: AgentPackage, workflow: string): 'no_such_workflow' | 'needs_person' | null {
  if (!isOfPackage(pkg, workflow)) return 'no_such_workflow'
  return personNeedOf(pkg, workflow) === null ? null : 'needs_person'
}

/** New starts go by this package from now on. Null: no release of it is active any more. */
export async function followRelease(tx: AreaTx, packageName: string, pkg: AgentPackage | null, now: Date): Promise<void> {
  // before the starts, as whoever brings the settings of the area here does: otherwise the two wait for each other
  await holdArea(tx)
  const stay: string[] = []
  const asked: string[] = []
  const before = new Map((await listTriggers(tx, packageName)).map((row) => [row.id, row]))
  // also those whose workflow a release before did not have
  const ofArea = new Map((await holdSchedules(tx, { package: packageName })).filter(({ byArea }) => byArea !== null).map((row) => [row.id, row]))
  for (const workflow of Object.values(pkg?.workflows ?? {})) {
    for (const trigger of workflow.triggers) {
      const id = triggerId(packageName, workflow.id, trigger.id)
      const settings = packageSettings(trigger, workflow.time_zone, pkg!)
      const nextAt = trigger.kind === 'schedule' ? nextOf({ settings, byArea: ofArea.get(id)?.byArea ?? null }, before.get(id), now) : null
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
  for (const [id, row] of ofArea) {
    if (isOwn(row) && pkg && whyNotByClock(pkg, row.workflow) === null) {
      await putAreaSchedule(tx, { ...row, goneAt: null, nextAt: nextOf(row, before.get(id), now), at: now })
      stay.push(id)
    }
    if (stay.includes(id)) await deleteTrouble(tx, { code: WORKFLOW_GONE, about: { trigger: id } })
    else if (row.goneAt === null) await addTrouble(tx, { code: WORKFLOW_GONE, about: { trigger: id }, message: goneWords(row, pkg), at: now })
  }
  for (const row of await holdEventAddresses(tx, { package: packageName })) {
    if (row.byArea === null) continue
    if (isOwn(row) && pkg && whyNotByEvent(pkg, row.workflow) === null) {
      await putEventAddress(tx, { ...row, goneAt: null, at: now })
      stay.push(row.id)
    }
    if (stay.includes(row.id)) await deleteTrouble(tx, { code: ADDRESS_GONE, about: { trigger: row.id } })
    else if (row.goneAt === null) await addTrouble(tx, { code: ADDRESS_GONE, about: { trigger: row.id }, message: addressGoneWords(row, pkg), at: now })
  }
  await endAppStarts(tx, packageName, asked)
  await endTriggers(tx, packageName, stay, now)
  const talks = pkg ? chatAgents(pkg) : []
  await putChatAgents(tx, packageName, talks.map(({ id, title, description, chat }) => ({ agent: id, title, description: description ?? null, openTo: chat.open_to.map(roleName) })))
}

/** A schedule or an address for events that the area has made. */
export interface OfArea {
  kind: 'schedule' | 'event_address'
  id: string
  title: string | null
  workflow: string
}
/** Which of those that work now would stand still if new runs of the package took this release, or none. It is what `followRelease` would do, before anybody does it. */
export async function stillWithout(tx: AreaTx, packageName: string, pkg: AgentPackage | null): Promise<OfArea[]> {
  return (await listTriggers(tx, packageName)).flatMap((row): OfArea[] => {
    if (!isOwn(row) || row.byArea === null || (row.kind !== 'schedule' && row.kind !== 'event')) return []
    const goesOn = pkg !== null && (row.kind === 'schedule' ? whyNotByClock(pkg, row.workflow) : whyNotByEvent(pkg, row.workflow)) === null
    return goesOn ? [] : [{ kind: row.kind === 'schedule' ? 'schedule' : 'event_address', id: row.id, title: areaPartOf(row)?.title ?? null, workflow: row.workflow }]
  })
}

export const WORKFLOW_GONE = 'schedule.workflow_gone'
function goneWords(row: TriggerRow, pkg: AgentPackage | null): string {
  const why = !pkg ? `no release of "${row.package}" is active any more` : `the active release of "${row.package}" ${isOwn(row) && whyNotByClock(pkg, row.workflow) !== 'no_such_workflow' ? `has the workflow "${row.workflow}" in a way that the clock cannot start` : `does not have ${isOwn(row) ? `the workflow "${row.workflow}"` : 'this start'} any more`}`
  return `The schedule "${areaPartOf(row)?.title ?? row.id}" has stopped: ${why}. It goes on by itself when a release has it again. Otherwise an administrator takes it away.`
}

/** The connection that a schedule calls is not there any more, or is one that it cannot use. */
export const NO_CONNECTION = 'schedule.no_connection'

export const ADDRESS_GONE = 'event_address.workflow_gone'
function addressGoneWords(row: TriggerRow, pkg: AgentPackage | null): string {
  const why = !pkg ? `no release of "${row.package}" is active any more` : isOwn(row) ? (whyNotByEvent(pkg, row.workflow) === 'needs_person' ? `the workflow "${row.workflow}" needs a person now, in whose name it works` : `the active release of "${row.package}" has no workflow "${row.workflow}" any more`) : `the active release of "${row.package}" has this start no more`
  return `The events that come to the address "${areaPartOf(row)?.title ?? row.id}" start nothing any more: ${why}. It goes on by itself when a release has it again. Otherwise an administrator takes it away.`
}

/** With the same times as before, a time that is due stays due: the program may just begin, with a new release. Other times count from now on. */
function nextOf(row: Pick<TriggerRow, 'settings' | 'byArea'>, before: TriggerRow | undefined, now: Date): Date | null {
  const schedule = scheduleOf(row)
  const isSame = before?.kind === 'schedule' && Bun.deepEquals(timesOf(scheduleOf(before)), timesOf(schedule), true)
  return (isSame ? before.nextAt : null) ?? nextTime(schedule, now)
}
const timesOf = ({ cron, timeZone, leaveOut }: Schedule): Schedule => ({ cron: typeof cron === 'string' ? [cron] : cron, timeZone, ...(leaveOut && { leaveOut }) })

/**
 * The area has said something else about a schedule, or nothing any more: the clock goes by it from now on. The same as before changes nothing, so
 * the settings can be brought here as often as somebody likes. True: something was changed.
 */
export async function followArea(tx: AreaTx, place: Pick<TriggerRow, 'id' | 'package' | 'workflow'>, part: AreaSchedule | null, now: Date, { isBack = false }: { isBack?: boolean } = {}): Promise<boolean> {
  const [before] = await holdSchedules(tx, place)
  if (Bun.deepEquals(before?.byArea ?? null, part, true)) return false
  const byArea = part as JsonObject | null
  // runs name one that the area has taken away, so its row stays
  const isThere = isOwn(place) ? part !== null && (isCallId(place.id) || (await isWorkflowThere(tx, place))) : before !== undefined && before.goneAt === null
  const callRelease = part?.call ? (await putCallRelease(tx, part.call, now)).id : null
  const row = { settings: before?.settings ?? {}, byArea }
  await putAreaSchedule(tx, { ...place, byArea, nextAt: isThere ? nextOf(row, before, (isBack && before?.goneAt) || now) : null, goneAt: isThere ? null : (before?.goneAt ?? now), callRelease, at: now })
  if (!part) for (const code of [WORKFLOW_GONE, NO_CONNECTION]) await deleteTrouble(tx, { code, about: { trigger: place.id } })
  return true
}

/** For the page Problems. */
export const noConnectionWords = (row: TriggerRow, connection: string, trouble: CallTrouble): string =>
  `The schedule "${areaPartOf(row)?.title ?? row.id}" has stopped: ${troubleInWords(connection, trouble)}. It goes on by itself when the connection can be used again. Otherwise an administrator changes the schedule or takes it away.`

/** The release of a call. All with the same connection, longest time and key have the same one. */
export async function putCallRelease(tx: AreaTx, call: ScheduleCall, now: Date): Promise<Pick<ReleaseRow, 'id' | 'digest' | 'state'>> {
  const way = wayOfCall(call)
  const { statement, digest, version, archive } = releaseOfCall(way)
  const known = await findReleaseByDigest(tx, digest)
  if (known) return known
  const id = Bun.randomUUIDv7()
  const added = await addRelease(tx, {
    id, package: CALL_PACKAGE, version, digest, format: 'nexgile.agents/v1', signer: 'runtime', signedAt: now, statement, archive, needsConnections: [way.connection], keyIds: [], installedBy: 'runtime', installedAt: now, isDraft: true, isCall: true,
  })
  return added.isAdded ? { id, digest, state: 'installed' } : added.there
}

/** The same for the address of an event: the door goes by it from now on. `keepsSecrets`: nobody took it away, the area only has no addresses for a while. */
export async function followAreaAddress(tx: AreaTx, place: Pick<TriggerRow, 'id' | 'package' | 'workflow'>, part: EventAddress | null, now: Date, { keepsSecrets = false }: { keepsSecrets?: boolean } = {}): Promise<boolean> {
  const [before] = await holdEventAddresses(tx, place)
  if (Bun.deepEquals(before?.byArea ?? null, part, true)) return false
  // runs and what arrived name one that the area has taken away, so its row stays
  const isThere = isOwn(place) ? part !== null && (await isWorkflowThere(tx, place)) : before !== undefined && before.goneAt === null
  await putEventAddress(tx, { ...place, byArea: part as JsonObject | null, goneAt: isThere ? null : (before?.goneAt ?? now), at: now })
  if (!part) {
    await deleteTrouble(tx, { code: ADDRESS_GONE, about: { trigger: place.id } })
    // whoever makes an address of this name again does not get the old secret with it
    if (isOwn(place) && !keepsSecrets) await deleteEventSecrets(tx, place.id)
  }
  // the other system changes to the secret of the area without a hurry, as to another one of its own
  else if (part.secret && !(before?.byArea as EventAddress | null | undefined)?.secret) await letEventSecretsEnd(tx, place.id, new Date(now.getTime() + OLD_SECRET_MS))
  return true
}
