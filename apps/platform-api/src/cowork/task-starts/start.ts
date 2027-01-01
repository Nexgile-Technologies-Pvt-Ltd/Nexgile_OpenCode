/**
 * What came in starts its runs (AUT-1). A workspace with messages that wait has a row in `cowork_task_queues` and a job `cowork.start_tasks`,
 * which hands them to its runner in the order in which they came, and wakes it first when it sleeps.
 *
 * - One job at a time for a workspace: it holds the row (`held_by`, one minute, renewed every 15 seconds). When its server dies, another one
 *   takes over when the minute is up; the sweeper finds what nobody looks after.
 * - A message is `waiting` until the runner said what became of it. When an answer is lost, the message goes again, and the workspace knows
 *   by its id that it has it (`automations:startTasks`): nothing is lost and nothing runs twice.
 * - While a workspace cannot run (its minutes are used up, all are busy, it does not answer), its messages wait, with the reason on the page
 *   (`TASK_WAIT_REASONS`), and the next try comes after half a minute, then later and later up to a quarter of an hour. A runner that comes up
 *   by itself says so (runner.ts), and they go at once. After a day they are over (`expired`).
 * - A run has the rights of the person who made the address or the trigger (AUT-2), or who pressed "Start again". When they may not start tasks in the workspace
 *   any more, their messages wait too: whoever makes the address new, or saves the trigger or the check, takes them over. The others go on. So it is with whoever has a budget in
 *   money that is used up (CTL-1).
 * - A task that reached a limit of its own (AUT-5) wakes no workspace: its messages are skipped here, or wait for the next hour, the next day
 *   or the end of one of its runs, as its workspace said. The workspace decides, and counts what was skipped here when it is up.
 * - A task with a script that looks at what comes in (AUT-4) has its workspace asked first, a few messages at a time and in their order
 *   (`automations:checkStarts`); those that it lets through go on here. A sentence was answered before a message came to stand as `waiting`.
 */
import type { OrgTx } from '@nexgile/db'
import { mayThere, TASK_LIMITED_BY, TASK_START_LIMITS, TRIGGER_CATALOGUE, type TaskWaitReason } from '@nexgile/platform-client'
import { TASK_STARTS_PER_CALL, type TaskStart, type TaskStartResult } from '@nexgile/shared/threads/task-starts'
import { orgHalted } from '../../authz/halted.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { RunnerCallError, type RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { planLimitOf, WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { placeOrRest, tasksSubject, type Place } from '../../modules/runners/line/work.ts'
import { budgetEnded } from '../../modules/usage/budget-gate.ts'
import { BUDGET_ENDED } from '../../modules/usage/runner-spending.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import { failed, type Verdict } from '../task-checks/ask.ts'
import { planCheckNotice } from '../task-checks/notice.ts'
import { planChecks } from '../task-checks/plan.ts'
import { checkedBy, readAnswer, SCRIPTS_PER_CALL, SCRIPT_BYTES_PER_CALL, scriptRun, type ScriptRun } from '../task-checks/script.ts'
import { readCheck, settleVerdicts } from '../task-checks/store.ts'
import { isTriggerType } from '../task-triggers/store.ts'
import { isOn, TASKS_START_FLAG, type TaskStartsEnv } from './env.ts'
import { runFields, type Content } from './message.ts'
import { runStarted, TASK_STARTS_SERVICE } from './started.ts'
import { planLimitNotice } from './limit-notices.ts'
import { countOf, countSkipped, dropOldContents, dropOldSkipped, FULL, fullNow, iso, lockMessages, setFull, settingsOf, skippedBy, type Full, type FullColumns, type SaidFull, type TaskKey } from './store.ts'

export const START_JOB = 'cowork.start_tasks'
/** Four times within the time after which another server takes over. */
export const HOLD_MS = 60_000
const HOLD_EVERY_MS = HOLD_MS / 4
const FIRST_WAIT_MS = 30_000
const MOST_WAIT_MS = 15 * 60_000
const CALL_MS = 60_000
const HOUR_MS = 3_600_000
/** Messages that are looked at together: the oldest of each task, so that a task whose messages wait holds up no other. */
const LOOKED_AT = 2_000

export const waitMs = (tries: number): number => Math.min(FIRST_WAIT_MS * 2 ** Math.min(tries, 10), MOST_WAIT_MS)

/** A runner that came up in the meantime is asked again this soon. */
const UP_WAIT_MS = 1_000

