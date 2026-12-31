/**
 * AUT-4: the job `cowork.check_messages`. Messages of a task with a sentence stand as `checking` until the model answered; this asks it, a few at a time, the oldest
 * first, writes what becomes of them and has those that may start handed to their workspace. No workspace wakes up for it.
 *
 * - One server at a time for a task: it holds the check (`held_by`, one minute, renewed every 15 seconds). When it dies, another one goes on: from the queue,
 *   which tries the job again, or from the sweep (`sweepChecks`). An answer that was lost is asked for once more; it is written once.
 * - A limit of the task comes first: what it would skip costs no answer.
 * - A model that does not answer is asked again after ten seconds, then later and later, six times in about five minutes. Then the check of this message failed, and
 *   it is skipped or a person is asked, as the task says. It never starts by itself.
 * - While a budget in money is used up, the messages wait for its next period, and are over after a day as all that wait.
 */
import type { OrgTx } from '@nexgile/db'
import { TASK_START_LIMITS, type TaskCheckWait } from '@nexgile/platform-client'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { textArray } from '../../specs/requirement-sources.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { isOn, TASKS_START_FLAG, type TaskStartsEnv } from '../task-starts/env.ts'
import type { Content } from '../task-starts/message.ts'
import { planStart, skipWaiting } from '../task-starts/start.ts'
import { TASK_STARTS_SERVICE } from '../task-starts/started.ts'
import { countOf, dropOldContents, fullNow, lockMessages, readTask, wantsToStart, type TaskKey } from '../task-starts/store.ts'
import { failed, isLater, type Later, type Verdict } from './ask.ts'
import { planCheckNotice } from './notice.ts'
import { CHECK_JOB } from './plan.ts'
import { readCheck, settleVerdicts } from './store.ts'

export const HOLD_MS = 60_000
const HOLD_EVERY_MS = HOLD_MS / 4
/** Questions at the same time. */
export const AT_ONCE = 5
/** How often a model that does not answer is asked about a message, and how long the first wait is; each one is twice as long as the one before. */
export const TRIES = 6
const FIRST_WAIT_MS = 10_000
/** While a budget is used up, or the switch is off, it is looked at this often. */
const REST_MS = 15 * 60_000
const HOUR_MS = 3_600_000

export const tryAgainMs = (tries: number): number => FIRST_WAIT_MS * 2 ** Math.max(0, Math.min(tries, TRIES) - 1)

interface Message {
  id: string
  number: number
  title: string | null
  content: string | null
  inNameOf: string | null
  tries: number
}
type Next =
  | { kind: 'none' }
  | { kind: 'again' }
  | { kind: 'rest'; wait: TaskCheckWait | null; at: Date }
  | { kind: 'ask'; sentence: string; model: string | null; version: number; messages: Message[]; isMonthFull: boolean }

const firstOf = (...all: ReadonlyArray<ReadonlyMap<string, Date>>): Date => new Date(Math.min(...all.flatMap((one) => [...one.values()].map((at) => at.getTime()))))

/** What this run of the job found out already, with the time at which it is looked at again. */
interface NotNow {
  /** Messages about which the model gave no answer. */
  tried: Map<string, Date>
  /** People whose budget is used up; the empty name is nobody's. */
  spent: Map<string, Date>
}

