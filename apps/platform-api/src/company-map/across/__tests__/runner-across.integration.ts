/** ACR-3 (#2458): the company map and a question over several sources for the agents of a workspace: what a session gets, for whom, and what stops with it. Two real databases. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DATA_LINES_TYPE, RunnerData, RunnerDataAcrossAnswer, RunnerDataAcrossLine, RunnerDataMap } from '@nexgile/platform-client/internal'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { DATA_FLAG } from '../../../data-connections/env.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { COMPANY_MAP_FLAG } from '../../sources/env.ts'
import { acrossRunnerHandlers } from '../runner-routes.ts'
import { type AcrossWorld, acrossWorld, BY_REGION, COMPLAINTS, ENTRIES, ONE_SOURCE, openTurnover, TURNOVER_OF_OPEN } from './across-world.ts'

const NO_MAP = { tables: 0, rules: '', text: '', unknown: [], notes: { items: [], isMore: false }, away: [] }
let a: AcrossWorld
/** A workspace of the editor, which nobody else was let into. */
let own: string
beforeAll(async () => {
  a = await acrossWorld()
  own = await a.x.workspace()
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

interface As { workspace?: string; orgId?: string; person?: Person }
const read = async (body: object, { workspace = own, orgId = a.x.A, person = a.editor }: As = {}): Promise<RunnerDataMap> => {
  const res = await a.x.runner(workspace, { orgId })('data/map', { personId: person.userId, ...body })
  const text = await res.text()
  expect([res.status, text.slice(0, 500)]).toEqual([200, expect.any(String)])
  expect(res.headers.get('cache-control')).toBe('no-store')
  return RunnerDataMap.parse(JSON.parse(text))
}
const search = (words: string, as: As = {}) => read({ what: 'search', words }, as)
const offered = async (as: As = {}) => RunnerData.parse(await (await a.x.runner(as.workspace ?? own, { orgId: as.orgId ?? a.x.A })('data', { what: 'list', personId: (as.person ?? a.editor).userId })).json()).map
const question = (text: string, more: object = {}) => ({ personId: a.editor.userId, id: Bun.randomUUIDv7(), sessionId: 'session-1', title: 'A question', question: text, ...more })
const lines = async (res: Response): Promise<RunnerDataAcrossLine[]> => {
  const text = await res.text()
  if (res.status !== 200) throw new Error(`data/ask-across answered ${res.status} ${text.slice(0, 500)}`)
  return text.trimEnd().split('\n').map((line) => RunnerDataAcrossLine.parse(JSON.parse(line)))
}
type Last = Exclude<RunnerDataAcrossLine, { line: 'wait' }>
const askIt = async (text: string, { workspace = own, orgId = a.x.A, ...more }: { workspace?: string; orgId?: string } & Record<string, unknown> = {}) => (await lines(await a.x.runner(workspace, { orgId })('data/ask-across', question(text, more)))).at(-1)! as Last
const answerTo = async (...of: Parameters<typeof askIt>) => { const last = await askIt(...of); if (last.line !== 'answer') throw new Error(last.why); return last.answer }
const nothingKept = async (id: string) => expect([await a.record(id), await a.sent(id)]).toEqual([null, []])

describe('what a session hears of the map', () => {
  test('is how to ask, and the tables that fit with their numbers and links, by the names of the map', async () => {
    expect(await offered()).toEqual({ tables: 4 })
    const told = await search('What did customers with an open complaint buy?')
    expect([told.tables, told.unknown, told.away]).toEqual([5, [], []])
    expect(told.rules).toContain('You ask with one SELECT over the names below')
    expect(told.rules).toContain('WHERE EXISTS')
    for (const part of ['## customer: Customer', 'It brings together what crm and erp say about it.', '## invoice: Invoice', '- turnover (in EUR): Turnover.', 'invoice JOIN customer ON', 'complaint JOIN customer ON']) expect(told.text).toContain(part)
  })
  test('has no table of a source, no address and no password', async () => {
    const all = JSON.stringify([await search('complaint'), await read({ what: 'read', names: ['customer', 'invoice'] })])
    for (const secret of ['sales.accounts', 'sales.invoices', a.crmShop.reader, a.crmShop.name, '127.0.0.1', 'password']) expect(all).not.toContain(secret)
  })
  test('a table in full by its name or its id, and which names are not there', async () => {
    const told = await read({ what: 'read', names: ['customer', ' invoice ', 'customers', 'sales.invoices', 'pg_user'] })
    expect([told.rules, told.unknown]).toEqual(['', ['customers', 'sales.invoices', 'pg_user']])
    expect(told.text).toContain('## customer: Customer')
    expect(told.text).toContain('- amount (amount in EUR;')
    expect(told.text).not.toContain('## complaint')
    expect((await read({ what: 'read', names: ['no such thing'] }))).toMatchObject({ text: '', unknown: ['no such thing'] })
  })
  test('never a draft, and not that there is one', async () => {
    await a.write('object/secret-plan', { ...ENTRIES['object/complaint'], title: 'Secret plan' })
    for (const told of [await search('secret plan'), await read({ what: 'read', names: ['secret_plan', 'secret-plan'] })]) expect(JSON.stringify({ ...told, unknown: [] })).not.toMatch(/secret/i)
    expect((await askIt('select count(*) as n from secret_plan'))).toMatchObject({ answer: { state: 'refused', reason: 'not_understood', rows: null, parts: [] } })
  })
  test('nothing of a source that this person may not ask: no table, no number, no name and no count', async () => {
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    expect(await offered()).toEqual({ tables: 2 })
    const told = await search('turnover of the invoices of customers with an open complaint')
    expect(told.tables).toBe(3)
    expect(JSON.stringify({ ...told, rules: '' })).not.toMatch(/ERP|invoice|turnover|debtor/i)
    expect((await read({ what: 'read', names: ['invoice'] })).unknown).toEqual(['invoice'])
    const no = await answerTo(TURNOVER_OF_OPEN)
    expect(JSON.stringify(no)).not.toMatch(/ERP/)
  })
  test('which tables cannot be asked from here, with the reason', async () => {
    const theirs = await a.x.workspace(a.admin)
    const ledger = await a.source(a.crmShop, 'Ledger')
    await a.write('object/posting', { ...ENTRIES['object/complaint'], title: 'Posting', questions: { connection: 'ledger', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] } })
    await a.approve('object/posting')
    expect((await read({ what: 'read', names: ['posting'] }, { workspace: theirs, person: a.admin })).away).toEqual([])
    await a.x.call(a.admin, 'DELETE', a.x.at(ledger.id), undefined, 200)
    const { away, text } = await read({ what: 'read', names: ['posting', 'complaint'] }, { workspace: theirs, person: a.admin })
    expect(text).toContain('## posting')
    expect(away).toEqual([{ tables: ['posting'], why: expect.stringContaining('cannot be asked') }])
    expect((await answerTo('select count(*) as n from posting', { workspace: theirs, personId: a.admin.userId }))).toMatchObject({ state: 'refused', reason: 'part', message: away[0]!.why })
    // whoever may not ask it hears nothing of it
    expect((await read({ what: 'read', names: ['posting'] })).unknown).toEqual(['posting'])
  })

  test('what people say about its words and its tables: each once, and that a note says something else', async () => {
    const note = (connection: string, about: object, text: string) => a.x.call(a.editor, 'POST', `${a.x.at(connection)}/notes`, { about, note: text }, 201)
    await a.write('word/open-case', { title: 'Open case', also: ['open complaint'], description: 'A complaint that nobody has answered yet.', language: 'en' })
    await a.approve('word/open-case')
    await note(a.erp.id, { schema: 'sales', table: 'invoices' }, 'Invoices of tests have the number 0.')
    await note(a.erp.id, { schema: 'sales', table: 'orders' }, 'Nobody fills it any more.')
    const about = async (words: string) => (await search(words)).notes.items.map(({ kind, about: of, note: text, entry }) => [kind, of, text, entry ?? null])
    expect(await about('turnover of customers with an open complaint')).toEqual([
      ['term', 'Open case', 'A complaint that nobody has answered yet. Also called “open complaint”.', 'word/open-case'],
      // by the name that it has in a question, and not one of a table that the map does not have
      ['table', 'invoice', 'Invoices of tests have the number 0.', null],
    ])
    expect((await search('how many debtors')).notes.items.map(({ about: of }) => of)).toEqual(['invoice'])
    expect((await read({ what: 'read', names: ['complaint'] })).notes.items).toEqual([])
    // the same word is at one of the two sources something else
    await note(a.crm.id, { term: 'open case' }, 'One that is older than 30 days.')
    const [word] = await about('turnover of customers with an open case')
    expect(word![2]).toContain('BUT a note on this database by')
    expect(word![2]).toContain('One that is older than 30 days.')
    await a.sql`delete from data_notes`
  })
})

describe('a question of a session', () => {
  test('gets its rows, what follows from them and its plan, and nothing of what was sent', async () => {
    const id = Bun.randomUUIDv7()
    const answer = await answerTo(TURNOVER_OF_OPEN, { id, title: 'Turnover of customers with an open complaint' })
    const open = COMPLAINTS.filter(({ state }) => state === 'open').length
    expect(answer).toMatchObject({
      id, state: 'ok', reason: null, message: null, mapAt: expect.any(String), rows: { columns: [{ name: 'turnover', kind: 'decimal', unit: 'EUR' }], rows: [[openTurnover()]], isCut: false },
      parts: [{ source: 'CRM', about: 'Complaint', state: 'ok', rows: open }, { source: 'CRM', about: 'Account', state: 'ok', rows: open }, { source: 'ERP', about: 'Invoice', state: 'ok', rows: open }],
    })
    expect(answer.plan[0]).toBe('First CRM: Complaint, already added up.')
    expect(answer.uses.map(({ kind, id: of }) => `${kind}/${of}`)).toContain('thing/customer')
    // an agent writes the names of the map and never sees a statement
    const sent = await a.sent(id)
    expect([(await a.sentForIt(id)).length, sent.length]).toEqual([3, 4])
    expect(JSON.stringify(answer)).not.toMatch(/sales\.|select /i)
    const [row] = await a.sql`select workspace_id as workspace, session_id as session, title from data_questions_across where id = ${id}`
    expect({ ...row }).toEqual({ workspace: own, session: 'session-1', title: 'Turnover of customers with an open complaint' })
    // the runner sends it once more, because it does not know whether it came
    expect(await answerTo(TURNOVER_OF_OPEN, { id })).toMatchObject({ id, state: 'ok', rows: null })
    expect(await a.sent(id)).toHaveLength(4)
  })
  test('a runner of before reads it too, and its agent hears which rows have no partner: the fields that it does not know are in the notes as well (ACR-6)', async () => {
    const rows = RunnerDataAcrossAnswer.shape.rows.unwrap()
    const ofBefore = RunnerDataAcrossAnswer.extend({ rows: rows.omit({ from: true, missing: true, notCounted: true }).nullable() })
    await a.erpShop.admin.query("insert into sales.invoices select 700000 + n, '0000999999', 10, '2026-03-15' from generate_series(1, 3) n")
    try {
      const now = await answerTo('select sum(i.amount) as total from invoice i join customer c on c.customer_no = i.customer_no')
      expect(now.rows!.missing).toMatchObject([{ of: 'Invoice', in: 'ERP', partner: 'Customer', partnerIn: 'CRM', without: 3 }])
      const before = ofBefore.parse(now).rows!
      expect([Object.keys(before).filter((field) => ['from', 'missing', 'notCounted'].includes(field)), before.rows, before.notes]).toEqual([[], now.rows!.rows, now.rows!.notes])
      expect(before.notes.join('\n')).toMatch(/3 of [\d,]+ rows of "Invoice" in "ERP" .*have no "Customer" in "CRM"/)
    } finally { await a.erpShop.admin.query('delete from sales.invoices where no > 700000') }
  })
  test('says what of the map it rests on and since when, and which number of the company stands in it as it is (USE-1)', async () => {
    const before = Date.now()
    const answer = await answerTo('select turnover from invoice')
    expect(answer.rows!.columns).toEqual([{ name: 'Turnover', kind: 'decimal', unit: 'EUR', number: 'turnover' }])
    const number = answer.uses.find(({ kind }) => kind === 'number')!
    expect(number).toEqual({ kind: 'number', id: 'turnover', title: 'Turnover', approvedAt: expect.any(String), sources: 1 })
    expect(Date.parse(number.approvedAt!)).toBeLessThanOrEqual(Math.max(before, a.x.w.clock.now))
    // what an agent adds up by itself is no number of the company, whatever it calls it
    expect((await answerTo('select sum(amount) as turnover from invoice')).rows!.columns[0]).toMatchObject({ number: null })
    expect((await answerTo('select turnover / 2 as turnover from invoice')).rows!.columns[0]).toMatchObject({ number: null })
    // a thing lies in several sources, and its tables beside it are parts of it
    const { uses } = await answerTo(TURNOVER_OF_OPEN)
    expect(Object.fromEntries(uses.map(({ kind, id, sources, isPart }) => [`${kind}/${id}`, [sources, isPart]]))).toMatchObject({ 'thing/customer': [2, undefined], 'object/account': [1, true], 'object/invoice': [1, undefined] })
  })
  test('the approved numbers that words name, and never a draft or one of a source that is closed (USE-1)', async () => {
    const named = async (words: string) => (await search(words)).numbers
    expect(await named('Turnover of December')).toEqual([{ id: 'turnover', name: 'turnover', title: 'Turnover' }])
    expect([await named('How many complaints are open?'), (await read({ what: 'read', names: ['invoice'] })).numbers]).toEqual([[], []])
    await a.write('number/turnover-gross', { ...(ENTRIES['number/turnover'] as object), title: 'Gross turnover' })
    expect(JSON.stringify(await named('the gross turnover of December'))).not.toMatch(/gross/i)
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    expect(await named('Turnover of December')).toEqual([])
  })
  test('has its sums worked out by a program', async () => {
    const { rows } = await answerTo(BY_REGION)
    expect(rows!.facts.join(' ')).toMatch(/\d+(\.\d+)? EUR/)
  })
  test('that cannot be asked says why, and a source without an answer is named and gives no number', async () => {
    expect(await answerTo('select colour from invoice')).toMatchObject({ state: 'refused', reason: 'not_understood', message: expect.stringContaining('colour'), rows: null, plan: [], parts: [] })
    await a.erpShop.admin.query(`revoke select on sales.invoices from ${a.erpShop.reader}`)
    const no = await answerTo(TURNOVER_OF_OPEN)
    await a.erpShop.admin.query(`grant select on sales.invoices to ${a.erpShop.reader}`)
    expect(no).toMatchObject({ reason: 'part', message: expect.stringContaining('"ERP" gave no answer'), rows: null })
    expect(no.state).not.toBe('ok')
  })
  test('without a title has the beginning of the question as one', async () => {
    const id = Bun.randomUUIDv7()
    await askIt(`select count(*) as n\n  from invoice where no < ${'1'.repeat(200)}`, { id, title: undefined })
    const title = (await a.record(id))!.title
    expect([title.startsWith('select count(*) as n from invoice where no < 1'), title.length]).toEqual([true, 120])
  })
})

describe('for nobody else', () => {
  test('a person without the right, one who is not in the workspace, one of another organisation, and a token of another one', async () => {
    const { x, editor, viewer, admin } = a
    const [admins, theirs] = [await x.workspace(admin), await x.workspace(x.outsider, x.c.orgB.id)]
    const nobody: Array<[string, As & { person: Person }]> = [
      ['a viewer', { person: viewer }],
      ['not in the workspace', { workspace: admins, person: editor }],
      ['of another organisation', { person: x.outsider }],
      ['an editor in the workspace of others', { workspace: theirs, orgId: x.c.orgB.id, person: editor }],
    ]
    const none = async (name: string, { person, ...at }: As & { person: Person }, why: 'no_right' | 'off') => {
      expect([name, await search('turnover', { ...at, person }), await read({ what: 'read', names: ['invoice'] }, { ...at, person })]).toEqual([name, NO_MAP, NO_MAP])
      expect([name, await offered({ ...at, person })]).toEqual([name, null])
      const id = Bun.randomUUIDv7()
      expect([name, await askIt(ONE_SOURCE, { ...at, personId: person.userId, id })]).toEqual([name, { line: 'no', why }])
      await nothingKept(id)
    }
    for (const [name, as] of nobody) await none(name, as, 'no_right')
    // their own organisation has its own map, and there is none
    const as = { workspace: theirs, orgId: x.c.orgB.id, person: x.outsider }
    expect([await search('turnover', as), await offered(as)]).toEqual([NO_MAP, null])
    expect(await answerTo(ONE_SOURCE, { workspace: theirs, orgId: x.c.orgB.id, personId: x.outsider.userId })).toMatchObject({ state: 'refused', reason: 'not_understood', rows: null })
    // a role that a person had when the turn began, and a sign-in that ended, count no more
    await a.sql`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${editor.userId}`
    await none('a viewer by now', { person: editor }, 'no_right')
    await a.sql`update memberships set role = 'editor' where org_id = ${x.A} and user_id = ${editor.userId}`
    await a.sql`update users set disabled_at = now() where id = ${editor.userId}`
    await none('an account that is switched off', { person: editor }, 'no_right')
    await a.sql`update users set disabled_at = null where id = ${editor.userId}`
    expect((await search('turnover')).tables).toBe(5)
  })
  test('with one of the two switches off there is no map, and the databases are as they were', async () => {
    for (const key of [COMPANY_MAP_FLAG, DATA_FLAG]) {
      await a.flag(key, false)
      const id = Bun.randomUUIDv7()
      expect([key, await search('turnover'), await offered(), await askIt(ONE_SOURCE, { id })]).toEqual([key, NO_MAP, null, { line: 'no', why: 'off' }])
      await nothingKept(id)
      const { databases } = RunnerData.parse(await (await a.x.runner(own)('data', { what: 'list', personId: a.editor.userId })).json())
      expect([key, databases.length]).toEqual([key, key === DATA_FLAG ? 0 : 2])
      await a.flag(key, true)
    }
    expect((await answerTo(ONE_SOURCE)).state).toBe('ok')
  })
  test('a body that is not right is refused with the name of the field', async () => {
    const personId = a.editor.userId
    const wrong: Array<['data/map' | 'data/ask-across', object, string]> = [
      ['data/map', {}, 'what'], ['data/map', { what: 'search', words: 'x' }, 'personId'], ['data/map', { what: 'search', personId }, 'words'], ['data/map', { what: 'search', personId, words: ' ' }, 'words'],
      ['data/map', { what: 'search', personId, words: 'x'.repeat(2_001) }, 'words'], ['data/map', { what: 'read', personId, names: [] }, 'names'], ['data/map', { what: 'read', personId, names: Array(11).fill('a') }, 'names'],
      ['data/map', { what: 'read', personId, names: [1] }, 'names'], ['data/map', { what: 'read', personId, names: ['a'], orgId: a.x.A }, 'orgId'],
      ['data/ask-across', { ...question('select 1'), id: 'x' }, 'id'], ['data/ask-across', question(''), 'question'], ['data/ask-across', question('x'.repeat(6_001)), 'question'], ['data/ask-across', { ...question('select 1'), sessionId: undefined }, 'sessionId'],
      ['data/ask-across', { ...question('select 1'), connection: 'CRM' }, 'connection'], ['data/ask-across', question('select 1', { title: 'a \u202e b' }), 'title'], ['data/ask-across', question('select 1', { from: 'door:slack' }), 'from'],
    ]
    for (const [path, body, field] of wrong) {
      const res = await a.x.runner(own)(path, body)
      expect([path, field, res.status]).toEqual([path, field, 400])
      expect(await res.text()).toContain(field)
    }
    for (const path of ['data/map', 'data/ask-across'] as const) {
      expect([path, (await a.x.runner(own)(path, question('x'.repeat(1_100_000)))).status]).toEqual([path, 413])
      const signedOut = await a.x.api.request(`/internal/v1/runner/${path}`, { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(question(ONE_SOURCE)) })
      expect([path, signedOut.status]).toEqual([path, 401])
    }
  })
})

describe('while a question runs', () => {
  const stopped = { state: 'stopped', rows: null }
  const isQuiet = async () => {
    const until = Date.now() + 10_000
    for (;;) {
      const all = await Promise.all([a.crmShop, a.erpShop].map(async ({ admin, reader }) => (await admin.query(`select count(*)::int as n from pg_stat_activity where state = 'active' and usename = $1`, [reader])).rows[0].n as number))
      if (all.every((n) => n === 0)) return
      expect([all, Date.now() < until]).toEqual([expect.anything(), true])
      await Bun.sleep(25)
    }
  }
  test('lines come, and the answer is the last one', async () => {
    const res = await a.x.runner(own)('data/ask-across', question(ONE_SOURCE))
    expect(res.headers.get('content-type')).toBe(DATA_LINES_TYPE)
    expect((await lines(res)).map(({ line }) => line)).toEqual(['wait', 'answer'])
  })
  test('the runner that goes away stops all of its parts, and the record says it', async () => {
    const id = Bun.randomUUIDv7()
    const release = await a.hold(a.erpShop)
    const reader = (await a.x.runner(own)('data/ask-across', question(TURNOVER_OF_OPEN, { id }))).body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('{"line":"wait"}\n')
    await a.runsIn(id, 'ERP')
    await reader.cancel()
    await isQuiet()
    await release()
    for (const until = Date.now() + 10_000; (await a.record(id))!.state === 'running'; await Bun.sleep(25)) expect(Date.now()).toBeLessThan(until)
    expect(await a.record(id)).toMatchObject({ state: 'stopped', reason: 'stopped', rows: null })
    expect((await answerTo(ONE_SOURCE)).state).toBe('ok')
  }, 30_000)
  test('a person who is let out of the workspace, and a workspace that is deleted, get no rows any more', async () => {
    for (const [name, end] of [
      ['let out', (id: string) => a.sql`delete from workspace_access where workspace_id = ${id}`],
      ['deleted', (id: string) => a.sql`update workspaces set state = 'deleting', desired_state = 'deleted' where id = ${id}`],
    ] as const) {
      const theirs = await a.x.workspace()
      const id = Bun.randomUUIDv7()
      const release = await a.hold(a.erpShop)
      const answer = answerTo(TURNOVER_OF_OPEN, { workspace: theirs, id })
      await a.runsIn(id, 'ERP')
      await end(theirs)
      expect([name, await answer]).toMatchObject([name, stopped])
      await isQuiet()
      await release()
      expect([name, await askIt(ONE_SOURCE, { workspace: theirs })]).toEqual([name, { line: 'no', why: 'no_right' }])
      expect([name, await search('turnover', { workspace: theirs })]).toEqual([name, NO_MAP])
    }
  }, 30_000)
  test('a chat that somebody outside reads gets no rows that are only those of its person', async () => {
    await a.set(a.crm, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'accounts', sees: 'own', column: 'region', is: 'field', field: 'region' }, { schema: 'sales', name: 'complaints', sees: 'all', column: null, is: null, field: null }] } })
    await a.fields(a.editor, { region: ['North'] })
    expect(await answerTo(BY_REGION, { from: ['door:slack'] })).toMatchObject({ state: 'refused', reason: 'part', message: expect.not.stringContaining('you have none'), rows: null })
    expect(await answerTo(BY_REGION)).toMatchObject({ state: 'ok', message: null })
    // of what everybody may see it gets all
    expect((await answerTo(ONE_SOURCE, { from: ['door:slack'] })).state).toBe('ok')
  })
})

test('no word of a question, of the map or of a row stands in a log line', async () => {
  const { logger, lines: said } = createCapturingLogger({ env: 'test', version: 'test' })
  const handlers = acrossRunnerHandlers({ ...a.x.w.deps, logger }, { ...a.x.env, log: logger })
  const principal = { kind: 'runner', runnerInstanceId: own, orgId: a.x.A, workspaceId: own, homeWorkspaceId: own, credentialId: 'c', credential: 'session' }
  const ctx = { principal, log: logger, signal: new AbortController().signal, responseHeaders: new Headers() }
  const of = handlers['runner.dataAskAcross'] as unknown as { handle(ctx: object, input: object): Promise<{ body: ReadableStream<Uint8Array> }> }
  for (const text of ['select count(*) as n from invoice where amount = 4711.99', 'select count(*) as n from invoice where colour = 4711.99']) await new Response((await of.handle(ctx, { body: question(text, { title: 'a secret title' }) })).body).text()
  const all = said.map((line) => JSON.stringify(line)).join('\n')
  expect(all).toContain('data.session_asked_across')
  expect(all).not.toMatch(/4711|colour|secret title|invoice|ERP/i)
})