/** Has somebody look after the messages of a workspace now. In the transaction that wrote them, or that changed what they wait for. */
export async function planStart(tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, workspaceId: string, now: Date): Promise<void> {
  await env.queue.enqueue({ kind: START_JOB, payload: { workspaceId }, runAt: now, maxAttempts: 5 }, tx)
}

/** The same for messages that were taken just now (`addMessages`): their check is asked first, where their task has one (AUT-4). */
export async function planAfter(tx: OrgTx, env: Pick<TaskStartsEnv, 'queue'>, key: TaskKey, { isNew, toCheck }: { isNew: boolean; toCheck: boolean }, now: Date): Promise<void> {
  if (toCheck) await planChecks(tx, env, key, now)
  if (isNew) await planStart(tx, env, key.workspaceId, now)
}

interface WaitingRow {
  id: string
  taskId: string
  number: number
  receivedAt: Date
  title: string | null
  content: string | null
  inNameOf: string | null
  againOf: number | null
  /** AUT-2: what the trigger that it came through waits for; null for one that came to the address. */
  event: string | null
  gone: boolean
  enabled: boolean
  uses: string[]
  settings: unknown
  madeBy: string | null
  againBy: string | null
  full: FullColumns
  toldAt: Date | null
  limitSkipped: number
  limitBy: string | null
  /** AUT-4: what the check of the task said of it, and who let it run; and the script that says so before it goes, null where there is none. */
  checkAnswer: string | null
  checkReason: string | null
  checkResult: unknown
  checkBy: string | null
  script: { path: string; network: boolean; version: number } | null
}
/** A script has to look at it first. */
const isUnchecked = (m: WaitingRow): boolean => m.script !== null && m.checkAnswer === null && m.againOf === null

/**
 * CTL-5: with the rights of each person, the Git host is asked for those in whose name something waits here, as at every other door. Their place closes by its
 * answer, and the look each minute may come later than a message.
 */
async function askTheHost(env: TaskStartsEnv, orgId: string, workspaceId: string): Promise<void> {
  if (!(await env.rights.byPerson(orgId))) return
  const people = await env.db.withOrg(orgId, (tx) => tx.named('cowork.task_starts_people')<{ id: string }>`
    select m.in_name_of as id from cowork_task_messages m where m.org_id = ${tx.orgId} and m.workspace_id = ${workspaceId} and m.state = 'waiting' and m.in_name_of is not null
    union select s.made_by from cowork_task_messages m join cowork_task_starts s on s.org_id = m.org_id and s.workspace_id = m.workspace_id and s.task_id = m.task_id
      where m.org_id = ${tx.orgId} and m.workspace_id = ${workspaceId} and m.state = 'waiting' and s.made_by is not null
    union select c.made_by from cowork_task_messages m join cowork_task_checks c on c.org_id = m.org_id and c.workspace_id = m.workspace_id and c.task_id = m.task_id
      where m.org_id = ${tx.orgId} and m.workspace_id = ${workspaceId} and m.state = 'waiting' and m.kind = 'event' and c.made_by is not null`, { name: 'cowork.task_starts_people' })
  for (const { id: userId } of people) await env.rights.beforeWork({ orgId, userId }, { workspaceId })
}

type Next =
  | { kind: 'none' }
  /** `until`: when there is room again, for a limit of the task. */
  | { kind: 'rest'; reason: TaskWaitReason; until?: Date }
  | { kind: 'again' }
  | { kind: 'go'; userId: string; starts: TaskStart[]; rows: Map<string, WaitingRow> }
  | { kind: 'check'; userId: string; runs: ScriptRun[]; rows: Map<string, WaitingRow> }

