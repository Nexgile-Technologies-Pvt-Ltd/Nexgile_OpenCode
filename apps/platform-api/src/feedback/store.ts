/**
 * The feedback tables (SAG-05 step 1): numbers, items, themes, links and the form, read and written inside the
 * caller's `withOrg` transaction. Answers are built here too (`itemJson`, `themeJson`, `linkJson`). FB-1 adds quotes:
 * words of an item quoted in a theme (`feedback_quotes`, `quoteJson`). FB-2 adds a theme's type, priority, feature,
 * assignee, labels (`feedback_theme_labels`) and brief, the themes list's filters by each and its sorts by each.
 *
 * Numbers: `FB-<n>` and `THM-<n>` come from `feedback_counters` with an upsert that returns the previous value in the
 * insert's transaction; the counter row is locked until the transaction ends, so concurrent inserts of a project
 * never share a number and a rolled-back insert gives its number back.
 *
 * Times are kept to the millisecond (`updatedAt` is what a triage change names, compared as the client got it).
 */
import { randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import {
  feedbackKey,
  FEEDBACK_FORM_TOKEN_PATTERN,
  FEEDBACK_LIMITS,
  FEEDBACK_QUOTE_LIMITS,
  themeKey,
  SENT_FEEDBACK_LIMITS,
  type FeedbackItem,
  type FeedbackKind,
  type FeedbackLink,
  type FeedbackLinkFromKind,
  type FeedbackLinkToKind,
  type FeedbackAround,
  type FeedbackAroundQuery,
  type FeedbackListQuery,
  type FeedbackMetadata,
  type FeedbackQuote,
  type FeedbackReply,
  type FeedbackSource,
  type FeedbackStatus,
  type FeedbackSubmitter,
  type FeedbackSummary,
  type Theme,
  type ThemeAssignee,
  type ThemeCounts,
  type ThemeFeature,
  type ThemesQuery,
  type ThemeSort,
  type ThemeStatus,
  type ThemeType,
  type WorkItemLabel,
  type WorkItemPriority,
  WORK_ITEM_PRIORITIES,
  THEME_TYPES,
  THEMES_LISTED_MAX,
  type AlarmState,
  type AlarmTool,
} from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { tellFeedbackChanged } from '../specs/activity.ts'
import { alarmOfItem, alarmSummary } from './alarms/view.ts'
import { readOnlyRow } from '../specs/authz.ts'
import { HAS_LEFT } from '../specs/guests/former.ts'
import { textArray } from '../specs/requirement-sources.ts'
import { attachmentsOfItem, missingFilesOfItem } from './attachment-store.ts'
import { holdsWords } from '../text-search/looked-for.ts'

const DAY_MS = 86_400_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Postgres uuid[] literal of checked ids (Bun binds a JS array as comma text, which PostgreSQL refuses as an array). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('feedback: not an id')
  return `{${ids.join(',')}}`
}

/** Who sent an item, as stored (`feedback_items.submitter`). `userId` becomes null when OPS-07 deletes the person. */
export type StoredSubmitter =
  | { kind: 'member'; userId: string | null }
  /** `personId` (BTN-1): the id the customer's own application says the person has there; `agreedAt`: when they agreed to be answered. */
  | { kind: 'external'; name?: string; email?: string; personId?: string; agreedAt?: string }
  | { kind: 'api_token'; tokenId: string; userId: string | null }
  | { kind: 'mcp_client'; clientName: string; userId: string | null }
  /** BTN-4: an alarm, by the tool that sent it. */
  | { kind: 'monitoring'; tool: AlarmTool }

/** BTN-1: one of a customer's application's last errors. */
export interface SentError {
  message: string
  place: string | null
}

export interface ItemRow {
  id: string
  orgId: string
  projectId: string
  number: number
  title: string
  body: string
  source: FeedbackSource
  submitter: StoredSubmitter
  metadata: FeedbackMetadata
  status: FeedbackStatus
  themeId: string | null
  duplicateOf: string | null
  /** BTN-1: the sender of an application's message (null for the other sources, and once it was deleted). */
  senderId: string | null
  kind: FeedbackKind | null
  errors: SentError[] | null
  /** How often the same came, and when last (null while it came once). */
  times: number
  lastAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface ThemeRow {
  id: string
  orgId: string
  projectId: string
  number: number
  title: string
  description: string | null
  status: ThemeStatus
  /** FB-2's fields. */
  type: ThemeType | null
  priority: WorkItemPriority
  featureId: string | null
  assigneeId: string | null
  brief: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}



export interface LinkRow {
  id: string
  projectId: string
  fromKind: FeedbackLinkFromKind
  fromId: string
  toKind: FeedbackLinkToKind
  /** Null for an `external` link (WI-7). */
  toId: string | null
  /** WI-7: an `external` link's address and the title a person gave it; null for the other kinds. */
  url: string | null
  title: string | null
  createdBy: string | null
  createdAt: Date
}

export interface FormRow {
  orgId: string
  projectId: string
  token: string
  enabled: boolean
  allowAnonymous: boolean
  intro: string | null
  /** FDB-3: a message that something is live goes out without a person who presses Send. */
  tellByItself: boolean
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

/** A millisecond time (what JSON carries), so `updatedAt` compares exactly. */
export const msTime = (ms: number): Date => new Date(Math.floor(ms))

const iso = (d: Date): string => new Date(d).toISOString()

// ---- numbers ----

/** The next `FB` or `THM` number of the project, taken in `tx` (the counter row stays locked until it ends). */
export async function takeNumber(tx: OrgTx, projectId: string, kind: 'item' | 'theme'): Promise<number> {
  const rows = await tx.named('feedback.number')<{ number: number }>`
    insert into feedback_counters (org_id, project_id, kind, next_number) values (${tx.orgId}, ${projectId}, ${kind}, 2)
    on conflict (org_id, project_id, kind) do update set next_number = feedback_counters.next_number + 1
    returning next_number - 1 as number`
  const n = rows[0]?.number
  if (!n) throw new Error('feedback: the counter returned no number')
  return n
}

// ---- items ----

export interface NewItem {
  projectId: string
  title: string
  body: string
  source: FeedbackSource
  submitter: StoredSubmitter
  metadata: FeedbackMetadata
  /** BTN-1: what a message of a customer's application has besides. */
  application?: { senderId: string; kind: FeedbackKind | null; errors: SentError[] | null; messageIds: string[] | null }
  now: Date
}

const ITEM_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, org_id as "orgId", project_id as "projectId", number, title, body, source, submitter, metadata, status, theme_id as "themeId",
  duplicate_of as "duplicateOf", sender_id as "senderId", kind, errors, times, last_at as "lastAt", created_at as "createdAt", updated_at as "updatedAt"`

export async function insertItem(tx: OrgTx, input: NewItem): Promise<ItemRow> {
  const number = await takeNumber(tx, input.projectId, 'item')
  const id = Bun.randomUUIDv7()
  const app = input.application
  const rows = await tx.named('feedback.item_insert')<ItemRow>`
    insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, metadata, sender_id, kind, errors, message_ids, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${input.projectId}, ${number}, ${input.title}, ${input.body}, ${input.source}, ${input.submitter as never}::jsonb,
      ${input.metadata as never}::jsonb, ${app?.senderId ?? null}, ${app?.kind ?? null}, ${(app?.errors ?? null) as never}::jsonb,
      ${app?.messageIds ? textArray(app.messageIds) : null}::text[], ${input.now}, ${input.now})
    returning ${ITEM_COLUMNS(tx)}`
  return rows[0]!
}

export async function readItem(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<ItemRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.forUpdate
    ? await tx.named('feedback.item_lock')<ItemRow>`
        select ${ITEM_COLUMNS(tx)}
        from feedback_items where org_id = ${tx.orgId} and id = ${id} for no key update`
    : await tx.named('feedback.item')<ItemRow>`
        select ${ITEM_COLUMNS(tx)}
        from feedback_items where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

// ---- BTN-1: messages of a customer's application ----

/** How long a sender's own id of a message is remembered. */
const MESSAGE_ID_DAYS = 1

/**
 * The item a message belongs to: with an id (and the same words) that this sender sent within a day, `again`: it is that
 * message, sent once more after a lost answer; else the same words of the same kind from the same person within a minute.
 * Null for a new one. Under the sender's row lock.
 */
export async function itemOfMessage(
  tx: OrgTx,
  m: { senderId: string; messageId: string | null; words: string; kind: FeedbackKind | null; submitter: StoredSubmitter },
  now: Date,
): Promise<{ id: string; again: boolean } | null> {
  const { agreedAt: _, ...person } = m.submitter as { agreedAt?: string }
  const ids = m.messageId ? textArray([m.messageId]) : null
  const rows = await tx.named('feedback.item_of_message')<{ id: string; again: boolean }>`
    select id, coalesce(message_ids @> ${ids}::text[], false) as again from feedback_items
    where org_id = ${tx.orgId} and sender_id = ${m.senderId} and created_at > ${new Date(now.getTime() - MESSAGE_ID_DAYS * DAY_MS)} and body = ${m.words}
      and (coalesce(message_ids @> ${ids}::text[], false)
        or (coalesce(last_at, created_at) > ${new Date(now.getTime() - SENT_FEEDBACK_LIMITS.sameWithinSeconds * 1000)} and kind is not distinct from ${m.kind}
          and submitter - 'agreedAt' = ${person as never}::jsonb))
    order by again desc, number desc limit 1`
  return rows[0] ?? null
}

/** The same once more: one more time, now. What a person triages stays as they saw it (`updated_at` does not move). */
export async function countAgain(tx: OrgTx, id: string, messageId: string | null, now: Date): Promise<void> {
  await tx.named('feedback.item_again')`
    update feedback_items set times = times + 1, last_at = ${now},
      message_ids = case when ${messageId}::text is null then message_ids
        else (coalesce(message_ids, '{}') || ${messageId}::text)[greatest(cardinality(coalesce(message_ids, '{}')) - 48, 1):] end
    where org_id = ${tx.orgId} and id = ${id}`
}

/** How many messages a sender sent since `since`, the repeated ones counted each time. */
export async function messagesOfSenderSince(tx: OrgTx, senderId: string, since: Date): Promise<number> {
  const rows = await tx.named('feedback.sender_day')<{ n: number }>`
    select coalesce(sum(times), 0)::int as n from feedback_items where org_id = ${tx.orgId} and sender_id = ${senderId} and created_at >= ${since}`
  return rows[0]?.n ?? 0
}

/** Change an item's triage fields; `updated_at` moves on at least a millisecond, so every change has a new value. */
export async function writeItemTriage(tx: OrgTx, id: string, next: { status: FeedbackStatus; themeId: string | null; duplicateOf: string | null }, now: Date): Promise<ItemRow> {
  const rows = await tx.named('feedback.item_triage')<ItemRow>`
    update feedback_items set status = ${next.status}, theme_id = ${next.themeId}, duplicate_of = ${next.duplicateOf},
      updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')
    where org_id = ${tx.orgId} and id = ${id}
    returning ${ITEM_COLUMNS(tx)}`
  if (!rows[0]) throw new ApiError('not_found')
  await tellFeedbackChanged(tx, rows[0].projectId)
  return rows[0]
}

/** The project's web form items since `since` (the form's daily count). */
export async function webFormItemsSince(tx: OrgTx, projectId: string, since: Date): Promise<number> {
  const rows = await tx.named('feedback.web_form_count')<{ n: number }>`
    select count(*)::int as n from feedback_items
    where org_id = ${tx.orgId} and project_id = ${projectId} and source = 'web_form' and created_at >= ${since}`
  return rows[0]?.n ?? 0
}

interface SummaryRow {
  id: string
  projectId: string
  number: number
  title: string
  source: FeedbackSource
  status: FeedbackStatus
  themeId: string | null
  themeNumber: number | null
  themeTitle: string | null
  kind: FeedbackKind | null
  times: number
  lastAt: Date | null
  createdAt: Date
  updatedAt: Date
  alarm: AlarmState | null
  minutes: number[] | null
  minutesTo: Date | null
}

const decodeCursor = (cursor: string | undefined): number | null => {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,40}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^f\.([1-9][0-9]{0,8})$/.exec(text)
  if (!m) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return Number(m[1])
}
const encodeCursor = (number: number): string => Buffer.from(`f.${number}`, 'utf8').toString('base64url')

