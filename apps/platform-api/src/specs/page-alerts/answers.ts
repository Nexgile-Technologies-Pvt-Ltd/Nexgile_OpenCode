/**
 * What people said to an alert (PGE-6, table `spec_alert_answers`): "Not now" with its reason, and whom they told.
 *
 * - An answer hides an alert while every cause of it was one when the answer was given: with a new one it is there again, for whoever hid
 *   it and for everybody. A cause that went away changes nothing.
 * - "Later" and "not my part" count for the person, for 14 days. "Not a problem" of an editor counts for everybody and has no last day; of
 *   somebody else it is theirs, as the other two.
 * - A new answer takes the place of the one before it. Rows are kept: what was hidden for everybody stands in the history of the page.
 */
import type { OrgTx } from '@nexgile/db'
import { PAGE_ALERT_LIMITS, type HiddenPageAlert, type PageAlertKind, type PageAlertReason } from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'
import type { FoundAlert } from './read.ts'

const DAY_MS = 86_400_000

export interface AnswerRow {
  id: string
  documentId: string
  kind: PageAlertKind
  /** Null: for everybody. */
  userId: string | null
  byName: string | null
  byId: string | null
  answer: PageAlertReason | 'told'
  causes: string[]
  causeCount: number
  until: Date | null
  toldName: string | null
  createdAt: Date
  endedAt: Date | null
  endedByName: string | null
}

/** What was said about these pages to everybody, and by the person: the row-level security of the table shows no others. */
export async function answersOf(tx: OrgTx, documentIds: readonly string[], userId: string, opts: { all?: boolean } = {}): Promise<AnswerRow[]> {
  if (documentIds.length === 0) return []
  return tx.named('specs.alerts.answers')<AnswerRow>`
    select a.id, a.document_id as "documentId", a.kind, a.user_id as "userId", left(u.display_name, 200) as "byName", coalesce(a.user_id, a.said_by) as "byId", a.answer, a.causes, a.cause_count as "causeCount",
      a.until, a.told_name as "toldName", a.created_at as "createdAt", a.ended_at as "endedAt", left(e.display_name, 200) as "endedByName"
    from spec_alert_answers a left join users u on u.id = case when a.user_id is null then a.said_by else a.user_id end left join users e on e.id = a.ended_by
    where a.org_id = ${tx.orgId} and a.document_id = any(${uuidArray(documentIds)}::uuid[]) and (a.user_id is null or a.user_id = ${userId})
      and (a.ended_at is null or (${opts.all === true}::boolean and a.user_id is null and a.ended_by is not null))
    order by a.created_at desc, a.id desc limit ${documentIds.length === 1 ? 200 : 5000}`
}

/** Whether nothing came to the alert since the answer. */
export function covers(row: Pick<AnswerRow, 'causes' | 'causeCount'>, alert: Pick<FoundAlert, 'causes'>): boolean {
  if (alert.causes.length > PAGE_ALERT_LIMITS.causes) return alert.causes.length <= row.causeCount
  const known = new Set(row.causes)
  return row.causeCount > row.causes.length ? alert.causes.length <= row.causeCount : alert.causes.every((id) => known.has(id))
}

const counts = (row: AnswerRow, now: Date) => row.endedAt === null && (row.until === null || new Date(row.until) > now)
const isOf = (row: AnswerRow, alert: Pick<FoundAlert, 'documentId' | 'kind'>) => row.documentId === alert.documentId && row.kind === alert.kind

/** The alerts without those that somebody hid. */
export const notHidden = (alerts: readonly FoundAlert[], rows: readonly AnswerRow[], now: Date): FoundAlert[] =>
  alerts.filter((alert) => !rows.some((row) => row.answer !== 'told' && counts(row, now) && isOf(row, alert) && covers(row, alert)))

/** Whom the person told about it, while nothing new came to it. */
export function toldOf(alert: FoundAlert, rows: readonly AnswerRow[], userId: string): { name: string | null; at: string } | null {
  const row = rows.find((r) => r.answer === 'told' && r.endedAt === null && r.userId === userId && isOf(r, alert) && covers(r, alert))
  return row ? { name: row.toldName, at: new Date(row.createdAt).toISOString() } : null
}

/** What the page's history says of them: those of an editor for everybody, also when they were shown again, and the person's own. */
export function hiddenOf(rows: readonly AnswerRow[], alerts: readonly FoundAlert[], who: { userId: string; mayEdit: boolean; now: Date }): HiddenPageAlert[] {
  return rows
    .flatMap((row): HiddenPageAlert[] => {
      if (row.answer === 'told') return []
      const forAll = row.userId === null
      const isOver = !counts(row, who.now)
      if (isOver && !forAll) return []
      const alert = alerts.find((a) => isOf(row, a))
      const isWorse = !isOver && alert !== undefined && !covers(row, alert)
      if (isWorse && !forAll) return []
      const mayShowAgain = !isOver && !isWorse && (!forAll || who.mayEdit)
      return [
        {
          id: row.id,
          kind: row.kind,
          reason: row.answer,
          forAll,
          by: { name: row.byName, isMe: row.byId === who.userId },
          at: new Date(row.createdAt).toISOString(),
          until: row.until === null ? null : new Date(row.until).toISOString(),
          count: row.causeCount,
          shownAgain: isOver && row.endedAt ? { by: row.endedByName, at: new Date(row.endedAt).toISOString() } : isWorse ? { by: null, at: new Date(alert.since).toISOString() } : null,
          mayShowAgain,
        },
      ]
    })
    .slice(0, PAGE_ALERT_LIMITS.hidden)
}

