/**
 * What is behind a feedback theme (FDB-2): how many people, since when, what asks for it already, and what they said.
 *
 * **A report** is an item of the theme, or one quoted in it, that was not declined (the same as what the agent looks at,
 * verdict-facts.ts). **A person** is a member, whoever the customer's application says it is, an email address or a name;
 * a report that says nothing of the kind counts for itself, and so does one that a program sent with a token. An alarm of a
 * monitoring tool (BTN-4) is a report and nobody. **A week** is
 * seven days, the last one ends now: the home, the inbox (`days=7`) and the bars all mean the same "this week".
 *
 * Every page that says how many people are behind a theme counts them with `personKey` and `isReportOf`.
 */
import type { OrgTx } from '@nexgile/db'
import { feedbackKey, THEME_ANSWER_LIMITS, type FeedbackKind, type FeedbackMetadata, type FeedbackSource, type FeedbackStatus, type ThemeCover, type ThemeOften, type ThemeReports } from '@nexgile/platform-client'
import { isBefore, reportVersion } from '@nexgile/spec-model/feedback-verdict'
import { ApiError } from '../http/errors.ts'
import { livesOf } from './lives.ts'
import { uuidArray, type ThemeRow } from './store.ts'

export const WEEK_MS = 7 * 86_400_000
const L = THEME_ANSWER_LIMITS

/** Who sent the item `i`, as one text (see the file comment); null for an alarm. */
export const personKey = (tx: OrgTx) => tx.fragment`case when i.source <> 'alarm' then coalesce(
  case when i.submitter ->> 'kind' <> 'api_token' then 'u:' || (i.submitter ->> 'userId') end,
  's:' || i.sender_id::text || ':' || (i.submitter ->> 'personId'),
  'e:' || lower(i.submitter ->> 'email'),
  'n:' || lower(i.submitter ->> 'name'),
  'i:' || i.id::text) end`

/** Whether the item `i` is a report of the theme `t`. */
export const isReportOf = (tx: OrgTx) => tx.fragment`
  i.org_id = t.org_id and i.status <> 'declined'
    and (i.theme_id = t.id or i.id in (select o.item_id from feedback_quotes o where o.org_id = t.org_id and o.theme_id = t.id))`

export interface PeopleBehind {
  people: number
  thisWeek: number
}

/** How many people are behind each theme, and how many of them wrote in the last seven days. */
export async function peopleBehind(tx: OrgTx, themeIds: readonly string[], now: number): Promise<Map<string, PeopleBehind>> {
  const out = new Map<string, PeopleBehind>(themeIds.map((id) => [id, { people: 0, thisWeek: 0 }]))
  if (themeIds.length === 0) return out
  const ids = uuidArray(themeIds)
  // from the reports' side, so that a project with many themes reads each item once
  const rows = await tx.named('feedback.theme_people')<{ themeId: string; people: number; thisWeek: number }>`
    select r.theme_id as "themeId", count(distinct ${personKey(tx)})::int as people,
      (count(distinct ${personKey(tx)}) filter (where i.created_at >= ${new Date(now - WEEK_MS)}))::int as "thisWeek"
    from (
      select h.theme_id, h.id from feedback_items h where h.org_id = ${tx.orgId} and h.theme_id = any(${ids}::uuid[])
      union
      select o.theme_id, o.item_id from feedback_quotes o where o.org_id = ${tx.orgId} and o.theme_id = any(${ids}::uuid[])
    ) r
    join feedback_items i on i.org_id = ${tx.orgId} and i.id = r.id and i.status <> 'declined'
    group by r.theme_id`
  for (const r of rows) out.set(r.themeId, { people: r.people, thisWeek: r.thisWeek })
  return out
}

/** The people behind one theme, and in each of the last weeks: the oldest first. */
export async function oftenOf(tx: OrgTx, themeId: string, now: number): Promise<ThemeOften> {
  // which week a report came in, counted back from now: 0 is this one (what is later than now is this one's too)
  const rows = await tx.named('feedback.theme_weeks')<{ week: number | null; people: number; reports: number }>`
    select w.week, count(distinct w.person)::int as people, count(distinct w.id)::int as reports
    from (
      select i.id, ${personKey(tx)} as person, greatest(0, ceil(extract(epoch from ${new Date(now)}::timestamptz - i.created_at) / ${WEEK_MS / 1000}) - 1)::int as week
      from feedback_themes t join feedback_items i on ${isReportOf(tx)}
      where t.org_id = ${tx.orgId} and t.id = ${themeId}
    ) w
    group by grouping sets ((w.week), ())`
  const byWeek = new Map(rows.map((r) => [r.week, r]))
  const total = byWeek.get(null)
  return {
    people: total?.people ?? 0,
    reports: total?.reports ?? 0,
    weeks: Array.from({ length: L.weeks }, (_, i) => {
      const ago = L.weeks - 1 - i
      const row = byWeek.get(ago)
      return { from: new Date(now - (ago + 1) * WEEK_MS).toISOString(), to: new Date(now - ago * WEEK_MS).toISOString(), people: row?.people ?? 0, reports: row?.reports ?? 0 }
    }),
  }
}