/** The filters of the inbox, for rows of `feedback_items i`. */
function inInbox(tx: OrgTx, projectId: string, q: Pick<FeedbackListQuery, 'status' | 'theme' | 'source' | 'days' | 'query'>, now: number) {
  const theme = q.theme && q.theme !== 'none' ? q.theme : null
  const noTheme = q.theme === 'none'
  const since = q.days === undefined ? null : new Date(now - q.days * DAY_MS)
  // a key typed in the search (`FB-12`, any case) also finds that item, whatever its text says
  const keyed = q.query ? /^fb-([1-9][0-9]{0,8})$/i.exec(q.query.trim()) : null
  const keyNumber = keyed ? Number(keyed[1]) : null
  return tx.fragment`(i.org_id = ${tx.orgId} and i.project_id = ${projectId}
      and (${q.status ?? null}::text is null or i.status = ${q.status ?? null}::text)
      and (${q.source ?? null}::text is null or i.source = ${q.source ?? null}::text)
      and (${since}::timestamptz is null or i.created_at >= ${since}::timestamptz)
      and (${theme}::uuid is null or i.theme_id = ${theme}::uuid)
      and (not ${noTheme}::boolean or i.theme_id is null)
      and (${holdsWords(tx, tx.fragment`concat_ws(' ', i.title, i.body)`, q.query)} or i.number = ${keyNumber}::int))`
}

/**
 * The inbox: newest first (by number), filtered by status, theme (`none`: no theme), source, the days before `now` it came in
 * and a search of title and body; a search that is an item's key (`FB-12`) also finds that item.
 */
export async function listItems(tx: OrgTx, projectId: string, q: FeedbackListQuery, now: number): Promise<{ items: FeedbackSummary[]; nextCursor: string | null }> {
  const before = decodeCursor(q.cursor)
  const rows = await tx.named('feedback.items_list')<SummaryRow>`
    select i.id, i.project_id as "projectId", i.number, i.title, i.source, i.status, i.theme_id as "themeId",
      t.number as "themeNumber", t.title as "themeTitle", i.kind, i.times, i.last_at as "lastAt", i.created_at as "createdAt", i.updated_at as "updatedAt",
      a.state as alarm, to_jsonb(a.minutes) as minutes, a.minutes_to as "minutesTo"
    from feedback_items i
    left join feedback_themes t on t.org_id = i.org_id and t.id = i.theme_id
    left join feedback_alarms a on i.source = 'alarm' and a.org_id = i.org_id and a.item_id = i.id
    where ${inInbox(tx, projectId, q, now)}
      and (${before}::int is null or i.number < ${before}::int)
    order by i.number desc
    limit ${q.limit + 1}`
  const more = rows.length > q.limit
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  return {
    items: page.map((r) => ({
      id: r.id,
      key: feedbackKey(r.number),
      number: r.number,
      projectId: r.projectId,
      title: r.title,
      source: r.source,
      status: r.status,
      theme: r.themeId && r.themeNumber ? { id: r.themeId, key: themeKey(r.themeNumber), title: r.themeTitle ?? '' } : null,
      kind: r.kind,
      times: r.times,
      lastAt: iso(r.lastAt ?? r.createdAt),
      alarm: alarmSummary(r, now),
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
    })),
    nextCursor: more && last ? encodeCursor(last.number) : null,
  }
}

/** The new items that stand in no theme yet (the inbox's "New, not sorted yet"), the oldest first, and how many there are. */
export async function unsortedItems(tx: OrgTx, projectId: string, limit: number): Promise<{ total: number; items: Array<{ key: string; title: string; sentAt: string }> }> {
  const rows = await tx.named('feedback.items_unsorted')<{ number: number; title: string; createdAt: Date; total: number }>`
    select i.number, i.title, i.created_at as "createdAt", (count(*) over ())::int as total
    from feedback_items i
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.status = 'new' and i.theme_id is null
    order by i.number
    limit ${limit}`
  return { total: rows[0]?.total ?? 0, items: rows.map((r) => ({ key: feedbackKey(r.number), title: r.title, sentAt: iso(r.createdAt) })) }
}

