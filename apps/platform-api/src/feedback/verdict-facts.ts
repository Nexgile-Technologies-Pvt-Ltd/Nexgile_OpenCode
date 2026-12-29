/**
 * FDB-1: what the server knows of a theme when it says what the theme is: its reports, the work items and specs it is
 * linked to (itself or by one of its reports) with what became of them, and since when that is live.
 *
 * **Finished** is the last time an item became Done. **Live** is the first release (kind `release`, frozen, not deleted)
 * that was recorded with the item as Done after that, else the newest merge of a pull request linked to it. A release with a
 * date of its own counts to the end of that day (nobody says at which hour it came out), one frozen on that day from the
 * moment it was frozen. Neither: nothing says that it is live.
 *
 * A **report** is an item of the theme, or one quoted in it (a message with two wishes stands in one theme and is quoted in
 * the other), that was not declined. Who sent it is never read here. An alarm (BTN-4) is one item however often it comes: it
 * counts from when it last came back, and one that goes on for an hour after a fix came again too.
 *
 * `base` is a digest of all that: while it stays the same, and what the verdict rests on too, there is nothing to work out
 * again. `links` is the part about the linked work items and specs.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { feedbackKey } from '@nexgile/platform-client'
import { reportVersion, VERDICT_PROMPT_LIMITS, type VerdictLiveMark, type VerdictReport, type VerdictWorkItem } from '@nexgile/spec-model/feedback-verdict'
import { alarmFactsOf } from './alarms/view.ts'
import { liveMark } from './lives.ts'
import { uuidArray, type ThemeRow } from './store.ts'

const DAY_MS = 86_400_000
/** Linked work items that are read: the open ones first, so that what is still open is never missed. */
const LINKED_ITEMS = 50
const LINKED_SPECS = 10
/** Reports after something was finished that are read for the dates: the oldest of them say when it came back. */
const DATED_REPORTS = 2_000

export interface LinkedWorkItem extends VerdictWorkItem {
  purpose: string
  specId: string | null
  requirementIds: string[]
}

export interface LinkedSpec {
  id: string
  title: string
  /** Its requirements or bug report. */
  documentId: string | null
  approved: boolean
}

export interface GivenReport {
  key: string
  title: string
  text: string
  at: number
  /** BTN-4: what is known of it besides its words, for one that a monitoring tool sent. */
  alarm?: string
}

export interface ThemeFacts {
  theme: Pick<ThemeRow, 'id' | 'projectId' | 'number' | 'title' | 'description' | 'featureId'>
  total: number
  lastWeek: number
  /** The newest ones, for the agent. */
  newest: GivenReport[]
  /** Those that came after something of the theme was finished or a person said that it is live, oldest first, for the dates. */
  later: LaterReport[]
  /** What a person said by hand: since when it is live (FDB-3). */
  mark: VerdictLiveMark | null
  workItems: LinkedWorkItem[]
  specs: LinkedSpec[]
  /** The digest of all of it, and of the part about the linked work items and specs. */
  base: string
  links: string
}

export interface LaterReport extends VerdictReport {
  id: string
  number: number
  isAlarm: boolean
}

export const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** The end of the UTC day `date` (`YYYY-MM-DD`). */
const endOfDay = (date: string): number => Date.parse(`${date}T00:00:00Z`) + DAY_MS - 1

/** Since when a release is live: from its own date, or from the moment it was recorded on that day. */
export function releaseLiveAt(release: { frozenAt: Date; releaseDate: string | null }): number {
  const frozen = new Date(release.frozenAt).getTime()
  if (!release.releaseDate || release.releaseDate === new Date(frozen).toISOString().slice(0, 10)) return frozen
  return endOfDay(release.releaseDate)
}

interface WorkRow {
  id: string
  key: string
  title: string
  purpose: string
  status: string
  type: string
  priority: string
  specId: string | null
  requirementIds: string[] | null
  doneAt: Date | null
  mergedAt: string | null
  releaseId: string | null
  releaseName: string | null
  frozenAt: Date | null
  releaseDate: string | null
}

