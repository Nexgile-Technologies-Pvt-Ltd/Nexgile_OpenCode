/**
 * JSY-2.1 (#1090): the rows by which work items and tickets are kept in step: the settings of a project (`tracker_sync`), its
 * pairs (`tracker_links`), who an account of Jira is (`tracker_people`), and the tickets a webhook named (`tracker_hints`).
 * Nothing here calls Jira.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_SYNC_LIMITS, TrackerNewTickets, WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, type KnowledgeConnectionProblem, type TrackerOwners, type TrackerSync, type TrackerWebhookProblem, type WorkItemPriority, type WorkItemStatus, type WorkItemTicket, type WorkItemTicketField } from '@nexgile/platform-client'
import { ofToday } from '../../specs/past-work/today.ts'
import { ticketsBelow, type ReadyMapping } from '../client.ts'
import { ticketKeyOf } from '../groups.ts'
import { nameKey, priorityProposal } from '../mapping.ts'
import type { TrackerRow } from '../store.ts'
import { ownersOf, type Known } from './rules.ts'
import { readSetting } from '../../stored-setting.ts'

// ── the settings ─────────────────────────────────────────────────────────────

export interface SyncRow {
  on: boolean
  owners: TrackerOwners
  /** What a person said of names of priorities. */
  priorities: Array<{ name: string; to: WorkItemPriority }>
  changedAt: Date | null
  hook: { id: string; externalId: string | null; madeAt: Date; heardAt: Date | null; problem: TrackerWebhookProblem | null } | null
  // JSY-2.2
  sending: boolean
  sentAt: Date | null
  /** Why nothing gets through to Jira, and until when it is not asked. */
  sendProblem: KnowledgeConnectionProblem | null
  waitsUntil: Date | null
  /** The status there that a person chose for one here, by its id. */
  statuses: Partial<Record<WorkItemStatus, string>>
  newTickets: TrackerNewTickets
  newSince: Date | null
}

const prioritiesOf = (value: unknown): SyncRow['priorities'] =>
  Array.isArray(value) ? value.filter((p): p is { name: string; to: WorkItemPriority } => typeof p?.name === 'string' && (WORK_ITEM_PRIORITIES as readonly unknown[]).includes(p.to)) : []

const statusesOf = (value: Record<string, unknown> | undefined): SyncRow['statuses'] => Object.fromEntries(WORK_ITEM_STATUSES.flatMap((status) => (typeof value?.[status] === 'string' ? [[status, value[status]]] : [])))
const newTicketsOf = (value: unknown): TrackerNewTickets => {
  const parsed = readSetting(TrackerNewTickets, value).result
  return parsed.success ? parsed.data : { on: false, types: [], labels: [] }
}

/** The settings of a copied project; as they are at first when nobody touched them. */
export async function syncOf(tx: OrgTx, trackerId: string, opts: { lock?: boolean } = {}): Promise<SyncRow> {
  if (opts.lock) await tx.named('trackers.sync.lock')`select 1 from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} for update`
  const [row] = await tx.named('trackers.sync.get')<{ state: string; owners: Record<string, unknown>; priorities: unknown; changedAt: Date | null; hookId: string | null; externalId: string | null; madeAt: Date | null; heardAt: Date | null; problem: string | null; sending: string; sentAt: Date | null; sendProblem: string | null; waitsUntil: Date | null; statuses: Record<string, unknown>; newTickets: unknown; newSince: Date | null }>`
    select state, owners, priorities, changed_at as "changedAt", hook_id as "hookId", hook_external_id as "externalId", hook_made_at as "madeAt", hook_heard_at as "heardAt", hook_problem as problem,
      sending, sent_at as "sentAt", send_problem as "sendProblem", case when send_by is null then send_at end as "waitsUntil", statuses, new_tickets as "newTickets", new_since as "newSince"
    from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  return {
    on: row?.state === 'on',
    owners: ownersOf(row?.owners ?? {}),
    priorities: prioritiesOf(row?.priorities),
    changedAt: row?.changedAt ?? null,
    hook: row?.hookId ? { id: row.hookId, externalId: row.externalId, madeAt: row.madeAt!, heardAt: row.heardAt, problem: row.problem as TrackerWebhookProblem | null } : null,
    sending: row?.sending === 'on',
    sentAt: row?.sentAt ?? null,
    sendProblem: (row?.sendProblem ?? null) as KnowledgeConnectionProblem | null,
    waitsUntil: row?.waitsUntil ?? null,
    statuses: statusesOf(row?.statuses),
    newTickets: newTicketsOf(row?.newTickets),
    newSince: row?.newSince ?? null,
  }
}

/** The settings in place of the ones before; the row is made when there is none. */
export async function saveSync(tx: OrgTx, trackerId: string, sync: Pick<SyncRow, 'on' | 'owners' | 'priorities' | 'statuses' | 'newTickets' | 'newSince'>, by: string, now: Date): Promise<void> {
  const [state, owners, priorities] = [sync.on ? 'on' : 'off', JSON.stringify(sync.owners), JSON.stringify(sync.priorities)]
  const [statuses, newTickets] = [JSON.stringify(sync.statuses), JSON.stringify(sync.newTickets)]
  await tx.named('trackers.sync.save')`
    insert into tracker_sync (org_id, tracker_id, state, owners, priorities, statuses, new_tickets, new_since, updated_by, updated_at)
    values (${tx.orgId}, ${trackerId}, ${state}, ${owners}::text::jsonb, ${priorities}::text::jsonb, ${statuses}::text::jsonb, ${newTickets}::text::jsonb, ${sync.newSince}, ${by}, ${now})
    on conflict (org_id, tracker_id) do update set state = excluded.state, owners = excluded.owners, priorities = excluded.priorities, statuses = excluded.statuses, new_tickets = excluded.new_tickets,
      new_since = excluded.new_since, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
}