/** EAS-3: where an item stands in the inbox with these filters, and what stands around it: the list's own order, the newest first. */
export async function itemsAround(tx: OrgTx, projectId: string, q: FeedbackAroundQuery, now: number): Promise<FeedbackAround> {
  const at = Number(q.at.slice(q.at.indexOf('-') + 1))
  const inList = inInbox(tx, projectId, q, now)
  const [place] = await tx.named('feedback.items_place')<{ total: number; ahead: number; isIn: boolean }>`
    select count(*)::int as total, (count(*) filter (where i.number > ${at}::int))::int as ahead, coalesce(bool_or(i.number = ${at}::int), false) as "isIn"
    from feedback_items i
    where ${inList}`
  type Row = { id: string; number: number; title: string }
  const next = await tx.named('feedback.items_next')<Row>`
    select i.id, i.number, i.title from feedback_items i
    where ${inList} and i.number < ${at}::int
    order by i.number desc
    limit ${q.each}`
  const previous = await tx.named('feedback.items_previous')<Row>`
    select i.id, i.number, i.title from feedback_items i
    where ${inList} and i.number > ${at}::int
    order by i.number asc
    limit ${q.each}`
  const refOf = ({ id, number, title }: Row) => ({ id, key: feedbackKey(number), title })
  return { total: place!.total, ahead: place!.ahead, isIn: place!.isIn, previous: previous.map(refOf), next: next.map(refOf) }
}

// ---- who sent it ----

interface PersonRow {
  id: string
  displayName: string | null
  deleted: boolean
}