/** Work items by the condition `which`, with what became of them. */
export async function workItemsWithDates(tx: OrgTx, projectId: string, which: ReturnType<OrgTx['fragment']>, limit: number): Promise<LinkedWorkItem[]> {
  const rows = await tx.named('feedback.verdict.work_items')<WorkRow>`
    select w.id, p.key || '-' || w.number as key, w.title, left(w.purpose, ${VERDICT_PROMPT_LIMITS.workItemChars * 4}) as purpose, w.status, w.type, w.priority,
      w.spec_id as "specId", to_jsonb(w.requirement_ids) as "requirementIds", d.at as "doneAt", m.at as "mergedAt",
      r.id as "releaseId", r.name as "releaseName", r.frozen_at as "frozenAt", to_char(r.release_date, 'YYYY-MM-DD') as "releaseDate"
    from work_items w
    join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    left join specs s on s.org_id = w.org_id and s.id = w.spec_id
    left join lateral (
      -- the last time it became Done; an item from before its history was kept: its last change
      select coalesce(max(e.at), w.updated_at) as at from work_item_events e
      where e.org_id = w.org_id and e.item_id = w.id
        and ((e.field = 'status' and e.new = '"done"'::jsonb) or (e.field = 'created' and e.new ->> 'status' = 'done'))
    ) d on w.status = 'done'
    left join lateral (
      -- what a pull request took back after it ("Revert ...") is not in the code any more
      select max(l.ref ->> 'mergedAt') as at from work_item_links l
      where l.org_id = w.org_id and l.item_id = w.id and l.kind = 'pull_request' and l.unlinked_at is null and l.ref ->> 'state' = 'merged' and l.ref ->> 'takesBack' is null
        and not exists (
          select 1 from work_item_links b
          where b.org_id = l.org_id and b.item_id = l.item_id and b.kind = 'pull_request' and b.unlinked_at is null and b.ref ->> 'state' = 'merged' and b.ref ->> 'takesBack' = 'true'
            and (b.ref ->> 'mergedAt')::timestamptz >= (l.ref ->> 'mergedAt')::timestamptz)
    ) m on w.status = 'done'
    left join lateral (
      select r.id, r.name, r.frozen_at, r.release_date from spec_releases r
      where r.org_id = w.org_id and r.project_id = w.project_id and r.kind = 'release' and r.state = 'frozen' and r.deleted_at is null
        and r.frozen_at >= d.at - interval '1 minute' -- the database's clock beside the server's
        and exists (
          select 1 from spec_release_records c
          where c.org_id = r.org_id and c.release_id = r.id and c.section = 'workItems'
            and c.entries @> jsonb_build_array(jsonb_build_object('id', w.id, 'status', 'done')))
      order by r.frozen_at, r.id limit 1
    ) r on w.status = 'done'
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and s.deleted_at is null and (${which})
    order by (w.status = 'done'), w.number desc
    limit ${limit}`
  return rows.map((r) => {
    const merged = r.mergedAt ? Date.parse(r.mergedAt) : Number.NaN
    return {
      id: r.id,
      key: r.key,
      title: r.title,
      purpose: r.purpose,
      status: r.status,
      type: r.type,
      priority: r.priority,
      specId: r.specId,
      requirementIds: r.requirementIds ?? [],
      doneAt: r.doneAt ? new Date(r.doneAt).getTime() : null,
      liveAt: r.frozenAt ? releaseLiveAt({ frozenAt: r.frozenAt, releaseDate: r.releaseDate }) : Number.isNaN(merged) ? null : merged,
      release: r.releaseId ? { id: r.releaseId, name: r.releaseName! } : null,
    }
  })
}

/** What the theme or one of its reports is linked to. */
async function linkedTo(tx: OrgTx, themeId: string): Promise<{ workItems: string[]; specs: string[] }> {
  const rows = await tx.named('feedback.verdict.links')<{ kind: 'work_item' | 'spec'; id: string }>`
    select l.to_kind as kind, l.to_id as id from feedback_links l
    where l.org_id = ${tx.orgId} and l.to_kind in ('work_item', 'spec') and l.to_id is not null
      and ((l.from_kind = 'theme' and l.from_id = ${themeId})
        or (l.from_kind = 'item' and l.from_id in (select i.id from feedback_items i where i.org_id = ${tx.orgId} and i.theme_id = ${themeId} and i.status <> 'declined')))
    group by l.to_kind, l.to_id
    order by min(l.created_at), l.to_id
    limit 500`
  return { workItems: rows.filter((r) => r.kind === 'work_item').map((r) => r.id), specs: rows.filter((r) => r.kind === 'spec').map((r) => r.id) }
}

/** The reports of a theme (see the file comment): its own items, and those quoted in it with the words quoted. */
const reportsOf = (tx: OrgTx, themeId: string) => tx.fragment`
  select i.id, i.number, i.title, i.metadata, a.merges, a.item_id is not null as is_alarm,
    greatest(i.created_at, a.back_at, case when a.item_id is not null then i.last_at - interval '1 hour' end) as came_at,
    case when i.theme_id = ${themeId} then left(i.body, ${VERDICT_PROMPT_LIMITS.itemChars * 2}) else q.words end as text
  from feedback_items i
  left join feedback_alarms a on i.source = 'alarm' and a.org_id = i.org_id and a.item_id = i.id
  left join lateral (
    select string_agg(o.text, E'\n' order by o.start_offset) as words from feedback_quotes o where o.org_id = i.org_id and o.theme_id = ${themeId} and o.item_id = i.id
  ) q on true
  where i.org_id = ${tx.orgId} and i.status <> 'declined'
    and (i.theme_id = ${themeId} or i.id in (select o.item_id from feedback_quotes o where o.org_id = ${tx.orgId} and o.theme_id = ${themeId}))`

