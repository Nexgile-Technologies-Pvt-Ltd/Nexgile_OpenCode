/**
 * What the work of an organisation costs (CTL-1, docs/cloud/budgets.md): one entry for each use of a model, whoever pays it, and sums of a quarter of an hour
 * for the organisation, for each person and for each group (migrations 0621, 0722). Every place that records use of a model goes through `ai-use.ts`, which writes here too.
 *
 * Only for an organisation whose switch `cloud.person_budgets` is on. When it is turned on, what `usage_events` knows of the two months before is copied once,
 * so that a budget for this month counts the whole month.
 */
import type { OrgTx } from '@nexgile/db'
import { OWN_USE_DAYS_KEPT, type SpendWork } from '@nexgile/platform-client'
import { quarterOf } from './local-days.ts'
import { ROLLUP_SLOTS } from './record.ts'
import { keepName, placeOf, placesOfAll, readGroupBudgets } from './spend-groups.ts'

export interface SpendInput {
  /** Unique in the organisation: the same use reported twice counts once. */
  key: string
  at: Date
  /** Null: nobody, or somebody who is not here any more; it counts for the organisation. */
  userId: string | null
  workspaceId: string | null
  sessionId?: string | null
  threadId?: string | null
  work: SpendWork
  model: string
  connectionKind: 'byok' | 'platform'
  microusd: number
  /** False: nobody knows a price for the model. */
  priced: boolean
  purseId?: string | null
}

/** The subject of `spend_buckets`: the organisation is ''. */
export const ORG_SUBJECT = ''
export const personSubject = (userId: string): string => `user:${userId}`
export const groupSubject = (groupId: string): string => `group:${groupId}`
/** The model of an entry for what a workspace used and never reported. */
export const UNREPORTED = '(not reported)'
export const gapKey = (purseId: string): string => `purse:${purseId}`
/** How long the rows of `spend_entries` are kept (`usage.retention`). */
export const ENTRY_DAYS = OWN_USE_DAYS_KEPT
/** How far back the use from before the switch is copied: a month that goes on, and the one before it. */
export const HISTORY_DAYS = 62

/** A turn is not longer than this: more is a clock that was set, or somebody's hand. */
const LONGEST_TURN_MS = 86_400_000

/** One organisation's spending at a time: whoever decides, or changes what was decided on, holds this until its transaction ends. */
export async function lockSpend(tx: OrgTx): Promise<void> {
  await tx.named('spend.lock')`select pg_advisory_xact_lock(hashtext(${`spend:${tx.orgId}`}))`
}

interface Change {
  at: Date
  userId: string | null
  groupId: string | null
  work: SpendWork
  /** Less than 0 when use that was counted as never reported came after all. */
  microusd: number
}

/** Many people write the sums of the organisation and of a group at once, and each takes one of the slots; a person has one. A gap and what ends it use slot 0. */
async function addToBuckets(tx: OrgTx, changes: readonly Change[], slot = Math.floor(Math.random() * ROLLUP_SLOTS)): Promise<void> {
  const rows = changes
    .filter((c) => c.microusd !== 0)
    .flatMap((c) => {
      const at = quarterOf(c.at)
      const row = { at, work: c.work, microusd: c.microusd }
      return [{ ...row, subject: ORG_SUBJECT, slot }, ...(c.userId ? [{ ...row, subject: personSubject(c.userId), slot: 0 }] : []), ...(c.groupId ? [{ ...row, subject: groupSubject(c.groupId), slot }] : [])]
    })
    // Always in this order: two that write the same rows then wait for each other, and never both
    .sort((a, b) => a.at.getTime() - b.at.getTime() || (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0) || a.microusd - b.microusd)
  for (const r of rows) {
    await tx.named('spend.bucket')`
      insert into spend_buckets (org_id, subject, at, work, slot, microusd) values (${tx.orgId}, ${r.subject}, ${r.at}, ${r.work}, ${r.slot}, greatest(0, ${r.microusd}::bigint))
      on conflict (org_id, subject, at, work, slot) do update set microusd = greatest(0, spend_buckets.microusd + ${r.microusd}::bigint)`
  }
}