/** The messages that go next: of one person, in their order; what is over is settled here. */
async function nextStarts(tx: OrgTx, env: TaskStartsEnv, workspaceId: string, me: string, { canCheck }: { canCheck: boolean }): Promise<Next> {
  const nowMs = env.now()
  const now = new Date(nowMs)
  // which ones first, and then what is done with them: dropOldSkipped of store.ts says why
  const over = await tx.named('cowork.task_messages_over_time')<{ id: string }>`
    select id from cowork_task_messages
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and state = 'waiting' and coalesce(decided_at, received_at) < ${new Date(nowMs - TASK_START_LIMITS.waitingHours * HOUR_MS)}
    order by id for update`
  const late = over.length === 0 ? [] : await tx.named('cowork.task_messages_expired')<{ taskId: string }>`
    update cowork_task_messages set state = 'expired', reason = 'waited_too_long', ended_at = ${now}
    where org_id = ${tx.orgId} and state = 'waiting' and id = any(${`{${over.map((m) => m.id).join(',')}}`}::uuid[])
    returning task_id as "taskId"`
  const settle = async (rows: readonly WaitingRow[], state: 'refused' | 'skipped', reason: 'task_gone' | 'task_off' | 'rights') => {
    if (rows.length === 0) return
    for (const row of rows) await tx.named('cowork.task_message_over')`update cowork_task_messages set state = ${state}, reason = ${reason}, ended_at = ${now} where org_id = ${tx.orgId} and id = ${row.id} and state = 'waiting'`
    env.metrics.taskMessages.inc({ outcome: state }, rows.length)
  }
  if (late.length > 0) {
    env.metrics.taskMessages.inc({ outcome: 'expired' }, late.length)
    await dropOldContents(tx, workspaceId, [...new Set(late.map((r) => r.taskId))])
  }
  const [ws] = await tx.named('cowork.task_starts_workspace')<{ gone: boolean }>`
    select w.state in ('deleting', 'deleted') or w.desired_state = 'deleted' as gone from workspaces w where w.id = ${workspaceId} and w.org_id = ${tx.orgId}`
  const waiting = await tx.named('cowork.task_starts_waiting')<WaitingRow>`
    select m.id, m.task_id as "taskId", m.number, m.received_at as "receivedAt", m.title, m.content, m.in_name_of as "inNameOf", m.again_of as "againOf", m.event,
      t.gone_at is not null as gone, t.enabled, t.uses, s.settings, case when m.kind = 'event' then c.made_by else s.made_by end as "madeBy", ${FULL(tx)}, t.limit_told_at as "toldAt", t.limit_skipped::float8 as "limitSkipped", t.limit_by as "limitBy",
      case when m.again_of is null then null else (select u.display_name from users u where u.id = m.in_name_of) end as "againBy",
      m.check_answer as "checkAnswer", m.check_reason as "checkReason", m.check_result as "checkResult", case when m.decided_by is null then null else (select u.display_name from users u where u.id = m.decided_by) end as "checkBy",
      case when c.kind = 'script' then jsonb_build_object('path', c.script, 'network', c.network, 'version', c.version) end as script
    from (
        select w.*, row_number() over (partition by w.task_id order by w.received_at, w.number) as place from cowork_task_messages w
        where w.org_id = ${tx.orgId} and w.workspace_id = ${workspaceId} and w.state = 'waiting') m
      join cowork_tasks t on t.org_id = m.org_id and t.workspace_id = m.workspace_id and t.task_id = m.task_id
      left join cowork_task_starts s on s.org_id = m.org_id and s.workspace_id = m.workspace_id and s.task_id = m.task_id
        and case when m.start_id is null then s.kind = 'address' and m.kind <> 'event' else s.id = m.start_id end
      left join cowork_task_checks c on c.org_id = m.org_id and c.workspace_id = m.workspace_id and c.task_id = m.task_id
    where m.place <= ${TASK_STARTS_PER_CALL}
    order by m.received_at, m.number limit ${LOOKED_AT}`
  if (waiting.length === 0) {
    // the row first: a message that is written at this moment waits for this transaction, or this one for it
    await tx.named('cowork.task_queue_lock')`select 1 from cowork_task_queues where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and held_by = ${me} for update`
    const [left] = await tx.named('cowork.task_queue_left')<{ any: boolean }>`
      select exists (select 1 from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and state = 'waiting') as any`
    if (left!.any) return { kind: 'again' }
    await tx.named('cowork.task_queue_done')`delete from cowork_task_queues where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and held_by = ${me}`
    await leaveLine(tx, tasksSubject(workspaceId), now)
    return { kind: 'none' }
  }
  const gone = ws?.gone === false ? waiting.filter((m) => m.gone) : waiting
  const off = waiting.filter((m) => !gone.includes(m) && !m.enabled)
  await lockMessages(tx, [...gone, ...off].map((m) => m.id))
  await settle(gone, 'refused', 'task_gone')
  await settle(off, 'skipped', 'task_off')
  if (gone.length + off.length > 0) return { kind: 'again' }
  const full = new Map<string, Full>()
  for (const m of waiting) {
    const limit = full.has(m.taskId) ? null : fullNow(m.full, nowMs)
    if (limit) full.set(m.taskId, limit)
  }
  let isSkipped = false
  for (const [taskId, limit] of full) if (!limit.waits) isSkipped = (await skipWaiting(tx, env, { workspaceId, taskId }, limit, waiting.find((m) => m.taskId === taskId)!.toldAt, now)) > 0 || isSkipped
  if (isSkipped) return { kind: 'again' }
  // a halted organisation: not handed to a runner that is still on its way down, either
  if (!isOn(env, tx.orgId) || !env.flags.isEnabled(TASKS_START_FLAG, { orgId: tx.orgId }) || (await orgHalted(tx))) return { kind: 'rest', reason: 'off' }

  const mayStart = new Map<string, boolean>()
  const may = async (userId: string | null): Promise<boolean> => {
    if (!userId) return false
    let answer = mayStart.get(userId)
    if (answer === undefined) {
      answer = mayThere(await placeFor(tx, workspaceId, userId), 'cowork.threads.start') && isOn(env, tx.orgId, userId)
      mayStart.set(userId, answer)
    }
    return answer
  }
  const spent = new Map<string, boolean>()
  /** A budget in money is at its end for their runs: nothing new starts in their name. */
  const isSpent = async (person: string): Promise<boolean> => {
    let answer = spent.get(person)
    if (answer === undefined) spent.set(person, (answer = (await budgetEnded(tx, { userId: person, work: 'automation' })) !== null))
    return answer
  }
  let userId: string | null = null
  const rows = new Map<string, WaitingRow>()
  /** Tasks of which a message stays: what came after it stays too. */
  const held = new Set<string>()
  /** "Start again" of somebody who may not start tasks here any more: nobody else takes it over. */
  const lost: WaitingRow[] = []
  /** The runner is from before AUT-4 and knows no scripts of a check: what waits for one waits for the next version, everything else goes. */
  let isTooOld = false
  /** When the first of the tasks that are full has room again. */
  let room: Date | undefined
  for (const m of waiting) {
    if (rows.size >= TASK_STARTS_PER_CALL) break
    if (held.has(m.taskId)) continue
    const limit = full.get(m.taskId)
    if (limit) {
      held.add(m.taskId)
      if (!room || limit.until < room) room = limit.until
      continue
    }
    const isAgain = m.againOf !== null
    const person = (await may(m.inNameOf)) ? m.inNameOf : !isAgain && (await may(m.madeBy)) ? m.madeBy : null
    if (person === null && isAgain) lost.push(m)
    // what a person started again keeps back nothing that comes in by itself
    else if (person !== null && isAgain && (await isSpent(person))) continue
    else if (person === null || (userId !== null && userId !== person) || (await isSpent(person))) held.add(m.taskId)
    else if (isUnchecked(m) && !canCheck) {
      held.add(m.taskId)
      isTooOld = true
    }
    else {
      userId = person
      rows.set(m.id, m)
    }
  }
  if (lost.length > 0) {
    await lockMessages(tx, lost.map((m) => m.id))
    await settle(lost, 'refused', 'rights')
    return { kind: 'again' }
  }
  if (userId === null) {
    const isOther = held.size > full.size || waiting.some((m) => !held.has(m.taskId))
    return { kind: 'rest', reason: !isOther ? 'limit' : isTooOld ? 'old_version' : [...spent.values()].includes(true) ? 'budget' : 'rights', ...(room ? { until: room } : {}) }
  }
  // before the workspace has them: whatever it says of them later, they stand in this name
  const others = [...rows.values()].filter((m) => m.inNameOf !== userId).map((m) => m.id)
  await lockMessages(tx, others)
  if (others.length > 0) await tx.named('cowork.task_messages_taken_over')`update cowork_task_messages set in_name_of = ${userId} where org_id = ${tx.orgId} and id = any(${uuidArray(others)}::uuid[])`
  // what may start goes before the next ones are looked at, so that a slow script holds up nothing that it let through
  const ready = [...rows.values()].filter((m) => !isUnchecked(m))
  if (ready.length > 0) return { kind: 'go', userId, rows: new Map(ready.map((m) => [m.id, m])), starts: ready.map(startOf) }
  const runs: ScriptRun[] = []
  let bytes = 0
  for (const m of rows.values()) {
    const run = scriptRun(m, contentOf(m), m.script!)
    bytes += Buffer.byteLength(run.event)
    if (runs.length === SCRIPTS_PER_CALL || (runs.length > 0 && bytes > SCRIPT_BYTES_PER_CALL)) break
    runs.push(run)
  }
  return { kind: 'check', userId, runs, rows: new Map(runs.map((r) => [r.id, rows.get(r.id)!])) }
}

