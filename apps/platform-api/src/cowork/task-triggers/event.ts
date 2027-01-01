/**
 * AUT-2: something happened, and tasks listen to it. What comes in through a trigger goes the way of a message to the task's address (AUT-1): it
 * gets a number, waits for its workspace, obeys the limits of its task (AUT-5) and stands in the list "What came in", with the trigger and why.
 *
 * - **Once:** an event has a key. Two triggers of a task that match it start one run, the first of them has its name in it; an event that is told
 *   twice (a job that is tried again, a webhook that comes twice) starts nothing more.
 * - **No loops** (`isLoop`): what a run of the task itself did starts it not again; neither does a chain of tasks and automations that is
 *   `TASK_TRIGGER_LIMITS.chain` long, nor the same ticket, document or branch for the eleventh time within an hour. It stands in the list, with
 *   that reason.
 * - Each task has a transaction of its own, so that two events at once wait for each other nowhere but at the row of one task.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { TASK_TRIGGER_LIMITS, TRIGGER_CATALOGUE, type TaskTriggerCheck, type TaskTriggerType } from '@nexgile/platform-client'
import { isOn, type TaskStartsEnv } from '../task-starts/env.ts'
import { planLimitNotice } from '../task-starts/limit-notices.ts'
import { hidden, TITLE_MAX, cutTo, type Content } from '../task-starts/message.ts'
import { planAfter } from '../task-starts/start.ts'
import { addHeldBack, addMessages, dropOldContents, fullNow, knownKeys, readTask, seenOtherwise, startedBySubject, type NewMessage, type TaskKey } from '../task-starts/store.ts'
import { stillListening, triggersUsed, type Listener } from './store.ts'

/** What of a text (a ticket's, an alarm's) goes along. */
export const TEXT_MAX = 20_000
const HOUR_MS = 3_600_000

export type EventFields = Record<string, string | number | boolean | null>

/** Something that happened, as the person whose trigger it is may read it. */
export interface Happened {
  /** The same for the same event, whoever tells it and however often. */
  key: string
  type: TaskTriggerType
  /** What it is about (`ticket:…`): the same one again and again is a loop. Null where each event is another thing. */
  subject: string | null
  title: string
  fields: EventFields
  /** AUT-3: the event in the words in which the task itself knows it, when it looks at GitHub too (`githubEventMark`). */
  mark?: string | null
  /** How many tasks and automations led to it. */
  chainDepth: number
  /** The task whose run did it, or null. */
  by: TaskKey | null
}

/** A trigger that the event matches. */
export interface Hit {
  listener: Listener
  event: Happened
  why: readonly TaskTriggerCheck[]
}

const sameTask = (a: TaskKey | null, b: TaskKey): boolean => a !== null && a.workspaceId === b.workspaceId && a.taskId === b.taskId
/** `before`: how often its subject started the task within the hour. */
export const isLoop = (event: Pick<Happened, 'by' | 'chainDepth'>, task: TaskKey, before: number): boolean =>
  sameTask(event.by, task) || event.chainDepth >= TASK_TRIGGER_LIMITS.chain || before >= TASK_TRIGGER_LIMITS.sameInAnHour

/** The fields that have something in them, with keys hidden and texts cut. `trigger` and `happened` say which it was, for tasks with several triggers. */
export function contentOf(event: Pick<Happened, 'type' | 'fields' | 'mark'>): Content {
  const value = Object.fromEntries(
    Object.entries({ trigger: event.type, happened: TRIGGER_CATALOGUE[event.type].words, ...event.fields })
      .filter(([, v]) => v !== null && v !== '')
      .map(([name, v]) => [name, typeof v === 'string' ? cutTo(v.toWellFormed().replaceAll('\0', ''), TEXT_MAX) : v]),
  )
  const { mark } = event
  return { ...hidden({ kind: 'json', value }), ...(mark ? { mark } : {}) }
}
const oneLine = (text: string): string => text.toWellFormed().replace(/\s+/g, ' ').replaceAll('\0', '').trim()
export const titleFor = (title: string): string | null => cutTo(oneLine(title), TITLE_MAX) || null

/** Has the tasks started that these triggers belong to; how many runs that are new. */
export async function startTasks(env: TaskStartsEnv, orgId: string, hits: readonly Hit[]): Promise<number> {
  const tasks = new Map<string, Hit[]>()
  for (const hit of hits) {
    const key = `${hit.listener.workspaceId}:${hit.listener.taskId}`
    tasks.set(key, [...(tasks.get(key) ?? []), hit])
  }
  let started = 0
  for (const [, ofTask] of [...tasks].sort(([a], [b]) => (a < b ? -1 : 1))) {
    started += await env.db.withOrg(orgId, (tx) => startTask(tx, env, ofTask), { name: 'cowork.task_triggered' })
  }
  return started
}

