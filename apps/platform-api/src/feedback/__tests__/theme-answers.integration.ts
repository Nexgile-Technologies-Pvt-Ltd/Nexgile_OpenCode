/**
 * FDB-2 on PostgreSQL through platform-api's routes (#1924): what should happen with a feedback theme.
 *
 * - What is behind it: people (not messages) and the last eight weeks, counted from the items behind them, the same in the
 *   theme, the list and the connections of LNK-1; what asks for it already; what people said, without who said it.
 * - The four answers: each does what it says and leaves one record with person, time and reason; nothing is left half done
 *   when one of its steps is refused.
 * - Two people at once, the same request twice, a work item that was finished meanwhile, a deleted item, spec or person.
 * - Not now: its day (a month when none is said), the question open again on it before and after the worker's job, one
 *   notification, archived themes and projects wait.
 * - Who may do what (also an Editor who may not start Cowork: somebody who may is asked), another organisation, the
 *   audit rows without a reason, the organisation export.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { GivenThemeAnswer, THEME_ANSWER_LIMITS, ThemeAnswer, ThemeAnswerHistory, ThemeList, ThemeReports, type ThemeAnswerGiven, type ThemeDetail } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import type { ExportPartContext } from '../../privacy/export-job.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { followsTicket } from '../../handover/__tests__/world.ts'
import { runDueAnswers } from '../answer-reminders.ts'
import { inAMonth } from '../answers.ts'
import { oftenOf, reportsOfTheme } from '../evidence.ts'
import { caseRemindersEnv } from '../case-reminders.ts'
import { dayOf } from '../cases.ts'
import { feedbackOrgPart } from '../privacy.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'second' | 'third' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
let count = 0

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const ok = (res: { status: number; body: unknown }, status = 200) => expect({ status: res.status, body: res.status === status ? null : res.body }).toEqual({ status, body: null })
const refusal = (res: { status: number; body: unknown }) => {
  const e = (res.body as { error?: { code: string; details?: unknown } }).error
  return [res.status, e?.code, Array.isArray(e?.details) ? (e.details[0] as { path: string }).path : null]
}

interface Project {
  id: string
  key: string
}
interface Theme {
  id: string
  key: string
}

async function project(): Promise<Project> {
  const key = `TA${String.fromCharCode(65 + (count % 26))}${String.fromCharCode(65 + (Math.floor(count / 26) % 26))}`
  count++
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Theme answers ${key}`, key, description: 'FDB-2', visibility: 'private' })
      for (const who of [P.editor, P.second, P.third]) await putMember(tx, sctx, actor, p.id, who.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

async function newTheme(p: Project, title = 'The basket is empty'): Promise<Theme> {
  const res = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title })
  ok(res, 201)
  return res.body.theme
}
const fresh = async (title?: string) => {
  const p = await project()
  return { p, theme: await newTheme(p, title) }
}

type Submitter = Record<string, unknown>
let number = 1000
/** A message as it is stored, from `submitter`, `daysAgo` days before now. */
async function report(p: Project, themeId: string | null, submitter: Submitter, more: { daysAgo?: number; status?: string; body?: string; title?: string; metadata?: Record<string, unknown>; senderId?: string; source?: string; at?: number } = {}): Promise<{ id: string; key: string }> {
  const id = Bun.randomUUIDv7()
  const n = ++number
  const at = new Date(more.at ?? w.clock.now - (more.daysAgo ?? 0) * DAY)
  await w.t.admin`
    insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, metadata, status, theme_id, sender_id, created_at, updated_at)
    values (${id}, ${A}, ${p.id}, ${n}, ${more.title ?? `Message ${n}`}, ${more.body ?? 'My basket was empty.'}, ${more.source ?? 'web_form'}, ${submitter}::jsonb, ${more.metadata ?? {}}::jsonb,
      ${more.status ?? 'new'}, ${themeId}, ${more.senderId ?? null}, ${at}, ${at})`
  return { id, key: `FB-${n}` }
}
const member = (who: Person): Submitter => ({ kind: 'member', userId: who.userId })
const by = (email: string): Submitter => ({ kind: 'external', email })
const nobody: Submitter = { kind: 'external' }

const quote = async (themeId: string, itemId: string, body: string, text: string) => {
  const start = body.indexOf(text)
  ok(await call(P.editor, 'POST', `${org()}/themes/${themeId}/quotes`, { itemId, text, start, end: start + text.length }), 201)
}

async function newItem(p: Project, title: string, more: Record<string, unknown> = {}): Promise<{ id: string; key: string }> {
  const res = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title, ...more })
  ok(res, 201)
  return res.body.item ?? res.body
}
const itemRow = async (id: string) => ((await w.t.admin`select status, priority, assignee_user_id as assignee, type, title, purpose, acceptance from work_items where id = ${id}`) as Array<{ status: string; priority: string; assignee: string | null; type: string; title: string; purpose: string; acceptance: string[] }>)[0]!
const setItem = (id: string, status: string) => w.t.admin`update work_items set status = ${status}, status_id = null where id = ${id}`
const linkTo = async (from: { kind: 'item' | 'theme'; id: string }, kind: 'work_item' | 'spec', id: string) => ok(await call(P.editor, 'POST', `${org()}/feedback-links`, { fromKind: from.kind, fromId: from.id, toKind: kind, toId: id }), 201)

/** What the agent said of the theme, as it is stored. */
async function verdict(p: Project, themeId: string, v: { verdict: string; answer: string; against?: boolean; restsOn?: unknown[]; at?: number }): Promise<void> {
  const at = new Date(v.at ?? w.clock.now)
  await w.t.admin`
    insert into feedback_theme_verdicts (id, org_id, project_id, theme_id, verdict, against, sentence, question, answer, back_days, rests_on, facts, links, rests, source, made_at, checked_at)
    values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${themeId}, ${v.verdict}, ${v.against ?? false}, 'What the agent said.', ${v.verdict === 'not_clear' ? 'Which phone?' : null}, ${v.answer}, ${v.verdict === 'back_again' ? 3 : null},
      ${{ refs: v.restsOn ?? [] }}::jsonb -> 'refs', ${'a'.repeat(64)}, ${'b'.repeat(64)}, ${'c'.repeat(64)}, 'agent', ${at}, ${at})`
}

