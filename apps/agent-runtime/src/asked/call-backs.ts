/**
 * Who wants to be called when a task changes (OPN-4). The address is at a host that an administrator has allowed for the starts of runs, the call is
 * signed like every other one of this Runtime, and it carries what its receiver gave to know it again.
 */
import { type TaskCall, WEBHOOKS } from '@nexgile/agent-runtime/programs'
import { openSecret, sealSecret, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { type AskedTaskRow, asViewer, type CallBackRow, classOfRun, deleteCallBack, getAccessKey, getTaskForCall, holdAskedTask, isSaveable, listCallBacks, putCallBack } from '@nexgile/agent-runtime/store'
import { hiddenFrom, type KeyCaller } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import { canCallBack, openOffer, whyNot } from './offers.ts'
import { type AlsoWrite, type Asking, taskRow } from './operations.ts'
import { AskedError, type CallBackAsked, type CallBackConfig, invalid, MEDIA_TYPE, noSuchTask, type Requests } from './protocol.ts'
import { seenTasks } from './tasks.ts'
import { type Asker, personOf } from './who.ts'

const MOST_OF_A_TASK = 10
const MOST_BYTES = 1_000_000

/** What goes back to the receiver in each call. */
interface Known {
  /** What follows the address, with its "?": it is often a secret. */
  question?: string
  token?: string
  scheme?: string
  credentials?: string
}
const placeOf = (area: string, { runId, id }: Pick<CallBackRow, 'runId' | 'id'>) => ['task_call_back', area, runId, id] as const

async function assertCanCall({ runtime, offer: { area } }: Asking): Promise<void> {
  if (!(await canCallBack(runtime, area))) throw new AskedError('PUSH_NOTIFICATION_NOT_SUPPORTED', 'This agent calls no address back. Follow the task over an open line, or ask for it again.')
}

/** Each of these stands in a header later. */
const HEADER_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,50}$/
const HEADER_VALUE = /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/
const isValue = (value: string): boolean => value.length <= 4_000 && HEADER_VALUE.test(value)

export interface ReadyCallBack {
  /** For sure once it is written. */
  id: string
  write: AlsoWrite
}

/** Looks at what was asked for, before anything begins. `at`: where it stands in the request. */
export async function readCallBack(asking: Asking, asked: CallBackAsked, at: string): Promise<ReadyCallBack> {
  await assertCanCall(asking)
  const { runtime, offer: { area } } = asking
  const { token, authentication: { scheme, credentials } = {} } = asked
  const id = asked.id ?? Bun.randomUUIDv7()
  const violations = [
    ...(id.length <= 200 && /^[^\p{Cc}/]+$/u.test(id) && id.isWellFormed() ? [] : [{ field: `${at}id`, description: 'is not a name of 1 to 200 signs without "/"' }]),
    ...(token === undefined || isValue(token) ? [] : [{ field: `${at}token`, description: 'is not 1 to 4,000 letters, digits and signs that a header can have' }]),
    ...(scheme === undefined || HEADER_TOKEN.test(scheme) ? [] : [{ field: `${at}authentication.scheme`, description: 'is not the name of a scheme such as Bearer' }]),
    ...(credentials === undefined || isValue(credentials) ? [] : [{ field: `${at}authentication.credentials`, description: 'are not 1 to 4,000 letters, digits and signs that a header can have' }]),
  ]
  const host = await runtime.programs.webhooks.hostOf(area, asked.url, { takesQuestion: true })
  if (host.kind === 'refused') violations.push({ field: `${at}url`, description: host.message })
  if (host.kind === 'refused' || violations.length > 0) throw invalid(violations)
  const known: Known = { ...(host.question !== '' && { question: host.question }), ...(token !== undefined && { token }), ...(scheme !== undefined && { scheme }), ...(credentials !== undefined && { credentials }) }
  const ready: ReadyCallBack = { id, async write(tx, runId) {
    await holdAskedTask(tx, runId)
    const there = await listCallBacks(tx, [runId])
    // the same request once more, because its answer got lost: without this each change would be told twice from now on
    if (asked.id === undefined) ready.id = there.find((one) => one.webhookId === host.webhookId && one.url === host.address && Bun.deepEquals(knownIfReadable(runtime, area, one), known))?.id ?? id
    const others = there.filter((one) => one.id !== ready.id)
    if (others.length >= MOST_OF_A_TASK) throw new AskedError('TOO_MANY', `A task calls ${MOST_OF_A_TASK} addresses at most. Take one away first.`, { about: { taskId: runId } })
    const secrets = Object.keys(known).length === 0 ? null : sealSecret(runtime.settings.encryptionKeys, placeOf(area, { runId, id: ready.id }), JSON.stringify(known))
    await putCallBack(tx, { runId, id: ready.id, webhookId: host.webhookId, url: host.address, secrets }, runtime.clock.now())
  } }
  return ready
}

/** What was given to know a call again. Throws `SecretUnreadable` when its key is not here. */
const knownOf = ({ settings }: Pick<Runtime, 'settings'>, area: string, row: CallBackRow): Known => (row.secrets ? (JSON.parse(openSecret(settings.encryptionKeys, placeOf(area, row), row.secrets)) as Known) : {})

/** Null: its key is not here. */
function knownIfReadable(runtime: Pick<Runtime, 'settings'>, area: string, row: CallBackRow): Known | null {
  try {
    return knownOf(runtime, area, row)
  } catch (error) {
    if (!(error instanceof SecretUnreadable)) throw error
    return null
  }
}