/** What is asked next. */
async function nextChecks(tx: OrgTx, env: TaskStartsEnv, key: TaskKey, me: string, { tried, spent }: NotNow): Promise<Next> {
  const { workspaceId, taskId } = key
  const nowMs = env.now()
  const now = new Date(nowMs)
  const task = await readTask(tx, key, { lock: true })
  const over = async (state: 'expired' | 'refused' | 'skipped', reason: 'no_check' | 'task_gone' | 'task_off', before: Date | null): Promise<number> => {
    const rows = await tx.named('cowork.task_checks_over')<{ id: string }>`
      select id from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state = 'checking' ${before ? tx.fragment`and received_at < ${before}` : tx.fragment``}`
    if (rows.length === 0) return 0
    await lockMessages(tx, rows.map((r) => r.id))
    const n = countOf(await tx.named('cowork.task_checks_ended')`
      update cowork_task_messages set state = ${state}, reason = ${reason}, ended_at = ${now} where org_id = ${tx.orgId} and id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) and state = 'checking'`)
    env.metrics.taskMessages.inc({ outcome: state }, n)
    await dropOldContents(tx, workspaceId, [taskId])
    return n
  }
  // a task that is gone has no check either in a day; its messages are told so now
  if (!task) await over('refused', 'task_gone', null)
  else if (!task.enabled) await over('skipped', 'task_off', null)
  else {
    await over('expired', 'no_check', new Date(nowMs - TASK_START_LIMITS.waitingHours * HOUR_MS))
    const limit = fullNow(task.full, nowMs)
    if (limit && !limit.waits) await skipWaiting(tx, env, key, limit, task.toldAt, now)
  }
  const messages = await tx.named('cowork.task_checks_next')<Message>`
    select id, number, title, content, in_name_of as "inNameOf", check_tries as tries from cowork_task_messages
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state = 'checking'
      and not (id = any(${uuidArray([...tried.keys()])}::uuid[])) and not (coalesce(in_name_of::text, '') = any(${textArray([...spent.keys()])}::text[]))
    order by received_at, number limit ${AT_ONCE}`
  // its row last: a message that is written at this moment waits for this transaction with `planChecks`, or this one for it
  const check = await readCheck(tx, key, now, { lock: true })
  if (messages.length === 0) {
    if (tried.size + spent.size > 0) return { kind: 'rest', wait: tried.size > 0 ? 'model_away' : 'budget', at: firstOf(tried, spent) }
    const [left] = await tx.named('cowork.task_checks_left')<{ any: boolean }>`
      select exists (select 1 from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state = 'checking') as any`
    if (left!.any) return { kind: 'again' }
    await tx.named('cowork.task_check_done')`
      update cowork_task_checks set held_by = null, held_until = null, next_at = null, problem = null where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and held_by = ${me}`
    return { kind: 'none' }
  }
  // taken away or made a script: whoever did that moved the messages on in the same transaction
  if (check?.settings.kind !== 'sentence') return { kind: 'none' }
  if (!isOn(env, tx.orgId) || !env.flags.isEnabled(TASKS_START_FLAG, { orgId: tx.orgId })) return { kind: 'rest', wait: null, at: new Date(nowMs + REST_MS) }
  const { sentence, model, monthUsd } = check.settings
  return { kind: 'ask', sentence, model, version: check.version, messages, isMonthFull: monthUsd !== null && check.spentUsd >= monthUsd }
}

/** Writes the answers; those that came to a check that was changed meanwhile are forgotten, and the messages are asked about anew. */
async function settle(tx: OrgTx, env: TaskStartsEnv, key: TaskKey, version: number, said: ReadonlyMap<string, Verdict>, later: ReadonlyMap<string, Later>, me: string): Promise<boolean> {
  const now = new Date(env.now())
  await lockMessages(tx, [...said.keys(), ...later.keys()])
  const check = await readCheck(tx, key, now, { lock: true })
  const [held] = await tx.named('cowork.task_check_mine')<{ isMine: boolean }>`
    select held_by = ${me} as "isMine" from cowork_task_checks where org_id = ${tx.orgId} and workspace_id = ${key.workspaceId} and task_id = ${key.taskId}`
  if (!check || check.version !== version || !held?.isMine) return false
  const again = [...later].filter(([, one]) => one.wait === 'model_away').map(([id]) => id)
  if (again.length > 0) await tx.named('cowork.task_check_tries')`update cowork_task_messages set check_tries = check_tries + 1 where org_id = ${tx.orgId} and id = any(${uuidArray(again)}::uuid[]) and state = 'checking'`
  if (said.size === 0) return true
  const done = await settleVerdicts(tx, key, check, 'checking', said, now)
  if (done.skipped > 0) {
    env.metrics.taskMessages.inc({ outcome: 'skipped' }, done.skipped)
    await dropOldContents(tx, key.workspaceId, [key.taskId])
  }
  if (done.asking > 0 || done.failed > 0) await planCheckNotice(tx, env, key, now)
  if (done.waiting > 0 && (await wantsToStart(tx, key.workspaceId, now))) await planStart(tx, env, key.workspaceId, now)
  return true
}