/** The theme's reports from after `since`, the oldest first. */
export async function laterReports(tx: OrgTx, themeId: string, since: Date): Promise<LaterReport[]> {
  const rows = await tx.named('feedback.verdict.later')<{ id: string; number: number; metadata: Record<string, unknown>; at: Date; isAlarm: boolean }>`
    select r.id, r.number, r.metadata, r.came_at as at, r.is_alarm as "isAlarm" from (${reportsOf(tx, themeId)}) r
    where r.came_at > ${since} order by r.came_at, r.number limit ${DATED_REPORTS}`
  return rows.map((r) => ({ id: r.id, number: r.number, isAlarm: r.isAlarm, key: feedbackKey(r.number), at: new Date(r.at).getTime(), version: reportVersion(r.metadata) }))
}

export async function themeFacts(tx: OrgTx, theme: ThemeFacts['theme'], now: number): Promise<ThemeFacts> {
  const linked = await linkedTo(tx, theme.id)
  const workItems =
    linked.workItems.length + linked.specs.length === 0
      ? []
      : await workItemsWithDates(tx, theme.projectId, tx.fragment`w.id = any(${uuidArray(linked.workItems)}::uuid[]) or w.spec_id = any(${uuidArray(linked.specs)}::uuid[])`, LINKED_ITEMS)
  const specs =
    linked.specs.length === 0
      ? []
      : await tx.named('feedback.verdict.specs')<LinkedSpec>`
          select s.id, s.title, d.id as "documentId", coalesce(d.lock = 'approved', false) as approved
          from specs s left join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.kind in ('requirements', 'bugfix') and d.deleted_at is null
          where s.org_id = ${tx.orgId} and s.project_id = ${theme.projectId} and s.deleted_at is null and s.id = any(${uuidArray(linked.specs)}::uuid[])
          order by s.created_at desc, s.id limit ${LINKED_SPECS}`
  const [counted] = await tx.named('feedback.verdict.reports')<{ total: number; lastWeek: number; ids: string | null; merges: string | null }>`
    select count(*)::int as total, (count(*) filter (where r.came_at > ${new Date(now - 7 * DAY_MS)}))::int as "lastWeek",
      md5(string_agg(r.id::text, ',' order by r.id)) as ids,
      md5(string_agg((select string_agg(m ->> 'repository' || '#' || (m ->> 'number'), ',') from jsonb_array_elements(r.merges) m), ' ' order by r.id)) as merges
    from (${reportsOf(tx, theme.id)}) r`
  const newest = await tx.named('feedback.verdict.newest')<{ id: string; number: number; title: string; text: string; at: Date; isAlarm: boolean }>`
    select r.id, r.number, r.title, r.text, r.came_at as at, r.is_alarm as "isAlarm" from (${reportsOf(tx, theme.id)}) r order by r.came_at desc, r.number desc limit ${VERDICT_PROMPT_LIMITS.items}`
  const alarms = await alarmFactsOf(tx, theme.projectId, newest.flatMap((r) => (r.isAlarm ? [r.id] : [])))
  const mark = await liveMark(tx, theme.id)
  const finished = [...workItems.flatMap((w) => (w.doneAt === null ? [] : [w.doneAt])), ...(mark ? [mark.at] : [])]
  const later = finished.length === 0 ? [] : await laterReports(tx, theme.id, new Date(Math.min(...finished)))
  const links = digest([workItems.map((w) => [w.id, w.status, w.title, w.type, w.priority === 'urgent', w.doneAt, w.liveAt, w.release?.id ?? null]).sort(), specs.map((s) => [s.id, s.title, s.documentId, s.approved]).sort(), ...(mark ? [mark] : [])])
  // an alarm that came again after everything was live says something new; that it goes on after that does not
  const since = Math.max(mark?.at ?? 0, ...workItems.map((w) => Math.max(w.liveAt ?? 0, w.doneAt ?? 0)))
  const again = later.flatMap((r) => (r.isAlarm && r.at > since ? [r.number] : [])).sort((a, b) => a - b)
  const ofAlarms = again.length > 0 || counted?.merges ? [again, counted?.merges ?? null] : []
  return {
    theme,
    total: counted?.total ?? 0,
    lastWeek: counted?.lastWeek ?? 0,
    newest: newest.map((r) => ({ key: feedbackKey(r.number), title: r.title, text: r.text, at: new Date(r.at).getTime(), ...(alarms.has(r.id) ? { alarm: alarms.get(r.id)! } : {}) })),
    later,
    mark,
    workItems,
    specs,
    base: digest([theme.title, theme.description, theme.featureId, counted?.ids ?? null, links, ...ofAlarms]),
    links,
  }
}
