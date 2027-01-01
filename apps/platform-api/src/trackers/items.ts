/**
 * JSY-1.1 (#1087): the tickets of the copy (`tracker_items`).
 *
 * What a ticket says goes through the same two gates as every text that comes in, before it is stored. Nobody is there to
 * ask, so of the organisation's policy on personal data (DSI-6) `mask` and `ask` hide the values, and `refuse` leaves the
 * text out. What looks like a credential leaves the text out as well: people paste them into tickets. Such a ticket stays
 * in the copy, with its key, type and status, and says why its text is missing (`left_out`), so the counts stay right.
 *
 * JSY-3: a ticket's comments and the names of its files are read with it and go through the same gates (comments.ts).
 *
 * A digest of everything that is stored tells a ticket that did not change, which is then not written again.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_LIMITS, type PersonalDataPolicy } from '@nexgile/platform-client'
import { findSecretsInContent, namedPasswordLines } from '@nexgile/shared/artifacts/secret-check'
import { createHash } from 'node:crypto'
import { tellTickets, ticketsBefore } from '../cowork/task-triggers/tickets-queue.ts'
import { ApiError } from '../http/errors.ts'
import { judgeText } from '../knowledge/personal-data/texts.ts'
import type { ReadTicket } from './client.ts'
import { asideOf, storeAside, type CommentRule, type ReadAside } from './comments.ts'
import { cut } from './jira/fields.ts'

export type LeftOut = 'secret' | 'personal_data'

const TITLE_CHARS = 500

/** The text as it may be stored, or why it may not. `policy` is null while nothing is looked for. */
export function cleaned(text: string, max: number, policy: PersonalDataPolicy | null): { text: string } | { leftOut: LeftOut } {
  // PostgreSQL stores no zero character
  const safe = text.replaceAll('\0', '')
  // a password next to its name too: a ticket is where people write the sign-in of a test system down, and a Knowledge file's line with one is hidden
  if (findSecretsInContent(safe).length > 0 || namedPasswordLines(safe.split('\n')).length > 0) return { leftOut: 'secret' }
  if (!policy) return { text: safe }
  try {
    return { text: cut(judgeText(policy, safe, { person: false, hide: true }).text, max) }
  } catch (err) {
    if (err instanceof ApiError && err.code === 'personal_data_refused') return { leftOut: 'personal_data' }
    throw err
  }
}

const filled = (facts: Record<string, unknown>) => Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== null && !(Array.isArray(v) && v.length === 0)))

export const digestOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)

