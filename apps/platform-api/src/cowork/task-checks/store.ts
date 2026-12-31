/**
 * AUT-4: the rows of **Only when …** (migration `cowork_task_checks`): the check of a task, and what it said of the messages of `task-starts/store.ts`.
 *
 * Everybody who takes several of these rows in one transaction takes them in one order: the task, its messages, its check, the queue of its workspace.
 */
import type { OrgTx } from '@nexgile/db'
import { TASK_CHECK_LIMITS, TASK_CHECK_WAITS, type TaskCheck, type TaskCheckAnswer, type TaskCheckSettings, type TaskCheckUnsure, type TaskCheckWait, type TaskMessageReason, type TaskMessageState } from '@nexgile/platform-client'
import { countOf, iso, lockMessages, type TaskKey } from '../task-starts/store.ts'
import type { Verdict } from './ask.ts'

export interface CheckRow {
  settings: TaskCheckSettings
  version: number
  madeBy: string | null
  madeByName: string | null
  madeAt: Date
  since: Date
  decided: number
  turned: number
  /** In the month of now. */
  spentUsd: number
  heldUntil: Date | null
  nextAt: Date | null
  problem: TaskCheckWait | null
}

interface Columns extends Omit<CheckRow, 'settings' | 'problem'> {
  kind: string
  sentence: string | null
  model: string | null
  script: string | null
  network: boolean
  notSure: TaskCheckUnsure
  failed: 'skip' | 'ask'
  monthUsd: number | null
  problem: string | null
}

/** The first day of the month of a moment (UTC), as PostgreSQL reads a date. */
export const monthOf = (at: Date): string => `${at.toISOString().slice(0, 7)}-01`

/** `lock`: nobody changes it before this transaction is over. */
export async function readCheck(tx: OrgTx, { workspaceId, taskId }: TaskKey, now: Date, { lock = false }: { lock?: boolean } = {}): Promise<CheckRow | null> {
  const [row] = await tx.named('cowork.task_check')<Columns>`
    select c.kind, c.sentence, c.model, c.script, c.network, c.not_sure as "notSure", c.failed, c.month_usd::float8 as "monthUsd", c.version, c.made_by as "madeBy",
      (select u.display_name from users u where u.id = c.made_by) as "madeByName", c.made_at as "madeAt", c.since, c.decided, c.turned,
      case when c.spent_month = ${monthOf(now)}::date then c.spent_usd::float8 else 0 end as "spentUsd", c.held_until as "heldUntil", c.next_at as "nextAt", c.problem
    from cowork_task_checks c where c.org_id = ${tx.orgId} and c.workspace_id = ${workspaceId} and c.task_id = ${taskId} ${lock ? tx.fragment`for no key update of c` : tx.fragment``}`
  if (!row) return null
  const { kind, sentence, model, script, network, notSure, failed, monthUsd, problem, ...rest } = row
  return {
    ...rest,
    settings: kind === 'sentence' ? { kind, sentence: sentence!, model, monthUsd, notSure, failed } : { kind: 'script', script: script!, network, notSure, failed },
    problem: TASK_CHECK_WAITS.find((one) => one === problem) ?? null,
  }
}

/** How many messages of a task wait for the answer of its model, and how many for a person. */
export async function countOpen(tx: OrgTx, { workspaceId, taskId }: TaskKey): Promise<{ checking: number; asking: number }> {
  const [row] = await tx.named('cowork.task_check_open')<{ checking: number; asking: number }>`
    select count(*) filter (where state = 'checking')::int as checking, count(*) filter (where state = 'asking')::int as asking from cowork_task_messages
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state in ('checking', 'asking')`
  return row!
}