async function themeOf(themeId: string, who = P.viewer, app: WorldApp | OrgsWorld = w): Promise<ThemeDetail> {
  const res = await app.call(who, 'GET', `${org()}/themes/${themeId}`)
  ok(res)
  return ThemeAnswer.parse(res.body).theme
}
async function listed(p: Project, themeId: string) {
  const res = await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/themes`)
  ok(res)
  return ThemeList.parse(res.body).items.find((t) => t.id === themeId)!
}
const give = (who: Person | null, themeId: string, body: Record<string, unknown>, orgId = A, headers?: Record<string, string>): Promise<Answer> => call(who, 'POST', `${org(orgId)}/themes/${themeId}/answers`, { seen: null, ...body }, headers)
async function given(who: Person, themeId: string, body: Record<string, unknown>): Promise<GivenThemeAnswer> {
  const res = await give(who, themeId, body)
  ok(res, 201)
  return GivenThemeAnswer.parse(res.body)
}
async function history(themeId: string, who = P.viewer): Promise<ThemeAnswerGiven[]> {
  const res = await call(who, 'GET', `${org()}/themes/${themeId}/answers`)
  ok(res)
  return ThemeAnswerHistory.parse(res.body).items
}
async function reports(themeId: string, query = '', who = P.viewer): Promise<ThemeReports> {
  const res = await call(who, 'GET', `${org()}/themes/${themeId}/reports${query}`)
  ok(res)
  return ThemeReports.parse(res.body)
}
const told = async (p: Project, type: string) => (await w.t.admin`select user_id::text as "userId", payload from notifications where org_id = ${A} and type = ${type} and payload->>'projectId' = ${p.id} order by created_at, user_id`) as Array<{ userId: string; payload: Record<string, unknown> }>
const comments = async (itemId: string) => (await w.t.admin`select body, author_user_id as "by" from work_item_comments where item_id = ${itemId} order by created_at`) as Array<{ body: string; by: string }>
const answersIn = async (themeId: string): Promise<number> => ((await w.t.admin`select count(*)::int as n from feedback_theme_answers where theme_id = ${themeId}`) as Array<{ n: number }>)[0]!.n

async function names(): Promise<void> {
  await w.t.admin`update users set display_name = 'Ana Editor' where id = ${P.editor.userId}`
  await w.t.admin`update users set display_name = 'Bo Second' where id = ${P.second.userId}`
  await w.t.admin`update users set display_name = 'Cy Third' where id = ${P.third.userId}`
}
/** The clock moves to `at`, and the people whose sessions ended on the way sign in again. */
async function moveTo(at: number): Promise<void> {
  w.clock.now = at
  for (const who of ['editor', 'second', 'viewer', 'third', 'outsider'] as const) P[who] = await w.signIn(P[who].email)
  await names()
}
const remind = () => runDueAnswers(caseRemindersEnv(w.deps))

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tan')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.second = await w.signIn(uniqueEmail('tan-second'))
  await addMember(w, A, P.second, 'editor')
  P.third = await w.signIn(uniqueEmail('tan-third'))
  await addMember(w, A, P.third, 'editor')
  P.stranger = await w.signIn(uniqueEmail('tan-stranger'))
  await addMember(w, A, P.stranger, 'viewer')
  await names()
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

describe('how many people are behind a theme', () => {
  test('people, not messages: a member, a person of the application, an address and a name count once; a report that says nothing counts for itself, and so does each one of a program', async () => {
    const { p, theme } = await fresh()
    const sender = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/feedback-senders`, { name: 'Shop', addresses: ['https://shop.test'] })).body.sender.id as string
    const from = [
      member(P.editor), member(P.editor), // 1
      { kind: 'mcp_client', clientName: 'Cowork', userId: P.editor.userId }, // the same person
      by('ann@people.test'), by('ANN@people.test'), // 2
      { kind: 'external', name: 'Bert' }, { kind: 'external', name: 'bert' }, // 3
      nobody, nobody, // 4, 5
      { kind: 'api_token', tokenId: Bun.randomUUIDv7(), userId: P.owner.userId }, { kind: 'api_token', tokenId: Bun.randomUUIDv7(), userId: P.owner.userId }, // 6, 7
    ]
    for (const s of from) await report(p, theme.id, s)
    // the application's own id of a person says more than the address they typed once
    await report(p, theme.id, { kind: 'external', personId: 'p-1', email: 'c@people.test' }, { senderId: sender }) // 8
    await report(p, theme.id, { kind: 'external', personId: 'p-1' }, { senderId: sender })
    const { often } = (await themeOf(theme.id)).next
    expect([often.people, often.reports]).toEqual([8, 13])
    expect(often.weeks.at(-1)).toMatchObject({ people: 8, reports: 13 })
    expect(await listed(p, theme.id)).toMatchObject({ people: 8, peopleThisWeek: 8 })
    // the connections of the same theme say the same number (LNK-1)
    const linked = await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/connections?of=theme:${theme.key}`)
    ok(linked)
    expect(linked.body.nodes[0]).toMatchObject({ kind: 'theme' })
    expect(JSON.stringify(linked.body.nodes[0])).toContain('8')
  })

  test('declined ones are out, duplicates and those quoted from another theme are in, each once', async () => {
    const { p, theme } = await fresh()
    const other = await newTheme(p, 'Something else')
    const body = 'It is slow, and my basket was empty.'
    const quoted = await report(p, other.id, by('q@people.test'), { body })
    await quote(theme.id, quoted.id, body, 'my basket was empty')
    await quote(theme.id, quoted.id, body, 'basket')
    await report(p, theme.id, by('declined@people.test'), { status: 'declined' })
    await report(p, theme.id, by('twice@people.test'), { status: 'duplicate' })
    await report(p, null, by('nowhere@people.test'))
    expect((await themeOf(theme.id)).next.often).toMatchObject({ people: 2, reports: 2 })
    expect(await listed(p, theme.id)).toMatchObject({ people: 2, peopleThisWeek: 2 })
    // a declined message that is quoted is no report either
    await w.t.admin`update feedback_items set status = 'declined' where id = ${quoted.id}`
    expect((await themeOf(theme.id)).next.often.people).toBe(1)
  })

  test('eight weeks that end now, each seven days long, without a gap; the first moment of a week belongs to it; what is older counts in the sum only', async () => {
    const { p, theme } = await fresh()
    const now = w.clock.now
    const WEEK = 7 * DAY
    // this week: now, and exactly seven days ago (as the inbox's `days=7`); last week: a moment earlier
    for (const [i, at] of [now, now - WEEK, now - WEEK - 1, now - 8 * WEEK, now - 8 * WEEK - 1, now - 400 * DAY].entries()) await report(p, theme.id, by(`w${i}@people.test`), { at })
    await report(p, theme.id, by('w1@people.test'), { at: now - 2 * WEEK - 1 }) // somebody of this week wrote before
    const { often } = (await themeOf(theme.id)).next
    expect(often.weeks.map((x) => x.people)).toEqual([1, 0, 0, 0, 0, 1, 1, 2])
    expect(often.weeks.map((x) => x.reports)).toEqual([1, 0, 0, 0, 0, 1, 1, 2])
    expect([often.people, often.reports]).toEqual([6, 7])
    expect(often.weeks.length).toBe(THEME_ANSWER_LIMITS.weeks)
    expect(often.weeks.at(-1)!.to).toBe(new Date(now).toISOString())
    for (const [i, week] of often.weeks.entries()) {
      expect(Date.parse(week.to) - Date.parse(week.from)).toBe(WEEK)
      if (i > 0) expect(week.from).toBe(often.weeks[i - 1]!.to)
    }
    expect((await listed(p, theme.id)).peopleThisWeek).toBe(2)
    const week = await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/feedback?days=7`)
    expect(week.body.items.length).toBe(2)
  })

  test('a theme without a message: nobody, eight empty weeks, nothing asks for it, the question is open', async () => {
    const { p, theme } = await fresh()
    const detail = await themeOf(theme.id)
    expect(detail.next).toMatchObject({ current: null, workItem: null, often: { people: 0, reports: 0 } })
    expect(detail.next.often.weeks.map((x) => x.people)).toEqual(Array(8).fill(0))
    expect(await listed(p, theme.id)).toMatchObject({ people: 0, peopleThisWeek: 0, cover: null, answered: null })
    expect(await reports(theme.id)).toEqual({ items: [], total: 0, nextCursor: null })
    expect(await history(theme.id)).toEqual([])
  })

  test('1,400 messages of one theme: the sums are right, and theme and list answer in less than a second', async () => {
    const { p, theme } = await fresh()
    await w.t.admin`
      insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, status, theme_id, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${p.id}, 100000 + n, 'Message ' || n, 'My basket was empty.', 'web_form', jsonb_build_object('kind', 'external', 'email', (n % 700) || '@people.test'), 'new', ${theme.id},
        ${new Date(w.clock.now)}::timestamptz - (n % 70) * interval '1 day', ${new Date(w.clock.now)} from generate_series(0, 1399) n`
    const started = performance.now()
    const { often } = (await themeOf(theme.id)).next
    const half = performance.now()
    const row = await listed(p, theme.id)
    const page = await reports(theme.id, '?limit=50')
    expect([often.people, often.reports, row.people]).toEqual([700, 1400, 700])
    expect(often.weeks.reduce((sum, x) => sum + x.reports, 0)).toBe(1400 - 20 * (70 - 57))
    expect([page.items.length, page.total]).toEqual([50, 1400])
    expect(half - started).toBeLessThan(1000)
    expect(performance.now() - half).toBeLessThan(1500)
  })

  test('a theme with two messages reads these two, and not the thousands of the organisation', async () => {
    const { p, theme } = await fresh()
    const other = await fresh()
    await w.t.admin`
      insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, status, theme_id, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${p.id}, 200000 + n, 'Message ' || n, 'My basket was empty.', 'web_form', jsonb_build_object('kind', 'external', 'email', n || '@people.test'), 'new',
        case when n = 1 then ${theme.id}::uuid end, ${new Date(w.clock.now)}, ${new Date(w.clock.now)} from generate_series(1, 2000) n`
    const [{ id }] = (await w.t.admin`select id from feedback_items where project_id = ${p.id} and number = 200002`) as [{ id: string }]
    await quote(theme.id, id, 'My basket was empty.', 'basket')
    const read = await w.t.db.withOrg(A, async (tx) => {
      // while the table is small, reading it whole would be right
      await tx.named('test.no_whole_table')`select set_config('enable_seqscan', 'off', true)`
      const count = async () => (await tx.named('test.read')<{ n: number }>`select (pg_stat_get_xact_tuples_returned('feedback_items'::regclass) + pg_stat_get_xact_tuples_fetched('feedback_items'::regclass))::int as n`)[0]!.n
      const before = await count()
      expect([(await oftenOf(tx, theme.id, w.clock.now)).reports, (await reportsOfTheme(tx, theme, { limit: 20 })).total, (await oftenOf(tx, other.theme.id, w.clock.now)).reports]).toEqual([2, 2, 0])
      return (await count()) - before
    })
    expect(read).toBeLessThan(60)
  })
})

