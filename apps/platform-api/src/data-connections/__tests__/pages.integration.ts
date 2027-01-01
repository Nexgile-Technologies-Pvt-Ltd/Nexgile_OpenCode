/** WIS-5 (#2367): answers that people keep as pages: whose they are, what somebody without the right sees of them (nothing), and that every number is asked anew with the rights of whoever opens it. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { type DataAnswerCard, type DataAnswerLook, type DataConnection, type DataNoAnswer, DATA_PAGE_LIMITS, type DataPage, type DataPageBody, type DataPageEntry } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import type { DataEnv } from '../env.ts'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let sales: DataConnection
let board: DataConnection
/** Another Editor, who may ask and is in no workspace. */
let colleague: Person
/** Of an Editor. */
let own: string
const GONE = '0190a0a0-0000-7000-8000-00000000dead'

beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  sales = await x.connected(shop.body({ name: 'sales' }), { seen: { schemas: ['sales'], tables: [] } })
  board = await x.connected(shop.body({ name: 'board room' }), { seen: { schemas: ['hr'], tables: [] }, audience: { of: 'people', people: [x.P.owner.userId] } })
  own = await x.workspace()
  colleague = await x.w.signIn('colleague@a.test')
  await addMember(x.w, x.A, colleague, 'editor')
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)
beforeEach(async () => { await x.w.t.admin`delete from data_pages` })

const LOOK: DataAnswerLook = { question: 'How many orders were there in December?', unit: 'orders', period: 'December 2026', dataUntil: 'today', why: 'More people came', valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: 'by customer', because: null }
const COUNT = "select count(*) as n from sales.orders where paid_at < date '2027-01-01'"
const SECOND = "select sum(n) as n from (select customer_id, count(*) as n from sales.orders where paid_at < date '2027-01-01' group by customer_id) by_customer"
const DECEMBER = '743'
const at = (id = '', orgId = x.A) => `/api/v1/orgs/${orgId}/data-pages${id && `/${id}`}`
const status = async (who: Person, method: string, path: string, body?: unknown) => { const { status: code, body: said, text } = await x.api.call(who, method, path, body); return { code, said, text } }
/** Both questions of an answer, as a chat asks them. */
const asked = async (statement = COUNT, check: string | null = SECOND, who: Person = x.P.editor, connection = sales.id) => ({ asked: (await x.ask(connection, statement, who)).id, checked: check === null ? null : (await x.ask(connection, check, who)).id })
type Kept = { page: DataPage | null; no: DataNoAnswer | null }
const keep = async (more: Partial<DataPageBody> = {}, who: Person = x.P.editor): Promise<Kept> => x.call(who, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'Orders in December', look: LOOK, ...(more.asked ? {} : await asked()), ...more }, 200)
const kept = async (more: Partial<DataPageBody> = {}, who?: Person): Promise<DataPage> => { const { page, no } = await keep(more, who); if (!page) throw new Error(JSON.stringify(no)); return page }
const open = async (id: string, who: Person = x.P.editor, body: object = {}): Promise<{ page: DataPage; card: DataAnswerCard | null; no: DataNoAnswer | null }> => x.call(who, 'POST', `${at(id)}/answers`, body, 200)
const list = async (who: Person = x.P.editor, query = ''): Promise<{ items: DataPageEntry[]; nextCursor: string | null }> => x.call(who, 'GET', `${at()}?${query}`, undefined, 200)
const questions = async () => (await x.w.t.admin`select count(*)::int as n from data_questions`)[0]!.n as number
/** A copy of the service whose warehouse does not answer. */
const away = () => {
  const { app, env } = x.makeApp()
  const no = async () => { throw new SqlFailure('not_sent', 'not_reachable', 'The database did not answer.', false) }
  env.sessions = new Proxy(env.sessions, { get: (target, key) => (key === 'read' || key === 'estimate' ? no : Reflect.get(target, key)) }) as DataEnv['sessions']
  return app
}