export async function checkJson(tx: OrgTx, key: TaskKey, row: CheckRow): Promise<TaskCheck> {
  const { checking, asking } = await countOpen(tx, key)
  return {
    settings: row.settings,
    version: row.version,
    madeAt: iso(row.madeAt),
    madeBy: row.madeBy === null ? null : { id: row.madeBy, name: row.madeByName ?? '' },
    since: iso(row.since),
    decided: row.decided,
    turned: row.turned,
    spentUsd: row.spentUsd,
    waiting: checking,
    waitsFor: checking > 0 ? row.problem : null,
    nextTryAt: checking > 0 && row.problem !== null && row.nextAt ? iso(row.nextAt) : null,
    asking,
  }
}

/** Whether both ask the same, so that what was counted of the one holds for the other. */
export const asksTheSame = (a: TaskCheckSettings, b: TaskCheckSettings): boolean =>
  a.kind === 'sentence' ? b.kind === 'sentence' && a.sentence === b.sentence && a.model === b.model : b.kind === 'script' && a.script === b.script

/** Writes the check of a task, whoever had one before; the caller holds the row (`readCheck` with `lock`) and saw its version. */
export async function writeCheck(tx: OrgTx, { workspaceId, taskId }: TaskKey, before: CheckRow | null, s: TaskCheckSettings, userId: string, now: Date): Promise<void> {
  const of = s.kind === 'sentence' ? { sentence: s.sentence, model: s.model, script: null, network: false, monthUsd: s.monthUsd } : { sentence: null, model: null, script: s.script, network: s.network, monthUsd: null }
  const isNew = before === null || !asksTheSame(before.settings, s)
  await tx.named('cowork.task_check_save')`
    insert into cowork_task_checks as c (org_id, workspace_id, task_id, kind, sentence, model, script, network, not_sure, failed, month_usd, made_by, made_at, since)
    values (${tx.orgId}, ${workspaceId}, ${taskId}, ${s.kind}, ${of.sentence}, ${of.model}, ${of.script}, ${of.network}, ${s.notSure}, ${s.failed}, ${of.monthUsd}, ${userId}, ${now}, ${now})
    on conflict (org_id, workspace_id, task_id) do update set kind = excluded.kind, sentence = excluded.sentence, model = excluded.model, script = excluded.script, network = excluded.network,
      not_sure = excluded.not_sure, failed = excluded.failed, month_usd = excluded.month_usd, made_by = excluded.made_by, made_at = excluded.made_at, version = c.version + 1, updated_at = excluded.made_at,
      since = case when ${isNew}::boolean then excluded.since else c.since end, decided = case when ${isNew}::boolean then 0 else c.decided end, turned = case when ${isNew}::boolean then 0 else c.turned end,
      next_at = null, problem = null`
}

/** What becomes of a message after the check. */
export function outcomeOf({ answer }: Pick<Verdict, 'answer'>, { notSure, failed }: Pick<TaskCheckSettings, 'notSure' | 'failed'>): { state: 'waiting' | 'asking' | 'skipped'; reason: TaskMessageReason | null } {
  if (answer === 'yes') return { state: 'waiting', reason: null }
  if (answer === 'no') return { state: 'skipped', reason: 'check_no' }
  if (answer === 'unsure') return notSure === 'run' ? { state: 'waiting', reason: null } : notSure === 'ask' ? { state: 'asking', reason: null } : { state: 'skipped', reason: 'check_unsure' }
  // whatever was chosen: one that could not be checked never starts a run by itself
  return failed === 'ask' ? { state: 'asking', reason: null } : { state: 'skipped', reason: 'check_failed' }
}

export interface Settled {
  /** So many may start now, wait for a person, and were skipped. */
  waiting: number
  asking: number
  skipped: number
  failed: number
}

/**
 * Writes what the check said of messages. The caller holds them (`lockMessages`) and the check (`readCheck` with `lock`), so that an answer to a check that
 * was changed meanwhile never counts. `from`: the state in which they waited for it.
 */