/** What waits for a task that skips now, because its limit was reached meanwhile: for its workspace, or for its check. */
export async function skipWaiting(tx: OrgTx, env: TaskStartsEnv, key: { workspaceId: string; taskId: string }, limit: Full, toldAt: Date | null, now: Date): Promise<number> {
  const rows = await tx.named('cowork.task_messages_full')<{ id: string }>`
    select id from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${key.workspaceId} and task_id = ${key.taskId} and state in ('checking', 'waiting') order by received_at, number limit ${limit.skips ?? 100_000}`
  if (rows.length === 0) return 0
  // in the one order in which everybody takes them
  await lockMessages(tx, rows.map((r) => r.id))
  const skipped = countOf(await tx.named('cowork.task_messages_limit')`
    update cowork_task_messages set state = 'skipped', reason = ${limit.reason}, ended_at = ${now} where org_id = ${tx.orgId} and id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) and state in ('checking', 'waiting')`)
  await countSkipped(tx, key, skipped, limit.by)
  await planLimitNotice(tx, env, key, toldAt, skipped, now)
  await dropOldContents(tx, key.workspaceId, [key.taskId])
  await dropOldSkipped(tx, key)
  env.metrics.taskMessages.inc({ outcome: 'skipped' }, skipped)
  return skipped
}