describe('an answer that is kept', () => {
  test('is asked anew when it is kept, and has its questions from the record, its number from the rows and the time of now', async () => {
    const answer = await asked()
    const before = await questions()
    const page = await kept({ ...answer, workspaceId: own, sessionId: 'session-1' })
    expect(await questions()).toBe(before + 2)
    expect(page).toMatchObject({
      title: 'Orders in December', connection: { id: sales.id, name: 'sales' }, opensWith: 'again', createdBy: { id: x.P.editor.userId }, version: 1, schedules: 0, may: { change: true }, statement: COUNT, checkStatement: SECOND, workspaceId: own, sessionId: 'session-1', mySchedules: [], othersSchedules: 0,
      look: { ...LOOK, valueColumn: 'n' },
      kept: { kind: 'number', value: DECEMBER, unit: 'orders', period: 'December 2026', why: 'More people came', statement: COUNT, check: { state: 'same', statement: SECOND, value: DECEMBER, how: 'by customer' }, tables: ['sales.orders'], look: { valueColumn: 'n' } },
    })
    expect(page.keptAt).toBe(page.kept!.askedAt!)
    // what is asked for a page stands in the record under its title
    const { items } = await x.call(x.P.editor, 'GET', `${x.at(sales.id)}/questions?limit=2`, undefined, 200)
    expect(items.map(({ title }: { title: string }) => title).sort()).toEqual(['Orders in December', 'Orders in December (second way)'])
    expect((await x.audits(sales.id)).filter(({ action }) => action === 'data.page_kept').at(-1)).toMatchObject({ actor: 'user', details: { connection: 'sales', page: page.id, opens_with: 'again' } })
  })
  test('leads to its chat as long as the workspace is there', async () => {
    const page = await kept({ ...(await asked()), workspaceId: own, sessionId: 'session-1' })
    const seen = async () => (await x.call(x.P.editor, 'GET', at(page.id), undefined, 200)).page as DataPage
    expect(await seen()).toMatchObject({ workspaceId: own, sessionId: 'session-1' })
    await x.w.t.admin`update workspaces set state = 'deleting', desired_state = 'deleted' where id = ${own}`
    try {
      expect(await seen()).toMatchObject({ workspaceId: null, sessionId: null, kept: { value: DECEMBER } })
    } finally {
      await x.w.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${own}`
    }
  })
  test('sent twice, also at the same moment, is one page; the id of somebody else is refused without a word about it', async () => {
    const [id, answer] = [Bun.randomUUIDv7(), await asked()]
    const both = await Promise.all([kept({ id, ...answer }), kept({ id, ...answer })])
    expect(both.map((page) => page.id)).toEqual([id, id])
    expect((await kept({ id, ...answer, title: 'Another title' })).title).toBe('Orders in December')
    expect((await list()).items).toHaveLength(1)
    expect((await x.audits(sales.id)).filter(({ action, details }) => action === 'data.page_kept' && details.page === id)).toHaveLength(1)
    const theirs = await status(colleague, 'POST', at(), { id, title: 'Mine', look: LOOK, ...(await asked(COUNT, SECOND, colleague)) })
    expect([theirs.code, theirs.text.includes('December')]).toEqual([409, false])
  })
  test('nobody keeps a question that they did not see: only their own, those of a workspace that they are in, and all for who looks after the databases', async () => {
    const mine = await asked()
    expect(await status(colleague, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'x', look: LOOK, ...mine })).toMatchObject({ code: 404 })
    expect(await status(colleague, 'POST', `/api/v1/orgs/${x.A}/data-answers`, { look: LOOK, ...mine })).toMatchObject({ code: 404 })
    expect((await kept(mine, x.P.admin)).createdBy.id).toBe(x.P.admin.userId)
    // in a workspace of both
    await x.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${own}, ${x.A}, ${colleague.userId}, 'viewer') on conflict do nothing`
    await x.w.t.admin`update data_questions set workspace_id = ${own} where id = any(${`{${mine.asked},${mine.checked}}`}::uuid[])`
    expect((await kept(mine, colleague)).kept!.value).toBe(DECEMBER)
    await x.w.t.admin`delete from workspace_access where workspace_id = ${own} and user_id = ${colleague.userId}`
    expect(await status(colleague, 'POST', `/api/v1/orgs/${x.A}/data-answers`, { look: LOOK, ...mine })).toMatchObject({ code: 404 })
    expect(await status(colleague, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'x', look: LOOK, ...(await asked(COUNT, null, colleague)), workspaceId: own })).toMatchObject({ code: 400 })
    for (const body of [{ asked: GONE, checked: null }, { asked: mine.asked, checked: GONE }]) expect(await status(x.P.editor, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'x', look: LOOK, ...body })).toMatchObject({ code: 404 })
  })
  test('has no number that came with the call, no title with a trick, and no question to another database', async () => {
    const answer = await asked()
    const body = { id: Bun.randomUUIDv7(), title: 'x', look: LOOK, ...answer }
    for (const more of [{ card: { value: '1' } }, { statement: 'select 1' }, { title: 'a\u202eb' }, { title: '' }, { title: 'x'.repeat(121) }, { look: { ...LOOK, value: '1' } }, { opensWith: 'never' }]) expect(await status(x.P.editor, 'POST', at(), { ...body, ...more })).toMatchObject({ code: 400 })
    const other = await asked('select count(*) as n from hr.people', null, x.P.owner, board.id)
    expect(await status(x.P.owner, 'POST', at(), { ...body, ...(await asked(COUNT, null, x.P.owner)), checked: other.asked })).toMatchObject({ code: 400 })
    expect((await list()).items).toEqual([])
  })
  test('that has no number now is not kept, and says why', async () => {
    const reasons = async (statement: string, look: Partial<DataAnswerLook> = {}) => (await keep({ ...(await asked(statement, null)), look: { ...LOOK, because: 'one table', ...look } })).no?.why
    expect(await reasons('select id as n from sales.orders where id < 0')).toBe('no_rows')
    expect(await reasons('select sum(total) as n from sales.orders where id < 0', { valueColumn: 'n' })).toBe('no_value')
    expect(await reasons('select max("order") as n from sales.orders', { valueColumn: 'n' })).toBe('other')
    // a division by zero is an answer of the database
    expect((await keep({ ...(await asked('select 1/(count(*) - count(*)) as n from sales.orders', null)), look: { ...LOOK, because: 'one table' } })).no).toMatchObject({ why: 'other', message: expect.stringMatching(/divided by zero/) })
    expect((await list()).items).toEqual([])
  })
  test('and one whose database is away is not kept either: it can be tried again', async () => {
    const body = { id: Bun.randomUUIDv7(), title: 'x', look: LOOK, ...(await asked()) }
    const res = await away().call(x.P.editor, 'POST', at(), body)
    expect([res.status, res.body]).toEqual([200, { page: null, no: { why: 'away', message: 'The database did not answer.' } }])
    await x.halfAMinute()
    expect((await kept(body)).id).toBe(body.id)
  })
})