/** What a priority's name means: as a person said it, else as the ready mapping of the project has it, else by its word. */
export const meaningOfPriority = (said: SyncRow['priorities'], ready?: Pick<ReadyMapping, 'priorities'>) => {
  const byName = new Map([...Object.entries(ready?.priorities ?? {}), ...said.map((p) => [p.name, p.to] as const)].map(([name, to]) => [nameKey(name), to]))
  return (name: string): WorkItemPriority | null => byName.get(nameKey(name)) ?? priorityProposal(name)
}

/** What the tickets of the copy have: the names of their priorities and the accounts they are assigned to, the most used first. */
export async function wordsOf(tx: OrgTx, tracker: Pick<TrackerRow, 'id' | 'address' | 'shape'>, said: SyncRow['priorities']): Promise<Pick<TrackerSync, 'priorities' | 'people'>> {
  const priorities = await tx.named('trackers.sync.priorities')<{ name: string; tickets: number }>`
    select facts->>'priority' as name, count(*)::int as tickets from tracker_items
    where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and state = 'here' and facts ? 'priority' group by 1 order by 2 desc, 1 limit ${TRACKER_SYNC_LIMITS.priorities}`
  const people = await tx.named('trackers.sync.people')<{ accountId: string; name: string; tickets: number; ticket: string; userId: string | null; displayName: string | null }>`
    select t.account_id as "accountId", t.name, t.tickets, t.ticket, p.user_id as "userId", left(u.display_name, 200) as "displayName"
    from (select facts->>'assigneeId' as account_id, max(facts->>'assignee') as name, count(*)::int as tickets, (array_agg(key order by changed_on desc, number desc nulls last))[1] as ticket from tracker_items
          where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and state = 'here' and facts ? 'assigneeId' group by 1) t
    left join tracker_people p on p.org_id = ${tx.orgId} and p.address = ${tracker.address} and p.account_id = t.account_id left join users u on u.id = p.user_id
    order by t.tickets desc, lower(t.name), t.account_id limit ${TRACKER_SYNC_LIMITS.people}`
  const [means, decided] = [meaningOfPriority(said, tracker.shape.ready), new Set(said.map((p) => nameKey(p.name)))]
  return {
    priorities: priorities.map((p) => ({ ...p, to: means(p.name), decided: decided.has(nameKey(p.name)) })),
    people: people.map(({ userId, displayName, ...p }) => ({ ...p, user: userId ? { userId, displayName } : null })),
  }
}