describe('what asks for it already', () => {
  test('the item the agent named, then what is linked to the theme, then to one of its messages; an open one before a finished one, a finished one before a requirement', async () => {
    const { p, theme } = await fresh()
    const message = await report(p, theme.id, nobody)
    const [named, linked, byMessage] = [await newItem(p, 'Named'), await newItem(p, 'Linked'), await newItem(p, 'By the message')]
    await linkTo({ kind: 'item', id: message.id }, 'work_item', byMessage.id)
    expect((await themeOf(theme.id)).next.workItem).toMatchObject({ id: byMessage.id, key: byMessage.key, assignee: null })
    await linkTo({ kind: 'theme', id: theme.id }, 'work_item', linked.id)
    expect((await listed(p, theme.id)).cover).toEqual({ kind: 'work_item', key: linked.key, status: 'backlog' })
    await verdict(p, theme.id, { verdict: 'known_gap', answer: 'raise', restsOn: [{ kind: 'work_item', id: named.id }] })
    expect((await themeOf(theme.id)).next.workItem!.id).toBe(named.id)
    // finished: the next open one is what can be raised
    await setItem(named.id, 'done')
    expect((await themeOf(theme.id)).next.workItem!.id).toBe(linked.id)
    await setItem(linked.id, 'canceled')
    await setItem(byMessage.id, 'canceled')
    const detail = await themeOf(theme.id)
    expect([detail.next.workItem, detail.cover]).toEqual([null, { kind: 'work_item', key: named.key, status: 'done' }])
    await setItem(named.id, 'canceled')
    expect((await listed(p, theme.id)).cover).toBeNull()
  })

  test('a requirement: a spec linked, or a document the agent named; not one that says the opposite, and not one in the trash', async () => {
    const { p, theme } = await fresh()
    const spec = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name: 'Saved basket', type: 'feature' })
    ok(spec, 201)
    const specId = spec.body.id as string
    const [doc] = (await w.t.admin`select id from spec_documents where spec_id = ${specId} and kind = 'requirements'`) as Array<{ id: string }>
    await verdict(p, theme.id, { verdict: 'known_gap', answer: 'not_now', against: true, restsOn: [{ kind: 'requirement', documentId: doc!.id, anchor: null }] })
    expect((await listed(p, theme.id)).cover).toBeNull()
    await verdict(p, theme.id, { verdict: 'known_gap', answer: 'raise', restsOn: [{ kind: 'requirement', documentId: doc!.id, anchor: null }], at: w.clock.now + 1 })
    expect((await listed(p, theme.id)).cover).toEqual({ kind: 'requirement' })
    await w.t.admin`update specs set deleted_at = now() where id = ${specId}`
    expect((await listed(p, theme.id)).cover).toBeNull()
    const other = await newTheme(p, 'Another')
    await w.t.admin`update specs set deleted_at = null where id = ${specId}`
    await linkTo({ kind: 'theme', id: other.id }, 'spec', specId)
    expect((await themeOf(other.id)).cover).toEqual({ kind: 'requirement' })
  })
})