/** One answer about an alert at a time, so that two of the same are one. */
export async function lockAlert(tx: OrgTx, documentId: string, kind: PageAlertKind): Promise<void> {
  await tx.named('specs.alerts.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_alert_answers:${documentId}:${kind}`}, 0))`
}

interface Said {
  projectId: string
  alert: FoundAlert
  userId: string
  now: Date
}

const isSame = (row: AnswerRow, alert: FoundAlert) => row.causeCount === alert.causes.length && covers(row, alert)

async function insert(tx: OrgTx, { projectId, alert, now }: Said, row: { userId: string | null; saidBy: string | null; answer: AnswerRow['answer']; until: Date | null; toldName: string | null }): Promise<void> {
  const causes = [...alert.causes].slice(0, PAGE_ALERT_LIMITS.causes)
  await tx.named('specs.alerts.replace')`
    update spec_alert_answers set ended_at = ${now} where org_id = ${tx.orgId} and document_id = ${alert.documentId} and kind = ${alert.kind} and user_id is not distinct from ${row.userId}::uuid
      and (answer = 'told') = ${row.answer === 'told'}::boolean and ended_at is null`
  await tx.named('specs.alerts.answer')`
    insert into spec_alert_answers (id, org_id, project_id, document_id, kind, user_id, said_by, answer, causes, cause_count, until, told_name, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${alert.documentId}, ${alert.kind}, ${row.userId}, ${row.saidBy}, ${row.answer},
      (select array_agg(x.id order by x.at) from jsonb_array_elements_text(${JSON.stringify(causes)}::text::jsonb) with ordinality x(id, at)), ${alert.causes.length}, ${row.until}, ${row.toldName}, ${now})`
}

/** "Not now": answers whether it was new. The caller holds `lockAlert`. */
export async function hideAlert(tx: OrgTx, said: Said, reason: PageAlertReason, forAll: boolean, rows: readonly AnswerRow[]): Promise<boolean> {
  const userId = forAll ? null : said.userId
  const before = rows.find((r) => r.userId === userId && r.answer !== 'told' && counts(r, said.now) && isOf(r, said.alert))
  if (before?.answer === reason && isSame(before, said.alert)) return false
  await insert(tx, said, { userId, saidBy: forAll ? said.userId : null, answer: reason, until: forAll ? null : new Date(said.now.getTime() + PAGE_ALERT_LIMITS.hiddenDays * DAY_MS), toldName: null })
  // what they put off for themselves before is over: rows of nobody's history
  await tx.named('specs.alerts.over')`
    delete from spec_alert_answers where org_id = ${tx.orgId} and document_id = ${said.alert.documentId} and user_id = ${said.userId} and answer <> 'told' and (ended_at is not null or until <= ${said.now})`
  return true
}

/** So many characters of the names of whom somebody told are kept (told_name). */
export const TOLD_CHARS = 200

/** The person told somebody. The caller holds `lockAlert`. */
export const rememberTold = (tx: OrgTx, said: Said, name: string | null): Promise<void> => insert(tx, said, { userId: said.userId, saidBy: null, answer: 'told', until: null, toldName: name })

/** Shows the kind again: what the person hid for themselves, and with `mayEdit` what was hidden for everybody. Answers the one of everybody. */
export async function showAgain(tx: OrgTx, documentId: string, kind: PageAlertKind, who: { userId: string; mayEdit: boolean; now: Date }): Promise<{ wasForAll: PageAlertReason | null; count: number }> {
  await tx.named('specs.alerts.show_own')`
    delete from spec_alert_answers where org_id = ${tx.orgId} and document_id = ${documentId} and kind = ${kind} and user_id = ${who.userId} and answer <> 'told'`
  if (!who.mayEdit) return { wasForAll: null, count: 0 }
  const [ended] = await tx.named('specs.alerts.show_all')<{ answer: PageAlertReason; count: number }>`
    update spec_alert_answers set ended_at = ${who.now}, ended_by = ${who.userId} where org_id = ${tx.orgId} and document_id = ${documentId} and kind = ${kind} and user_id is null and ended_at is null
    returning answer, cause_count as count`
  return { wasForAll: ended?.answer ?? null, count: ended?.count ?? 0 }
}