/** Says who accounts of the Jira at `address` are; it counts for each of its projects. Answers how many changed. */
export async function savePeople(tx: OrgTx, address: string, people: ReadonlyArray<{ accountId: string; name: string; userId: string | null }>, by: string, now: Date): Promise<number> {
  let changed = 0
  for (const { accountId, name, userId } of people) {
    const rows = userId === null
      ? await tx.named('trackers.people.remove')`delete from tracker_people where org_id = ${tx.orgId} and address = ${address} and account_id = ${accountId} returning 1`
      : await tx.named('trackers.people.save')`
          insert into tracker_people as p (org_id, address, account_id, name, user_id, confirmed_by, confirmed_at) values (${tx.orgId}, ${address}, ${accountId}, ${name}, ${userId}, ${by}, ${now})
          on conflict (org_id, address, account_id) do update set name = excluded.name, user_id = excluded.user_id, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at
          where p.user_id <> excluded.user_id returning 1`
    changed += rows.length
  }
  return changed
}

/** Of these accounts of the Jira, the members they are. */
export async function personOf(tx: OrgTx, address: string, accountId: string): Promise<string | null> {
  const [row] = await tx.named('trackers.people.one')<{ userId: string }>`select user_id as "userId" from tracker_people where org_id = ${tx.orgId} and address = ${address} and account_id = ${accountId}`
  return row?.userId ?? null
}

/** The projects of the Jira at `address` whose sync is on: what is said of a person counts for each. */
export async function onAt(tx: OrgTx, address: string): Promise<string[]> {
  const rows = await tx.named('trackers.sync.on_at')<{ id: string }>`
    select p.id from tracker_projects p join tracker_sync s on s.org_id = p.org_id and s.tracker_id = p.id where p.org_id = ${tx.orgId} and p.address = ${address} and s.state = 'on'`
  return rows.map((r) => r.id)
}

// ── the pairs ────────────────────────────────────────────────────────────────

export async function pairCounts(tx: OrgTx, trackerId: string): Promise<TrackerSync['pairs']> {
  const [row] = await tx.named('trackers.pairs.counts')<TrackerSync['pairs']>`
    select count(*)::int as all, count(*) filter (where l.state = 'gone')::int as gone, count(*) filter (where l.state = 'linked' and (l.problems <> '[]'::jsonb or l.send_problems <> '[]'::jsonb))::int as problems
    from tracker_links l join work_item_links w on w.id = l.link_id and w.org_id = l.org_id and w.unlinked_at is null where l.org_id = ${tx.orgId} and l.tracker_id = ${trackerId}`
  return row!
}

/**
 * A job that sends read what the settings mean when its turn began. Once a person changed them, its turn is marked, so that it ends before the next
 * call and the next turn begins with what holds now (#2506). The mark is the turn's own id with this in front, where an id has the time it was made.
 */
const MARK = 'ffffffff'
export const changedTurn = (holder: string) => `${MARK}${holder.slice(MARK.length)}`