describe('raise', () => {
  test('the item is urgent, says why, and belongs to the theme; who has it is told; the record names person, time and reason', async () => {
    const { p, theme } = await fresh('A *basket* [link](x)')
    for (const n of [1, 2]) await report(p, theme.id, by(`r${n}@people.test`))
    const item = await newItem(p, 'Saved basket', { assigneeId: P.second.userId })
    await verdict(p, theme.id, { verdict: 'known_gap', answer: 'raise', restsOn: [{ kind: 'work_item', id: item.id }] })
    const before = await themeOf(theme.id)
    expect(before.next.workItem).toMatchObject({ id: item.id, priority: 'none', assignee: { userId: P.second.userId, name: 'Bo Second' } })

    const out = await given(P.editor, theme.id, { answer: 'raise', workItemId: item.id, reason: '  Six people lost it this week.  ' })
    expect(out).toEqual({
      made: false,
      given: {
        id: expect.any(String), answer: 'raise', reason: 'Six people lost it this week.', lookAgainOn: null, workItem: { id: item.id, key: item.key, title: 'Saved basket', status: 'backlog', priority: 'urgent' }, spec: null,
        asked: false, suggested: 'raise', decidedBy: { userId: P.editor.userId, name: 'Ana Editor' }, decidedAt: new Date(w.clock.now).toISOString(), endedAt: null, returned: false,
      },
    })
    expect((await itemRow(item.id)).priority).toBe('urgent')
    const [comment, ...rest] = await comments(item.id)
    expect(rest).toEqual([])
    expect(comment).toMatchObject({ by: P.editor.userId })
    expect(comment!.body).toContain(`[${theme.key}](`)
    expect(comment!.body).toContain('A \\*basket\\* \\[link\\](x)')
    expect(comment!.body).toContain('2 people wrote about it, 2 of them this week.')
    expect(comment!.body).toEndWith('\n\nSix people lost it this week.')
    expect(await told(p, 'specs.work_item.raised')).toEqual([{ userId: P.second.userId, payload: { projectId: p.id, projectKey: p.key, itemKey: item.key, themeKey: theme.key, actorName: 'Ana Editor', reason: 'Six people lost it this week.' } }])
    const after = await themeOf(theme.id)
    expect(after.next.current).toEqual(out.given)
    expect(after.answered).toEqual({ answer: 'raise', lookAgainOn: null, decidedAt: out.given.decidedAt })
    expect(after.links.map((l) => [l.toKind, l.key])).toEqual([['work_item', item.key]])
    expect((await listed(p, theme.id)).answered).toEqual(after.answered)
    expect(after.status).toBe('open')
  })

  test('one that is urgent already is decided too; a person who has it themselves is not told; no reason is needed', async () => {
    const { p, theme } = await fresh()
    const item = await newItem(p, 'Mine', { priority: 'urgent', assigneeId: P.editor.userId })
    const out = await given(P.editor, theme.id, { answer: 'raise', workItemId: item.id, reason: ' \u200b ' })
    expect(out.given.reason).toBeNull()
    expect(await told(p, 'specs.work_item.raised')).toEqual([])
    expect((await comments(item.id)).length).toBe(1)
    expect((await comments(item.id))[0]!.body).not.toContain('wrote about it')
  })

  test('one that was finished meanwhile, one of another project, one that is gone and a reason with a key in it: refused, and nothing is left behind', async () => {
    const { p, theme } = await fresh()
    const { p: other } = await fresh()
    const done = await newItem(p, 'Finished')
    await setItem(done.id, 'done')
    const canceled = await newItem(p, 'Canceled')
    await setItem(canceled.id, 'canceled')
    const elsewhere = await newItem(other, 'Elsewhere')
    const open = await newItem(p, 'Open')
    expect(refusal(await give(P.editor, theme.id, { answer: 'raise', workItemId: done.id }))).toEqual([409, 'item_closed', null])
    expect(refusal(await give(P.editor, theme.id, { answer: 'raise', workItemId: canceled.id }))).toEqual([409, 'item_closed', null])
    expect(refusal(await give(P.editor, theme.id, { answer: 'raise', workItemId: elsewhere.id }))).toEqual([404, 'not_found', null])
    expect(refusal(await give(P.editor, theme.id, { answer: 'raise', workItemId: Bun.randomUUIDv7() }))).toEqual([404, 'not_found', null])
    const secret = `the key is AKIA${'ABCDEFGHIJKLMNOP'}`
    expect(refusal(await give(P.editor, theme.id, { answer: 'raise', workItemId: open.id, reason: secret }))[1]).toBe('secret_in_comment')
    // its ticket in Jira says how urgent it is
    const bound = await newItem(p, 'With a ticket')
    await followsTicket(w.t.admin, { orgId: A, projectId: p.id, itemId: bound.id, owners: { priority: 'jira' } })
    expect(refusal(await give(P.editor, theme.id, { answer: 'raise', workItemId: bound.id }))).toEqual([409, 'set_in_tracker', null])
    expect([(await itemRow(open.id)).priority, (await itemRow(bound.id)).priority]).toEqual(['none', 'none'])
    expect([await answersIn(theme.id), (await themeOf(theme.id)).links, [...(await comments(open.id)), ...(await comments(bound.id))], await told(p, 'specs.work_item.raised')]).toEqual([0, [], [], []])
  })
})