// ---- what asks for it already ----

export interface CoveringItem {
  id: string
  key: string
  title: string
  status: string
  priority: string
  assignee: { userId: string; name: string | null } | null
}

export interface Coverage {
  /** The open work item that covers the theme, else the one finished last. */
  item: CoveringItem | null
  requirement: boolean
}

/** Done and canceled need nobody any more. */
export const isOpenStatus = (status: string): boolean => status !== 'done' && status !== 'canceled'

/** What the themes are linked to (themselves or by a report of theirs), and what the agent's newest answer rests on. */
const coveringRefs = (tx: OrgTx, ids: string) => tx.fragment`
  select v.theme_id, r.x ->> 'kind' as kind, coalesce(r.x ->> 'id', r.x ->> 'documentId')::uuid as id, r.n as rank
  from (
    select distinct on (n.theme_id) n.theme_id, n.rests_on, n.against from feedback_theme_verdicts n
    where n.org_id = ${tx.orgId} and n.theme_id = any(${ids}::uuid[]) order by n.theme_id, n.made_at desc, n.id desc
  ) v cross join lateral jsonb_array_elements(v.rests_on) with ordinality r(x, n)
  where not v.against and r.x ->> 'kind' in ('work_item', 'requirement')
  union all
  select l.from_id, l.to_kind, l.to_id, 100 from feedback_links l
  where l.org_id = ${tx.orgId} and l.from_kind = 'theme' and l.from_id = any(${ids}::uuid[]) and l.to_kind in ('work_item', 'spec') and l.to_id is not null
  union all
  select i.theme_id, l.to_kind, l.to_id, 200 from feedback_items i join feedback_links l on l.org_id = i.org_id and l.from_kind = 'item' and l.from_id = i.id
  where i.org_id = ${tx.orgId} and i.theme_id = any(${ids}::uuid[]) and i.status <> 'declined' and l.to_kind in ('work_item', 'spec') and l.to_id is not null`

/** What asks for each theme already. What the agent named comes first, then what somebody linked. */
export async function coverageOf(tx: OrgTx, projectId: string, themeIds: readonly string[]): Promise<Map<string, Coverage>> {
  const out = new Map<string, Coverage>(themeIds.map((id) => [id, { item: null, requirement: false }]))
  if (themeIds.length === 0) return out
  const ids = uuidArray(themeIds)
  const items = await tx.named('feedback.theme_cover_items')<Omit<CoveringItem, 'assignee'> & { themeId: string; assigneeId: string | null; assigneeName: string | null }>`
    select distinct on (r.theme_id) r.theme_id as "themeId", w.id, p.key || '-' || w.number as key, w.title, w.status, w.priority, w.assignee_user_id as "assigneeId", u.display_name as "assigneeName"
    from (${coveringRefs(tx, ids)}) r
    join work_items w on w.org_id = ${tx.orgId} and w.id = r.id and w.project_id = ${projectId}
    join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    left join specs s on s.org_id = w.org_id and s.id = w.spec_id
    left join users u on u.id = w.assignee_user_id
    where r.kind = 'work_item' and w.status <> 'canceled' and s.deleted_at is null
    order by r.theme_id, (w.status = 'done'), case when w.status = 'done' then -extract(epoch from w.updated_at) else r.rank end,
      array_position(array['in_review', 'in_progress', 'blocked', 'ready', 'backlog'], w.status), w.number desc`
  for (const { themeId, assigneeId, assigneeName, ...item } of items) out.get(themeId)!.item = { ...item, assignee: assigneeId ? { userId: assigneeId, name: assigneeName } : null }
  const asked = await tx.named('feedback.theme_cover_requirements')<{ themeId: string }>`
    select distinct r.theme_id as "themeId" from (${coveringRefs(tx, ids)}) r
    where (r.kind = 'spec' and exists (select 1 from specs s where s.org_id = ${tx.orgId} and s.id = r.id and s.deleted_at is null))
      or (r.kind = 'requirement' and exists (
        select 1 from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${tx.orgId} and d.id = r.id and d.deleted_at is null and s.deleted_at is null))`
  for (const { themeId } of asked) out.get(themeId)!.requirement = true
  return out
}

/** The one word a list says of it. */
export function coverWord(c: Coverage | undefined): ThemeCover | null {
  if (c?.item) return { kind: 'work_item', key: c.item.key, status: c.item.status }
  return c?.requirement ? { kind: 'requirement' } : null
}

// ---- what people said ----