/** Before the pairs are written, as each turn has its row before them too. */
async function endTurns(tx: OrgTx, trackerId: string, forget: readonly WorkItemTicketField[]): Promise<void> {
  await tx.named('trackers.sending.changed')`update tracker_sync set send_by = overlay(send_by::text placing ${MARK} from 1)::uuid where org_id = ${tx.orgId} and tracker_id = ${trackerId} and send_by is not null`
  // the tickets of a whole spec say by the same settings what became of its tasks
  await tx.named('trackers.levels.changed')`
    update plan_ticket_runs set looked_at = null, turn_by = overlay(turn_by::text placing ${MARK} from 1)::uuid where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state <> 'making'`
  if (forget.length > 0) await tx.named('trackers.levels.forget')`
    update plan_tickets set known = known - array(select jsonb_array_elements_text(${JSON.stringify(forget)}::text::jsonb)) where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

/**
 * Pairs are looked at again: `all` when the settings changed; `problems` where something of the ticket could not be applied;
 * `refused` besides, what Jira did not take, which costs it a call each. `forget`: fields that another side sets from now on,
 * of which nothing is known then.
 */
export async function lookAgain(tx: OrgTx, trackerId: string, only: 'all' | 'problems' | 'refused' = 'all', forget: readonly WorkItemTicketField[] = []): Promise<void> {
  const [all, refused] = [only === 'all', only !== 'problems']
  if (all) await endTurns(tx, trackerId, forget)
  await tx.named('trackers.pairs.again')`
    update tracker_links set seen = case when ${all} or problems <> '[]'::jsonb then null else seen end, sent_seen = case when ${all} or (${refused} and send_problems <> '[]'::jsonb) then null else sent_seen end,
      known = known - array(select jsonb_array_elements_text(${JSON.stringify(forget)}::text::jsonb))
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and (${all} or problems <> '[]'::jsonb or (${refused} and send_problems <> '[]'::jsonb))`
}

/**
 * Links of work items of the project to a ticket at this address that are in no pair, the oldest first. Work that was taken over from
 * the past (PAS-2) names the ticket that it was done for, and is kept in step with none: nothing of it is sent there.
 */
async function linksWithoutPair(tx: OrgTx, tracker: Pick<TrackerRow, 'projectId'>, start: string): Promise<Array<{ id: string; itemId: string; url: string }>> {
  return tx.named('trackers.pairs.missing')<{ id: string; itemId: string; url: string }>`
    select l.id, l.item_id as "itemId", l.ref->>'url' as url
    from work_item_links l join work_items w on w.id = l.item_id and w.org_id = l.org_id
    where l.org_id = ${tx.orgId} and l.project_id = ${tracker.projectId} and l.kind = 'external' and l.unlinked_at is null and starts_with(lower(l.ref->>'url'), ${start}) and w.status <> 'canceled' and ${ofToday(tx)}
      and not exists (select 1 from tracker_links t where t.org_id = l.org_id and t.item_id = l.item_id)
    order by w.number, l.created_at, l.id`
}

/** Takes the pairs apart whose work item does not link its ticket any more. */
export async function dropUnlinked(tx: OrgTx, trackerId: string): Promise<number> {
  const rows = await tx.named('trackers.pairs.drop')`
    delete from tracker_links t where t.org_id = ${tx.orgId} and t.tracker_id = ${trackerId}
      and not exists (select 1 from work_item_links l where l.id = t.link_id and l.org_id = t.org_id and l.unlinked_at is null) returning 1`
  return rows.length
}

/** The same for one link that was just taken away: at once, and also where the project of its ticket is off or not connected any more, for an item can follow another ticket only then. */
export async function unpair(tx: OrgTx, linkId: string): Promise<boolean> {
  return (await tx.named('trackers.pairs.drop_one')`delete from tracker_links where org_id = ${tx.orgId} and link_id = ${linkId} returning 1`).length > 0
}

export interface LinkToPair {
  id: string
  itemId: string
  /** The key in the address of the link. */
  key: string
}
export async function linksToPair(tx: OrgTx, tracker: Pick<TrackerRow, 'projectId' | 'address'>): Promise<LinkToPair[]> {
  return (await linksWithoutPair(tx, tracker, ticketsBelow(tracker.address))).flatMap(({ id, itemId, url }) => {
    const key = ticketKeyOf(tracker.address, url)
    return key ? [{ id, itemId, key }] : []
  })
}
/** `once`: the pair that each of these links would be, one for an item and one for a ticket, which is found by its key, or one it had before. */
export const pairsOf = (tx: OrgTx, trackerId: string, links: readonly LinkToPair[]) => tx.fragment`
    given as materialized (select * from jsonb_to_recordset(${JSON.stringify(links.map((l, i) => ({ ...l, n: i, pair: Bun.randomUUIDv7() })))}::text::jsonb) as g (id uuid, "itemId" uuid, key text, n int, pair uuid)),
    found as (
      select distinct on (g.n) g.*, i.external_id, i.key as now_key
      from given g join tracker_items i on i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId}
        and (upper(i.key) = g.key or i.history @> jsonb_build_array(jsonb_build_object('what', 'key', 'from', g.key)))
      order by g.n, (upper(i.key) = g.key) desc, i.external_id
    ),
    once as (select distinct on ("itemId") * from (select distinct on (external_id) * from found order by external_id, n) x order by "itemId", n)`

/** Makes a pair for each of these links whose ticket is copied and in no pair. */
export async function addPairs(tx: OrgTx, tracker: Pick<TrackerRow, 'id' | 'projectId'>, links: readonly LinkToPair[], now: Date): Promise<number> {
  if (links.length === 0) return 0
  const rows = await tx.named('trackers.pairs.add')`
    with ${pairsOf(tx, tracker.id, links)}
    insert into tracker_links (id, org_id, tracker_id, project_id, item_id, link_id, external_id, key, created_at)
    select pair, ${tx.orgId}, ${tracker.id}, ${tracker.projectId}, "itemId", id, external_id, now_key, ${now} from once
    on conflict do nothing returning 1`
  return rows.length
}

/** Where the ticket of a pair is to be applied: it is another one than the one applied last, or gone, or back. One that Nexgile just made gets the item's values first (JSY-2.2). */
const IS_DUE = (tx: OrgTx) => tx.fragment`case when i.state = 'here' then not l.starts and (l.seen is distinct from i.digest or l.state <> 'linked') else l.state <> 'gone' end`

export interface DuePair {
  id: string
  itemId: string
}

/** Pairs whose ticket is another one than the one applied last, or is gone or back; the ticket that changed first comes first. */
export async function duePairs(tx: OrgTx, trackerId: string, limit: number): Promise<DuePair[]> {
  return tx.named('trackers.pairs.due')<DuePair>`
    select l.id, l.item_id as "itemId" from tracker_links l join tracker_items i on i.org_id = l.org_id and i.tracker_id = l.tracker_id and i.external_id = l.external_id
    where l.org_id = ${tx.orgId} and l.tracker_id = ${trackerId} and ${IS_DUE(tx)}
    order by i.changed_on, l.external_id limit ${limit}`
}

/** A ticket as the copy has it. */
export interface CopiedTicket {
  digest: string
  key: string
  title: string
  statusId: string
  status: string
  category: 'todo' | 'doing' | 'done' | null
  body: string
  leftOut: string | null
  dueOn: string | null
  facts: { resolution?: string; priority?: string; assignee?: string; assigneeId?: string; labels?: string[]; sprint?: string }
}
const COPIED = (tx: OrgTx) => tx.fragment`
  encode(i.digest, 'hex') as digest, i.key, i.title, i.status_id as "statusId", i.status, i.category, i.body, i.left_out as "leftOut", i.due_on::text as "dueOn", i.facts`

export interface PairTicket extends CopiedTicket {
  state: 'here' | 'gone'
  /** What the pair said so far. `labels`: the ticket's labels were compared with the item's before. */
  before: { state: string; problems: WorkItemTicket['problems']; labels: boolean }
}

/**
 * Locks a pair and answers its ticket as it is copied now; null when it is settled already or not there any more. The
 * caller holds the work item's row, so whoever changes the item waits, and two workers never apply one change twice.
 */
export async function takePair(tx: OrgTx, pairId: string): Promise<PairTicket | null> {
  await tx.named('trackers.pairs.lock')`select 1 from tracker_links where org_id = ${tx.orgId} and id = ${pairId} for update`
  const [row] = await tx.named('trackers.pairs.take')<PairTicket>`
    select i.state, ${COPIED(tx)},
      jsonb_build_object('state', l.state, 'problems', l.problems, 'labels', jsonb_exists(l.known, 'labels')) as before
    from tracker_links l join tracker_items i on i.org_id = l.org_id and i.tracker_id = l.tracker_id and i.external_id = l.external_id
    where l.org_id = ${tx.orgId} and l.id = ${pairId} and ${IS_DUE(tx)}`
  return row ?? null
}

export async function settlePair(tx: OrgTx, pairId: string, to: { digest: string; key: string; known: Known; problems: WorkItemTicket['problems']; changed: boolean }, now: Date): Promise<void> {
  await tx.named('trackers.pairs.settle')`
    update tracker_links set state = 'linked', seen = decode(${to.digest}, 'hex'), key = ${to.key}, known = known || ${JSON.stringify(to.known)}::text::jsonb, problems = ${JSON.stringify(to.problems)}::text::jsonb,
      changed_at = case when ${to.changed} then ${now} else changed_at end
    where org_id = ${tx.orgId} and id = ${pairId}`
}

/** The ticket is not in its project any more: the pair says so, and the work item stays as it is. */
export async function pairGone(tx: OrgTx, pairId: string): Promise<void> {
  await tx.named('trackers.pairs.gone')`update tracker_links set state = 'gone', problems = '[]'::jsonb where org_id = ${tx.orgId} and id = ${pairId}`
}

// ── new tickets (JSY-2.2) ────────────────────────────────────────────────────

export interface Arrival {
  externalId: string
  typeId: string
  type: string
  statusId: string
  status: string
  category: 'todo' | 'doing' | 'done' | null
  resolution: string | null
}

/**
 * Tickets that the rule for new ones is for: made in Jira since it is on, of its types and with one of its labels, and in
 * no pair. A label in Jira has no spaces: "coral shop" here is `coral-shop` there, as in what is sent.
 */
export async function arrivals(tx: OrgTx, trackerId: string, rule: Pick<SyncRow, 'newTickets' | 'newSince'>): Promise<Arrival[]> {
  const { types, labels } = rule.newTickets
  return tx.named('trackers.arrivals')<Arrival>`
    select i.external_id::text as "externalId", i.type_id as "typeId", i.type, i.status_id as "statusId", i.status, i.category, i.facts->>'resolution' as resolution
    from tracker_items i
    where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.state = 'here' and i.item_made_at is null and i.created_on >= ${rule.newSince}
      and (${types.length === 0} or i.type_id = any(array(select value from jsonb_array_elements_text(${JSON.stringify(types)}::text::jsonb))))
      and (${labels.length === 0} or exists (select 1 from jsonb_array_elements_text(coalesce(i.facts->'labels', '[]'::jsonb)) has join jsonb_array_elements_text(${JSON.stringify(labels)}::text::jsonb) wanted on regexp_replace(lower(wanted), '\\s+', '-', 'g') = regexp_replace(lower(has), '\\s+', '-', 'g')))
      and not exists (select 1 from tracker_links l where l.org_id = i.org_id and l.tracker_id = i.tracker_id and l.external_id = i.external_id)
      and not exists (select 1 from plan_tickets p where p.org_id = i.org_id and p.tracker_id = i.tracker_id and p.external_id = i.external_id)
    order by i.external_id`
}

/** The ticket of an arrival for whoever makes its work item, once: null when somebody did meanwhile, or Jira does not show it any more. */
export async function takeArrival(tx: OrgTx, trackerId: string, externalId: string, now: Date): Promise<CopiedTicket | null> {
  const [row] = await tx.named('trackers.arrivals.take')<CopiedTicket>`
    update tracker_items i set item_made_at = ${now}
    where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.external_id = ${externalId}::bigint and i.state = 'here' and i.item_made_at is null
      and not exists (select 1 from tracker_links l where l.org_id = i.org_id and l.tracker_id = i.tracker_id and l.external_id = i.external_id)
      and not exists (select 1 from plan_tickets p where p.org_id = i.org_id and p.tracker_id = i.tracker_id and p.external_id = i.external_id)
    returning ${COPIED(tx)}`
  return row ?? null
}

/** The pair of a work item and the ticket that it was made of, or that was made of it. */
export async function pairOf(tx: OrgTx, trackerId: string, itemId: string, externalId: string): Promise<{ id: string } | null> {
  const [row] = await tx.named('trackers.pairs.of')<{ id: string }>`
    select id from tracker_links where org_id = ${tx.orgId} and tracker_id = ${trackerId} and item_id = ${itemId} and external_id = ${externalId}::bigint`
  return row ?? null
}

export async function noteChange(tx: OrgTx, trackerId: string, now: Date): Promise<void> {
  await tx.named('trackers.sync.changed')`update tracker_sync set changed_at = ${now} where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