describe('fix', () => {
  test('makes one work item and links it: a bug when the agent or the theme says so; the item that covers the theme is taken when there is one', async () => {
    for (const [name, kind, says] of [['bug', 'bug', 'bug'], ['back', 'bug', 'back_again'], ['wish', 'feature', 'new_wish']] as const) {
      const { p, theme } = await fresh(`Fix ${name}`)
      await report(p, theme.id, nobody)
      await verdict(p, theme.id, { verdict: says, answer: 'fix' })
      const out = await given(P.editor, theme.id, { answer: 'fix', reason: 'It costs us orders.' })
      expect([out.made, out.given.answer, out.given.asked, out.given.suggested]).toEqual([true, 'fix', false, 'fix'])
      const row = await itemRow(out.given.workItem!.id)
      expect([row.type, row.title]).toEqual([kind, `Fix ${name}`])
      expect(row.purpose).toContain(theme.key)
      expect(row.purpose).toEndWith('It costs us orders.')
      // when a fault is repaired is known at once; what a wish needs is not (QAL-1)
      expect(row.acceptance).toEqual(kind === 'bug' ? [`This does not happen any more: Fix ${name}`] : [])
      expect((await themeOf(theme.id)).links.map((l) => l.toId)).toEqual([out.given.workItem!.id])
      // decided again: the same item, never a second one for the same thing
      const again = await given(P.second, theme.id, { answer: 'fix', seen: out.given.id })
      expect([again.made, again.given.workItem!.id]).toEqual([false, out.given.workItem!.id])
    }
    // the theme's own type says more than the agent
    const { p, theme } = await fresh('Typed')
    await verdict(p, theme.id, { verdict: 'bug', answer: 'fix' })
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { type: 'enhancement' }))
    expect((await itemRow((await given(P.editor, theme.id, { answer: 'fix' })).given.workItem!.id)).type).toBe('feature')
    // nobody said what it is, and somebody has it fixed: a fault, so that a run tries that it does not happen any more (QAL-1)
    const unsaid = await fresh('The number is wrong')
    expect((await itemRow((await given(P.editor, unsaid.theme.id, { answer: 'fix' })).given.workItem!.id)).type).toBe('bug')
  })

  test('a finished item does not cover it: what came back gets a new one', async () => {
    const { p, theme } = await fresh()
    const old = await newItem(p, 'The first fix')
    await linkTo({ kind: 'theme', id: theme.id }, 'work_item', old.id)
    await setItem(old.id, 'done')
    const out = await given(P.editor, theme.id, { answer: 'fix' })
    expect([out.made, out.given.workItem!.id === old.id]).toEqual([true, false])
  })

  /** The app with runs in the cloud on for these people only (`allowUsers` of the flag's rules). */
  const runsFor = (...who: Person[]): WorldApp => {
    const isEnabled = (key: string, at?: { userId?: string | null }): boolean => (key === 'specs.run_in_cloud' ? who.some((x) => x.userId === at?.userId) : w.deps.flags.isEnabled(key as never, at as never))
    return w.app({ deps: { flags: Object.assign(Object.create(w.deps.flags), { isEnabled }) } })
  }

  test('a person who may not start Cowork asks somebody who may: who has the theme or the item, else the Owners and Admins, else another Editor; the page knows it before', async () => {
    const app = runsFor(P.owner, P.second)
    const { p, theme } = await fresh()
    expect((await themeOf(theme.id, P.editor)).next.fix).toBe('may')
    expect((await themeOf(theme.id, P.editor, app)).next.fix).toBe('ask')
    expect((await themeOf(theme.id, P.second, app)).next.fix).toBe('may')
    // a viewer never starts it, whatever is on
    expect((await themeOf(theme.id, P.viewer)).next.fix).toBe('ask')
    const fix = async (themeId: string) => {
      const res = await app.call(P.editor, 'POST', `${org()}/themes/${themeId}/answers`, { answer: 'fix', seen: null })
      ok(res, 201)
      return GivenThemeAnswer.parse(res.body)
    }
    const askedFor = async (t: Theme) => (await told(p, 'specs.theme_answer.asked')).filter((n) => n.payload.themeKey === t.key)
    const out = await fix(theme.id)
    expect([out.made, out.given.asked]).toEqual([true, true])
    const first = await askedFor(theme)
    expect(first).toEqual([{ userId: P.owner.userId, payload: { projectId: p.id, projectKey: p.key, themeKey: theme.key, itemKey: out.given.workItem!.key, actorName: 'Ana Editor' } }])
    expect((await history(theme.id))[0]!.asked).toBe(true)

    // somebody has the theme, or the item that covers it, and may start it: only they are asked
    const second = await newTheme(p, 'With somebody')
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${second.id}`, { assigneeId: P.second.userId }))
    await fix(second.id)
    expect((await askedFor(second)).map((n) => n.userId)).toEqual([P.second.userId])
    const third = await newTheme(p, 'With an item')
    await linkTo({ kind: 'theme', id: third.id }, 'work_item', (await newItem(p, 'Theirs', { assigneeId: P.second.userId })).id)
    await fix(third.id)
    expect((await askedFor(third)).map((n) => n.userId)).toEqual([P.second.userId])

    // the person who has it may not either: the Owners; and without one of them another Editor
    const fourth = await newTheme(p, 'With a person who may not')
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${fourth.id}`, { assigneeId: P.editor.userId }))
    await fix(fourth.id)
    expect((await askedFor(fourth)).map((n) => n.userId)).toEqual([P.owner.userId])
    const fifth = await newTheme(p, 'Without an owner')
    ok(await runsFor(P.second).call(P.editor, 'POST', `${org()}/themes/${fifth.id}/answers`, { answer: 'fix', seen: null }), 201)
    expect((await askedFor(fifth)).map((n) => n.userId)).toEqual([P.second.userId])
  })

  test('while nobody can start Cowork, the item is made ready for a person and nobody is asked; one that is on its way, or whose ticket says where it stands, stays there', async () => {
    const app = runsFor()
    const fix = async (themeId: string) => {
      const res = await app.call(P.editor, 'POST', `${org()}/themes/${themeId}/answers`, { answer: 'fix', seen: null })
      ok(res, 201)
      return res.body as GivenThemeAnswer
    }
    const { p, theme } = await fresh()
    expect((await themeOf(theme.id, P.editor, app)).next.fix).toBe('off')
    const out = await fix(theme.id)
    expect([out.made, out.given.asked, out.given.workItem!.status, (await told(p, 'specs.theme_answer.asked')).length]).toEqual([true, false, 'ready', 0])
    expect((await itemRow(out.given.workItem!.id)).status).toBe('ready')
    for (const [status, then, owners] of [['backlog', 'ready', null], ['in_progress', 'in_progress', null], ['in_review', 'in_review', null], ['backlog', 'ready', { status: 'none', priority: 'jira' }], ['backlog', 'backlog', { status: 'jira' }]] as const) {
      const other = await newTheme(p, `Covered, ${status}`)
      const item = await newItem(p, 'What it asks for')
      await linkTo({ kind: 'theme', id: other.id }, 'work_item', item.id)
      if (status !== 'backlog') await setItem(item.id, status)
      if (owners) await followsTicket(w.t.admin, { orgId: A, projectId: p.id, itemId: item.id, owners })
      expect([(await fix(other.id)).made, (await itemRow(item.id)).status]).toEqual([false, then])
    }
    // where somebody lets Cowork build it, the run says where it stands
    const { theme: run } = await fresh()
    expect((await given(P.editor, run.id, { answer: 'fix' })).given.workItem!.status).toBe('backlog')
  })
})