/** So long a list of repositories is kept. */
const REPOSITORIES_MAX = 1000
/** The names of the repositories that a workspace has now, in the order of the alphabet: a thread's machine (MCH-1) works on those of its workspace. */
async function repositoriesOf(tx: OrgTx, workspaceId: string | null): Promise<string | null> {
  if (!workspaceId) return null
  const [row] = await tx.named('spend.repositories')<{ names: string | null }>`
    select string_agg(r.full_name, ', ' order by lower(r.full_name)) as names
    from workspaces w join workspace_repositories wr on wr.org_id = w.org_id and wr.workspace_id = case when w.thread_of is null then w.id else w.thread_of end join repositories r on r.org_id = w.org_id and r.id = wr.repository_id
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId}`
  return row?.names?.slice(0, REPOSITORIES_MAX) ?? null
}

/** The group that somebody's use is recorded for now. */
async function groupNow(tx: OrgTx, userId: string | null): Promise<string | null> {
  if (userId === null) return null
  const { counts } = await placeOf(tx, userId, await readGroupBudgets(tx))
  if (counts) await keepName(tx, counts)
  return counts?.id ?? null
}

/** Adds one use. False: it was there already. */
export async function recordSpend(tx: OrgTx, input: SpendInput): Promise<boolean> {
  const [purse] = input.purseId ? await tx.named('spend.purse_group')<{ groupId: string | null }>`select group_id::text as "groupId" from spend_purses where org_id = ${tx.orgId} and id = ${input.purseId}` : []
  const groupId = purse ? purse.groupId : await groupNow(tx, input.userId)
  const added = await tx.named('spend.entry')`
    insert into spend_entries (org_id, key, at, user_id, group_id, workspace_id, session_id, thread_id, work, model, connection_kind, microusd, priced, purse_id, repositories)
    values (${tx.orgId}, ${input.key}, ${input.at}, ${input.userId}::uuid, ${groupId}::uuid, ${input.workspaceId}::uuid, ${input.sessionId ?? null}, ${input.threadId ?? null}, ${input.work},
      ${input.model.slice(0, 200) || 'unknown'}, ${input.connectionKind}, ${input.microusd}, ${input.priced}, ${input.purseId ?? null}::uuid, ${await repositoriesOf(tx, input.workspaceId)})
    on conflict (org_id, key) do nothing returning key`
  if (added.length === 0) return false
  const back = input.purseId ? await countInPurse(tx, input.purseId, input.microusd) : null
  await addToBuckets(tx, [...(back ? [back] : []), { ...input, groupId }], back ? 0 : undefined)
  return true
}

/** How long an agent worked in a turn that ended (CTL-12). It costs nothing: what the turn cost came with the use of its model. */
export async function recordTurn(tx: OrgTx, turn: { key: string; at: Date; userId: string | null; workspaceId: string; sessionId: string; threadId: string | null; work: SpendWork; model: string | null; ms: number }): Promise<void> {
  await tx.named('spend.turn')`
    insert into spend_entries (org_id, key, at, user_id, workspace_id, session_id, thread_id, work, model, connection_kind, microusd, work_ms)
    values (${tx.orgId}, ${turn.key}, ${turn.at}, ${turn.userId}::uuid, ${turn.workspaceId}, ${turn.sessionId}, ${turn.threadId}, ${turn.work}, ${turn.model?.slice(0, 200) || 'unknown'}, 'byok', 0, ${Math.min(turn.ms, LONGEST_TURN_MS)})
    on conflict (org_id, key) do nothing`
}

/** What came as use from a purse: the runner holds that much less. What was counted as never reported is reported after all: what to take away again. */
async function countInPurse(tx: OrgTx, purseId: string, microusd: number): Promise<Change | null> {
  const [purse] = await tx.named('spend.purse_recorded')<{ gap: number }>`
    update spend_purses set recorded_microusd = recorded_microusd + ${microusd} where org_id = ${tx.orgId} and id = ${purseId} returning gap_microusd::float8 as gap`
  if (!purse || purse.gap === 0 || microusd === 0) return null
  const back = Math.min(purse.gap, microusd)
  await tx.named('spend.purse_gap_less')`update spend_purses set gap_microusd = gap_microusd - ${back} where org_id = ${tx.orgId} and id = ${purseId}`
  const [entry] = await tx.named('spend.gap_less')<Omit<Change, 'microusd'>>`
    update spend_entries set microusd = microusd - ${back} where org_id = ${tx.orgId} and key = ${gapKey(purseId)} returning at, user_id::text as "userId", group_id::text as "groupId", work`
  return entry ? { ...entry, microusd: -back } : null
}