// ── what a webhook named ─────────────────────────────────────────────────────

/** A job that reads the named tickets and is this late is none any more: the next message starts another. */
const HEAR_LOST_MS = 10 * 60_000

/** One at a time from here on: what is read of the row next is what the one before wrote. */
export const lockHearing = (tx: OrgTx, trackerId: string) => tx.named('trackers.hints.lock')`select 1 from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} for update`

/** This ticket is to be read; true when a job has to be queued that does it. */
export async function wantRead(tx: OrgTx, trackerId: string, externalId: string, now: Date): Promise<boolean> {
  await lockHearing(tx, trackerId)
  await tx.named('trackers.hints.add')`
    insert into tracker_hints (org_id, tracker_id, external_id, heard_at) values (${tx.orgId}, ${trackerId}, ${externalId}, ${now})
    on conflict (org_id, tracker_id, external_id) do update set heard_at = greatest(tracker_hints.heard_at, excluded.heard_at)`
  const [row] = await tx.named('trackers.hints.when')<{ hearAt: Date | null }>`select hear_at as "hearAt" from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  if (!row || (row.hearAt && row.hearAt.getTime() > now.getTime() - HEAR_LOST_MS)) return false
  await hearNext(tx, trackerId, now)
  return true
}

/** Notes a good message, and the ticket it named (`externalId`); true when a job has to be queued that reads it. */
export async function hear(tx: OrgTx, trackerId: string, externalId: string | null, now: Date): Promise<boolean> {
  const start = externalId !== null && (await wantRead(tx, trackerId, externalId, now))
  await tx.named('trackers.hints.heard')`
    update tracker_sync set hook_heard_at = ${now}, hook_problem = case when hook_problem = 'signature_wrong' then null else hook_problem end where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  return start
}