describe('a page', () => {
  test('asks again with the rights of whoever opens it, and what was said of the numbers of before is not said of the new ones', async () => {
    const page = await kept()
    await shop.admin.query(`insert into sales.orders values (900001, 1, 5, '2026-12-05', null, null)`)
    try {
      const before = await questions()
      const { card, no, page: same } = await open(page.id, colleague)
      expect(no).toBeNull()
      expect(card).toMatchObject({ value: '744', period: 'December 2026', dataUntil: null, why: null, check: { state: 'same', value: '744' } })
      // the kept numbers stay those of then
      expect([same.kept!.value, same.version, same.may.change]).toEqual([DECEMBER, 1, false])
      const [last] = (await x.w.t.admin`select user_id as "userId" from data_questions order by asked_at desc, id desc limit 1`) as Array<{ userId: string }>
      expect([await questions(), last!.userId]).toEqual([before + 2, colleague.userId])
      // the numbers of now take their place only for who may change the page
      expect(await status(colleague, 'POST', `${at(page.id)}/answers`, { keep: true })).toMatchObject({ code: 403 })
      expect((await open(page.id, x.P.editor, { keep: true })).page).toMatchObject({ version: 2, kept: { value: '744', why: null } })
    } finally {
      await shop.admin.query('delete from sales.orders where id = 900001')
    }
  })
  test('is not there for somebody who may not ask its database: no number, no name, no word of its question', async () => {
    const answer = await asked('select sum(salary) as n from hr.people', null, x.P.owner, board.id)
    const page = await kept({ ...answer, title: 'Salaries of all', look: { ...LOOK, question: 'What do we pay?', because: 'one table' } }, x.P.owner)
    expect(page.kept!.value).toBe('4711')
    for (const who of [x.P.editor, colleague, x.outsider]) {
      for (const [method, path, body] of [['GET', at(page.id)], ['POST', `${at(page.id)}/answers`, {}], ['PATCH', at(page.id), { expectedVersion: 1, title: 'Mine' }], ['DELETE', at(page.id)], ['GET', `${at(page.id)}/places`], ['POST', `${at(page.id)}/schedules`, { id: Bun.randomUUIDv7(), when: { days: [1] }, time: '08:00', timeZone: 'UTC', goesTo: { to: 'me' }, whenAway: 'later' }]] as const) {
        const { code, text } = await status(who, method, path, body)
        expect([code, /4711|Salar|board|What do we pay|hr\.people/.test(text)]).toEqual([404, false])
      }
      if (who !== x.outsider) expect(JSON.stringify(await list(who))).not.toContain('Salaries')
    }
    // the right goes, and with it the page
    await x.change(board.id, { audience: { of: 'people', people: [x.P.owner.userId, x.P.editor.userId] } })
    expect((await open(page.id)).card!.value).toBe('4711')
    await x.change(board.id, { audience: { of: 'people', people: [x.P.owner.userId] } })
    expect(await status(x.P.editor, 'GET', at(page.id))).toMatchObject({ code: 404 })
  })
  test('shows its kept numbers to nobody after more was hidden, or after a table may not be seen any more', async () => {
    const page = await kept({ ...(await asked('select count(email) as n from sales.customers', null)), look: { ...LOOK, because: 'one table' } })
    expect(page.kept!.value).toBe('200')
    await x.change(sales.id, { hidden: [{ schema: 'sales', table: 'customers', column: 'email', shown: 'nothing' }] })
    try {
      for (const who of [x.P.editor, x.P.admin]) expect((await x.call(who, 'GET', at(page.id), undefined, 200)).page.kept).toBeNull()
      expect(await open(page.id)).toMatchObject({ card: null, no: { why: 'closed' }, page: { kept: null } })
      await x.change(sales.id, { hidden: [], seen: { schemas: [], tables: [{ schema: 'sales', name: 'orders' }] } })
      expect(await open(page.id)).toMatchObject({ card: null, no: { why: 'closed' }, page: { kept: null } })
    } finally {
      await x.change(sales.id, { hidden: [], seen: { schemas: ['sales'], tables: [] } })
    }
    // as before, so the numbers of then hold nothing that is hidden
    expect((await x.call(x.P.editor, 'GET', at(page.id), undefined, 200)).page.kept.value).toBe('200')
    // another rule for another table changes nothing here
    await x.change(sales.id, { hidden: [{ schema: 'sales', table: 'orders', column: 'total', shown: 'nothing' }] })
    expect((await x.call(x.P.editor, 'GET', at(page.id), undefined, 200)).page.kept.value).toBe('200')
    await x.change(sales.id, { hidden: [] })
  })
  test('is changed and deleted by whoever kept it and by who looks after the databases; two at the same time are told', async () => {
    const page = await kept()
    expect(await status(colleague, 'PATCH', at(page.id), { expectedVersion: 1, title: 'Mine' })).toMatchObject({ code: 403 })
    expect(await status(colleague, 'DELETE', at(page.id))).toMatchObject({ code: 403 })
    const long = `Bestellungen <b>süß</b> 🧾 שלום ${'x'.repeat(80)}`
    const { page: changed } = await x.call(x.P.editor, 'PATCH', at(page.id), { expectedVersion: 1, title: `  ${long}  `, opensWith: 'kept' }, 200)
    expect(changed).toMatchObject({ title: long, opensWith: 'kept', version: 2 })
    expect(await status(x.P.admin, 'PATCH', at(page.id), { expectedVersion: 1, title: 'Late' })).toMatchObject({ code: 409, said: { error: { details: { reason: 'version_conflict', currentVersion: 2 } } } })
    // nothing new is no change
    expect((await x.call(x.P.editor, 'PATCH', at(page.id), { expectedVersion: 2, opensWith: 'kept' }, 200)).page.version).toBe(2)
    await x.call(x.P.admin, 'DELETE', at(page.id), undefined, 200)
    expect(await status(x.P.editor, 'GET', at(page.id))).toMatchObject({ code: 404 })
    const told = (await x.audits(sales.id)).filter(({ details }) => details.page === page.id)
    expect(told.map(({ action, details }) => [action, details.fields ?? null])).toEqual([['data.page_kept', null], ['data.page_changed', ['title', 'opens_with']], ['data.page_deleted', null]])
    expect(JSON.stringify(told)).not.toContain('Bestellungen')
  })
  test('names the notes that it went by in their words of today, and leaves out one that is gone', async () => {
    const note = async (about: object, text: string) => (await x.call(x.P.admin, 'POST', `${x.at(sales.id)}/notes`, { about, note: text }, 201)).note.id as string
    const [first, second] = [await note({ term: 'order' }, 'A paid one.'), await note({ schema: 'sales', table: 'orders' }, 'The right table.')]
    const page = await kept({ notes: [first, second, GONE] })
    expect(page.kept!.notes.map(({ about, note: text }) => [about, text])).toEqual([['order', 'A paid one.'], ['sales.orders', 'The right table.']])
    await x.call(x.P.admin, 'PATCH', `${x.at(sales.id)}/notes/${first}`, { expectedVersion: 1, note: 'A paid one that was not sent back.' }, 200)
    await x.call(x.P.admin, 'DELETE', `${x.at(sales.id)}/notes/${second}`, undefined, 200)
    expect((await open(page.id)).card!.notes).toMatchObject([{ id: first, note: 'A paid one that was not sent back.' }])
    // no note stands in the row of the page
    expect(JSON.stringify(await x.w.t.admin`select kept, look from data_pages`)).not.toContain('A paid one')
  })
  test('with several rows keeps at most 500, and five tabs at once are answered one after the other', async () => {
    const rows = await kept({ ...(await asked('select id, total from sales.orders order by id limit 900', null)), look: { ...LOOK, labelColumn: 'id', valueColumn: 'total', row: 'all', because: 'one table' } })
    expect([rows.kept!.kind, rows.kept!.points!.labels.length, rows.kept!.points!.isCut]).toEqual(['rows', 500, true])
    const page = await kept()
    const answers = await Promise.all(Array.from({ length: 5 }, () => open(page.id)))
    expect(answers.map(({ card }) => card?.value)).toEqual(Array(5).fill(DECEMBER))
  })
  test('shows its kept numbers when the database is away', async () => {
    const page = await kept()
    const { body } = await away().call(x.P.editor, 'POST', `${at(page.id)}/answers`, {})
    expect(body).toMatchObject({ card: null, no: { why: 'away' }, page: { kept: { value: DECEMBER } } })
    await x.halfAMinute()
  })
})