/** Never with the credentials: whoever reads this has given them. */
function configOf({ runtime, offer: { area } }: Asking, row: CallBackRow): CallBackConfig {
  const { question = '', scheme } = knownIfReadable(runtime, area, row) ?? {}
  return { id: row.id, taskId: row.runId, url: row.url + question, ...(scheme !== undefined && { authentication: { scheme } }) }
}

const listOf = ({ runtime, offer: { area } }: Asking, { runId }: AskedTaskRow): Promise<CallBackRow[]> => runtime.store.inArea(area, (tx) => listCallBacks(tx, [runId]), 'a2a.call_backs')

export async function addCallBack(asking: Asking, { taskId, ...asked }: Requests['CreateTaskPushNotificationConfig']): Promise<CallBackConfig> {
  const row = await taskRow(asking, taskId)
  const ready = await readCallBack(asking, asked, '')
  await asking.runtime.store.inArea(asking.offer.area, (tx) => ready.write(tx, row.runId), 'a2a.add_call_back')
  return await oneCallBack(asking, { taskId, id: ready.id })
}

export async function oneCallBack(asking: Asking, { taskId, id }: Requests['GetTaskPushNotificationConfig']): Promise<CallBackConfig> {
  await assertCanCall(asking)
  const found = (await listOf(asking, await taskRow(asking, taskId))).find((one) => one.id === id)
  if (!found) throw noSuchTask(taskId, 'This task has no such address that is called.')
  return configOf(asking, found)
}

export async function callBacksOf(asking: Asking, { taskId, pageSize, pageToken }: Requests['ListTaskPushNotificationConfigs']): Promise<{ configs: CallBackConfig[]; nextPageToken: string }> {
  await assertCanCall(asking)
  const row = await taskRow(asking, taskId)
  if (pageSize !== undefined && pageSize < 0) throw invalid([{ field: 'pageSize', description: 'is less than 0' }])
  // a task has so few of them that there is one page
  if (pageToken) throw invalid([{ field: 'pageToken', description: 'is none that this agent has given' }])
  return { configs: (await listOf(asking, row)).map((one) => configOf(asking, one)), nextPageToken: '' }
}

export async function dropCallBack(asking: Asking, { taskId, id }: Requests['DeleteTaskPushNotificationConfig']): Promise<Record<string, never>> {
  await assertCanCall(asking)
  const { runId } = await taskRow(asking, taskId)
  const { runtime: { store, clock }, offer: { area } } = asking
  if (isSaveable(id)) await store.inArea(area, (tx) => deleteCallBack(tx, { runId, id }, clock.now()), 'a2a.delete_call_back')
  return {}
}

// ── one call ──────────────────────────────────────────────────────────────

/**
 * What a receiver hears: the task as it is when the call goes out, so that one which comes late says nothing old. Null: its caller may not ask here
 * any more, or the receiver was taken away. Throws `SecretUnreadable` when what the receiver knows it by cannot be read now.
 */
export async function taskCallOf(runtime: Runtime, area: string, { taskRunId, callBack }: { taskRunId: string; callBack: string }): Promise<TaskCall | null> {
  const { store, clock } = runtime
  const found = await store.inArea(area, async (tx) => {
    const row = await getTaskForCall(tx, taskRunId)
    const back = row && (await listCallBacks(tx, [taskRunId])).find(({ id, isOff }) => id === callBack && !isOff)
    const at = back && (await classOfRun(tx, taskRunId))
    // its class says that nothing of the case goes to an address outside
    return back && at ? { row, back, key: await getAccessKey(tx, row.key), isKept: (await runtime.classes.whyNotIn(tx, at.caseId, WEBHOOKS)) !== null } : null
  }, 'a2a.call')
  if (!found?.key || found.key.revokedAt !== null || found.key.endsAt <= clock.now()) return null
  const { row, back, key } = found
  const person = row.personId === null ? null : await personOf(runtime, row.personId)
  if (row.personId !== null && person === null) return null
  const caller: KeyCaller = { kind: 'access_key', id: key.id, name: key.name, area, role: key.role, worker: key.worker, agent: key.agent, memory: key.memory, guard: key.guard, program: key.program, madeBy: key.createdBy }
  const asker: Asker = { key: caller, person, until: null }
  const offer = await openOffer(runtime, area, row.address).catch((error: unknown) => {
    if (error instanceof AskedError && error.code === 'NOT_THERE') return null
    throw error
  })
  if (!offer || (await whyNot(runtime, offer, asker)) !== null) return null
  const [seen] = await asViewer({ hidden: hiddenFrom(runtime, person ?? caller) }, () => seenTasks(runtime, area, asker, [row], { artifacts: !found.isKept }))
  if (!seen) return null
  const { task } = seen
  const { state, timestamp } = task.status
  const { question = '', token, scheme, credentials } = knownOf(runtime, area, back)
  const whole = JSON.stringify(found.isKept ? { statusUpdate: { taskId: task.id, contextId: task.contextId, status: { state, timestamp } } } : { task })
  return {
    question,
    // a long result is asked for by whoever wants it
    body: Buffer.byteLength(whole) <= MOST_BYTES ? whole : JSON.stringify({ statusUpdate: { taskId: task.id, contextId: task.contextId, status: task.status } }),
    headers: {
      'content-type': MEDIA_TYPE,
      ...(token !== undefined && { 'x-a2a-notification-token': token }),
      ...(scheme !== undefined && credentials !== undefined && { authorization: `${scheme} ${credentials}` }),
    },
  }
}