async function people(tx: OrgTx, ids: readonly string[]): Promise<Map<string, PersonRow>> {
  const unique = [...new Set(ids.filter((id) => UUID.test(id)))]
  if (unique.length === 0) return new Map()
  const rows = await tx.named('feedback.people')<PersonRow>`
    select u.id, u.display_name as "displayName", (u.deleted_at is not null) as deleted
    from users u where u.id = any(${uuidArray(unique)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/**
 * The submitter as the caller may see it: an outsider's name, email and id in the customer's application only for people who may triage. A person
 * OPS-07 deleted (`userId` null, or the account marked deleted) is `deleted` ("Deleted user"); a person who is no
 * longer a member keeps the id without a name ("Former member": PLT-04's `users` policy shows only members).
 */
export async function submitterJson(tx: OrgTx, s: StoredSubmitter, canTriage: boolean): Promise<FeedbackSubmitter> {
  if (s.kind === 'monitoring') return { kind: 'monitoring', tool: s.tool }
  if (s.kind === 'external') return canTriage ? { kind: 'external', name: s.name ?? null, email: s.email ?? null, ...(s.personId === undefined ? {} : { personId: s.personId }), agreed: s.email !== undefined && s.agreedAt !== undefined } : { kind: 'external' }
  const person = s.userId ? (await people(tx, [s.userId])).get(s.userId) : undefined
  const deleted = !s.userId || Boolean(person?.deleted)
  const userId = deleted ? null : s.userId
  const displayName = person && !person.deleted ? person.displayName : null
  switch (s.kind) {
    case 'member':
      return { kind: 'member', userId, displayName, deleted }
    case 'api_token':
      return { kind: 'api_token', tokenId: s.tokenId, userId, displayName }
    case 'mcp_client':
      return { kind: 'mcp_client', clientName: s.clientName, userId, displayName }
  }
}

// ---- themes ----

export async function insertTheme(tx: OrgTx, input: { projectId: string; title: string; description: string | null; createdBy: string | null; now: Date }): Promise<ThemeRow> {
  const number = await takeNumber(tx, input.projectId, 'theme')
  const rows = await tx.named('feedback.theme_insert')<{ id: string }>`
    insert into feedback_themes (id, org_id, project_id, number, title, description, created_by, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${input.projectId}, ${number}, ${input.title}, ${input.description}, ${input.createdBy}, ${input.now}, ${input.now})
    returning id`
  await tellFeedbackChanged(tx, input.projectId)
  return (await readTheme(tx, rows[0]!.id)) as ThemeRow
}

export async function readTheme(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<ThemeRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.forUpdate
    ? await tx.named('feedback.theme_lock')<ThemeRow>`
        select id, org_id as "orgId", project_id as "projectId", number, title, description, status, type, priority,
      feature_id as "featureId", assignee_id as "assigneeId", brief, created_by as "createdBy", created_at as "createdAt",
      updated_at as "updatedAt" from feedback_themes where org_id = ${tx.orgId} and id = ${id} for no key update`
    : await tx.named('feedback.theme')<ThemeRow>`
        select id, org_id as "orgId", project_id as "projectId", number, title, description, status, type, priority,
      feature_id as "featureId", assignee_id as "assigneeId", brief, created_by as "createdBy", created_at as "createdAt",
      updated_at as "updatedAt" from feedback_themes where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

/** What a theme change writes: every field of the row a person may change (FB-2 adds type to brief). */
export interface ThemeFields {
  title: string
  description: string | null
  status: ThemeStatus
  type: ThemeType | null
  priority: WorkItemPriority
  featureId: string | null
  assigneeId: string | null
  brief: string | null
}

export async function writeTheme(tx: OrgTx, id: string, next: ThemeFields, now: Date): Promise<ThemeRow> {
  const rows = await tx.named('feedback.theme_update')<ThemeRow>`
    update feedback_themes set title = ${next.title}, description = ${next.description}, status = ${next.status},
      type = ${next.type}, priority = ${next.priority}, feature_id = ${next.featureId}::uuid, assignee_id = ${next.assigneeId}::uuid, brief = ${next.brief},
      updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')
    where org_id = ${tx.orgId} and id = ${id}
    returning id, org_id as "orgId", project_id as "projectId", number, title, description, status, type, priority,
      feature_id as "featureId", assignee_id as "assigneeId", brief, created_by as "createdBy", created_at as "createdAt",
      updated_at as "updatedAt"`
  if (!rows[0]) throw new ApiError('not_found')
  await tellFeedbackChanged(tx, rows[0].projectId)
  return rows[0]
}

/** FB-2: replace a theme's labels with these (the project's label ids, from `labelIds`). */
export async function setThemeLabels(tx: OrgTx, themeId: string, labelIds: readonly string[]): Promise<void> {
  await tx.named('feedback.theme_labels_clear')`delete from feedback_theme_labels where org_id = ${tx.orgId} and theme_id = ${themeId}`
  if (labelIds.length > 0) {
    await tx.named('feedback.theme_labels_set')`
      insert into feedback_theme_labels (org_id, theme_id, label_id) select ${tx.orgId}, ${themeId}, unnest(${uuidArray(labelIds)}::uuid[]) on conflict do nothing`
  }
}

/** FB-2: what a theme's answer shows of its feature, assignee and labels. */
export interface ThemeExtras {
  feature: ThemeFeature | null
  assignee: ThemeAssignee | null
  labels: WorkItemLabel[]
}

const NO_EXTRAS: ThemeExtras = { feature: null, assignee: null, labels: [] }

/**
 * Each theme's feature (only a live feature document: one in the trash shows as none), assignee (with their name and
 * whether they left the organisation) and labels (by name), in three reads.
 */
export async function themeExtras(tx: OrgTx, rows: readonly ThemeRow[]): Promise<Map<string, ThemeExtras>> {
  const out = new Map<string, ThemeExtras>(rows.map((r) => [r.id, { feature: null, assignee: null, labels: [] }]))
  if (rows.length === 0) return out
  const featureIds = [...new Set(rows.map((r) => r.featureId).filter((id): id is string => id !== null))]
  const userIds = [...new Set(rows.map((r) => r.assigneeId).filter((id): id is string => id !== null))]
  const features = new Map<string, ThemeFeature>()
  if (featureIds.length > 0) {
    const found = await tx.named('feedback.theme_features')<{ id: string; name: string | null; title: string }>`
      select id, name, title from spec_documents
      where org_id = ${tx.orgId} and id = any(${uuidArray(featureIds)}::uuid[]) and kind = 'feature' and deleted_at is null`
    for (const f of found) features.set(f.id, { id: f.id, name: f.name ?? '', title: f.title })
  }
  const people = new Map<string, { name: string | null; former: boolean }>()
  if (userIds.length > 0) {
    const found = await tx.named('feedback.theme_assignees')<{ id: string; name: string | null; former: boolean }>`
      select u.id, u.display_name as name,
        ${HAS_LEFT(tx, tx.fragment`u.id`)} as former
      from users u where u.id = any(${uuidArray(userIds)}::uuid[])`
    for (const p of found) people.set(p.id, { name: p.name ? p.name.slice(0, 200) : null, former: p.former })
  }
  const labels = await tx.named('feedback.theme_labels')<{ themeId: string; id: string; name: string; colour: string }>`
    select tl.theme_id as "themeId", l.id, l.name, l.colour
    from feedback_theme_labels tl join work_item_labels l on l.org_id = tl.org_id and l.id = tl.label_id
    where tl.org_id = ${tx.orgId} and tl.theme_id = any(${uuidArray(rows.map((r) => r.id))}::uuid[])
    order by lower(l.name), l.id`
  for (const r of rows) {
    const e = out.get(r.id)!
    e.feature = r.featureId ? (features.get(r.featureId) ?? null) : null
    const person = r.assigneeId ? people.get(r.assigneeId) : undefined
    e.assignee = r.assigneeId ? { userId: r.assigneeId, name: person?.name ?? null, former: person ? person.former : true } : null
  }
  for (const l of labels) out.get(l.themeId)?.labels.push({ id: l.id, name: l.name, colour: l.colour })
  return out
}

/** FB-2: the first `chars` characters of each theme's brief, and whether it has more (MCP's `list_feedback_themes`). */
export async function themeBriefs(tx: OrgTx, themeIds: readonly string[], chars: number): Promise<Map<string, { text: string; truncated: boolean }>> {
  const out = new Map<string, { text: string; truncated: boolean }>()
  if (themeIds.length === 0) return out
  const rows = await tx.named('feedback.theme_briefs')<{ id: string; text: string; truncated: boolean }>`
    select id, left(brief, ${chars}) as text, char_length(brief) > ${chars} as truncated
    from feedback_themes where org_id = ${tx.orgId} and id = any(${uuidArray(themeIds)}::uuid[]) and brief is not null`
  for (const r of rows) out.set(r.id, { text: r.text, truncated: r.truncated })
  return out
}

/** FB-2: every label the project's themes have, by name (the themes list's Label filter offers these). */
export async function themeLabelsOfProject(tx: OrgTx, projectId: string): Promise<WorkItemLabel[]> {
  return await tx.named('feedback.project_theme_labels')<WorkItemLabel>`
    select distinct l.id, l.name, l.colour, lower(l.name) as lname
    from feedback_theme_labels tl
    join feedback_themes t on t.org_id = tl.org_id and t.id = tl.theme_id and t.project_id = ${projectId}
    join work_item_labels l on l.org_id = tl.org_id and l.id = tl.label_id
    where tl.org_id = ${tx.orgId}
    order by lname, l.id`.then((rows) => rows.map((r) => ({ id: r.id, name: r.name, colour: r.colour })))
}

const emptyCounts = (): ThemeCounts => ({ total: 0, new: 0, triaged: 0, planned: 0, done: 0, declined: 0, duplicate: 0 })

/** Each theme's items by status (themes without items have zero counts). */
export async function themeCounts(tx: OrgTx, themeIds: readonly string[]): Promise<Map<string, ThemeCounts>> {
  const out = new Map<string, ThemeCounts>(themeIds.map((id) => [id, emptyCounts()]))
  if (themeIds.length === 0) return out
  const rows = await tx.named('feedback.theme_counts')<{ themeId: string; status: FeedbackStatus; n: number }>`
    select theme_id as "themeId", status, count(*)::int as n from feedback_items
    where org_id = ${tx.orgId} and theme_id = any(${uuidArray(themeIds)}::uuid[])
    group by theme_id, status`
  for (const r of rows) {
    const c = out.get(r.themeId)
    if (!c) continue
    c[r.status] = r.n
    c.total += r.n
  }
  return out
}

export function themeJson(t: ThemeRow, counts: ThemeCounts, quoteCount = 0, extras: ThemeExtras = NO_EXTRAS): Theme {
  return {
    id: t.id,
    key: themeKey(t.number),
    number: t.number,
    projectId: t.projectId,
    title: t.title,
    description: t.description,
    status: t.status,
    type: t.type,
    priority: t.priority,
    feature: extras.feature,
    assignee: extras.assignee,
    labels: extras.labels,
    hasBrief: t.brief !== null,
    // SCP-8: the routes fill it in (cases.ts)
    caseState: null,
    // FDB-1: and what the theme is (verdicts.ts)
    verdict: null,
    // FDB-2: who is behind it, what covers it, and what was decided (evidence.ts, answers.ts)
    people: 0,
    peopleThisWeek: 0,
    // BTN-4: how often its alarms came (alarms/view.ts)
    alarms: null,
    cover: null,
    answered: null,
    // FDB-3: since when it is live (lives.ts)
    liveSince: null,
    cameBack: false,
    counts,
    quoteCount,
    createdAt: iso(t.createdAt),
    updatedAt: iso(t.updatedAt),
  }
}

/** The themes list's filters (`ThemesQuery` without `sort`), with `assignee: 'me'` already made the person's id. */
export type ThemeFilters = Omit<ThemesQuery, 'sort' | 'assignee'> & { assignee?: string | 'none' }

/**
 * The project's themes, by number (oldest first), filtered by status and FB-2's type, priority, feature, assignee and
 * label (a name, any case), or the one of a key. At most 1,000: those that are not shipped or archived first, and of each the newest; `more`: so many are not
 * among them. `sort` puts the themes with the most quotes or items first, or orders them by one of FB-2's
 * fields (`sortThemes`).
 */
export async function listThemes(tx: OrgTx, projectId: string, filters: ThemeFilters = {}, sort: ThemeSort = 'number'): Promise<{ themes: Theme[]; more: number }> {
  const type = filters.type && filters.type !== 'none' ? filters.type : null
  const feature = filters.feature && filters.feature !== 'none' ? filters.feature : null
  const assignee = filters.assignee && filters.assignee !== 'none' ? filters.assignee : null
  const number = filters.key ? Number(filters.key.replace(/\D+/g, '')) : null
  const rows = await tx.named('feedback.themes_list')<ThemeRow & { found: number }>`
    select id, org_id as "orgId", project_id as "projectId", number, title, description, status, type, priority,
      feature_id as "featureId", assignee_id as "assigneeId", brief, created_by as "createdBy", created_at as "createdAt",
      updated_at as "updatedAt", count(*) over ()::int as found
    from feedback_themes t
    where org_id = ${tx.orgId} and project_id = ${projectId}
      and (${number}::int is null or number = ${number}::int)
      and (${filters.status ?? null}::text is null or status = ${filters.status ?? null}::text)
      and (${type}::text is null or type = ${type}::text)
      and (not ${filters.type === 'none'}::boolean or type is null)
      and (${filters.priority ?? null}::text is null or priority = ${filters.priority ?? null}::text)
      and (${feature}::uuid is null or feature_id = ${feature}::uuid)
      and (not ${filters.feature === 'none'}::boolean or feature_id is null
        or not exists (select 1 from spec_documents d where d.org_id = t.org_id and d.id = t.feature_id and d.kind = 'feature' and d.deleted_at is null))
      and (${assignee}::uuid is null or assignee_id = ${assignee}::uuid)
      and (not ${filters.assignee === 'none'}::boolean or assignee_id is null)
      and (${filters.label ?? null}::text is null or exists (
        select 1 from feedback_theme_labels tl join work_item_labels l on l.org_id = tl.org_id and l.id = tl.label_id
        where tl.org_id = t.org_id and tl.theme_id = t.id and lower(l.name) = lower(${filters.label ?? null}::text)))
    order by status in ('shipped', 'archived'), number desc
    limit ${THEMES_LISTED_MAX}`
  const ids = rows.map((r) => r.id)
  const counts = await themeCounts(tx, ids)
  const quotes = await quoteCounts(tx, ids)
  const extras = await themeExtras(tx, rows)
  const themes = sortThemes(
    rows.map((r) => themeJson(r, counts.get(r.id) ?? emptyCounts(), quotes.get(r.id) ?? 0, extras.get(r.id))),
    sort,
  )
  return { themes, more: (rows[0]?.found ?? 0) - rows.length }
}

const PRIORITY_ORDER = new Map<WorkItemPriority, number>(WORK_ITEM_PRIORITIES.map((p, i) => [p, i]))
const TYPE_ORDER = new Map<ThemeType, number>(THEME_TYPES.map((p, i) => [p, i]))
const byName = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

/**
 * The themes in the order `sort` names: by number; the most quotes or items first; by priority (Urgent first, None
 * last); by type (Bug, Feature request, Enhancement, Other, then none); by the feature's title, the assignee's name or
 * the first label's name (A first, then none). Ties go by number.
 */
export function sortThemes(themes: Theme[], sort: ThemeSort): Theme[] {
  const last = Number.MAX_SAFE_INTEGER
  const text = (value: string | null | undefined, other: string | null | undefined): number =>
    value == null ? (other == null ? 0 : 1) : other == null ? -1 : byName.compare(value, other)
  const compare: Record<ThemeSort, (a: Theme, b: Theme) => number> = {
    number: () => 0,
    quotes: (a, b) => b.quoteCount - a.quoteCount,
    items: (a, b) => b.counts.total - a.counts.total,
    priority: (a, b) => (PRIORITY_ORDER.get(a.priority) ?? last) - (PRIORITY_ORDER.get(b.priority) ?? last),
    type: (a, b) => (a.type ? (TYPE_ORDER.get(a.type) ?? last) : last) - (b.type ? (TYPE_ORDER.get(b.type) ?? last) : last),
    feature: (a, b) => text(a.feature?.title || a.feature?.name, b.feature?.title || b.feature?.name),
    assignee: (a, b) => text(a.assignee ? (a.assignee.name ?? '') : null, b.assignee ? (b.assignee.name ?? '') : null),
    labels: (a, b) => text(a.labels[0]?.name, b.labels[0]?.name),
  }
  return themes.sort((a, b) => compare[sort](a, b) || a.number - b.number)
}

// ---- quotes (FB-1) ----

export interface QuoteRow {
  id: string
  projectId: string
  themeId: string
  itemId: string
  text: string
  startOffset: number
  endOffset: number
  createdBy: string | null
  createdAt: Date
}

interface QuoteViewRow extends QuoteRow {
  themeNumber: number
  themeTitle: string
  itemNumber: number
  itemTitle: string
}

export function quoteJson(r: QuoteViewRow): FeedbackQuote {
  return {
    id: r.id,
    projectId: r.projectId,
    theme: { id: r.themeId, key: themeKey(r.themeNumber), title: r.themeTitle },
    item: { id: r.itemId, key: feedbackKey(r.itemNumber), title: r.itemTitle },
    text: r.text,
    start: r.startOffset,
    end: r.endOffset,
    createdBy: r.createdBy,
    createdAt: iso(r.createdAt),
  }
}

/** A new quote; the same theme, item and place a second time answers the quote that is there (`created` false). */
export async function insertQuote(tx: OrgTx, input: Omit<QuoteRow, 'id' | 'createdAt'> & { now: Date }): Promise<{ row: QuoteRow; created: boolean }> {
  const rows = await tx.named('feedback.quote_insert')<QuoteRow>`
    insert into feedback_quotes (id, org_id, project_id, theme_id, item_id, text, start_offset, end_offset, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${input.projectId}, ${input.themeId}, ${input.itemId}, ${input.text}, ${input.startOffset}, ${input.endOffset},
      ${input.createdBy}, ${input.now})
    on conflict (org_id, theme_id, item_id, start_offset, end_offset) do nothing
    returning id, project_id as "projectId", theme_id as "themeId", item_id as "itemId", text, start_offset as "startOffset",
      end_offset as "endOffset", created_by as "createdBy", created_at as "createdAt"`
  if (rows[0]) return { row: rows[0], created: true }
  const existing = await findQuote(tx, input)
  if (!existing) throw new Error('feedback: the quote that is there was not found')
  return { row: existing, created: false }
}

/** The quote of a theme, an item and a place, if there is one. */
export async function findQuote(tx: OrgTx, at: Pick<QuoteRow, 'themeId' | 'itemId' | 'startOffset' | 'endOffset'>): Promise<QuoteRow | null> {
  const rows = await tx.named('feedback.quote_existing')<QuoteRow>`
    select id, project_id as "projectId", theme_id as "themeId", item_id as "itemId", text, start_offset as "startOffset",
      end_offset as "endOffset", created_by as "createdBy", created_at as "createdAt"
    from feedback_quotes where org_id = ${tx.orgId} and theme_id = ${at.themeId} and item_id = ${at.itemId}
      and start_offset = ${at.startOffset} and end_offset = ${at.endOffset}`
  return rows[0] ?? null
}

export async function readQuote(tx: OrgTx, id: string): Promise<QuoteRow | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('feedback.quote')<QuoteRow>`
    select id, project_id as "projectId", theme_id as "themeId", item_id as "itemId", text, start_offset as "startOffset",
      end_offset as "endOffset", created_by as "createdBy", created_at as "createdAt"
    from feedback_quotes where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

export async function deleteQuote(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('feedback.quote_delete')<{ id: string }>`delete from feedback_quotes where org_id = ${tx.orgId} and id = ${id} returning id`
  return rows.length > 0
}

/** How many quotes an item has, in every theme (the 100 of `FEEDBACK_QUOTE_LIMITS.perItem`). */
export async function itemQuoteCount(tx: OrgTx, itemId: string): Promise<number> {
  const rows = await tx.named('feedback.item_quote_count')<{ n: number }>`
    select count(*)::int as n from feedback_quotes where org_id = ${tx.orgId} and item_id = ${itemId}`
  return rows[0]?.n ?? 0
}

/** One quote with its theme's and item's keys and titles (null when there is no such quote). */
export async function quoteView(tx: OrgTx, id: string): Promise<FeedbackQuote | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('feedback.quote_view')<QuoteViewRow>`
    select q.id, q.project_id as "projectId", q.theme_id as "themeId", q.item_id as "itemId", q.text, q.start_offset as "startOffset",
      q.end_offset as "endOffset", q.created_by as "createdBy", q.created_at as "createdAt",
      t.number as "themeNumber", t.title as "themeTitle", i.number as "itemNumber", i.title as "itemTitle"
    from feedback_quotes q
    join feedback_themes t on t.org_id = q.org_id and t.id = q.theme_id
    join feedback_items i on i.org_id = q.org_id and i.id = q.item_id
    where q.org_id = ${tx.orgId} and q.id = ${id}`
  return rows[0] ? quoteJson(rows[0]) : null
}

/** A theme's quotes, newest first (at most `limit`), and how many it has. */
export async function quotesOfTheme(tx: OrgTx, themeId: string, limit: number): Promise<{ quotes: FeedbackQuote[]; total: number }> {
  const rows = await tx.named('feedback.theme_quotes')<QuoteViewRow & { total: number }>`
    select q.id, q.project_id as "projectId", q.theme_id as "themeId", q.item_id as "itemId", q.text, q.start_offset as "startOffset",
      q.end_offset as "endOffset", q.created_by as "createdBy", q.created_at as "createdAt",
      t.number as "themeNumber", t.title as "themeTitle", i.number as "itemNumber", i.title as "itemTitle", count(*) over ()::int as total
    from feedback_quotes q
    join feedback_themes t on t.org_id = q.org_id and t.id = q.theme_id
    join feedback_items i on i.org_id = q.org_id and i.id = q.item_id
    where q.org_id = ${tx.orgId} and q.theme_id = ${themeId}
    order by q.created_at desc, q.id desc
    limit ${limit}`
  return { quotes: rows.map(quoteJson), total: rows[0]?.total ?? 0 }
}

/** An item's quotes in every theme, in the order they appear in its body. */
export async function quotesOfItem(tx: OrgTx, itemId: string): Promise<FeedbackQuote[]> {
  const rows = await tx.named('feedback.item_quotes')<QuoteViewRow>`
    select q.id, q.project_id as "projectId", q.theme_id as "themeId", q.item_id as "itemId", q.text, q.start_offset as "startOffset",
      q.end_offset as "endOffset", q.created_by as "createdBy", q.created_at as "createdAt",
      t.number as "themeNumber", t.title as "themeTitle", i.number as "itemNumber", i.title as "itemTitle"
    from feedback_quotes q
    join feedback_themes t on t.org_id = q.org_id and t.id = q.theme_id
    join feedback_items i on i.org_id = q.org_id and i.id = q.item_id
    where q.org_id = ${tx.orgId} and q.item_id = ${itemId}
    order by q.start_offset, q.end_offset, t.number, q.id
    limit ${FEEDBACK_QUOTE_LIMITS.perItem}`
  return rows.map(quoteJson)
}

/** NXT-1: what the team answered to an item, the oldest first; of more than its page shows, the newest. */
export async function repliesOfItem(tx: OrgTx, itemId: string): Promise<FeedbackReply[]> {
  const rows = await tx.named('feedback.replies')<{ id: string; text: string; byName: string | null; at: Date }>`
    select r.id, r.text, u.display_name as "byName", r.replied_at as at
    from feedback_replies r left join users u on u.id = r.replied_by
    where r.org_id = ${tx.orgId} and r.item_id = ${itemId}
    order by r.replied_at desc, r.id desc limit ${FEEDBACK_LIMITS.replies}`
  return rows.reverse().map((r) => ({ id: r.id, text: r.text, byName: r.byName, at: iso(r.at) }))
}
/** Answers an item once for each `id`. */
export async function addReply(tx: OrgTx, item: Pick<ItemRow, 'id' | 'projectId'>, r: { id: string; text: string; by: string | null; at: Date }): Promise<void> {
  await tx.named('feedback.reply_add')`
    insert into feedback_replies (id, org_id, project_id, item_id, text, replied_by, replied_at)
    values (${r.id}, ${tx.orgId}, ${item.projectId}, ${item.id}, ${r.text}, ${r.by}, ${r.at}) on conflict (id) do nothing`
}

/** How many quotes back each theme (themes without quotes have 0). */
export async function quoteCounts(tx: OrgTx, themeIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>(themeIds.map((id) => [id, 0]))
  if (themeIds.length === 0) return out
  const rows = await tx.named('feedback.quote_counts')<{ themeId: string; n: number }>`
    select theme_id as "themeId", count(*)::int as n from feedback_quotes
    where org_id = ${tx.orgId} and theme_id = any(${uuidArray(themeIds)}::uuid[])
    group by theme_id`
  for (const r of rows) out.set(r.themeId, r.n)
  return out
}

/** The newest `perTheme` quotes of each theme: the item's key and the words (for MCP's `list_feedback_themes`). */
export async function latestQuotes(tx: OrgTx, themeIds: readonly string[], perTheme: number): Promise<Map<string, Array<{ item: string; text: string }>>> {
  const out = new Map<string, Array<{ item: string; text: string }>>(themeIds.map((id) => [id, []]))
  if (themeIds.length === 0 || perTheme < 1) return out
  const rows = await tx.named('feedback.latest_quotes')<{ themeId: string; itemNumber: number; text: string }>`
    select theme_id as "themeId", "itemNumber", text from (
      select q.theme_id, i.number as "itemNumber", q.text,
        row_number() over (partition by q.theme_id order by q.created_at desc, q.id desc) as n
      from feedback_quotes q join feedback_items i on i.org_id = q.org_id and i.id = q.item_id
      where q.org_id = ${tx.orgId} and q.theme_id = any(${uuidArray(themeIds)}::uuid[])
    ) ranked
    where n <= ${perTheme}
    order by theme_id, n`
  for (const r of rows) out.get(r.themeId)?.push({ item: feedbackKey(r.itemNumber), text: r.text })
  return out
}

// ---- links ----

/** A link to a spec or a work item, or the one already there (external links: `insertExternalLink`). */
export async function insertLink(
  tx: OrgTx,
  input: Omit<LinkRow, 'id' | 'createdAt' | 'toKind' | 'toId' | 'url' | 'title'> & { toKind: 'spec' | 'work_item'; toId: string; now: Date },
): Promise<{ row: LinkRow; created: boolean }> {
  const rows = await tx.named('feedback.link_insert')<LinkRow>`
    insert into feedback_links (id, org_id, project_id, from_kind, from_id, to_kind, to_id, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${input.projectId}, ${input.fromKind}, ${input.fromId}, ${input.toKind}, ${input.toId}, ${input.createdBy}, ${input.now})
    on conflict (org_id, from_kind, from_id, to_kind, to_id) do nothing
    returning id, project_id as "projectId", from_kind as "fromKind", from_id as "fromId", to_kind as "toKind", to_id as "toId",
      url, title, created_by as "createdBy", created_at as "createdAt"`
  if (rows[0]) return { row: rows[0], created: true }
  const existing = await tx.named('feedback.link_existing')<LinkRow>`
    select id, project_id as "projectId", from_kind as "fromKind", from_id as "fromId", to_kind as "toKind", to_id as "toId",
      url, title, created_by as "createdBy", created_at as "createdAt"
    from feedback_links where org_id = ${tx.orgId} and from_kind = ${input.fromKind} and from_id = ${input.fromId}
      and to_kind = ${input.toKind} and to_id = ${input.toId}`
  return { row: existing[0]!, created: false }
}

/**
 * WI-7: an `external` link of an item or a theme, or the one with the same address already there. The caller holds the
 * row lock of the item or theme it links from, so two requests cannot add the same address, or one past the limit
 * (`FEEDBACK_LIMITS.externalLinks`), at once. `full` when the limit is reached and the address is not linked yet.
 */
export async function insertExternalLink(
  tx: OrgTx,
  input: { projectId: string; fromKind: FeedbackLinkFromKind; fromId: string; url: string; title: string | null; createdBy: string | null; now: Date },
): Promise<{ row: LinkRow; created: boolean } | { full: true }> {
  const existing = await tx.named('feedback.link_existing_external')<LinkRow>`
    select id, project_id as "projectId", from_kind as "fromKind", from_id as "fromId", to_kind as "toKind", to_id as "toId",
      url, title, created_by as "createdBy", created_at as "createdAt"
    from feedback_links where org_id = ${tx.orgId} and from_kind = ${input.fromKind} and from_id = ${input.fromId}
      and to_kind = 'external' and url = ${input.url}`
  if (existing[0]) return { row: existing[0], created: false }
  const [{ n }] = (await tx.named('feedback.link_count_external')<{ n: number }>`
    select count(*)::int as n from feedback_links
    where org_id = ${tx.orgId} and from_kind = ${input.fromKind} and from_id = ${input.fromId} and to_kind = 'external'`) as [{ n: number }]
  if (n >= FEEDBACK_LIMITS.externalLinks) return { full: true }
  const rows = await tx.named('feedback.link_insert_external')<LinkRow>`
    insert into feedback_links (id, org_id, project_id, from_kind, from_id, to_kind, to_id, url, title, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${input.projectId}, ${input.fromKind}, ${input.fromId}, 'external', null, ${input.url}, ${input.title}, ${input.createdBy}, ${input.now})
    returning id, project_id as "projectId", from_kind as "fromKind", from_id as "fromId", to_kind as "toKind", to_id as "toId",
      url, title, created_by as "createdBy", created_at as "createdAt"`
  return { row: rows[0]!, created: true }
}

export async function readLink(tx: OrgTx, id: string): Promise<LinkRow | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('feedback.link')<LinkRow>`
    select id, project_id as "projectId", from_kind as "fromKind", from_id as "fromId", to_kind as "toKind", to_id as "toId",
      url, title, created_by as "createdBy", created_at as "createdAt"
    from feedback_links where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

export async function deleteLink(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('feedback.link_delete')<{ id: string }>`delete from feedback_links where org_id = ${tx.orgId} and id = ${id} returning id`
  return rows.length > 0
}

/** `title`: the work item's or the spec's title, or an external link's own (WI-7). */
interface LinkViewRow extends LinkRow {
  key: string | null
}

/** The links of an item or a theme, oldest first, with the target's key and title (null when it was deleted). */
export async function linksOf(tx: OrgTx, fromKind: FeedbackLinkFromKind, fromId: string): Promise<FeedbackLink[]> {
  const rows = await tx.named('feedback.links_of')<LinkViewRow>`
    select l.id, l.project_id as "projectId", l.from_kind as "fromKind", l.from_id as "fromId", l.to_kind as "toKind", l.to_id as "toId",
      l.url, l.created_by as "createdBy", l.created_at as "createdAt",
      case l.to_kind when 'work_item' then p.key || '-' || w.number::text when 'spec' then s.slug end as key,
      case l.to_kind when 'work_item' then w.title when 'spec' then s.title else l.title end as title
    from feedback_links l
    left join work_items w on l.to_kind = 'work_item' and w.org_id = l.org_id and w.id = l.to_id
    left join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    left join specs s on l.to_kind = 'spec' and s.org_id = l.org_id and s.id = l.to_id and s.deleted_at is null
    where l.org_id = ${tx.orgId} and l.from_kind = ${fromKind} and l.from_id = ${fromId}
    order by l.created_at, l.id
    limit 200`
  return rows.map(linkJson)
}

/** One link with its target's key and title (null when there is no such link). */
export async function linkView(tx: OrgTx, id: string): Promise<FeedbackLink | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('feedback.link_view')<LinkViewRow>`
    select l.id, l.project_id as "projectId", l.from_kind as "fromKind", l.from_id as "fromId", l.to_kind as "toKind", l.to_id as "toId",
      l.url, l.created_by as "createdBy", l.created_at as "createdAt",
      case l.to_kind when 'work_item' then p.key || '-' || w.number::text when 'spec' then s.slug end as key,
      case l.to_kind when 'work_item' then w.title when 'spec' then s.title else l.title end as title
    from feedback_links l
    left join work_items w on l.to_kind = 'work_item' and w.org_id = l.org_id and w.id = l.to_id
    left join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    left join specs s on l.to_kind = 'spec' and s.org_id = l.org_id and s.id = l.to_id and s.deleted_at is null
    where l.org_id = ${tx.orgId} and l.id = ${id}`
  return rows[0] ? linkJson(rows[0]) : null
}

