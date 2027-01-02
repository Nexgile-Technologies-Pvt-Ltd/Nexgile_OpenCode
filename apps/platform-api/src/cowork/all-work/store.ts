/** The rows of `work_lists` and `work_entries` (migration 0744): every query of the list of all work. Each runs in the organisation (`Db.withOrg`), except the sweep's. */
import type { Db, OrgTx, SqlFragment } from '@nexgile/db'
import { ALL_WORK_LIMITS, type AllWorkEntry, type AllWorkKind, type AllWorkWorkspace, mayThere, placeIn, type WorkspaceRole } from '@nexgile/platform-client'
import type { RunnerAllWork } from '@nexgile/platform-client/internal'
import { standingOfRow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'
import { findPullRequestsOf } from '../../pull-requests/chats.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'

/** Two calls that change an entry at the same moment end one after the other, at most this much later than the row says. */
const OVERLAP_MS = 10_000
/** A reader that asked for longer than this for nothing gets the whole list, because what is gone is forgotten after an hour. */
const CHANGES_KEPT_MS = 50 * 60_000
/** Runners tell `ALL_WORK_LIMITS.entries` at most; one that does not keep to it does not fill the table. */
const ROWS_OF_ONE = ALL_WORK_LIMITS.entries + 200
/** What a chat or an agent wrote is kept this long after its last change; the runner tells it no longer either. */
export const ALL_WORK_WORDS_DAYS = 30

/** Small letters without their marks, as the page compares them (`plain` of `@nexgile/shared/all-work/list`). */
export const searchable = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

function wordsOf({ title, project, ask, result, repository, branch, pullRequest }: AllWorkEntry): string {
  return searchable([title, project?.name, ask?.text, result, repository, branch, pullRequest && `#${pullRequest.number}`].filter(Boolean).join('\n')).slice(0, 5_000)
}

// ── what a runner tells ─────────────────────────────────────────────────────

export interface Teller {
  workspaceId: string
  runnerInstanceId: string
}

/** Takes one call of a runner, which is the only one of its workspace: the credential of one that was replaced opens no route. `again`: the list here is not the one that the call goes on with. */
export async function takeWork(tx: OrgTx, { workspaceId, runnerInstanceId }: Teller, told: RunnerAllWork): Promise<{ again: boolean }> {
  const { list, n } = told
  // one call at a time for a workspace, also for its very first one
  await tx.named('all_work.lock')`select pg_advisory_xact_lock(hashtextextended(${`all_work:${workspaceId}`}, 0))`
  const [before] = await tx.named('all_work.list')<{ list: string; n: number }>`
    select list, n::float8 as n from work_lists where org_id = ${tx.orgId} and workspace_id = ${workspaceId}`
  const isSame = before?.list === list
  if (isSame && before.n >= n) return { again: false }
  if (!told.isFirst && (!isSame || before.n < told.after)) return { again: true }

  await tx.named('all_work.list_told')`
    insert into work_lists (org_id, workspace_id, runner_instance_id, list, n, is_complete, told_at)
    values (${tx.orgId}, ${workspaceId}, ${runnerInstanceId}, ${list}, ${n}, ${told.isLast}, clock_timestamp())
    on conflict (workspace_id) do update set runner_instance_id = excluded.runner_instance_id, list = excluded.list, n = excluded.n, told_at = excluded.told_at,
      is_complete = excluded.is_complete or (work_lists.is_complete and work_lists.list = excluded.list)`
  if (told.entries.length > 0) {
    // the last one of an entry that a call names twice
    const rows = [...new Map(told.entries.map((entry) => [`${entry.kind}/${entry.id}`, entry])).values()].map((entry) => ({
      kind: entry.kind, id: entry.id, entry, words: wordsOf(entry),
      is_waiting: entry.isWaiting, is_running: entry.state === 'works' || entry.state === 'queued', is_in_turn: entry.isInTurn, changed_at: entry.changedAt,
    }))
    await tx.named('all_work.told')`
      insert into work_entries (org_id, workspace_id, kind, id, list, entry, words, is_waiting, is_running, is_in_turn, changed_at, told_at)
      select ${tx.orgId}, ${workspaceId}, r.kind, r.id, ${list}, r.entry, r.words, r.is_waiting, r.is_running, r.is_in_turn, r.changed_at, clock_timestamp()
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(kind text, id text, entry jsonb, words text, is_waiting boolean, is_running boolean, is_in_turn boolean, changed_at timestamptz)
      on conflict (workspace_id, kind, id) do update set list = excluded.list, entry = excluded.entry, words = excluded.words, is_waiting = excluded.is_waiting,
        is_running = excluded.is_running, is_in_turn = excluded.is_in_turn, changed_at = excluded.changed_at, gone_at = null,
        told_at = case when work_entries.entry = excluded.entry then work_entries.told_at else excluded.told_at end`
  }
  if (told.gone.length > 0) await goAway(tx, workspaceId, tx.fragment`(w.kind, w.id) in (select g.kind, g.id from jsonb_to_recordset(${JSON.stringify(told.gone)}::text::jsonb) as g(kind text, id text))`)
  if (told.isLast) await goAway(tx, workspaceId, tx.fragment`w.list <> ${list}`)
  if (told.entries.length > 0) {
    await goAway(tx, workspaceId, tx.fragment`(w.kind, w.id) in (
      select o.kind, o.id from work_entries o where o.org_id = ${tx.orgId} and o.workspace_id = ${workspaceId} and o.entry is not null
      order by o.is_waiting desc, o.is_running desc, o.changed_at desc, o.id offset ${ROWS_OF_ONE})`)
    if (told.entries.some((entry) => entry.branch && entry.repository)) await findPullRequestsOf(tx, workspaceId)
  }
  await tx.named('all_work.forgotten')`delete from work_entries where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and gone_at < clock_timestamp() - interval '1 hour'`
  return { again: false }
}

/** The rows stay for a while without a word in them, so that readers hear of it. */
async function goAway(tx: OrgTx, workspaceId: string, which: SqlFragment): Promise<void> {
  await tx.named('all_work.gone')`
    update work_entries w set entry = null, words = '', is_waiting = false, is_running = false, is_in_turn = false, gone_at = clock_timestamp(), told_at = clock_timestamp()
    where w.org_id = ${tx.orgId} and w.workspace_id = ${workspaceId} and w.entry is not null and ${which}`
}

// ── what a person reads ─────────────────────────────────────────────────────

/** The workspaces that a person may open. */
export async function workspacesOf(tx: OrgTx, userId: string): Promise<AllWorkWorkspace[]> {
  const rows = await tx.named('all_work.workspaces')<{ id: string; name: string; isAwake: boolean; role: WorkspaceRole; who: Standing }>`
    select w.id, w.name, a.role, ${standingOfRow(tx)} as who,
      w.state = 'running' and exists (
        select 1 from work_lists l join runner_instances i on i.id = l.runner_instance_id where l.org_id = w.org_id and l.workspace_id = w.id and i.stopped_at is null) as "isAwake"
    from workspace_access a
      join memberships m on m.org_id = a.org_id and m.user_id = a.user_id
      join workspaces w on w.org_id = a.org_id and w.id = a.workspace_id
    where a.org_id = ${tx.orgId} and a.user_id = ${userId} and w.kind = 'interactive' and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
    order by lower(w.name), w.id`
  return rows.flatMap(({ id, name, isAwake, role, who }) => {
    const place = placeIn(role, who)
    return place ? [{ id, name, isAwake, mayApprove: mayThere(place, 'cowork.approve'), mayStart: mayThere(place, 'cowork.threads.start') }] : []
  })
}

export interface ReadEntry {
  workspaceId: string
  entry: AllWorkEntry
}
export interface GoneEntry {
  workspaceId: string
  kind: AllWorkKind
  id: string
}

/** A moment of the database, from which on every later change is found. */
export async function readingFrom(tx: OrgTx): Promise<Date> {
  const [row] = await tx.named('all_work.now')<{ at: Date }>`select clock_timestamp() as at`
  return new Date(row!.at.getTime() - OVERLAP_MS)
}

export const isTooOld = (after: Date, from: Date): boolean => from.getTime() - after.getTime() > CHANGES_KEPT_MS

/** What waits and works, then what changed last. `words`: only those in which each of them stands. */
export async function readEntries(tx: OrgTx, workspaceIds: string[], words: readonly string[], limit: number): Promise<ReadEntry[]> {
  if (workspaceIds.length === 0) return []
  return tx.named('all_work.entries')<ReadEntry>`
    select workspace_id as "workspaceId", entry from work_entries
    where org_id = ${tx.orgId} and workspace_id = any(${uuidArray(workspaceIds)}::uuid[]) and entry is not null
      and (select coalesce(bool_and(strpos(work_entries.words, w) > 0), true) from jsonb_array_elements_text(${JSON.stringify(words)}::text::jsonb) as w)
    order by is_waiting desc, is_running desc, changed_at desc, workspace_id, kind, id
    limit ${limit}`
}

export async function readChanges(tx: OrgTx, workspaceIds: string[], after: Date): Promise<{ entries: ReadEntry[]; gone: GoneEntry[] }> {
  if (workspaceIds.length === 0) return { entries: [], gone: [] }
  const rows = await tx.named('all_work.changes')<GoneEntry & { entry: AllWorkEntry | null }>`
    select workspace_id as "workspaceId", kind, id, entry from work_entries
    where org_id = ${tx.orgId} and workspace_id = any(${uuidArray(workspaceIds)}::uuid[]) and told_at > ${after}`
  return {
    entries: rows.flatMap(({ workspaceId, entry }) => (entry ? [{ workspaceId, entry }] : [])),
    gone: rows.flatMap(({ workspaceId, kind, id, entry }) => (entry ? [] : [{ workspaceId, kind, id }])),
  }
}

/** How many entries wait for a person who may open these workspaces: `waitsForMe` of `@nexgile/shared/all-work/list`. */
export async function countWaiting(tx: OrgTx, workspaces: readonly AllWorkWorkspace[]): Promise<number> {
  const inTurn = uuidArray(workspaces.filter((w) => w.isAwake && w.mayApprove).map((w) => w.id))
  const after = uuidArray(workspaces.filter((w) => w.mayStart).map((w) => w.id))
  const [row] = await tx.named('all_work.waiting')<{ waiting: number }>`
    select count(*)::int as waiting from work_entries
    where org_id = ${tx.orgId} and is_waiting and workspace_id = any(case when is_in_turn then ${inTurn}::uuid[] else ${after}::uuid[] end)`
  return row?.waiting ?? 0
}

/** What an entry asks now; null: nothing, also when it asked in the middle of a turn that ended with its workspace. */
export async function askNow(tx: OrgTx, workspaceId: string, kind: AllWorkKind, id: string): Promise<string | null> {
  const [row] = await tx.named('all_work.ask')<{ id: string | null }>`
    select e.entry -> 'ask' ->> 'id' as id from work_entries e join workspaces w on w.org_id = e.org_id and w.id = e.workspace_id
    where e.org_id = ${tx.orgId} and e.workspace_id = ${workspaceId} and e.kind = ${kind} and e.id = ${id} and (w.state = 'running' or not e.is_in_turn)`
  return row?.id ?? null
}

/** An entry as it is now, for whoever asked already whether the person may open the workspace; null: there is none, or it holds no words any more. */
export async function readEntry(tx: OrgTx, { workspaceId, kind, id }: { workspaceId: string; kind: AllWorkKind; id: string }): Promise<AllWorkEntry | null> {
  const [row] = await tx.named('all_work.entry')<{ entry: AllWorkEntry }>`
    select entry from work_entries where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and kind = ${kind} and id = ${id} and entry is not null`
  return row?.entry ?? null
}

// ── what goes ───────────────────────────────────────────────────────────────

/** Rows of workspaces that were deleted, and the last words of what has not changed for `ALL_WORK_WORDS_DAYS`. Runs again until a round finds less than `batchRows`. */
export async function sweepAllWork(db: Db, now: Date, batchRows = 1_000): Promise<number> {
  const before = new Date(now.getTime() - ALL_WORK_WORDS_DAYS * 86_400_000)
  const rounds = [
    () => db.system('retention.sweep', (tx) => tx.named('all_work.sweep_entries')`
      delete from work_entries where (workspace_id, kind, id) in (
        select e.workspace_id, e.kind, e.id from work_entries e join workspaces w on w.id = e.workspace_id where w.state = 'deleted' limit ${batchRows})
      returning id`, { name: 'all_work.sweep_entries' }),
    () => db.system('retention.sweep', (tx) => tx.named('all_work.sweep_lists')`
      delete from work_lists where workspace_id in (
        select l.workspace_id from work_lists l join workspaces w on w.id = l.workspace_id where w.state = 'deleted' limit ${batchRows})
      returning workspace_id`, { name: 'all_work.sweep_lists' }),
    () => db.system('retention.sweep', async (tx) => {
      const old = await tx.named('all_work.old_words')<{ workspace_id: string; kind: string; id: string; entry: AllWorkEntry }>`
        select workspace_id, kind, id, entry from work_entries where entry ->> 'result' is not null and changed_at < ${before} limit ${batchRows} for update skip locked`
      const rows = old.map(({ entry, ...key }) => ({ ...key, words: wordsOf({ ...entry, result: null }) }))
      if (rows.length > 0) await tx.named('all_work.forget_words')`
        update work_entries e set entry = e.entry || '{"result": null}'::jsonb, words = r.words, told_at = clock_timestamp()
        from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(workspace_id uuid, kind text, id text, words text)
        where e.workspace_id = r.workspace_id and e.kind = r.kind and e.id = r.id`
      return old
    }, { name: 'all_work.sweep_words' }),
  ]
  let total = 0
  for (const round of rounds) {
    for (;;) {
      const { length } = await round()
      total += length
      if (length < batchRows) break
    }
  }
  return total
}