/** When the job runs next that reads the named tickets; null: none is queued. */
export async function hearNext(tx: OrgTx, trackerId: string, at: Date | null): Promise<void> {
  await tx.named('trackers.hints.next_at')`update tracker_sync set hear_at = ${at} where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

export interface Hint {
  externalId: string
  /** With its microseconds, so that the same ticket named again meanwhile is told apart. */
  heardAt: string
}
export async function hints(tx: OrgTx, trackerId: string, limit: number): Promise<Hint[]> {
  return tx.named('trackers.hints.next')<Hint>`
    select external_id::text as "externalId", heard_at::text as "heardAt" from tracker_hints where org_id = ${tx.orgId} and tracker_id = ${trackerId} order by heard_at, external_id limit ${limit}`
}

/** These tickets were read; one that was named again meanwhile stays. */
export async function forgetHints(tx: OrgTx, trackerId: string, read: readonly Hint[]): Promise<void> {
  await tx.named('trackers.hints.forget')`
    delete from tracker_hints h using jsonb_to_recordset(${JSON.stringify(read)}::text::jsonb) as r ("externalId" bigint, "heardAt" timestamptz)
    where h.org_id = ${tx.orgId} and h.tracker_id = ${trackerId} and h.external_id = r."externalId" and h.heard_at <= r."heardAt"`
}

/** Whether tickets are left to read. When none is, the next message queues a job again. */
export async function moreToHear(tx: OrgTx, trackerId: string): Promise<boolean> {
  await lockHearing(tx, trackerId)
  const [row] = await tx.named('trackers.hints.left')<{ left: boolean }>`select exists (select 1 from tracker_hints where org_id = ${tx.orgId} and tracker_id = ${trackerId}) as left`
  return row!.left
}

/** What was named is not read: the next question what changed finds it, or nobody wants to know any more. */
export async function stopHearing(tx: OrgTx, trackerId: string): Promise<void> {
  await lockHearing(tx, trackerId)
  await tx.named('trackers.hints.clear')`delete from tracker_hints where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  await hearNext(tx, trackerId, null)
}