const contentOf = (m: Pick<WaitingRow, 'content'>): Content => (m.content === null ? { kind: 'empty', value: null } : (JSON.parse(m.content) as Content))

function startOf(m: WaitingRow): TaskStart {
  const content = contentOf(m)
  const check = checkedBy(m)
  const { fields, missing, left } = runFields(content, m.uses, m.event === null ? settingsOf(m.settings).fields : null)
  // whoever starts the task again from an event wants another run
  const mark = 'mark' in content && m.againOf === null ? content.mark : undefined
  return {
    id: m.id,
    taskId: m.taskId,
    kind: 'address',
    number: m.number,
    at: iso(m.receivedAt),
    ...(m.title ? { title: m.title } : {}),
    fields,
    ...(missing.length > 0 ? { missing } : {}),
    ...(left > 0 ? { left } : {}),
    ...(m.event === null ? {} : { trigger: { type: m.event, words: isTriggerType(m.event) ? TRIGGER_CATALOGUE[m.event].words : m.event, ...(mark ? { mark } : {}) } }),
    ...(m.againOf !== null ? { againBy: m.againBy ?? '' } : {}),
    ...(check ? { check } : {}),
    ...(m.limitSkipped > 0 ? { skippedBefore: { total: m.limitSkipped, ...(m.limitBy ? { by: m.limitBy } : {}) } } : {}),
  }
}

const REFUSED = { task_gone: 'task_gone', task_off: 'task_off' } as const

const LIMITED_BY: ReadonlySet<unknown> = new Set(TASK_LIMITED_BY)
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 1_000_000
/** A limit as the workspace names it; null for one that is not known here, or that says nothing. */
function limitOf(value: unknown, now: number): SaidFull | null {
  const { by, until, waits, skips, heard } = (value ?? {}) as { by?: unknown; until?: unknown; waits?: unknown; skips?: unknown; heard?: unknown }
  if (!LIMITED_BY.has(by)) return null
  const at = typeof until === 'string' ? Date.parse(until) : NaN
  // one that is over by its own clock is asked for again in a moment
  return { by: by as string, until: Number.isNaN(at) ? null : new Date(Math.max(at, now + 5_000)), waits: waits === true, skips: isCount(skips) ? skips : null, heard: isCount(heard) ? heard : 0 }
}

/** What the workspace answered: `held` and `full` name tasks with a limit. */
interface Said {
  results: readonly TaskStartResult[]
  held: readonly unknown[]
  full: readonly unknown[]
}

