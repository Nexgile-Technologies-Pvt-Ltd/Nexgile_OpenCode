/**
 * JSY-2.2 (#1091): the rows of sending: the token that may write (`tracker_writers`), whose turn it is, and what of each pair
 * was compared last. Nothing here calls Jira.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeConnectionProblem, TrackerCategory, WorkItemStatus, WorkItemTicket } from '@nexgile/platform-client'
import type { ConnectionCredential } from '../../knowledge/connections/kinds.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { Known } from '../sync/rules.ts'
import { changedTurn, pairsOf, type LinkToPair } from '../sync/store.ts'
import type { TicketNow } from './rules.ts'

// ── the token that may write ─────────────────────────────────────────────────

const WRITER_LABEL = 'tracker-writer'

export interface WriterRow {
  setAt: Date
  setBy: string | null
  expiresAt: Date | null
  /** There is no token here: the connection goes through a relay, whose file says what may be changed and has the token for it. */
  relay: boolean
}

/** The connection, when a relay reaches its Jira. */
const throughRelay = (tx: OrgTx, connectionId: string | null) => tx.fragment`from knowledge_connections c where c.org_id = ${tx.orgId} and c.id = ${connectionId}::uuid and c.config ? 'relay'`

export async function writerOf(tx: OrgTx, connectionId: string | null): Promise<WriterRow | null> {
  const [row] = await tx.named('trackers.writer.get')<WriterRow>`
    select w.set_at as "setAt", left(u.display_name, 200) as "setBy", w.expires_at as "expiresAt", false as relay from tracker_writers w left join users u on u.id = w.set_by
      where w.org_id = ${tx.orgId} and w.connection_id = ${connectionId}::uuid
    union all select c.created_at, null, null, true ${throughRelay(tx, connectionId)}`
  return row ?? null
}

/** The token in plain text, to sign a call with it now. */
export async function writerCredential(tx: OrgTx, decrypt: DecryptForOrg, connectionId: string): Promise<{ credential: ConnectionCredential; expiresAt: Date | null } | null> {
  const [row] = await tx.named('trackers.writer.credential')<{ credential: Uint8Array; expiresAt: Date | null }>`
    select credential, expires_at as "expiresAt" from tracker_writers where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  if (!row) {
    const [relayed] = await tx.named('trackers.writer.relay')`select 1 ${throughRelay(tx, connectionId)}`
    return relayed ? { credential: { relay: true }, expiresAt: null } : null
  }
  const plain = await decrypt(tx, { label: WRITER_LABEL, id: connectionId }, unpackEncrypted(new Uint8Array(row.credential)))
  return { credential: JSON.parse(new TextDecoder().decode(plain)) as ConnectionCredential, expiresAt: row.expiresAt }
}

export async function storeWriter(tx: OrgTx, encrypt: EncryptForOrg, connectionId: string, writer: { credential: ConnectionCredential; expiresAt: Date | null; by: string }, now: Date): Promise<void> {
  const credential = packEncrypted(await encrypt(tx, { label: WRITER_LABEL, id: connectionId }, JSON.stringify(writer.credential)))
  await tx.named('trackers.writer.store')`
    insert into tracker_writers (org_id, connection_id, credential, expires_at, set_by, set_at) values (${tx.orgId}, ${connectionId}, ${credential}, ${writer.expiresAt}, ${writer.by}, ${now})
    on conflict (org_id, connection_id) do update set credential = excluded.credential, expires_at = excluded.expires_at, set_by = excluded.set_by, set_at = excluded.set_at`
  await nameWriter(tx, connectionId, 'secret' in writer.credential ? (writer.credential.clientId ?? null) : null)
}

/** The connection of Linear knows which app writes: one that reads too asks for the same rights each time (knowledge/connections/session.ts). */
async function nameWriter(tx: OrgTx, connectionId: string, clientId: string | null): Promise<void> {
  await tx.named('trackers.writer.name')`
    update knowledge_connections set config = (config - 'writerClientId') || ${JSON.stringify(clientId === null ? {} : { writerClientId: clientId })}::text::jsonb
    where org_id = ${tx.orgId} and id = ${connectionId} and kind = 'linear' and config ->> 'writerClientId' is distinct from ${clientId}`
}

/** Forgets the token: nothing is sent for any project of the connection any more. Answers those that were sending. */
export async function forgetWriter(tx: OrgTx, connectionId: string): Promise<string[]> {
  await tx.named('trackers.writer.forget')`delete from tracker_writers where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  await nameWriter(tx, connectionId, null)
  const rows = await tx.named('trackers.writer.stop')<{ id: string }>`
    update tracker_sync s set sending = 'off' from tracker_projects p
    where p.org_id = ${tx.orgId} and p.connection_id = ${connectionId} and s.org_id = p.org_id and s.tracker_id = p.id and s.sending <> 'off' returning s.tracker_id as id`
  const ids = rows.map((r) => r.id)
  await noneStarts(tx, ids)
  return ids
}