interface ReportRow {
  id: string
  number: number
  title: string
  source: FeedbackSource
  kind: FeedbackKind | null
  status: FeedbackStatus
  inTheme: boolean
  words: string[] | null
  quoteIds: string[] | null
  head: string
  bodyChars: number
  quotedChars: number
  metadata: FeedbackMetadata
  sender: string | null
  times: number
  lastAt: Date
  createdAt: Date
  updatedAt: Date
}

/** `r.<1 when it has quotes>.<number>`. */
const encodeCursor = (quoted: boolean, number: number): string => Buffer.from(`r.${quoted ? 1 : 0}.${number}`, 'utf8').toString('base64url')
function decodeCursor(cursor: string | undefined): { quoted: boolean; number: number } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,40}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^r\.([01])\.([1-9][0-9]{0,8})$/.exec(text)
  if (!m) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return { quoted: m[1] === '1', number: Number(m[2]) }
}

/** The keys an application says where the person was, and with what, under. */
const PAGE_KEYS = ['page', 'path', 'screen', 'url'] as const
const DEVICE_KEYS = ['device', 'model', 'platform'] as const

function said(metadata: FeedbackMetadata, keys: readonly string[]): string | null {
  const values = new Map(Object.entries(metadata).map(([k, v]) => [k.trim().toLowerCase(), v]))
  for (const key of keys) {
    const value = values.get(key)
    if (typeof value === 'string' && value.trim()) return value.replace(/\s+/gu, ' ').trim()
  }
  return null
}

/** What was said in a theme: the reports with quotes first, then the newest. Never who said it. */
export async function reportsOfTheme(tx: OrgTx, theme: Pick<ThemeRow, 'id'>, q: { limit: number; cursor?: string | undefined }): Promise<ThemeReports> {
  const after = decodeCursor(q.cursor)
  const rows = await tx.named('feedback.theme_reports')<ReportRow>`
    select r.*, s.name as sender from (
      select i.id, i.number, i.title, i.source, i.kind, i.status, coalesce(i.theme_id = t.id, false) as "inTheme", o.words, o."quoteIds", coalesce(o.chars, 0)::int as "quotedChars", left(i.body, ${L.reportChars}) as head,
        char_length(btrim(i.body)) as "bodyChars", i.metadata, i.sender_id, i.times, coalesce(i.last_at, i.created_at) as "lastAt", i.created_at as "createdAt", i.updated_at as "updatedAt"
      from feedback_themes t
      join feedback_items i on ${isReportOf(tx)}
      left join lateral (
        select to_jsonb((array_agg(w.text order by w.start_offset, w.end_offset))[1:${L.quotesPerReport}]) as words, to_jsonb((array_agg(w.id order by w.start_offset, w.end_offset))[1:${L.quotesPerReport}]) as "quoteIds", sum(char_length(w.text)) as chars from feedback_quotes w where w.org_id = i.org_id and w.theme_id = t.id and w.item_id = i.id
      ) o on true
      where t.org_id = ${tx.orgId} and t.id = ${theme.id}
    ) r
    left join feedback_senders s on s.org_id = ${tx.orgId} and s.id = r.sender_id
    where ${after?.quoted ?? null}::boolean is null or ((r.words is not null), r.number) < (${after?.quoted ?? null}::boolean, ${after?.number ?? null}::int)
    order by (r.words is not null) desc, r.number desc
    limit ${q.limit + 1}`
  const [counted] = await tx.named('feedback.theme_reports_total')<{ n: number }>`
    select count(*)::int as n from feedback_themes t join feedback_items i on ${isReportOf(tx)} where t.org_id = ${tx.orgId} and t.id = ${theme.id}`
  const page = rows.slice(0, q.limit)
  const last = page.at(-1)
  // FDB-3: who writes after the fix and has an older version needs an update, and nothing else
  const [life] = await livesOf(tx, theme.id)
  const fix = life && (life.ended === null || life.ended === 'came_back') ? { version: life.version, at: new Date(life.liveAt).getTime() } : null
  return {
    items: page.map((r) => ({
      id: r.id,
      key: feedbackKey(r.number),
      title: r.title,
      source: r.source,
      kind: r.kind,
      status: r.status,
      words: r.words ?? [r.head],
      quoteIds: r.quoteIds ?? [],
      quoted: r.words !== null,
      cut: r.bodyChars > (r.words ? r.quotedChars : L.reportChars),
      from: { sender: r.sender, page: said(r.metadata, PAGE_KEYS), device: said(r.metadata, DEVICE_KEYS), version: reportVersion(r.metadata) },
      times: r.times,
      lastAt: new Date(r.lastAt).toISOString(),
      inTheme: r.inTheme,
      fixedIn: fix && new Date(r.lastAt).getTime() > fix.at && isBefore(reportVersion(r.metadata), fix.version) ? fix.version : null,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    })),
    total: counted?.n ?? 0,
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.words !== null, last.number) : null,
  }
}