/** Remove every link from an item or a theme (it is going away) or to a spec or a work item; the number removed. */
export async function deleteLinksOf(tx: OrgTx, side: 'from' | 'to', kind: FeedbackLinkFromKind | FeedbackLinkToKind, id: string): Promise<number> {
  const rows =
    side === 'from'
      ? await tx.named('feedback.links_delete_from')<{ id: string }>`delete from feedback_links where org_id = ${tx.orgId} and from_kind = ${kind} and from_id = ${id} returning id`
      : await tx.named('feedback.links_delete_to')<{ id: string }>`delete from feedback_links where org_id = ${tx.orgId} and to_kind = ${kind} and to_id = ${id} returning id`
  return rows.length
}

export function linkJson(r: LinkRow & { key?: string | null }): FeedbackLink {
  return {
    id: r.id,
    fromKind: r.fromKind,
    fromId: r.fromId,
    toKind: r.toKind,
    toId: r.toId,
    key: r.key ?? null,
    title: r.title ?? null,
    url: r.url ?? null,
    createdAt: iso(r.createdAt),
  }
}

/** The project of a spec or a work item of the organisation (null when there is none, or it was deleted). */
export async function projectOfTarget(tx: OrgTx, kind: 'spec' | 'work_item', id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  const rows =
    kind === 'spec'
      ? await tx.named('feedback.target_spec')<{ projectId: string }>`
          select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${id} and deleted_at is null`
      : await tx.named('feedback.target_item')<{ projectId: string }>`
          select project_id as "projectId" from work_items where org_id = ${tx.orgId} and id = ${id}`
  return rows[0]?.projectId ?? null
}