// ── whose turn it is ─────────────────────────────────────────────────────────

/** A sender that says nothing for so long is none any more. Longer than any one call to Jira. */
const TURN_MS = 3 * 60_000

/** A new ticket that did not get the item's values yet is a pair like others once nothing is sent. */
const noneStarts = (tx: OrgTx, trackerIds: readonly string[]) => tx.named('trackers.sending.none_starts')`
  update tracker_links set starts = false where org_id = ${tx.orgId} and starts and tracker_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(trackerIds)}::text::jsonb)))`

export async function setSending(tx: OrgTx, trackerId: string, on: boolean): Promise<void> {
  await tx.named('trackers.sending.set')`update tracker_sync set sending = ${on ? 'on' : 'off'} where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  if (!on) await noneStarts(tx, [trackerId])
  await letSend(tx, trackerId)
}
/** What held the sending up counts no more, because a person did something about it. A time that Jira named is kept. */
export async function letSend(tx: OrgTx, trackerId: string): Promise<void> {
  await tx.named('trackers.sending.let')`
    update tracker_sync set send_at = null, send_problem = null where org_id = ${tx.orgId} and tracker_id = ${trackerId} and send_by is null and coalesce(send_problem, '') not in ('too_many_requests', 'unreachable')`
}

/** Takes the turn to send for a project; false: it is stopped, another job is at it, or Jira asked to wait. */
export async function takeTurn(tx: OrgTx, trackerId: string, holder: string, now: Date): Promise<boolean> {
  const rows = await tx.named('trackers.sending.take')`
    update tracker_sync set send_by = ${holder}, send_at = ${new Date(now.getTime() + TURN_MS)}
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'on' and sending = 'on' and (send_at is null or send_at <= ${now}) returning 1`
  return rows.length > 0
}
/** Before each call that changes something in Jira: false once a person pressed Stop or changed the settings, or the turn is another job's. */
export async function keepTurn(tx: OrgTx, trackerId: string, holder: string, now: Date): Promise<boolean> {
  const rows = await tx.named('trackers.sending.keep')`
    update tracker_sync set send_at = ${new Date(now.getTime() + TURN_MS)} where org_id = ${tx.orgId} and tracker_id = ${trackerId} and send_by = ${holder} and state = 'on' and sending = 'on' returning 1`
  return rows.length > 0
}
/** Whether a person changed the settings since the turn began (`lookAgain`). Until this transaction is over nobody does. */
export async function isChangedTurn(tx: OrgTx, trackerId: string, holder: string): Promise<boolean> {
  const rows = await tx.named('trackers.sending.turn')<{ holder: string | null }>`select send_by as holder from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} for no key update`
  return rows[0]?.holder === changedTurn(holder)
}
/** Null: the turn is another job's. */
export async function endTurn(tx: OrgTx, trackerId: string, holder: string, end: { sentAt: Date | null; until: Date | null; problem: KnowledgeConnectionProblem | null }): Promise<'ended' | 'changed' | null> {
  const isChanged = await isChangedTurn(tx, trackerId, holder)
  const rows = await tx.named('trackers.sending.end')`
    update tracker_sync set send_by = null, send_at = ${end.until}, send_problem = ${end.problem}, sent_at = coalesce(${end.sentAt}, sent_at)
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and send_by in (${holder}, ${changedTurn(holder)}) returning 1`
  return rows.length === 0 ? null : isChanged ? 'changed' : 'ended'
}

// ── the pairs ────────────────────────────────────────────────────────────────

export interface PairToSend {
  id: string
  trackerId: string
  itemId: string
  externalId: string
  key: string
  version: number
  digest: string
  known: Known
  problems: WorkItemTicket['problems']
  /** The ticket was just made of the item: it gets what Jira sets from now on, too. */
  starts: boolean
  ticket: Omit<TicketNow, 'state'> & { category: TrackerCategory | null; resolution: string | null }
}

/** The pairs that hold and whose ticket is there. */
const linked = (tx: OrgTx, trackerId: string) => tx.fragment`
  from tracker_links l join work_items w on w.org_id = l.org_id and w.id = l.item_id join tracker_items i on i.org_id = l.org_id and i.tracker_id = l.tracker_id and i.external_id = l.external_id
  where l.org_id = ${tx.orgId} and l.tracker_id = ${trackerId} and l.state = 'linked' and i.state = 'here'
    and exists (select 1 from work_item_links k where k.id = l.link_id and k.org_id = l.org_id and k.unlinked_at is null)`
/** Those to send for: the item or the ticket is another than when they were compared last. */
const due = (tx: OrgTx, trackerId: string) => tx.fragment`${linked(tx, trackerId)} and (l.starts or l.sent_version is distinct from w.version or l.sent_seen is distinct from i.digest)`

type TicketRow = Omit<PairToSend, 'ticket'> & { title: string; statusId: string; status: string; category: TrackerCategory | null; body: string; leftOut: string | null; dueOn: string | null; facts: { resolution?: string; priority?: string; assignee?: string; assigneeId?: string; labels?: string[] } }
/** The ticket's part of a `TicketRow`. */
const ticketOf = (tx: OrgTx) => tx.fragment`i.key, w.version, encode(i.digest, 'hex') as digest, i.title, i.status_id as "statusId", i.status, i.category, i.body, i.left_out as "leftOut", i.due_on::text as "dueOn", i.facts`

/** Pairs to compare, the item that changed first comes first: those that are due; `all` of them; or `only` some, due or not. */
export async function pairsToSend(tx: OrgTx, trackerId: string, of: { limit: number; all?: boolean; except?: readonly string[] } | { only: readonly string[] }): Promise<PairToSend[]> {
  const only = 'only' in of ? of.only : null
  const except = 'except' in of ? (of.except ?? []) : []
  const from = only !== null
    ? tx.fragment`${linked(tx, trackerId)} and l.id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(only)}::text::jsonb)))`
    : 'all' in of && of.all ? linked(tx, trackerId) : due(tx, trackerId)
  const rows = await tx.named('trackers.sending.pairs')<TicketRow>`
    select l.id, l.tracker_id as "trackerId", l.item_id as "itemId", l.external_id::text as "externalId", l.known, l.send_problems as problems, l.starts, ${ticketOf(tx)}
    ${from} and l.id <> all(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(except)}::text::jsonb)))
    order by w.updated_at, l.id limit ${'limit' in of ? of.limit : of.only.length}`
  return rows.map(pairOf)
}

/** The pairs that these links would be, of which nothing is known yet. Nothing is stored. */
export async function pairsToBe(tx: OrgTx, trackerId: string, links: readonly LinkToPair[], limit: number): Promise<PairToSend[]> {
  if (links.length === 0) return []
  const rows = await tx.named('trackers.sending.pairs_to_be')<TicketRow>`
    with ${pairsOf(tx, trackerId, links)}
    select o.pair as id, ${trackerId}::uuid as "trackerId", o."itemId", o.external_id::text as "externalId", '{}'::jsonb as known, '[]'::jsonb as problems, false as starts, ${ticketOf(tx)}
    from once o join work_items w on w.org_id = ${tx.orgId} and w.id = o."itemId" join tracker_items i on i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.external_id = o.external_id
    where i.state = 'here' and not exists (select 1 from tracker_links l where l.org_id = ${tx.orgId} and l.tracker_id = ${trackerId} and l.external_id = o.external_id)
    order by w.updated_at, o.id limit ${limit}`
  return rows.map(pairOf)
}

function pairOf({ title, statusId, status, category, body, leftOut, dueOn, facts, ...pair }: TicketRow): PairToSend {
  return {
    ...pair,
    ticket: {
      statusId,
      statusName: status,
      category,
      resolution: facts.resolution ?? null,
      title,
      body,
      leftOut: { title: leftOut !== null && title === pair.key, body: leftOut !== null && body === '' },
      priority: facts.priority ?? null,
      assignee: facts.assignee ? { accountId: facts.assigneeId ?? null, name: facts.assignee } : null,
      dueDate: dueOn,
      labels: facts.labels ?? [],
    },
  }
}

export async function countToSend(tx: OrgTx, trackerId: string): Promise<number> {
  const [row] = await tx.named('trackers.sending.count')<{ n: number }>`select count(*)::int as n ${due(tx, trackerId)}`
  return row!.n
}
export async function moreToSend(tx: OrgTx, trackerId: string, except: readonly string[]): Promise<boolean> {
  const [row] = await tx.named('trackers.sending.more')<{ more: boolean }>`
    select exists (select 1 ${due(tx, trackerId)} and l.id <> all(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(except)}::text::jsonb)))) as more`
  return row!.more
}

/** A value of these fields is on its way: until it is known that it arrived, the one before counts for nothing. */
export async function noteOnItsWay(tx: OrgTx, pairId: string, sent: Known): Promise<void> {
  await tx.named('trackers.sending.on_its_way')`update tracker_links set known = known || ${JSON.stringify(sent)}::text::jsonb where org_id = ${tx.orgId} and id = ${pairId}`
}

/**
 * What the two were when they were compared, and what Jira did not take. `started`: a new ticket has the item's values, all
 * of them or not; what Jira sets, and did not take, is applied to the item then. `digest` null: the two are compared again.
 */
export async function settleSent(tx: OrgTx, pairId: string, to: { version: number; digest: string | null; known: Known; forget?: readonly string[]; problems: WorkItemTicket['problems']; started?: 'all' | 'some' }): Promise<void> {
  await tx.named('trackers.sending.settle')`
    update tracker_links set sent_version = ${to.version}, sent_seen = decode(${to.digest}, 'hex'), send_problems = ${JSON.stringify(to.problems)}::text::jsonb,
      known = (known - array(select jsonb_array_elements_text(${JSON.stringify(to.forget ?? [])}::text::jsonb))) || ${JSON.stringify(to.known)}::text::jsonb,
      starts = false, seen = case ${to.started ?? null}::text when 'all' then decode(${to.digest}, 'hex') when 'some' then null else seen end
    where org_id = ${tx.orgId} and id = ${pairId}`
}

/** What is known of the fields, without how often each was put right: a person asks for another try, so it is counted anew. */
const uncounted = (tx: OrgTx) => tx.fragment`(select coalesce(jsonb_object_agg(k.key, k.value - 'back'), '{}'::jsonb) from jsonb_each(known) k)`

/** The pair is looked at again: a person changed something that nobody here can see, such as a rule of the workflow. */
export async function sendAgain(tx: OrgTx, itemId: string): Promise<string | null> {
  const [row] = await tx.named('trackers.sending.again')<{ trackerId: string }>`
    update tracker_links set sent_seen = null, seen = case when problems <> '[]'::jsonb then null else seen end, known = ${uncounted(tx)} where org_id = ${tx.orgId} and item_id = ${itemId} returning tracker_id as "trackerId"`
  return row?.trackerId ?? null
}

/** A person asks for another try of a whole project: also of what the tracker changed back again and again. */
export async function countAnew(tx: OrgTx, trackerId: string): Promise<void> {
  await tx.named('trackers.sending.count_anew')`
    update tracker_links set known = ${uncounted(tx)} where org_id = ${tx.orgId} and tracker_id = ${trackerId} and send_problems @> '[{"code": "changed_back"}]'::jsonb`
}

/** Who the accounts of the Jira at `address` are, both ways; of two accounts of one person the one that was said last. */
export async function accountsAt(tx: OrgTx, address: string): Promise<{ members: Map<string, string>; accounts: Map<string, string> }> {
  const rows = await tx.named('trackers.people.all')<{ accountId: string; userId: string }>`
    select account_id as "accountId", user_id as "userId" from tracker_people where org_id = ${tx.orgId} and address = ${address} order by confirmed_at, account_id`
  return { members: new Map(rows.map((r) => [r.accountId, r.userId])), accounts: new Map(rows.map((r) => [r.userId, r.accountId])) }
}

export type StateIn = (ticket: { statusId: string; status: string; category: TrackerCategory | null; resolution: string | null }) => WorkItemStatus