/** Writes what became of the messages; how many of them are settled. `askedAt`: when the workspace was called. */
async function settleResults(tx: OrgTx, env: TaskStartsEnv, workspaceId: string, rows: ReadonlyMap<string, WaitingRow>, { results, held, full }: Said, askedAt: number): Promise<number> {
  const nowMs = env.now()
  const now = new Date(nowMs)
  const tasks = new Set<string>()
  const asked = new Set([...rows.values()].map((m) => m.taskId))
  const since = new Date(askedAt)
  let heldTasks = 0
  const limits = new Map<string, SaidFull>()
  for (const [values, isHeld] of [[full, false], [held, true]] as const) {
    for (const value of values) {
      const limit = limitOf(value, nowMs)
      const { taskId } = (value ?? {}) as { taskId?: unknown }
      if (!limit || typeof taskId !== 'string' || !asked.has(taskId)) continue
      if (isHeld) heldTasks++
      // one that had room again in the meantime is asked for again all the same, not at once
      if (!limits.has(taskId)) limits.set(taskId, isHeld ? { ...limit, waits: true } : limit)
    }
  }
  for (const [taskId, limit] of [...limits].sort(([a], [b]) => (a < b ? -1 : 1))) await setFull(tx, { workspaceId, taskId }, limit, since, now)
  await lockMessages(tx, results.map((r) => r?.id).filter((id) => rows.has(id)))
  for (const result of results) {
    const m = rows.get(result?.id)
    if (!m || tasks.size > rows.size) continue
    if (result.state === 'started') {
      if (!(await runStarted(tx, env, workspaceId, m.id, result, now))) continue
    } else {
      const off = result.state === 'refused' && result.code === 'task_off'
      const state = result.state === 'skipped' || off ? 'skipped' : 'refused'
      const limit = result.state === 'skipped' ? limitOf(result.limit, nowMs) : null
      const reason = limit ? skippedBy(limit.by, limit.until) : result.state === 'refused' && result.code in REFUSED ? REFUSED[result.code as keyof typeof REFUSED] : 'other'
      const words = result.state === 'skipped' ? result.reason : result.message
      await tx.named('cowork.task_message_not_started')`
        update cowork_task_messages set state = ${state}, reason = ${reason}, detail = ${reason === 'other' ? String(words ?? '').toWellFormed().replaceAll('\0', '').slice(0, 300) || null : null}, ended_at = ${now}
        where org_id = ${tx.orgId} and id = ${m.id} and state = 'waiting'`
      env.metrics.taskMessages.inc({ outcome: state })
    }
    tasks.add(m.taskId)
  }
  if (tasks.size > 0) await dropOldContents(tx, workspaceId, [...tasks])
  for (const taskId of limits.keys()) await dropOldSkipped(tx, { workspaceId, taskId })
  return results.filter((r) => rows.has(r?.id)).length + heldTasks
}

/** Writes what the scripts said; how many messages are settled. What a check said that was changed meanwhile does not count: the new one is asked. */
async function settleScripts(tx: OrgTx, env: TaskStartsEnv, workspaceId: string, rows: ReadonlyMap<string, WaitingRow>, said: ReadonlyMap<string, Verdict>): Promise<number> {
  const now = new Date(env.now())
  const tasks = new Map<string, WaitingRow[]>()
  for (const m of rows.values()) tasks.set(m.taskId, [...(tasks.get(m.taskId) ?? []), m])
  let settled = 0
  // of all tasks at once and in one order, and their checks after them
  await lockMessages(tx, [...rows.keys()])
  for (const [taskId, messages] of [...tasks].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const key = { workspaceId, taskId }
    const check = await readCheck(tx, key, now, { lock: true })
    if (check?.settings.kind !== 'script' || check.version !== messages[0]!.script!.version) {
      settled++
      continue
    }
    const done = await settleVerdicts(tx, key, check, 'waiting', new Map(messages.map((m) => [m.id, said.get(m.id) ?? failed('not_started')])), now)
    settled += done.waiting + done.asking + done.skipped
    if (done.skipped > 0) {
      env.metrics.taskMessages.inc({ outcome: 'skipped' }, done.skipped)
      await dropOldContents(tx, workspaceId, [taskId])
    }
    if (done.asking > 0 || done.failed > 0) await planCheckNotice(tx, env, key, now)
  }
  return settled
}

/** Why a workspace does not take its messages now; `gone`: it never will. */
export function whyNot(err: unknown): TaskWaitReason | 'gone' {
  const limit = planLimitOf(err)
  if (limit !== null) return limit === 'runners.running.max' ? 'line' : 'quota'
  const reason = err instanceof WorkspaceUnavailableError ? err.reason : err instanceof RunnerCallError && err.reason === 'workspace_unavailable' ? err.detail : null
  switch (reason) {
    case 'quota':
      return 'quota'
    case 'capacity':
      return 'line'
    case 'owner_left':
      return 'owner_left'
    case 'feature_disabled':
    case 'suspended':
    case 'no_provider':
      return 'off'
    case 'deleted':
    case 'not_found':
      return 'gone'
  }
  if (err instanceof ApiError && err.code === 'capacity_full') return 'line'
  if (err instanceof RunnerCallError && err.reason === 'refused' && err.detail === BUDGET_ENDED) return 'budget'
  // a runner from before AUT-1 knows no such channel, or does not let the platform call it
  return err instanceof RunnerCallError && err.reason === 'refused' && (err.detail === 'CHANNEL_NOT_FOUND' || err.detail === 'CHANNEL_NOT_ALLOWED') ? 'old_version' : 'unreachable'
}