async function checkMessages(env: TaskStartsEnv, orgId: string, key: TaskKey, ctx: Pick<JobContext, 'log' | 'signal'>): Promise<void> {
  const { workspaceId, taskId } = key
  const me = Bun.randomUUIDv7()
  const payload = { workspaceId, taskId }
  const hold = (isFirst: boolean) => (tx: OrgTx) => tx.named(isFirst ? 'cowork.task_check_take' : 'cowork.task_check_hold')`
    update cowork_task_checks set held_by = ${me}, held_until = ${new Date(env.now() + HOLD_MS)}, updated_at = ${new Date(env.now())}
    where org_id = ${orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and (held_by = ${me} or (${isFirst}::boolean and (held_until is null or held_until <= ${new Date(env.now())})))`
  const isTaken = countOf(await env.db.withOrg(orgId, hold(true), { name: 'cowork.task_check_take' })) > 0
  if (!isTaken) {
    // when that server died in the meantime, nobody would go on before the sweep
    await env.db.withOrg(orgId, async (tx) => {
      const check = await readCheck(tx, key, new Date(env.now()))
      if (!check?.heldUntil) return
      const until = new Date(check.heldUntil).getTime()
      await env.queue.enqueue({ kind: CHECK_JOB, payload, runAt: new Date(until + 1_000), maxAttempts: 5, dedupeKey: `${CHECK_JOB}:${workspaceId}:${taskId}:after:${until}` }, tx)
    }, { name: 'cowork.task_check_other' })
    return
  }
  let lost = false
  const timer = setInterval(() => {
    void env.db.withOrg(orgId, hold(false), { name: 'cowork.task_check_hold' }).then((r) => void (lost ||= countOf(r) === 0), (err: unknown) => ctx.log.warn('The check of a task is held no longer', { event: 'task_checks.not_held', org_id: orgId, workspace_id: workspaceId, err }))
  }, HOLD_EVERY_MS)
  timer.unref?.()
  const rest = (wait: TaskCheckWait | null, at: Date) =>
    env.db.withOrg(orgId, async (tx) => {
      const n = countOf(await tx.named('cowork.task_check_rest')`
        update cowork_task_checks set held_by = null, held_until = null, next_at = ${at}, problem = ${wait} where org_id = ${orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and held_by = ${me}`)
      if (n > 0) await env.queue.enqueue({ kind: CHECK_JOB, payload, runAt: at, maxAttempts: 5, dedupeKey: `${CHECK_JOB}:${workspaceId}:${taskId}:${at.getTime()}` }, tx)
    }, { name: 'cowork.task_check_rest' })

  const checkers = new Map<string | null, Promise<Awaited<ReturnType<TaskStartsEnv['checkers']['of']>>>>()
  const notNow: NotNow = { tried: new Map(), spent: new Map() }
  let asked = 0
  let version = 0
  try {
    for (;;) {
      if (lost || ctx.signal.aborted) return
      const next = await env.db.withOrg(orgId, (tx) => nextChecks(tx, env, key, me, notNow), { name: 'cowork.task_checks_next' })
      if (next.kind === 'none') return
      if (next.kind === 'again') {
        notNow.tried.clear()
        notNow.spent.clear()
        continue
      }
      if (next.kind === 'rest') return await rest(next.wait, next.at)
      if (next.version !== version) {
        version = next.version
        checkers.clear()
      }
      const said = new Map<string, Verdict>()
      const later = new Map<string, Later>()
      await Promise.all(next.messages.map(async (m) => {
        let one: Verdict | Later
        if (next.isMonthFull) one = failed('month')
        else {
          if (!checkers.has(m.inNameOf)) checkers.set(m.inNameOf, env.checkers.of(orgId, next, m.inNameOf))
          const checker = await checkers.get(m.inNameOf)!
          one = checker ? await checker.ask(m.title, m.content === null ? { kind: 'empty', value: null } : (JSON.parse(m.content) as Content), ctx.signal) : failed('no_model')
        }
        if (!isLater(one)) said.set(m.id, one)
        else if (one.wait === 'model_away' && m.tries + 1 >= TRIES) said.set(m.id, failed('model_away', one.usd))
        else later.set(m.id, one)
      }))
      // the server stops: what it had no time for is asked by the next one, and counts for no try
      if (ctx.signal.aborted && said.size === 0) return
      asked += said.size
      const isKept = await env.db.withOrg(orgId, (tx) => settle(tx, env, key, next.version, said, ctx.signal.aborted ? new Map() : later, me), { name: 'cowork.task_checks_settle' })
      if (!isKept) continue
      const now = env.now()
      for (const m of next.messages) {
        const one = later.get(m.id)
        if (one?.wait === 'budget') notNow.spent.set(m.inNameOf ?? '', new Date(Math.min(Math.max(one.againAt?.getTime() ?? Infinity, now + 1_000), now + REST_MS)))
        else if (one) notNow.tried.set(m.id, new Date(now + tryAgainMs(m.tries + 1)))
      }
      // not one answer: the others need not find out the same
      if (said.size === 0 && notNow.tried.size > 0) return await rest('model_away', firstOf(notNow.tried))
    }
  } finally {
    clearInterval(timer)
    if (asked > 0) ctx.log.info('A check looked at what came in for a task', { event: 'task_checks.asked', org_id: orgId, workspace_id: workspaceId, answers: asked, service: TASK_STARTS_SERVICE })
    await env.db.withOrg(orgId, (tx) => tx.named('cowork.task_check_let_go')`
      update cowork_task_checks set held_by = null, held_until = null where org_id = ${orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and held_by = ${me}`, { name: 'cowork.task_check_let_go' })
      .catch((err: unknown) => ctx.log.warn('The check of a task stays held for a minute', { event: 'task_checks.not_let_go', org_id: orgId, workspace_id: workspaceId, err }))
  }
}