/** The numbers of a theme's items, lowest first (at most `limit`), and how many it has. */
export async function themeItemNumbers(tx: OrgTx, themeId: string, limit: number): Promise<{ numbers: number[]; total: number }> {
  const rows = await tx.named('feedback.theme_items')<{ number: number; total: number }>`
    select number, count(*) over ()::int as total from feedback_items
    where org_id = ${tx.orgId} and theme_id = ${themeId}
    order by number
    limit ${limit}`
  return { numbers: rows.map((r) => r.number), total: rows[0]?.total ?? 0 }
}

/**
 * Whether marking `itemId` a duplicate of `targetId` would close a loop: `targetId`, or an item it duplicates (and so
 * on), is `itemId`. Follows at most 1,000 steps.
 */
export async function duplicateLoop(tx: OrgTx, itemId: string, targetId: string): Promise<boolean> {
  const rows = await tx.named('feedback.duplicate_chain')<{ id: string }>`
    with recursive chain(id, duplicate_of, depth) as (
      select id, duplicate_of, 1 from feedback_items where org_id = ${tx.orgId} and id = ${targetId}
      union all
      select i.id, i.duplicate_of, c.depth + 1 from feedback_items i join chain c on i.org_id = ${tx.orgId} and i.id = c.duplicate_of
      where c.depth < 1000
    )
    select id from chain where id = ${itemId} limit 1`
  return rows.length > 0
}