async function startTasks(env: TaskStartsEnv, orgId: string, workspaceId: string, ctx: Pick<JobContext, 'log' | 'signal'>): Promise<void> {
  const me = Bun.randomUUIDv7()
  const target: RunnerCallTarget = { orgId, workspaceId }
  /** Somebody else holds it: when that server died in the meantime, nobody would go on with it before the sweeper. */
  const afterTheOther = () =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const [row] = await tx.named('cowork.task_queue_other')<{ heldUntil: Date | null }>`select held_until as "heldUntil" from cowork_task_queues where org_id = ${orgId} and workspace_id = ${workspaceId}`
        if (!row?.heldUntil) return
        const until = new Date(row.heldUntil).getTime()
        await env.queue.enqueue({ kind: START_JOB, payload: { workspaceId }, runAt: new Date(until + 1_000), maxAttempts: 5, dedupeKey: `${START_JOB}:${workspaceId}:after:${until}` }, tx)
      },
      { name: 'cowork.task_queue_other' },
    )
  const letGo = () =>
    env.db.withOrg(orgId, (tx) => tx.named('cowork.task_queue_let_go')`update cowork_task_queues set held_by = null, held_until = null where org_id = ${orgId} and workspace_id = ${workspaceId} and held_by = ${me}`, { name: 'cowork.task_queue_let_go' })
  const hold = (name: string) => (tx: OrgTx) => tx.named(name)`
    update cowork_task_queues set held_by = ${me}, held_until = ${new Date(env.now() + HOLD_MS)}, updated_at = ${new Date(env.now())}
    where org_id = ${orgId} and workspace_id = ${workspaceId} and (held_by = ${me} or ((held_until is null or held_until <= ${new Date(env.now())}) and ${name === 'cowork.task_queue_take'}::boolean))`
  if ((await env.db.withOrg(orgId, hold('cowork.task_queue_take'), { name: 'cowork.task_queue_take' }).then(countOf)) === 0) return await afterTheOther()
  let askedAt = env.now()
  /** Another server has it: what this one does from now on would come twice. */
  let lost = false
  const timer = setInterval(() => {
    void env.db.withOrg(orgId, hold('cowork.task_queue_hold'), { name: 'cowork.task_queue_hold' }).then((r) => void (lost ||= countOf(r) === 0), (err: unknown) => ctx.log.warn('Messages of a workspace are held no longer', { event: 'task_starts.not_held', org_id: orgId, workspace_id: workspaceId, err }))
  }, HOLD_EVERY_MS)
  timer.unref?.()

  /** `until`: there is room again then, if nothing is said before. */
  const rest = async (reason: TaskWaitReason, { inLine = false, until }: { inLine?: boolean; until?: Date | undefined } = {}): Promise<void> => {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const nowMs = env.now()
        const [row] = await tx.named('cowork.task_queue_rest')<{ tries: number; upAt: Date | null }>`
          update cowork_task_queues set reason = ${reason}, reason_since = case when reason = ${reason} then reason_since else ${new Date(nowMs)} end, tries = tries + 1, held_by = null, held_until = null, updated_at = ${new Date(nowMs)}
          where org_id = ${orgId} and workspace_id = ${workspaceId} and held_by = ${me} returning tries, next_at as "upAt"`
        if (!row) return
        // its runner came up while this call to it failed (`runnerIsUp`)
        const isUp = reason === 'unreachable' && row.upAt !== null && new Date(row.upAt).getTime() > askedAt
        const usual = nowMs + (isUp ? UP_WAIT_MS : waitMs(row.tries - 1))
        const room = until ? Math.max(until.getTime(), nowMs + 1_000) : null
        // other tasks may wait for something else at the same time
        const next = new Date(room === null ? usual : reason === 'limit' ? room : Math.min(usual, room))
        await tx.named('cowork.task_queue_next')`update cowork_task_queues set next_at = ${inLine ? null : next} where org_id = ${orgId} and workspace_id = ${workspaceId}`
        if (inLine) return
        // out of the line meanwhile, so that it holds up nobody
        await leaveLine(tx, tasksSubject(workspaceId), new Date(nowMs))
        await env.queue.enqueue({ kind: START_JOB, payload: { workspaceId }, runAt: next, maxAttempts: 5, dedupeKey: `${START_JOB}:${workspaceId}:${next.getTime()}` }, tx)
      },
      { name: 'cowork.task_queue_rest' },
    )
    ctx.log.info('Messages wait for their workspace', { event: 'task_starts.wait', org_id: orgId, workspace_id: workspaceId, reason })
  }

  let place: Place | null = null
  let canCheck = true
  try {
    for (;;) {
      if (lost || ctx.signal.aborted) return
      await askTheHost(env, orgId, workspaceId)
      const next = await env.db.withOrg(orgId, (tx) => nextStarts(tx, env, workspaceId, me, { canCheck }), { name: 'cowork.task_starts_next' })
      if (next.kind === 'none') return
      if (next.kind === 'again') continue
      if (next.kind === 'rest') return await rest(next.reason, { until: next.until })
      askedAt = env.now()
      const actingFor = { userId: next.userId }
      const opts = { service: TASK_STARTS_SERVICE, actingFor, timeoutMs: CALL_MS, signal: ctx.signal }
      let said: Said = { results: [], held: [], full: [] }
      let checked: ReadonlyMap<string, Verdict> = new Map()
      try {
        place ??= await placeOrRest(
          { db: env.db, now: env.now, logger: env.logger, line: env.line },
          orgId,
          workspaceId,
          { subject: tasksSubject(workspaceId), kind: 'cowork', rank: 3, userId: next.userId, resume: { kind: START_JOB, payload: { workspaceId }, maxAttempts: 5 }, reason: 'platform_call', actor: { type: 'system', id: `platform:${TASK_STARTS_SERVICE}` } },
          async () => true,
        )
        if (!place) return await rest('line', { inLine: true })
        const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
        if (next.kind === 'check') checked = readAnswer(await env.runnerCalls.callRunner(target, 'automations:checkStarts', [ws.id, next.runs], opts))
        else {
          const answer = await env.runnerCalls.callRunner<{ [part in keyof Said]?: unknown }>(target, 'automations:startTasks', [ws.id, next.starts], opts)
          const listOf = (part: keyof Said): unknown[] => (Array.isArray(answer?.[part]) ? answer[part] : [])
          said = { results: listOf('results') as TaskStartResult[], held: listOf('held'), full: listOf('full') }
        }
      } catch (err) {
        if (err instanceof RunnerCallError && err.reason === 'runner_error' && /workspace not found/i.test(err.message)) forgetRunnerWorkspace(workspaceId)
        const why = whyNot(err)
        if (why === 'old_version' && next.kind === 'check') {
          canCheck = false
          continue
        }
        ctx.log.info('Messages were not handed to their workspace', { event: 'task_starts.not_handed', org_id: orgId, workspace_id: workspaceId, reason: why, detail: err instanceof RunnerCallError ? `${err.reason}:${err.detail ?? ''}`.slice(0, 200) : err instanceof Error ? err.name : 'error' })
        return await rest(why === 'gone' ? 'unreachable' : why)
      }
      const settled = await env.db.withOrg(
        orgId,
        async (tx) => {
          const n = next.kind === 'check' ? await settleScripts(tx, env, workspaceId, next.rows, checked) : await settleResults(tx, env, workspaceId, next.rows, said, askedAt)
          if (n > 0) await tx.named('cowork.task_queue_going')`update cowork_task_queues set tries = 0, reason = 'waking', reason_since = ${new Date(env.now())} where org_id = ${orgId} and workspace_id = ${workspaceId} and held_by = ${me} and (tries > 0 or reason <> 'waking')`
          return n
        },
        { name: 'cowork.task_starts_settle' },
      )
      await place.began()
      if (next.kind === 'check') ctx.log.info('Scripts of a workspace looked at messages', { event: 'task_checks.scripts', org_id: orgId, workspace_id: workspaceId, sent: next.runs.length, settled })
      else ctx.log.info('Messages were handed to their workspace', { event: 'task_starts.handed', org_id: orgId, workspace_id: workspaceId, sent: next.starts.length, settled })
      // the runner works on the first of them still
      if (settled === 0) return await rest('waking')
    }
  } finally {
    clearInterval(timer)
    place?.stop()
    // after an end in the middle (the server stops, the database was away) the next one need not wait for the minute
    await letGo().catch((err: unknown) => ctx.log.warn('Messages of a workspace stay held for a minute', { event: 'task_starts.not_let_go', org_id: orgId, workspace_id: workspaceId, err }))
  }
}

export function registerTaskStartJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(START_JOB, {
    samplePayload: { workspaceId: '01a2273d-97a2-7000-9e62-918f72541c99' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const workspaceId = String(payload.workspaceId ?? '')
      if (!ctx.orgId || !/^[0-9a-f-]{36}$/i.test(workspaceId)) return ctx.log.warn('A start of tasks without a workspace', { event: 'task_starts.invalid' })
      await startTasks(envOf(), ctx.orgId, workspaceId, ctx)
    },
  })
}
