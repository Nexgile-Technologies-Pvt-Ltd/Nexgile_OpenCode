/**
 * The weekly state of a programme (SGN-4.2, `programme_weeks`): a page written from the numbers of the projects that
 * publish to it, with what changed since the last page that was sent. The server writes the plain one from the numbers;
 * the agent may write it better (`write_programme_week`), and a person changes and sends it, which the programme's
 * members are told. At most one waits. A sent page never changes.
 *
 * A page has no sentence without a number or a link (422 `week_sentence_unproven`). The agent may only say numbers that
 * were counted this week or last; a person is shown those of theirs that were not, and decides.
 *
 * Its links lead to the programme's own pages, relative to its own address (`…/programme/weeks/<id>`), so that they hold
 * when the organisation's address changes, and nobody learns the key of a project they may not open.
 */
import type { OrgTx } from '@nexgile/db'
import type { ProgrammeWeek, ProgrammeWeekSummary, ProgrammeWeekWriter } from '@nexgile/platform-client'
import { knownNumbers, unknownNumbers, unprovenSentences, weekText, type WeekNumbers } from '@nexgile/spec-model/programme-week'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { dayOf } from '../project-requests/store.ts'
import type { SpecsChangeActor } from '../store.ts'
import { recordOwn, type ProgrammesContext } from './events.ts'
import { numbersOf } from './numbers.ts'
import { listProgrammeReleases } from './releases.ts'
import { requireProgramme } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export const projectLink = (id: string): string => `../../programme#project-${id}`
export const releaseLink = (id: string): string => `../releases/${id}`