describe('an answer in a chat that is asked again', () => {
  const again = async (body: object, who: Person = x.P.editor): Promise<{ card: DataAnswerCard | null; no: DataNoAnswer | null }> => x.call(who, 'POST', `/api/v1/orgs/${x.A}/data-answers`, { look: LOOK, ...body }, 200)
  test('has what was said beside it as long as it is of today, and later not any more', async () => {
    const answer = await asked()
    expect((await again(answer)).card).toMatchObject({ value: DECEMBER, period: 'December 2026', dataUntil: 'today', why: 'More people came', check: { state: 'same' } })
    await x.w.t.admin`update data_questions set asked_at = asked_at - interval '13 hours' where id = ${answer.asked}`
    expect((await again(answer)).card).toMatchObject({ value: DECEMBER, dataUntil: null, why: null })
  })
  test('shows that two ways do not agree any more, without a word of why', async () => {
    const answer = await asked(COUNT, 'select 742 as n from sales.orders limit 1')
    await x.w.t.admin`update data_questions set asked_at = asked_at - interval '13 hours' where id = ${answer.asked}`
    expect((await again(answer)).card!.check).toMatchObject({ state: 'differs', value: '742', because: null })
  })
  test('a Viewer may not ask, so nothing of this is there for them', async () => {
    const [answer, page] = [await asked(), await kept()]
    for (const [method, path, body] of [['POST', `/api/v1/orgs/${x.A}/data-answers`, { look: LOOK, ...answer }], ['GET', at()], ['GET', at(page.id)], ['POST', `${at(page.id)}/answers`, {}], ['PATCH', at(page.id), { expectedVersion: 1, title: 'x' }], ['DELETE', at(page.id)]] as const) {
      const { code, text } = await status(x.P.viewer, method, path, body)
      expect([code, text.includes('December')]).toEqual([403, false])
    }
  })
})