const SWEPT = 500
const MINUTE_MS = 60_000

/**
 * Finds checks with messages that nobody looks after: their job ran out of attempts, or its server died. And ends questions that nobody answered in a week.
 * Over all organisations (SYSTEM_DB_USES.md): ids and times only.
 */
export async function sweepChecks(env: Pick<TaskStartsEnv, 'db' | 'queue' | 'now'>): Promise<{ checks: number; questions: number }> {
  const now = new Date(env.now())
  const ago = new Date(env.now() - MINUTE_MS)
  const found = await env.db.system('retention.sweep', (tx) => tx.named('cowork.task_checks_due')<{ orgId: string } & TaskKey>`
    select c.org_id as "orgId", c.workspace_id as "workspaceId", c.task_id as "taskId" from cowork_task_checks c
    where c.kind = 'sentence' and coalesce(c.held_until, '-infinity') < ${now} and coalesce(c.next_at, '-infinity') < ${ago} and c.updated_at < ${ago}
      and exists (select 1 from cowork_task_messages m where m.org_id = c.org_id and m.workspace_id = c.workspace_id and m.task_id = c.task_id and m.state = 'checking')
    limit ${SWEPT}`, { name: 'cowork.task_checks_due' })
  for (const { orgId, ...key } of found) {
    await env.db.withOrg(orgId, async (tx) => {
      // later than the last look: the next sweep does not find it before its job had its turn
      await tx.named('cowork.task_check_swept')`update cowork_task_checks set next_at = null, updated_at = ${now} where org_id = ${orgId} and workspace_id = ${key.workspaceId} and task_id = ${key.taskId}`
      await env.queue.enqueue({ kind: CHECK_JOB, payload: { ...key }, runAt: now, maxAttempts: 5 }, tx)
    }, { name: 'cowork.task_check_swept' })
  }
  const questions = await env.db.system('retention.sweep', (tx) => tx.named('cowork.task_questions_over')`
    update cowork_task_messages set state = 'expired', reason = 'nobody_answered', ended_at = ${now}
    where state = 'asking' and received_at < ${new Date(env.now() - TASK_START_LIMITS.askingHours * HOUR_MS)}`, { name: 'cowork.task_questions_over' })
  return { checks: found.length, questions: countOf(questions) }
}

export function registerCheckJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(CHECK_JOB, {
    samplePayload: { workspaceId: '01a2273d-97a2-7000-9e62-918f72541c99', taskId: 'k3xw9a' },
    maxAttempts: 5,
    async handler({ workspaceId, taskId }, ctx) {
      if (!ctx.orgId || typeof workspaceId !== 'string' || !/^[0-9a-f-]{36}$/i.test(workspaceId) || typeof taskId !== 'string') return ctx.log.warn('A check without its task', { event: 'task_checks.invalid' })
      await checkMessages(envOf(), ctx.orgId, { workspaceId, taskId }, ctx)
    },
  })
}