export async function settleVerdicts(tx: OrgTx, key: TaskKey, check: CheckRow, from: 'checking' | 'waiting', said: ReadonlyMap<string, Verdict>, now: Date): Promise<Settled> {
  const { workspaceId, taskId } = key
  let room = TASK_CHECK_LIMITS.asking - (await countOpen(tx, key)).asking
  const done: Settled = { waiting: 0, asking: 0, skipped: 0, failed: 0 }
  let decided = 0
  let usd = 0
  for (const [id, one] of said) {
    let { state, reason }: { state: TaskMessageState; reason: TaskMessageReason | null } = outcomeOf(one, check.settings)
    if (state === 'asking' && room <= 0) [state, reason] = ['skipped', 'questions_full']
    const result = one.result && Object.keys(one.result).length > 0 ? JSON.stringify(one.result) : null
    const n = countOf(await tx.named('cowork.task_message_checked')`
      update cowork_task_messages set state = ${state}, reason = ${reason}, ended_at = ${state === 'skipped' ? now : null}, check_answer = ${one.answer}, check_reason = ${one.reason}, check_problem = ${one.problem},
        check_result = ${result}::text::jsonb, check_usd = coalesce(check_usd, 0) + ${one.usd}, checked_at = ${now}
      where org_id = ${tx.orgId} and id = ${id} and state = ${from} and check_answer is null`)
    usd += one.usd
    if (n === 0) continue
    if (state === 'asking') room--
    done[state as 'waiting' | 'asking' | 'skipped']++
    if (one.answer === 'failed') done.failed++
    // a question to a person is no decision of the check
    else if (state !== 'asking' && reason !== 'questions_full') decided++
  }
  await spend(tx, { workspaceId, taskId }, usd, decided, now)
  return done
}

/** Counts what answers cost, and how many messages the check decided. */
export async function spend(tx: OrgTx, { workspaceId, taskId }: TaskKey, usd: number, decided: number, now: Date): Promise<void> {
  if (usd === 0 && decided === 0) return
  const month = monthOf(now)
  await tx.named('cowork.task_check_spent')`
    update cowork_task_checks set decided = decided + ${decided}, spent_usd = case when spent_month = ${month}::date then spent_usd else 0 end + ${usd}, spent_month = ${month}::date
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId}`
}

/** A person starts a run of a message that the check skipped: the first time, that turns its decision around. */
export async function turnedAround(tx: OrgTx, { workspaceId, taskId }: TaskKey, messageId: string, userId: string, now: Date): Promise<void> {
  const [row] = await tx.named('cowork.task_message_turned')<{ receivedAt: Date; reason: string }>`
    update cowork_task_messages set decided_by = ${userId}, decided_at = ${now}
    where org_id = ${tx.orgId} and id = ${messageId} and state = 'skipped' and reason in ('check_no', 'check_unsure', 'check_failed', 'questions_full') and decided_at is null returning received_at as "receivedAt", reason`
  // one that failed, or that nobody could be asked about, was no decision of the check
  if (!row || row.reason === 'check_failed' || row.reason === 'questions_full') return
  await tx.named('cowork.task_check_turned')`
    update cowork_task_checks set turned = turned + 1 where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and since <= ${row.receivedAt} and turned < decided`
}

/**
 * The check of a task was changed or taken away: what waits for an answer is asked anew, or goes on as if there had never been one. True: the workspace has
 * messages that may start now.
 */
export async function moveUnchecked(tx: OrgTx, { workspaceId, taskId }: TaskKey, to: 'checking' | 'waiting'): Promise<number> {
  const from = to === 'checking' ? 'waiting' : 'checking'
  const rows = await tx.named('cowork.task_messages_unchecked')<{ id: string }>`
    select id from cowork_task_messages where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state = ${from} and check_answer is null and again_of is null and number is not null`
  await lockMessages(tx, rows.map((r) => r.id))
  return countOf(await tx.named('cowork.task_messages_moved')`
    update cowork_task_messages set state = ${to}, check_tries = 0
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and state = ${from} and check_answer is null and again_of is null and number is not null`)
}