/** What a workspace said it used and never reported counts as spent, for the person, the group and the kind of work of its purse. */
export async function recordGap(tx: OrgTx, purse: { id: string; workspaceId: string | null; userId: string | null; groupId: string | null; work: SpendWork; at: Date }, microusd: number): Promise<void> {
  await tx.named('spend.purse_gap')`update spend_purses set gap_microusd = gap_microusd + ${microusd} where org_id = ${tx.orgId} and id = ${purse.id}`
  // A purse that is settled a second time adds to the entry of the first, for the person and the group that this one names
  const [entry] = await tx.named('spend.gap')<Omit<Change, 'microusd'>>`
    insert into spend_entries (org_id, key, at, user_id, group_id, workspace_id, work, model, connection_kind, microusd, priced, purse_id, repositories)
    values (${tx.orgId}, ${gapKey(purse.id)}, ${purse.at}, ${purse.userId}::uuid, ${purse.groupId}::uuid, ${purse.workspaceId}::uuid, ${purse.work}, ${UNREPORTED}, 'byok', ${microusd}, true, ${purse.id},
      ${await repositoriesOf(tx, purse.workspaceId)})
    on conflict (org_id, key) do update set microusd = spend_entries.microusd + excluded.microusd returning at, user_id::text as "userId", group_id::text as "groupId", work`
  await addToBuckets(tx, [{ ...entry!, microusd }], 0)
}

export interface SumAsked {
  subject: string
  work: SpendWork | 'all'
  start: Date
  end: Date
}

/** The sums of several subjects and spans in one question, in the order they were asked in. */
export async function sumsOf(tx: OrgTx, asked: readonly SumAsked[]): Promise<number[]> {
  if (asked.length === 0) return []
  const rows = asked.map((a, i) => ({ i, subject: a.subject, work: a.work, from: a.start.toISOString(), until: a.end.toISOString() }))
  const found = await tx.named('spend.sums')<{ i: number; n: number }>`
    select a.i, (select coalesce(sum(b.microusd), 0)::float8 from spend_buckets b
      where b.org_id = ${tx.orgId} and b.subject = a.subject and b.at >= a."from" and b.at < a.until and (a.work = 'all' or b.work = a.work)) as n
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as a(i int, subject text, work text, "from" timestamptz, until timestamptz)`
  const sums = new Array<number>(asked.length).fill(0)
  for (const r of found) sums[r.i] = r.n
  return sums
}

/** What a subject used in a span, by kind of work, the largest first. */
export async function byWork(tx: OrgTx, subject: string, span: { start: Date; end: Date }): Promise<Array<{ work: SpendWork; microusd: number }>> {
  return tx.named('spend.by_work')<{ work: SpendWork; microusd: number }>`
    select work, sum(microusd)::float8 as microusd from spend_buckets
    where org_id = ${tx.orgId} and subject = ${subject} and at >= ${span.start} and at < ${span.end}
    group by work having sum(microusd) > 0 order by 2 desc, 1`
}

/** The number that goes up with each change of a budget; 0: nothing was ever set. */
export async function budgetsVersion(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('spend.version')<{ version: number }>`select version from spend_orgs where org_id = ${tx.orgId}`
  return row?.version ?? 0
}

/** Whether there is anything that `ensureHistory` and `ensureGroups` would copy. */
export async function hasHistory(tx: OrgTx, now: Date): Promise<boolean> {
  const [row] = await tx.named('spend.history_there')<{ is: boolean }>`
    select exists (select 1 from usage_events where org_id = ${tx.orgId} and meter = 'ai.cost_estimate_microusd' and quantity > 0 and occurred_at >= ${new Date(now.getTime() - HISTORY_DAYS * 86_400_000)}) as is`
  return row!.is
}

/**
 * Copies the use from before the switch, once for an organisation. `usage_events` knows the person, the workspace and the model; whether it was a chat or a
 * thread it does not know, so that work in a workspace of a person has the name `other`. True: an earlier transaction did it.
 */