describe('write', () => {
  test('makes a spec from the theme, once for each decision, and names it; a bug gets a bug report', async () => {
    const { p, theme } = await fresh('Pay with an invoice')
    const out = await given(P.editor, theme.id, { answer: 'write' })
    expect(out.given).toMatchObject({ answer: 'write', spec: { title: 'Pay with an invoice', slug: 'pay-with-an-invoice' }, workItem: null, reason: null })
    expect(await listed(p, theme.id)).toMatchObject({ cover: { kind: 'requirement' }, answered: { answer: 'write' } })
    const twin = await newTheme(p, 'Pay with an invoice')
    await verdict(p, twin.id, { verdict: 'bug', answer: 'fix' })
    const second = await given(P.editor, twin.id, { answer: 'write' })
    expect(second.given.spec!.title).toBe(`Pay with an invoice (${twin.key})`)
    const [spec] = (await w.t.admin`select type from specs where id = ${second.given.spec!.id}`) as Array<{ type: string }>
    expect(spec!.type).toBe('bugfix')
  })
})

describe('not now', () => {
  test('needs a reason that somebody can read, and a day after today within a year', async () => {
    const { theme } = await fresh()
    const today = dayOf(w.clock.now)
    const far = dayOf(w.clock.now + 367 * DAY)
    for (const [body, path] of [
      [{}, 'reason'],
      [{ reason: null }, 'reason'],
      [{ reason: '' }, 'reason'],
      [{ reason: ' \n ' }, 'reason'],
      [{ reason: '\u200b\u2060\u00ad' }, 'reason'],
      [{ reason: 'a\u0007b' }, 'reason'],
      [{ reason: 'x'.repeat(THEME_ANSWER_LIMITS.reasonChars + 1) }, 'reason'],
      [{ reason: 'ok', lookAgainOn: today }, 'lookAgainOn'],
      [{ reason: 'ok', lookAgainOn: '2020-01-01' }, 'lookAgainOn'],
      [{ reason: 'ok', lookAgainOn: far }, 'lookAgainOn'],
      [{ reason: 'ok', lookAgainOn: '2027-02-30' }, 'lookAgainOn'],
      [{ reason: 'ok', lookAgainOn: 'tomorrow' }, 'lookAgainOn'],
    ] as const) {
      const [code, name, at] = refusal(await give(P.editor, theme.id, { answer: 'not_now', ...body }))
      expect({ body, code, name, at }).toMatchObject({ body, name: 'validation_failed', at: expect.stringContaining(path) })
      expect([400, 422]).toContain(code as number)
    }
    for (const body of [{ answer: 'later' }, {}, { answer: 'raise' }, { answer: 'raise', workItemId: 'x' }, { answer: 'fix', workItemId: Bun.randomUUIDv7() }, { answer: 'fix', seen: 'x' }, { answer: 'write', lookAgainOn: far }]) {
      expect([400, 422]).toContain((await give(P.editor, theme.id, body)).status)
    }
    expect(await answersIn(theme.id)).toBe(0)
    const day = dayOf(w.clock.now + 366 * DAY)
    expect((await given(P.editor, theme.id, { answer: 'not_now', reason: 'ü'.repeat(THEME_ANSWER_LIMITS.reasonChars), lookAgainOn: day })).given.lookAgainOn).toBe(day)
  })

  test('without a day it is a month from now; the longest month ends on the last day of a short one', async () => {
    const { theme } = await fresh()
    expect((await given(P.editor, theme.id, { answer: 'not_now', reason: 'After the release.' })).given.lookAgainOn).toBe(inAMonth(w.clock.now))
    for (const [from, to] of [['2026-12-28', '2027-01-28'], ['2027-01-31', '2027-02-28'], ['2028-01-31', '2028-02-29'], ['2027-03-31', '2027-04-30'], ['2026-12-31', '2027-01-31'], ['2027-02-28', '2027-03-28']]) {
      expect(inAMonth(Date.parse(`${from}T23:59:59Z`))).toBe(to!)
    }
  })

  test('on its day the question is open again: at once on the page, once by the job, with one notice to who decided and who has the theme', async () => {
    const start = w.clock.now
    const { p, theme } = await fresh()
    await verdict(p, theme.id, { verdict: 'new_wish', answer: 'write' })
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { assigneeId: P.second.userId }))
    const sleeping = await newTheme(p, 'Archived')
    const day = dayOf(start + 10 * DAY)
    for (const id of [theme.id, sleeping.id]) await given(P.editor, id, { answer: 'not_now', reason: 'Not this week', lookAgainOn: day })
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${sleeping.id}`, { status: 'archived' }))
    try {
      await moveTo(Date.parse(`${day}T00:00:00Z`) - 1)
      expect((await remind()).returned).toBe(0)
      expect((await themeOf(theme.id)).answered).toMatchObject({ answer: 'not_now', lookAgainOn: day })
      await moveTo(Date.parse(`${day}T00:00:00Z`))
      // before the job ran
      expect([(await themeOf(theme.id)).next.current, (await listed(p, theme.id)).answered]).toEqual([null, null])
      expect(await remind()).toEqual({ returned: 1, failed: 0 })
      expect(await remind()).toEqual({ returned: 0, failed: 0 })
      const [row] = await history(theme.id)
      expect(row).toMatchObject({ answer: 'not_now', returned: true, endedAt: new Date(w.clock.now).toISOString() })
      const notices = await told(p, 'specs.theme_answer.returned')
      expect(notices.map((n) => n.userId).sort()).toEqual([P.editor.userId, P.second.userId].sort())
      expect(notices[0]!.payload).toEqual({ projectId: p.id, projectKey: p.key, themeKey: theme.key })
      // the agent looks at it again
      const [look] = (await w.t.admin`select count(*)::int as n from jobs where kind = 'feedback.theme_verdict' and payload->>'themeId' = ${theme.id}`) as Array<{ n: number }>
      expect(look!.n).toBeGreaterThan(0)
      // the archived one waits, and comes back with the first run after it is open
      ok(await call(P.editor, 'PATCH', `${org()}/themes/${sleeping.id}`, { status: 'open' }))
      expect((await remind()).returned).toBe(1)
    } finally {
      await moveTo(start)
    }
  })

  test('decided again on that day before the job ran: the old one came back by itself, and a page that still shows it is not refused', async () => {
    const start = w.clock.now
    const { theme } = await fresh()
    const first = (await given(P.editor, theme.id, { answer: 'not_now', reason: 'Wait', lookAgainOn: dayOf(start + 2 * DAY) })).given
    try {
      await moveTo(start + 3 * DAY)
      const next = await given(P.second, theme.id, { answer: 'write', seen: first.id })
      expect((await history(theme.id)).map((a) => [a.id, a.returned, a.endedAt === null])).toEqual([[next.given.id, false, true], [first.id, true, false]])
      expect((await remind()).returned).toBe(0)
    } finally {
      await moveTo(start)
    }
  })
})

describe('one record for each decision', () => {
  test('another answer ends the last one; the history keeps both with their reasons', async () => {
    const { p, theme } = await fresh()
    const first = (await given(P.editor, theme.id, { answer: 'not_now', reason: 'First the release' })).given
    w.clock.now += 60_000
    const second = (await given(P.second, theme.id, { answer: 'fix', seen: first.id })).given
    const all = await history(theme.id)
    expect(all.map((a) => [a.answer, a.reason, a.decidedBy?.name, a.endedAt, a.returned])).toEqual([
      ['fix', null, 'Bo Second', null, false],
      ['not_now', 'First the release', 'Ana Editor', second.decidedAt, false],
    ])
    expect((await listed(p, theme.id)).answered?.answer).toBe('fix')
  })

  test('two people at once: one decides, the other is refused with what was decided, and only one work item is made', async () => {
    for (let round = 0; round < 3; round++) {
      const { p, theme } = await fresh()
      const all = await Promise.all([give(P.editor, theme.id, { answer: 'fix' }), give(P.second, theme.id, { answer: 'fix' }), give(P.third, theme.id, { answer: 'not_now', reason: 'Later' })])
      expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409])
      const winner = all.find((r) => r.status === 201)!.body.given as ThemeAnswerGiven
      for (const r of all.filter((x) => x.status === 409)) {
        expect(r.body.error.code).toBe('version_conflict')
        expect(r.body.error.details.current).toMatchObject({ id: winner.id, answer: winner.answer, decidedBy: winner.decidedBy })
      }
      expect(await answersIn(theme.id)).toBe(1)
      const [made] = (await w.t.admin`select count(*)::int as n from work_items where project_id = ${p.id}`) as Array<{ n: number }>
      expect(made!.n).toBe(winner.answer === 'fix' ? 1 : 0)
      // a page that shows an older answer, or none, is told as well
      expect((await give(P.editor, theme.id, { answer: 'write' })).status).toBe(409)
      expect((await give(P.editor, theme.id, { answer: 'write', seen: Bun.randomUUIDv7() })).status).toBe(409)
      ok(await give(P.editor, theme.id, { answer: 'write', seen: winner.id }), 201)
    }
  })

  test('the same request twice (Idempotency-Key) decides once', async () => {
    const { p, theme } = await fresh()
    const headers = { 'idempotency-key': `answer-${theme.id}` }
    const first = await give(P.editor, theme.id, { answer: 'fix' }, A, headers)
    const again = await give(P.editor, theme.id, { answer: 'fix' }, A, headers)
    expect([first.status, again.status, again.headers.get('idempotent-replayed')]).toEqual([201, 201, 'true'])
    expect(again.body).toEqual(first.body)
    const [made] = (await w.t.admin`select count(*)::int as n from work_items where project_id = ${p.id}`) as Array<{ n: number }>
    expect([await answersIn(theme.id), made!.n]).toEqual([1, 1])
  })

  test('an archived theme is not decided; 200 answers are the most of one theme', async () => {
    const { p, theme } = await fresh()
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { status: 'archived' }))
    const res = await give(P.editor, theme.id, { answer: 'write' })
    expect([...refusal(res).slice(0, 2), res.body.error.details]).toEqual([409, 'conflict', { reason: 'theme_archived' }])
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { status: 'open' }))
    await w.t.admin`
      insert into feedback_theme_answers (id, org_id, project_id, theme_id, answer, decided_by, decided_at, ended_at)
      select gen_random_uuid(), ${A}, ${p.id}, ${theme.id}, 'write', ${P.editor.userId}, ${new Date(w.clock.now - DAY)}::timestamptz + n * interval '1 second', ${new Date(w.clock.now)} from generate_series(1, 200) n`
    const full = await give(P.editor, theme.id, { answer: 'write' })
    expect([full.status, full.body.error.details]).toEqual([422, { limit: 'answers_per_theme', max: 200 }])
    expect((await history(theme.id)).length).toBe(200)
  })

  test('what it is about may go: a deleted item, spec and person leave the decision', async () => {
    const { p, theme } = await fresh()
    const gone = await w.signIn(uniqueEmail('tan-gone'))
    await addMember(w, A, gone, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, gone.userId, 'editor'), { userId: P.owner.userId })
    const fix = (await given(gone, theme.id, { answer: 'fix' })).given
    const write = (await given(gone, theme.id, { answer: 'write', seen: fix.id })).given
    await w.t.admin`delete from work_items where id = ${fix.workItem!.id}`
    await w.t.admin`update specs set deleted_at = now() where id = ${write.spec!.id}`
    await w.t.admin`update feedback_theme_answers set decided_by = null where theme_id = ${theme.id}`
    expect((await history(theme.id)).map((a) => [a.answer, a.workItem, a.spec, a.decidedBy])).toEqual([['write', null, null, null], ['fix', null, null, null]])
    await w.t.admin`delete from specs where id = ${write.spec!.id}`
    expect((await themeOf(theme.id)).next.current).toMatchObject({ answer: 'write', spec: null })
    await w.t.admin`delete from feedback_themes where id = ${theme.id}`
    expect(await answersIn(theme.id)).toBe(0)
  })
})

describe('what people said', () => {
  test('those with quotes first, then the newest; the words, where it came from, and never who said it', async () => {
    const { p, theme } = await fresh()
    const other = await newTheme(p, 'Elsewhere')
    const sender = (await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/feedback-senders`, { name: 'Shop', addresses: ['https://shop.test'] })).body.sender.id as string
    const long = `My basket was empty. ${'I had a blue jacket in it. '.repeat(120)}`.trim()
    const ann = { kind: 'external', name: 'Ann Secret', email: 'ann-secret@people.test', personId: 'p-secret' }
    const old = await report(p, theme.id, ann, { daysAgo: 5, body: long, metadata: { page: '/basket', Device: 'iPhone 15', 'app version': '4.12' }, senderId: sender, source: 'application' })
    const newest = await report(p, theme.id, nobody, { body: long, title: '<b>Bold</b>' })
    const short = await report(p, theme.id, nobody, { daysAgo: 1, body: '  Empty again.  ', metadata: { page: 7, device: ' ' } })
    const elsewhere = await report(p, other.id, by('else@people.test'), { daysAgo: 9, body: 'It is slow. My basket was empty.' })
    await report(p, theme.id, nobody, { status: 'declined' })
    await quote(theme.id, elsewhere.id, 'It is slow. My basket was empty.', 'My basket was empty.')
    await quote(theme.id, old.id, long, 'I had a blue jacket')
    await quote(theme.id, old.id, long, 'My basket was empty.')
    const page = await reports(theme.id)
    expect(page.items.map((r) => r.key)).toEqual([elsewhere.key, old.key, short.key, newest.key])
    expect([page.total, page.nextCursor]).toEqual([4, null])
    expect(page.items[1]).toMatchObject({ words: ['My basket was empty.', 'I had a blue jacket'], quoted: true, cut: true, inTheme: true, source: 'application', from: { sender: 'Shop', page: '/basket', device: 'iPhone 15', version: '4.12' } })
    expect(page.items.map((r) => r.quoteIds.length)).toEqual([1, 2, 0, 0])
    expect(page.items[0]).toMatchObject({ words: ['My basket was empty.'], quoted: true, cut: true, inTheme: false, from: { sender: null, page: null, device: null, version: null } })
    expect(page.items[2]).toMatchObject({ quoted: false, cut: false, from: { page: null, device: null } })
    expect(page.items[3]).toMatchObject({ title: '<b>Bold</b>', quoted: false, cut: true })
    expect([...page.items[3]!.words[0]!].length).toBe(THEME_ANSWER_LIMITS.reportChars)
    expect(JSON.stringify(page)).not.toMatch(/secret/i)
  })

  test('page by page, each once and none left out, also over the border between quoted and not; a cursor of nobody is refused', async () => {
    const { p, theme } = await fresh()
    const all: string[] = []
    for (let i = 0; i < 9; i++) {
      const item = await report(p, theme.id, nobody, { body: 'My basket was empty.' })
      all.push(item.key)
      if (i % 3 === 0) await quote(theme.id, item.id, 'My basket was empty.', 'basket')
    }
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: ThemeReports = await reports(theme.id, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      expect(page.total).toBe(9)
      seen.push(...page.items.map((r) => r.key))
      cursor = page.nextCursor
    } while (cursor)
    expect(seen.length).toBe(9)
    expect([...seen].sort()).toEqual([...all].sort())
    expect(seen.slice(0, 3)).toEqual([all[6]!, all[3]!, all[0]!])
    for (const query of ['?cursor=x', '?cursor=ci4yLjE', `?cursor=${'a'.repeat(300)}`, '?limit=0', '?limit=51', '?limit=x', '?who=me']) expect([400, 422]).toContain((await call(P.viewer, 'GET', `${org()}/themes/${theme.id}/reports${query}`)).status)
  })
})