/** A ticket's row, without what depends on the copy (its id, when it was read). `rule`: which of its comments are kept, if they were read. */
export function rowOf(ticket: ReadTicket, policy: PersonalDataPolicy | null, rule: CommentRule | null) {
  let leftOut: LeftOut | null = null
  const may = (text: string, max: number, instead: string): string => {
    const came = cleaned(text, max, policy)
    if ('text' in came) return came.text
    leftOut ??= came.leftOut
    return instead
  }
  const row = {
    key: ticket.key,
    number: /[-#&](\d{1,18})$/.exec(ticket.key)?.[1] ?? null,
    title: may(ticket.title, TITLE_CHARS, ticket.key) || ticket.key,
    type_id: ticket.typeId,
    status_id: ticket.statusId,
    type: ticket.type,
    status: ticket.status,
    category: ticket.category,
    parent_key: ticket.parentKey,
    body: may(ticket.body, TRACKER_LIMITS.bodyChars, ''),
    fields: Object.fromEntries(
      Object.entries(ticket.fields).flatMap(([id, value]): Array<[string, string | number]> => {
        if (typeof value === 'number') return [[id, value]]
        const text = may(value, TRACKER_LIMITS.fieldChars, '')
        return text ? [[id, text]] : []
      }),
    ),
    facts: filled({
      resolution: ticket.resolution,
      priority: ticket.priority,
      reporter: ticket.reporter,
      assignee: ticket.assignee,
      assigneeId: ticket.assigneeId,
      agentId: ticket.agentId ?? null,
      sprint: ticket.sprint,
      labels: ticket.labels,
      components: ticket.components,
      fixVersions: ticket.fixVersions,
      affectsVersions: ticket.affectsVersions,
      links: ticket.links,
    }),
    history: ticket.history,
    due_on: ticket.dueOn,
    created_on: ticket.createdAt.toISOString(),
    changed_on: ticket.changedAt.toISOString(),
    resolved_on: ticket.resolvedAt?.toISOString() ?? null,
  }
  const all = { ...row, left_out: leftOut as LeftOut | null }
  const aside: ReadAside | null = asideOf(ticket, rule, (text) => cleaned(text, TRACKER_LIMITS.commentChars, policy))
  // a ticket without comments and files has none, also before they were first read; null: they were not read this time
  const asideDigest = aside && (aside.comments_total > 0 || aside.files.length > 0 ? digestOf(aside) : '')
  return { row: { external_id: ticket.externalId, ...all, digest: digestOf(all), aside_digest: asideDigest }, aside }
}
export type TicketRow = ReturnType<typeof rowOf>

export interface StoredCounts {
  read: number
  added: number
  changed: number
  unchanged: number
  refused: number
}

/** No answer of a tracker is older than this when it is stored. */
const ANSWER_MAX_MS = 10 * 60_000

/**
 * Stores tickets of one page: one that is there already is written over, and only when something of it changed. A page
 * may have been asked for before a webhook brought a newer state of a ticket (JSY-2.1): the newer one stays.
 */
export async function storeTickets(tx: OrgTx, trackerId: string, rows: readonly TicketRow[], now: Date): Promise<StoredCounts> {
  // a page may name a ticket twice when it changed while the page was made: the last one counts
  const asides = new Map(rows.map((r) => [r.row.external_id, r.aside]))
  const given = [...new Map(rows.map((r) => [r.row.external_id, r.row])).values()]
  if (given.length === 0) return { read: 0, added: 0, changed: 0, unchanged: 0, refused: 0 }
  // AUT-2: a task may wait for what changes here
  const old = await ticketsBefore(tx, trackerId, given.map((r) => r.external_id))
  const [stored] = await tx.named('trackers.store')<{ added: number; changed: number; ids: Record<string, string> }>`
    with given as materialized (
      select * from jsonb_to_recordset((${{ rows: given.map((r) => ({ ...r, id: Bun.randomUUIDv7() })) }}::jsonb) -> 'rows') as g (
        id uuid, external_id bigint, key text, number bigint, title text, type_id text, status_id text, type text, status text, category text, parent_key text, body text, left_out text,
        facts jsonb, fields jsonb, history jsonb, due_on date, created_on timestamptz, changed_on timestamptz, resolved_on timestamptz, digest text, aside_digest text)
    ),
    before as materialized (
      select i.external_id from tracker_items i join given g on g.external_id = i.external_id where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId}
    ),
    stored as (
      insert into tracker_items as i (org_id, tracker_id, id, external_id, key, number, title, type_id, status_id, type, status, category, parent_key, body, left_out,
        facts, fields, history, due_on, created_on, changed_on, resolved_on, digest, aside_digest, read_at)
      select ${tx.orgId}, ${trackerId}, id, external_id, key, number, title, type_id, status_id, type, status, category, parent_key, body, left_out,
        facts, fields, history, due_on, created_on, changed_on, resolved_on, decode(digest, 'hex'), decode(aside_digest, 'hex'), ${now} from given order by external_id
      on conflict (org_id, tracker_id, external_id) do update set key = excluded.key, number = excluded.number, title = excluded.title, type_id = excluded.type_id,
        status_id = excluded.status_id, type = excluded.type, status = excluded.status, category = excluded.category, parent_key = excluded.parent_key, body = excluded.body,
        left_out = excluded.left_out, facts = excluded.facts, fields = excluded.fields, history = excluded.history, due_on = excluded.due_on, created_on = excluded.created_on,
        changed_on = excluded.changed_on, resolved_on = excluded.resolved_on, digest = excluded.digest, aside_digest = coalesce(excluded.aside_digest, i.aside_digest), state = 'here', read_at = excluded.read_at
      where (i.digest <> excluded.digest or i.state <> 'here' or coalesce(excluded.aside_digest, i.aside_digest, '') <> coalesce(i.aside_digest, '')) and (excluded.changed_on >= i.changed_on or i.read_at < ${new Date(now.getTime() - ANSWER_MAX_MS)})
      returning i.external_id, i.id
    )
    select count(*) filter (where b.external_id is null)::int as added, count(*) filter (where b.external_id is not null)::int as changed,
      coalesce(jsonb_object_agg(s.external_id::text, s.id), '{}'::jsonb) as ids
    from stored s left join before b on b.external_id = s.external_id`
  const { added, changed, ids } = stored!
  if (old) await tellTickets(tx, trackerId, old, given, ids, now)
  // a run without comments leaves those that are there
  await storeAside(tx, trackerId, Object.entries(ids).flatMap(([externalId, itemId]) => {
    const aside = asides.get(externalId)
    return aside ? [{ itemId, aside }] : []
  }))
  return { read: given.length, added, changed, unchanged: given.length - added - changed, refused: given.filter((r) => r.left_out !== null).length }
}

const bigints = (ids: readonly string[]) => `{${ids.join(',')}}`

/** Of these ids, the ones the copy does not hold as tickets that are there. */
export async function missingOf(tx: OrgTx, trackerId: string, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('trackers.missing')<{ id: string }>`
    select g.id::text as id from unnest(${bigints(ids)}::bigint[]) as g (id)
    where not exists (select 1 from tracker_items i where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.external_id = g.id and i.state = 'here') order by g.id`
  return rows.map((r) => r.id)
}

/** Marks the tickets between `after` and `until` that are not in `ids`, which was `asked` for then: the tracker does not show them in this project any more. */
export async function markGone(tx: OrgTx, trackerId: string, range: { after: string | null; until: string | null; ids: readonly string[]; asked: Date }, now: Date): Promise<number> {
  const rows = await tx.named('trackers.gone')`
    update tracker_items set state = 'gone', read_at = ${now}
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here' and read_at <= ${range.asked} and (${range.after}::bigint is null or external_id > ${range.after}::bigint)
      and (${range.until}::bigint is null or external_id <= ${range.until}::bigint)
      and not exists (select 1 from unnest(${bigints(range.ids)}::bigint[]) as g (id) where g.id = external_id)`
  return rows.count ?? 0
}

/** Marks these tickets: the tracker did not show them when it was `asked` for them. */
export async function markTheseGone(tx: OrgTx, trackerId: string, ids: readonly string[], asked: Date, now: Date): Promise<number> {
  const rows = await tx.named('trackers.these_gone')`
    update tracker_items set state = 'gone', read_at = ${now} where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here' and read_at <= ${asked} and external_id = any(${bigints(ids)}::bigint[])`
  return rows.count ?? 0
}

/** Which of these copied projects have a ticket with this key. */
export async function trackersWith(tx: OrgTx, keys: ReadonlyArray<{ id: string; key: string }>): Promise<string[]> {
  const rows = await tx.named('trackers.with_key')<{ id: string }>`
    select distinct i.tracker_id::text as id from jsonb_to_recordset(${JSON.stringify(keys)}::text::jsonb) as g (id uuid, key text)
    join tracker_items i on i.org_id = ${tx.orgId} and i.tracker_id = g.id and i.key = g.key and i.state = 'here'`
  return rows.map((row) => row.id)
}

/** How many tickets of the project itself are here: those that the tracker counts. */
export async function countHere(tx: OrgTx, trackerId: string): Promise<number> {
  const [row] = await tx.named('trackers.here')<{ n: number }>`select count(*)::int as n from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here' and strpos(key, '&') = 0`
  return row?.n ?? 0
}

/** The ids of the tickets that belong to a group above the project (`contoso&5`): no list of the project names them. */
export async function outsideHere(tx: OrgTx, trackerId: string): Promise<string[]> {
  const rows = await tx.named('trackers.outside')<{ id: string }>`select external_id::text as id from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here' and strpos(key, '&') > 0 order by external_id`
  return rows.map((r) => r.id)
}