/** `21 December 2026`, as the page says a day. */
export const dayInWords = (day: string): string => new Date(`${day}T00:00:00.000Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

interface WeekRow {
  id: string
  day: string
  numbers: WeekNumbers
  markdown: string
  writtenBy: ProgrammeWeekWriter
  version: number
  sentAt: Date | null
  sentByName: string | null
  sentUs: string | null
  previousId: string | null
}

const weekRows = (tx: OrgTx, programmeId: string, where: ReturnType<OrgTx['fragment']>) => tx.named('specs.programmes.weeks')<WeekRow>`
  select w.id, w.day::text as day, w.numbers, w.markdown, w.written_by as "writtenBy", w.version, w.sent_at as "sentAt", u.display_name as "sentByName",
    (extract(epoch from w.sent_at) * 1000000)::bigint::text as "sentUs", w.previous_id as "previousId"
  from programme_weeks w left join users u on u.id = w.sent_by
  where w.org_id = ${tx.orgId} and w.programme_id = ${programmeId} and ${where}`

/** What a page of today would be written from. */
async function countWeek(tx: OrgTx, programmeId: string, nowMs: number): Promise<WeekNumbers> {
  const projects = await tx.named('specs.programmes.week_projects')<{ id: string; name: string; publishes: boolean }>`
    select p.id, p.name, pp.publishes from programme_projects pp join spec_projects p on p.org_id = pp.org_id and p.id = pp.project_id
    where pp.org_id = ${tx.orgId} and pp.programme_id = ${programmeId} and p.archived_at is null order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id`
  const told = projects.filter((p) => p.publishes)
  const numbers = await numbersOf(tx, told.map((p) => p.id), nowMs)
  const releases = (await listProgrammeReleases(tx, programmeId)).filter((r) => r.state === 'planned')
  return {
    projects: told.map((p) => ({ id: p.id, name: p.name, numbers: numbers.get(p.id)! })),
    silent: projects.length - told.length,
    releases: releases.map((r) => ({ id: r.id, name: r.name, date: r.date, ready: r.ready, projects: r.projects })),
  }
}

const lastSent = async (tx: OrgTx, programmeId: string): Promise<WeekRow | null> =>
  (await weekRows(tx, programmeId, tx.fragment`w.sent_at is not null order by w.sent_at desc, w.id desc limit 1`))[0] ?? null
const waiting = async (tx: OrgTx, programmeId: string): Promise<WeekRow | null> => (await weekRows(tx, programmeId, tx.fragment`w.sent_at is null`))[0] ?? null

export interface WeekState {
  day: string
  now: WeekNumbers
  before: { id: string; day: string; numbers: WeekNumbers } | null
  /** The page as the numbers alone say it. */
  text: string
  waiting: { id: string; writtenBy: ProgrammeWeekWriter; day: string } | null
}

/** Today's numbers beside those of the last page that was sent. */
export async function weekState(tx: OrgTx, programmeId: string, nowMs: number): Promise<WeekState> {
  const day = dayOf(nowMs)
  const now = await countWeek(tx, programmeId, nowMs)
  const last = await lastSent(tx, programmeId)
  const text = weekText({ now, before: last && { numbers: last.numbers, day: dayInWords(last.day) }, projectHref: projectLink, releaseHref: releaseLink })
  const draft = await waiting(tx, programmeId)
  return { day, now, before: last && { id: last.id, day: last.day, numbers: last.numbers }, text, waiting: draft && { id: draft.id, writtenBy: draft.writtenBy, day: draft.day } }
}

const namesIn = (...all: Array<WeekNumbers | null>): string[] => all.flatMap((n) => (n ? [...n.projects.map((p) => p.name), ...n.releases.map((r) => r.name)] : []))

/** The numbers of a text that were counted neither this week nor last. */
export const madeUpNumbers = (markdown: string, now: WeekNumbers, before: WeekNumbers | null, names: readonly string[] = []): string[] =>
  unknownNumbers(markdown, knownNumbers(now, before), [...namesIn(now, before), ...names])

export function requireProven(markdown: string): void {
  const sentences = unprovenSentences(markdown)
  if (sentences.length > 0) throw new ApiError('week_sentence_unproven', undefined, { details: { sentences: sentences.map((s) => ([...s].length > 300 ? `${[...s].slice(0, 299).join('')}…` : s)) } })
}

/** Puts the page of today in place of the one that waits, or writes the first. */
async function putWaiting(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor | null, programmeId: string, state: WeekState, page: { markdown: string; writtenBy: ProgrammeWeekWriter }): Promise<string> {
  const at = new Date(c.now())
  const id = state.waiting?.id ?? Bun.randomUUIDv7()
  if (state.waiting)
    await tx.named('specs.programmes.week_again')`
      update programme_weeks set day = ${state.day}::date, numbers = ${state.now}::jsonb, previous_id = ${state.before?.id ?? null}, markdown = ${page.markdown}, written_by = ${page.writtenBy}, version = version + 1, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${id}`
  else
    await tx.named('specs.programmes.week_insert')`
      insert into programme_weeks (id, org_id, programme_id, day, numbers, previous_id, markdown, written_by, created_by, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${programmeId}, ${state.day}::date, ${state.now}::jsonb, ${state.before?.id ?? null}, ${page.markdown}, ${page.writtenBy}, ${actor?.userId ?? null}, ${at}, ${at})`
  await recordOwn(tx, c, actor, programmeId, 'specs.programme_week.written', 'programme_week', id, { week_id: id, written_by: page.writtenBy })
  return id
}

/** A person asks for the page of today, written from the numbers; it takes the place of one that waits. */
export async function writeWeek(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string): Promise<string> {
  await requireProgramme(tx, programmeId, { forUpdate: true })
  const state = await weekState(tx, programmeId, c.now())
  return putWaiting(tx, c, actor, programmeId, state, { markdown: state.text, writtenBy: 'numbers' })
}

export type AgentWeek = { result: 'written'; id: string; day: string } | { result: 'person'; id: string; day: string } | { result: 'numbers'; numbers: string[] } | { result: 'sentences'; sentences: string[] }

/** The agent writes the page that waits. What it may not say is answered, and nothing is written; what a person wrote stays. */
export async function writeAgentWeek(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, markdown: string): Promise<AgentWeek> {
  const programme = await requireProgramme(tx, programmeId, { forUpdate: true })
  const state = await weekState(tx, programmeId, c.now())
  if (state.waiting?.writtenBy === 'person') return { result: 'person', id: state.waiting.id, day: state.waiting.day }
  const sentences = unprovenSentences(markdown)
  if (sentences.length > 0) return { result: 'sentences', sentences }
  const numbers = madeUpNumbers(markdown, state.now, state.before?.numbers ?? null, [programme.name])
  if (numbers.length > 0) return { result: 'numbers', numbers }
  return { result: 'written', id: await putWaiting(tx, c, actor, programmeId, state, { markdown, writtenBy: 'agent' }), day: state.day }
}

/** A project left or publishes no more: the page that waits to be sent is written again without it, whoever wrote it. */
export async function writeWaitingAgain(tx: OrgTx, c: ProgrammesContext, programmeId: string, projectId: string): Promise<void> {
  const draft = await waiting(tx, programmeId)
  if (!draft?.numbers.projects.some((p) => p.id === projectId)) return
  const state = await weekState(tx, programmeId, c.now())
  await putWaiting(tx, c, null, programmeId, state, { markdown: state.text, writtenBy: 'numbers' })
}

// ---- reading, changing and sending ----

const summaryJson = (r: WeekRow): ProgrammeWeekSummary => ({ id: r.id, day: r.day, writtenBy: r.writtenBy, sentAt: r.sentAt ? new Date(r.sentAt).toISOString() : null, sentByName: r.sentByName?.slice(0, 200) ?? null })

export async function listWeeks(tx: OrgTx, programmeId: string, q: { limit: number; cursor?: string }): Promise<{ items: ProgrammeWeekSummary[]; nextCursor: string | null }> {
  const after = decodeCursor(q.cursor)
  const draft = after ? null : await waiting(tx, programmeId)
  const from = after ? tx.fragment`and (w.sent_at, w.id) < ('epoch'::timestamptz + ${after.us}::bigint * interval '1 microsecond', ${after.id}::uuid)` : tx.fragment``
  const rows = await weekRows(tx, programmeId, tx.fragment`w.sent_at is not null ${from} order by w.sent_at desc, w.id desc limit ${q.limit + 1}`)
  const sent = rows.slice(0, q.limit)
  const last = sent.at(-1)
  return { items: [...(draft ? [draft] : []), ...sent].map(summaryJson), nextCursor: rows.length > q.limit && last ? encodeCursor(last.sentUs!, last.id) : null }
}

async function readRow(tx: OrgTx, programmeId: string, weekId: string): Promise<WeekRow> {
  const [row] = await weekRows(tx, programmeId, tx.fragment`w.id = ${weekId}`)
  if (!row) throw new ApiError('not_found')
  return row
}

export async function readWeek(tx: OrgTx, programmeId: string, weekId: string, mayManage: boolean): Promise<ProgrammeWeek> {
  const programme = await requireProgramme(tx, programmeId)
  const row = await readRow(tx, programmeId, weekId)
  const [previous] = row.previousId ? await weekRows(tx, programmeId, tx.fragment`w.id = ${row.previousId}`) : []
  return {
    ...summaryJson(row),
    version: row.version,
    since: previous?.day ?? null,
    markdown: row.markdown,
    // only for those who can still do something about it
    unknownNumbers: mayManage && !row.sentAt && row.writtenBy === 'person' ? madeUpNumbers(row.markdown, row.numbers, previous?.numbers ?? null, [programme.name]) : [],
    mayManage,
  }
}

/** The page that waits, at the version the person saw: 404, 409 `week_sent` or `version_conflict`. */
async function requireWaiting(tx: OrgTx, programmeId: string, weekId: string, version: number | null): Promise<WeekRow> {
  await requireProgramme(tx, programmeId, { forUpdate: true })
  const row = await readRow(tx, programmeId, weekId)
  if (row.sentAt) throw new ApiError('week_sent')
  if (version !== null && row.version !== version) throw new ApiError('version_conflict', 'The page was changed since you opened it.', { details: { current: await readWeek(tx, programmeId, weekId, true) } })
  return row
}

export async function editWeek(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, weekId: string, version: number, markdown: string): Promise<void> {
  const row = await requireWaiting(tx, programmeId, weekId, version)
  requireProven(markdown)
  if (markdown === row.markdown) return
  await tx.named('specs.programmes.week_edit')`
    update programme_weeks set markdown = ${markdown}, written_by = 'person', version = version + 1, updated_at = ${new Date(c.now())} where org_id = ${tx.orgId} and id = ${weekId}`
  await recordOwn(tx, c, actor, programmeId, 'specs.programme_week.written', 'programme_week', weekId, { week_id: weekId, written_by: 'person' })
}

/** Sends the page: from then on it stays as it is, and the programme's members are told. */
export async function sendWeek(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, weekId: string, version: number): Promise<void> {
  const row = await requireWaiting(tx, programmeId, weekId, version)
  requireProven(row.markdown)
  const at = new Date(c.now())
  await tx.named('specs.programmes.week_send')`
    update programme_weeks set sent_at = ${at}, sent_by = ${actor.userId}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${weekId}`
  await recordOwn(tx, c, actor, programmeId, 'specs.programme_week.sent', 'programme_week', weekId, { week_id: weekId })
  if (!c.notifier) return
  const programme = await requireProgramme(tx, programmeId)
  const members = await tx.named('specs.programmes.week_members')<{ userId: string }>`select user_id as "userId" from spec_project_members where org_id = ${tx.orgId} and project_id = ${programmeId}`
  await c.notifier.notify(tx, {
    orgId: tx.orgId,
    type: 'specs.programme.week_sent',
    recipients: members.map((m) => m.userId),
    actorId: actor.userId,
    dedupeKey: `programme-week:${weekId}`,
    payload: { projectId: programmeId, projectKey: programme.key, programme: programme.name, weekId, day: row.day },
  })
}

export async function deleteWeek(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, weekId: string): Promise<void> {
  await requireWaiting(tx, programmeId, weekId, null)
  await tx.named('specs.programmes.week_delete')`delete from programme_weeks where org_id = ${tx.orgId} and id = ${weekId}`
  await recordOwn(tx, c, actor, programmeId, 'specs.programme_week.deleted', 'programme_week', weekId, { week_id: weekId })
}