const hashOf = (key: string): string => createHash('sha256').update(`trigger:${key}`).digest('hex')

async function startTask(tx: OrgTx, env: TaskStartsEnv, hits: readonly Hit[]): Promise<number> {
  const { workspaceId, taskId } = hits[0]!.listener
  const key: TaskKey = { workspaceId, taskId }
  const task = await readTask(tx, key, { lock: true })
  if (!task?.enabled) return 0
  // behind the lock of the task: a trigger that was removed or switched off a moment ago starts nothing
  const listening = await stillListening(tx, key, [...new Set(hits.map((h) => h.listener.id))])
  const now = new Date(env.now())
  /** The first trigger of the task that matched each event. */
  const events = new Map<string, Hit>()
  const inOrder = listening.flatMap((id) => hits.filter((h) => h.listener.id === id))
  for (const hit of inOrder) if (!events.has(hit.event.key) && isOn(env, tx.orgId, hit.listener.madeBy)) events.set(hit.event.key, hit)
  if (events.size === 0) return 0
  // told a second time: it neither counts for the guard against loops nor stands in the list as something that came again
  const known = await knownKeys(tx, key, [...events.keys()].map(hashOf))
  for (const one of [...events.keys()]) if (known.has(hashOf(one))) events.delete(one)
  // the workspace saw it by itself before, and told it here because the task has a check (AUT-4)
  const seen = await seenOtherwise(tx, key, [...events.values()].flatMap((h) => h.event.mark ?? []), 'trigger', now)
  for (const [one, { event }] of [...events]) if (event.mark && seen.has(event.mark)) events.delete(one)
  env.metrics.taskMessages.inc({ outcome: 'repeated' }, known.size + seen.size)
  if (events.size === 0) return 0
  const subjects = [...new Set([...events.values()].flatMap((h) => h.event.subject ?? []))]
  const before = subjects.length > 0 ? await startedBySubject(tx, key, subjects, new Date(now.getTime() - HOUR_MS)) : new Map<string, number>()
  const messages: Array<NewMessage & { startId: string }> = []
  for (const { listener, event, why } of events.values()) {
    const times = event.subject ? (before.get(event.subject) ?? 0) : 0
    const trigger = { startId: listener.id, event: event.type, why, subject: event.subject, chainDepth: event.chainDepth }
    if (isLoop(event, key, times)) {
      await addHeldBack(tx, key, titleFor(event.title), { ...trigger, subject: event.subject ?? event.key.slice(0, 300) }, 'loop_guard', now)
      env.metrics.taskMessages.inc({ outcome: 'looped' })
      continue
    }
    if (event.subject) before.set(event.subject, times + 1)
    const content = contentOf(event)
    messages.push({
      kind: 'trigger', trigger, startId: listener.id, title: titleFor(event.title), content, bytes: Buffer.byteLength(JSON.stringify(content)),
      keyHash: hashOf(event.key), inNameOf: listener.madeBy,
    })
  }
  if (messages.length === 0) return 0
  const { taken, skipped, ...next } = await addMessages(tx, key, messages, now, fullNow(task.full, now.getTime()))
  await planLimitNotice(tx, env, key, task.toldAt, skipped, now)
  await triggersUsed(tx, [...new Set(messages.flatMap((m, i) => (taken[i]!.result === 'taken' ? [m.startId] : [])))], now)
  await dropOldContents(tx, workspaceId, [taskId])
  await planAfter(tx, env, key, next, now)
  let started = 0
  for (const one of taken) {
    env.metrics.taskMessages.inc({ outcome: one.result === 'too_many' ? 'too_many' : one.skipped ? 'skipped' : 'taken' })
    if (one.result === 'taken' && !one.skipped) started++
  }
  env.logger.info('Something happened that a task waited for', { event: 'task_triggers.taken', org_id: tx.orgId, workspace_id: workspaceId, types: [...new Set([...events.values()].map((h) => h.event.type))], messages: taken.length, started })
  return started
}

/**
 * AUT-3: somebody did it who may not write to the repository, and the trigger asks for that: the list of the task says so, one line for each person
 * and hour (`who`), so that a stranger's comments do not push everything else out of it.
 */
export async function tellNoWriteAccess(env: TaskStartsEnv, orgId: string, { listener, event, why }: Hit, who: string): Promise<void> {
  const key: TaskKey = { workspaceId: listener.workspaceId, taskId: listener.taskId }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const task = await readTask(tx, key, { lock: true })
      if (!task?.enabled || (await stillListening(tx, key, [listener.id])).length === 0) return
      await addHeldBack(tx, key, titleFor(event.title), { startId: listener.id, event: event.type, why, subject: `no_write:${who}`.slice(0, 300), chainDepth: 0 }, 'no_write_access', new Date(env.now()))
      env.metrics.taskMessages.inc({ outcome: 'no_write_access' })
    },
    { name: 'cowork.task_no_write_access' },
  )
}