// ── the webhook ──────────────────────────────────────────────────────────────

export async function storeHook(tx: OrgTx, trackerId: string, hook: { id: string; secret: Uint8Array; externalId: string | null; checkAt: Date | null; problem?: TrackerWebhookProblem | null } | null, now: Date): Promise<void> {
  await tx.named('trackers.hook.store')`
    insert into tracker_sync (org_id, tracker_id, updated_at) values (${tx.orgId}, ${trackerId}, ${now}) on conflict do nothing`
  await tx.named('trackers.hook.set')`
    update tracker_sync set hook_id = ${hook?.id ?? null}::uuid, hook_secret = ${hook?.secret ?? null}::bytea, hook_external_id = ${hook?.externalId ?? null}, hook_made_at = ${hook ? now : null},
      hook_heard_at = null, hook_check_at = ${hook?.checkAt ?? null}, hook_failures = 0, hook_problem = ${hook?.problem ?? null}
    where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

/** What a look at the webhook in Jira came to; `from`: the one that was looked at, for it may be another one by now. */
export async function noteHook(tx: OrgTx, trackerId: string, from: string, to: { externalId?: string; problem: TrackerWebhookProblem | null; failed: boolean; checkAt: Date }): Promise<void> {
  await tx.named('trackers.hook.note')`
    update tracker_sync set hook_external_id = ${to.externalId ?? from}, hook_check_at = ${to.checkAt}, hook_failures = case when ${to.failed} then hook_failures + 1 else 0 end,
      hook_problem = case when ${to.problem}::text is null and hook_problem = 'signature_wrong' then hook_problem else ${to.problem}::text end
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and hook_external_id = ${from}`
}