export async function ensureHistory(tx: OrgTx, now: Date): Promise<boolean> {
  const [known] = await tx.named('spend.history_known')<{ copied: boolean }>`select history_copied_at is not null as copied from spend_orgs where org_id = ${tx.orgId}`
  if (known?.copied) return true
  await lockSpend(tx)
  const mine = await tx.named('spend.history_mark')`
    insert into spend_orgs (org_id, history_copied_at) values (${tx.orgId}, ${now})
    on conflict (org_id) do update set history_copied_at = excluded.history_copied_at where spend_orgs.history_copied_at is null returning org_id`
  if (mine.length === 0) return false
  await tx.named('spend.history_copy')`
    with copied as (
      insert into spend_entries (org_id, key, at, user_id, workspace_id, work, model, connection_kind, microusd)
      select e.org_id, regexp_replace(e.idempotency_key, ':ai\\.cost_estimate_microusd$', ''), e.occurred_at, m.user_id, e.workspace_id,
        case w.kind when 'specs_agent' then 'specs' when 'studio_agent' then 'studio' when 'review_agent' then 'review' when 'search_agent' then 'scan' else 'other' end,
        left(coalesce(nullif(e.dimensions->>'model', ''), 'unknown'), 200), case when e.dimensions->>'connectionKind' = 'platform' then 'platform' else 'byok' end, e.quantity
      from usage_events e
      left join workspaces w on w.org_id = e.org_id and w.id = e.workspace_id
      left join memberships m on m.org_id = e.org_id and m.user_id = e.user_id
      where e.org_id = ${tx.orgId} and e.meter = 'ai.cost_estimate_microusd' and e.quantity > 0 and e.occurred_at >= ${new Date(now.getTime() - HISTORY_DAYS * 86_400_000)}
      on conflict (org_id, key) do nothing
      returning at, user_id, work, microusd
    ), sums as (
      select '' as subject, to_timestamp(floor(extract(epoch from at) / 900) * 900) as at, work, sum(microusd) as microusd from copied group by 1, 2, 3
      union all
      select 'user:' || user_id, to_timestamp(floor(extract(epoch from at) / 900) * 900), work, sum(microusd) from copied where user_id is not null group by 1, 2, 3
    )
    insert into spend_buckets (org_id, subject, at, work, slot, microusd) select ${tx.orgId}, subject, at, work, 0, microusd from sums
    on conflict (org_id, subject, at, work, slot) do update set microusd = spend_buckets.microusd + excluded.microusd`
  return false
}

/**
 * Gives the use of this month and the one before it to the group that each person counts in now, once for an organisation: what was used before groups were
 * recorded, so that a budget for a group counts the whole month and the report of the month before has them too. True: an earlier transaction did it.
 */
export async function ensureGroups(tx: OrgTx, now: Date): Promise<boolean> {
  const [known] = await tx.named('spend.groups_known')<{ done: boolean }>`select groups_at is not null as done from spend_orgs where org_id = ${tx.orgId}`
  if (known?.done) return true
  await lockSpend(tx)
  const mine = await tx.named('spend.groups_mark')`
    insert into spend_orgs (org_id, groups_at) values (${tx.orgId}, ${now})
    on conflict (org_id) do update set groups_at = excluded.groups_at where spend_orgs.groups_at is null returning org_id`
  if (mine.length === 0) return false
  const places = await placesOfAll(tx, await readGroupBudgets(tx))
  const rows = [...places].flatMap(([userId, { counts }]) => (counts ? [{ userId, groupId: counts.id }] : []))
  if (rows.length === 0) return false
  for (const group of new Map([...places.values()].flatMap(({ counts }) => (counts ? [[counts.id, counts] as const] : []))).values()) await keepName(tx, group)
  const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000)
  await tx.named('spend.groups_history')`
    with people as (select * from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as p("userId" uuid, "groupId" uuid)),
      purses as (update spend_purses s set group_id = p."groupId" from people p where s.org_id = ${tx.orgId} and s.user_id = p."userId" and s.group_id is null and s.settled_at is null),
      given as (
        update spend_entries e set group_id = p."groupId" from people p where e.org_id = ${tx.orgId} and e.user_id = p."userId" and e.group_id is null and e.at >= ${since}
        returning e.group_id, e.at, e.work, e.microusd
      )
    insert into spend_buckets (org_id, subject, at, work, slot, microusd)
    select ${tx.orgId}, 'group:' || group_id, to_timestamp(floor(extract(epoch from at) / 900) * 900), work, 0, sum(microusd) from given where microusd > 0 group by 2, 3, 4
    on conflict (org_id, subject, at, work, slot) do update set microusd = spend_buckets.microusd + excluded.microusd`
  return false
}