describe('the list', () => {
  test('of 1,000 pages comes in parts, newest first, is found by words of the title and of the database, and is fast', async () => {
    const { id } = await kept()
    await x.w.t.admin`
      insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_by, created_at, updated_at)
      select p.org_id, ('0190a0a0-0000-7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid, p.connection_id, 'Page number ' || n || ' 100%_', p.statement, p.look, 'kept', p.kept, p.kept_rules, now(), p.created_by, now(), now() from data_pages p cross join generate_series(1, 999) n where p.id = ${id}`
    const seen: string[] = []
    const times: number[] = []
    for (let cursor: string | null = null; ; ) {
      const begun = performance.now()
      const part = await list(colleague, `limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      times.push(performance.now() - begun)
      seen.push(...part.items.map((item) => item.id))
      if (!(cursor = part.nextCursor)) break
    }
    expect([seen.length, new Set(seen).size, seen[0]]).toEqual([1_000, 1_000, id])
    expect(seen).toEqual([...seen].sort().reverse())
    expect(Math.max(...times)).toBeLessThan(1_000)
    expect((await list(colleague, `query=${encodeURIComponent('sales number 77')}`)).items.map(({ title }) => title).slice(-1)).toEqual(['Page number 77 100%_'])
    expect((await list(colleague, `query=${encodeURIComponent('100%_')}&limit=1`)).items).toHaveLength(1)
    expect((await list(colleague, `query=${encodeURIComponent('100_%')}`)).items).toEqual([])
    expect((await list(x.P.admin, `connectionId=${board.id}`)).items).toEqual([])
    expect(await status(x.P.editor, 'GET', `${at()}?cursor=nonsense`)).toMatchObject({ code: 400 })
  })
  test('ends at the limit of an organisation', async () => {
    const { id } = await kept()
    await x.w.t.admin`
      insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_at, updated_at)
      select p.org_id, gen_random_uuid(), p.connection_id, 'One of many', 'select 1', p.look, 'kept', '{}'::jsonb, p.kept_rules, now(), now(), now() from data_pages p cross join generate_series(1, ${DATA_PAGE_LIMITS.pages - 1}) n where p.id = ${id}`
    const { code, said } = await status(x.P.editor, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'One more', look: LOOK, ...(await asked()) })
    expect([code, said.error.code, said.error.details]).toEqual([422, 'limit_reached', { limit: 'data_pages', max: DATA_PAGE_LIMITS.pages }])
  })
})

test('with the switch off no route is there, and with it on again everything is as before', async () => {
  const page = await kept()
  await x.flag(false)
  try {
    for (const [method, path, body] of [['GET', at()], ['GET', at(page.id)], ['POST', `${at(page.id)}/answers`, {}], ['DELETE', at(page.id)], ['POST', `/api/v1/orgs/${x.A}/data-answers`, { asked: GONE, checked: null, look: LOOK }]] as const) expect(await status(x.P.admin, method, path, body)).toMatchObject({ code: 403, said: { error: { code: 'feature_disabled' } } })
  } finally {
    await x.flag(true)
  }
  expect((await list()).items).toHaveLength(1)
})