describe('who may', () => {
  test('a viewer reads and does not decide; without a role on the project, or in another organisation, there is no theme', async () => {
    const { theme } = await fresh()
    const body = { answer: 'not_now', reason: 'x' }
    expect((await give(P.viewer, theme.id, body)).status).toBe(403)
    expect([await history(theme.id), (await reports(theme.id)).total]).toEqual([[], 0])
    for (const [who, orgId] of [[P.stranger, A], [P.outsider, A], [P.outsider, c.orgB.id]] as const) {
      expect((await give(who, theme.id, body, orgId)).status).toBe(404)
      for (const path of ['answers', 'reports']) expect((await call(who, 'GET', `${org(orgId)}/themes/${theme.id}/${path}`)).status).toBe(404)
    }
    expect((await give(null, theme.id, body)).status).toBe(401)
    expect((await give(P.editor, 'not-an-id', body)).status).toBeOneOf([400, 404, 422])
    expect(await answersIn(theme.id)).toBe(0)
    ok(await give(P.admin, theme.id, body), 201)
  })

  test('the audit rows say who decided what, and never why; the export of the organisation has the reasons', async () => {
    const { p, theme } = await fresh()
    const first = (await given(P.editor, theme.id, { answer: 'not_now', reason: 'A reason nobody else reads' })).given
    await given(P.second, theme.id, { answer: 'fix', reason: 'Another private reason', seen: first.id })
    const rows = (await auditRows(w.t.admin, A, 'specs.feedback.theme_answered')).filter((r) => (r.details as { themeId?: string }).themeId === theme.id)
    expect(rows.map((r) => r.details)).toEqual([
      { projectId: p.id, themeId: theme.id, number: 1, answer: 'not_now', before: null, itemId: null, specId: null, asked: false },
      { projectId: p.id, themeId: theme.id, number: 1, answer: 'fix', before: 'not_now', itemId: expect.any(String), specId: null, asked: false },
    ])
    expect(JSON.stringify(rows)).not.toMatch(/reason nobody|private reason/)
    const files = new Map<string, unknown>()
    await feedbackOrgPart({
      exportId: Bun.randomUUIDv7(),
      kind: 'org',
      orgId: A,
      userId: P.owner.userId,
      db: w.t.db,
      archive: { addJson: (path: string, v: unknown) => files.set(path, v), addRedactedJson: (path: string, v: unknown) => files.set(path, v), addText: (path: string, v: string) => files.set(path, v), addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: log.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext)
    const answers = files.get(`specs/${p.key}/theme-answers.json`) as Array<Record<string, unknown>>
    expect(answers.map((a) => [a.answer, a.reason, a.lookAgainOn])).toEqual([['not_now', 'A reason nobody else reads', first.lookAgainOn], ['fix', 'Another private reason', null]])
  })
})