// ---- the item's answer ----

/**
 * The item as the caller sees it: the theme, the item it duplicates, the links and the files (the ready ones, and
 * `viewerUserId`'s own that are not ready); the submitter as `canTriage` allows.
 */
async function senderName(tx: OrgTx, id: string): Promise<{ id: string; name: string } | null> {
  const rows = await tx.named('feedback.sender_name')<{ id: string; name: string }>`select id, name from feedback_senders where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

export async function itemJson(tx: OrgTx, row: ItemRow, canTriage: boolean, viewerUserId: string | null, now: number): Promise<FeedbackItem> {
  const theme = row.themeId ? await readTheme(tx, row.themeId) : null
  const dup = row.duplicateOf ? await readItem(tx, row.duplicateOf) : null
  const replies = await repliesOfItem(tx, row.id)
  return {
    id: row.id,
    key: feedbackKey(row.number),
    number: row.number,
    projectId: row.projectId,
    title: row.title,
    body: row.body,
    source: row.source,
    status: row.status,
    theme: theme ? { id: theme.id, key: themeKey(theme.number), title: theme.title } : null,
    submitter: await submitterJson(tx, row.submitter, canTriage),
    metadata: row.metadata,
    duplicateOf: dup ? { id: dup.id, key: feedbackKey(dup.number), title: dup.title } : null,
    links: await linksOf(tx, 'item', row.id),
    attachments: await attachmentsOfItem(tx, row.id, viewerUserId),
    quotes: await quotesOfItem(tx, row.id),
    kind: row.kind,
    times: row.times,
    lastAt: iso(row.lastAt ?? row.createdAt),
    application: row.source === 'application' ? { sender: row.senderId ? await senderName(tx, row.senderId) : null, errors: row.errors ?? [], missingFiles: await missingFilesOfItem(tx, row.id) } : null,
    alarm: row.source === 'alarm' ? await alarmOfItem(tx, row, now) : null,
    ...(replies.length > 0 ? { replies } : {}),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

// ---- the form ----

/** A new link token: 32 random bytes, base64url. */
export function newFormToken(): string {
  const token = randomBytes(32).toString('base64url')
  if (!FEEDBACK_FORM_TOKEN_PATTERN.test(token)) throw new Error('feedback: the form token has the wrong shape')
  return token
}

export async function readForm(tx: OrgTx, projectId: string, opts: { forUpdate?: boolean } = {}): Promise<FormRow | null> {
  const rows = opts.forUpdate
    ? await tx.named('feedback.form_lock')<FormRow>`
        select org_id as "orgId", project_id as "projectId", token, enabled, allow_anonymous as "allowAnonymous", intro, tell_by_itself as "tellByItself",
          updated_by as "updatedBy", created_at as "createdAt", updated_at as "updatedAt"
        from feedback_forms where org_id = ${tx.orgId} and project_id = ${projectId} for update`
    : await tx.named('feedback.form')<FormRow>`
        select org_id as "orgId", project_id as "projectId", token, enabled, allow_anonymous as "allowAnonymous", intro, tell_by_itself as "tellByItself",
          updated_by as "updatedBy", created_at as "createdAt", updated_at as "updatedAt"
        from feedback_forms where org_id = ${tx.orgId} and project_id = ${projectId}`
  return rows[0] ?? null
}

/** The project's form, made (off, anonymous allowed, a new token) the first time someone opens its settings. */
export async function ensureForm(tx: OrgTx, projectId: string, now: Date): Promise<FormRow> {
  await tx.named('feedback.form_ensure')`
    insert into feedback_forms (org_id, project_id, token, created_at, updated_at)
    values (${tx.orgId}, ${projectId}, ${newFormToken()}, ${now}, ${now})
    on conflict (org_id, project_id) do nothing`
  return (await readForm(tx, projectId, { forUpdate: true }))!
}

export async function writeForm(
  tx: OrgTx,
  projectId: string,
  next: { token: string; enabled: boolean; allowAnonymous: boolean; intro: string | null; tellByItself: boolean; updatedBy: string | null },
  now: Date,
): Promise<FormRow> {
  const rows = await tx.named('feedback.form_update')<FormRow>`
    update feedback_forms set token = ${next.token}, enabled = ${next.enabled}, allow_anonymous = ${next.allowAnonymous}, intro = ${next.intro}, tell_by_itself = ${next.tellByItself},
      updated_by = ${next.updatedBy}, updated_at = greatest(${now}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')
    where org_id = ${tx.orgId} and project_id = ${projectId}
    returning org_id as "orgId", project_id as "projectId", token, enabled, allow_anonymous as "allowAnonymous", intro, tell_by_itself as "tellByItself",
      updated_by as "updatedBy", created_at as "createdAt", updated_at as "updatedAt"`
  if (!rows[0]) throw new ApiError('not_found')
  return rows[0]
}

export type PublicFormRow = FormRow & { projectName: string; projectClosed: boolean }

/**
 * The form a link names, with its project's name; null for a token the organisation does not have (or a bad one).
 * `forUpdate` locks the form's row, so the posts of one form are counted one at a time (the day's 500).
 */
export async function formByToken(tx: OrgTx, token: string, opts: { forUpdate?: boolean } = {}): Promise<PublicFormRow | null> {
  if (!FEEDBACK_FORM_TOKEN_PATTERN.test(token)) return null
  const rows = opts.forUpdate
    ? await tx.named('feedback.form_by_token_lock')<PublicFormRow>`
        select f.org_id as "orgId", f.project_id as "projectId", f.token, f.enabled, f.allow_anonymous as "allowAnonymous", f.intro, f.tell_by_itself as "tellByItself",
          f.updated_by as "updatedBy", f.created_at as "createdAt", f.updated_at as "updatedAt",
          p.name as "projectName", (p.archived_at is not null or ${readOnlyRow(tx)}) as "projectClosed"
        from feedback_forms f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
        join organizations o on o.id = f.org_id
        where f.org_id = ${tx.orgId} and f.token = ${token} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
        for update of f`
    : await tx.named('feedback.form_by_token')<PublicFormRow>`
        select f.org_id as "orgId", f.project_id as "projectId", f.token, f.enabled, f.allow_anonymous as "allowAnonymous", f.intro, f.tell_by_itself as "tellByItself",
          f.updated_by as "updatedBy", f.created_at as "createdAt", f.updated_at as "updatedAt",
          p.name as "projectName", (p.archived_at is not null or ${readOnlyRow(tx)}) as "projectClosed"
        from feedback_forms f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
        join organizations o on o.id = f.org_id
        where f.org_id = ${tx.orgId} and f.token = ${token} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`
  return rows[0] ?? null
}

export function formJson(f: FormRow, toldBefore: boolean) {
  return { enabled: f.enabled, allowAnonymous: f.allowAnonymous, intro: f.intro, token: f.token, tellByItself: f.tellByItself, toldBefore, updatedAt: iso(f.updatedAt) }
}

// ---- FB-3: what the project agent reads ----

/** When each theme's newest feedback item was sent (themes without items are left out). */
export async function themeLastItems(tx: OrgTx, themeIds: readonly string[]): Promise<Map<string, Date>> {
  const ids = themeIds.filter((id) => UUID.test(id))
  if (ids.length === 0) return new Map()
  const rows = await tx.named('feedback.theme_last_items')<{ themeId: string; at: Date }>`
    select theme_id as "themeId", max(created_at) as at from feedback_items
    where org_id = ${tx.orgId} and theme_id = any(${uuidArray(ids)}::uuid[])
    group by theme_id`
  return new Map(rows.map((r) => [r.themeId, new Date(r.at)]))
}

/** A theme's newest feedback items (at most `limit`): key, title and status. */
export async function themeItemsNewest(tx: OrgTx, themeId: string, limit: number): Promise<Array<{ key: string; title: string; status: FeedbackStatus }>> {
  const rows = await tx.named('feedback.theme_items_newest')<{ number: number; title: string; status: FeedbackStatus }>`
    select number, title, status from feedback_items
    where org_id = ${tx.orgId} and theme_id = ${themeId}
    order by created_at desc, number desc
    limit ${limit}`
  return rows.map((r) => ({ key: feedbackKey(r.number), title: r.title, status: r.status }))
}

/** The work items an item or a theme is linked to (at most `limit`, oldest link first): key, title and status. */
export async function linkedWorkItems(tx: OrgTx, fromKind: FeedbackLinkFromKind, fromId: string, limit: number): Promise<Array<{ key: string; title: string; status: string }>> {
  const rows = await tx.named('feedback.linked_work_items')<{ key: string; title: string; status: string }>`
    select p.key || '-' || w.number::text as key, w.title, w.status
    from feedback_links l
    join work_items w on w.org_id = l.org_id and w.id = l.to_id
    join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where l.org_id = ${tx.orgId} and l.from_kind = ${fromKind} and l.from_id = ${fromId} and l.to_kind = 'work_item'
    order by l.created_at, l.id
    limit ${limit}`
  return rows
}

/** The item of a project by its number (null when there is none). */
export async function itemByNumber(tx: OrgTx, projectId: string, number: number, opts: { forUpdate?: boolean } = {}): Promise<ItemRow | null> {
  const rows = await tx.named('feedback.item_by_number')<{ id: string }>`
    select id from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number}`
  return rows[0] ? await readItem(tx, rows[0].id, opts) : null
}

/** The theme of a project by its number (null when there is none). */
export async function themeByNumber(tx: OrgTx, projectId: string, number: number, opts: { forUpdate?: boolean } = {}): Promise<ThemeRow | null> {
  const rows = await tx.named('feedback.theme_by_number')<{ id: string }>`
    select id from feedback_themes where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number}`
  return rows[0] ? await readTheme(tx, rows[0].id, opts) : null
}

/**
 * FB-3: moves a theme's feedback items, quotes and links (to specs, work items and addresses) to `intoId` (a quote or
 * link `intoId` has already stays behind, on the merged theme). Answers how many items and quotes moved. The caller holds both themes' row locks.
 */
export async function moveThemeContents(tx: OrgTx, fromId: string, intoId: string, now: Date): Promise<{ items: number; quotes: number }> {
  const items = await tx.named('feedback.merge_items')<{ id: string }>`
    update feedback_items set theme_id = ${intoId}, updated_at = ${now}
    where org_id = ${tx.orgId} and theme_id = ${fromId}
    returning id`
  const quotes = await tx.named('feedback.merge_quotes')<{ id: string }>`
    update feedback_quotes q set theme_id = ${intoId}
    where q.org_id = ${tx.orgId} and q.theme_id = ${fromId}
      and not exists (
        select 1 from feedback_quotes o
        where o.org_id = q.org_id and o.theme_id = ${intoId} and o.item_id = q.item_id and o.start_offset = q.start_offset and o.end_offset = q.end_offset)
    returning q.id`
  await tx.named('feedback.merge_links')`
    update feedback_links l set from_id = ${intoId}
    where l.org_id = ${tx.orgId} and l.from_kind = 'theme' and l.from_id = ${fromId}
      and not exists (
        select 1 from feedback_links o
        where o.org_id = l.org_id and o.from_kind = 'theme' and o.from_id = ${intoId} and o.to_kind = l.to_kind
          and o.to_id is not distinct from l.to_id and o.url is not distinct from l.url)`
  // FDB-3: who was answered for the one theme was answered for the other
  await tx.named('feedback.merge_told')`
    update feedback_told_items x set theme_id = ${intoId}
    where x.org_id = ${tx.orgId} and x.theme_id = ${fromId}
      and not exists (select 1 from feedback_told_items o where o.org_id = x.org_id and o.theme_id = ${intoId} and o.item_id = x.item_id)`
  return { items: items.length, quotes: quotes.length }
}
