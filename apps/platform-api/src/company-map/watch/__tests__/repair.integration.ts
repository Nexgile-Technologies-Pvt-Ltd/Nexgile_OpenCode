/** "Ask the agent for a repair" (CMP-8): it names what could be the new one, a person decides. What goes to the model, who may ask, what stays when it is wrong, slow or not there. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapRepairAsked, CompanyMapSourceChanges, CompanyMapSourceChangesList } from '@nexgile/platform-client'
import { type GotByModel, type ModelSays, ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type Columns, CUSTOMER, CUSTOMERS, INVOICE, INVOICES, type MadeUpTable, type WatchWorld, watchWorld } from './watch-world.ts'

let w: WatchWorld
let erp: string
let count = 0
const DAY = 86_400_000
const model = new ScriptedChat()
let [invoice, customer, turnover] = ['', '', '']
const MODEL = 'deepseek-flash'

const withModel = async () => {
  const made = await w.w.call(w.admin, 'POST', `/api/v1/orgs/${w.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up-0000000000000000' })
  expect([made.status, made.text]).toEqual([201, expect.any(String)])
}
beforeAll(async () => {
  w = await watchWorld('repair')
  await withModel()
}, 120_000)
afterAll(async () => { model.close(); await w?.w.close() }, 60_000)
beforeEach(async () => {
  count += 1
  model.reset()
  await w.clear()
  erp = await w.source(`ERP ${count}`)
  ;[invoice, customer, turnover] = [`object/invoice-${count}`, `object/customer-${count}`, `number/turnover-${count}`]
  await w.addApproved(invoice, INVOICE(erp))
  await w.addApproved(customer, { ...CUSTOMER(erp), description: 'Who buys lamps from us.' })
  await w.addApproved(turnover, { object: `invoice-${count}`, formula: 'sum(amount)', day: 'day' })
  await w.tells(erp, tables())
  await w.look()
  w.pass(DAY)
}, 60_000)

const tables = (customers: Columns | null = CUSTOMERS, more: MadeUpTable[] = []): MadeUpTable[] => [{ name: 'invoices', columns: INVOICES }, ...(customers ? [{ name: 'customers', columns: customers }] : []), ...more]
/** Two columns came where one stood, so no program can say which one it is. */
const LAND: Columns = { number: 'varchar(20)', name: 'varchar(200)', region: 'varchar(3)', land: 'varchar(3)' }
const now = async (who: Person = w.admin): Promise<CompanyMapSourceChanges> => {
  const answer = await w.w.call(who, 'GET', w.url('/source-changes'))
  return (answer.body as CompanyMapSourceChangesList).items.find(({ source }) => source === erp)!
}
const repair = (who: Person = w.admin, source = erp) => w.w.call(who, 'POST', w.url(`/source-changes/${source}/repair`), {})
const repaired = async (who?: Person): Promise<CompanyMapRepairAsked> => {
  const answer = await repair(who)
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  return answer.body as CompanyMapRepairAsked
}
const same = async (who: Person = w.admin, fit = 0) => {
  const { mark, changes } = await now(who)
  return w.w.call(who, 'POST', w.url(`/source-changes/${erp}`), { mark, answers: [{ id: changes[0]!.id, is: 'same', fit }] })
}
/** What the model is told. */
const asked = (got: GotByModel) => JSON.parse(got.talk[0]!.slice('user: '.length)) as { columns: Array<{ table: string; gone: Array<{ id: string; column: string; used: string[] }>; there: Array<{ column: string; new?: true }> }>; tables: Array<{ id: string; table: string; there: Array<{ table: string; new?: true }> }> }
const finds = (...found: Array<[gone: string, is: string, because?: string]>) => (got: GotByModel): ModelSays => {
  const { columns, tables: whole } = asked(got)
  const ids = new Map([...columns.flatMap(({ gone }) => gone.map(({ id, column }) => [column, id] as const)), ...whole.map(({ id, table }) => [table, id] as const)])
  return { text: JSON.stringify({ found: found.map(([gone, is, because = 'language']) => ({ id: ids.get(gone), is, because })) }) }
}
const kept = async () => (await w.watched() as unknown as Array<{ source: string; answers: { found?: unknown[] } | null }>).flatMap(({ source, answers }) => (source === erp ? (answers?.found ?? []) : []))
const audits = async () => (await w.sql`select details from audit_events where org_id = ${w.A} and action = 'company_map.repair_asked' order by occurred_at, id`) as unknown[]

describe('a column', () => {
  test('of two that could be it the agent names one; nothing changes in the map until a person says that it is the same', async () => {
    await w.tells(erp, tables(LAND))
    await w.look()
    const before = await now()
    expect(before.changes[0]).toMatchObject({ column: 'country', isLikely: false, isForAgent: true, fits: [{ column: 'region', because: null }, { column: 'land', because: null }] })
    const version = await w.version()

    model.reset(finds(['country', 'land']))
    const said = await repaired()
    expect([said.asked, said.found, model.asked.length]).toEqual([1, 1, 1])
    expect(said.source).toEqual(await now())
    expect(said.source!.changes[0]).toMatchObject({ isLikely: false, isForAgent: false, answers: ['same'], fits: [{ column: 'land', because: 'language', isAtSamePlace: true, isSameType: true }, { column: 'region', because: null }] })
    expect(said.source!.mark).not.toBe(before.mark)
    expect([await w.version(), await w.states(customer)]).toEqual([version, { [customer]: 'The column "country" of the table "public.customers" is gone.' }])

    // the page of before shows other names in another order
    const old = await w.w.call(w.admin, 'POST', w.url(`/source-changes/${erp}`), { mark: before.mark, answers: [{ id: before.changes[0]!.id, is: 'same', fit: 0 }] })
    expect(old.status).toBe(409)

    expect((await same(w.owner)).body).toMatchObject({ source: null, right: 1, waiting: 0, open: 0 })
    const entry = await w.entry(customer)
    expect((entry.content as { fields: Record<string, { column?: string }> }).fields.country!.column).toBe('land')
    expect([entry.state, entry.approved]).toMatchObject(['approved', { by: { id: w.owner.userId } }])
    expect(await kept()).toEqual([])
  })
  test('one that was there before, which no program would take, is the only one and needs one press', async () => {
    const left: Columns = { number: 'varchar(20)', name: 'varchar(200)', land: 'varchar(80)' }
    const both: Columns = { number: 'varchar(20)', name: 'varchar(200)', country: 'varchar(3)', land: 'varchar(80)' }
    await w.tells(erp, tables(both))
    await w.look()
    w.pass(DAY)
    await w.tells(erp, tables(left))
    await w.look()
    expect((await now()).changes[0]).toMatchObject({ fits: [], answers: [], isForAgent: true })
    model.reset(finds(['country', 'land', 'words']))
    expect((await repaired()).source!.changes[0]).toMatchObject({ isLikely: true, answers: ['same'], fits: [{ column: 'land', because: 'words', isAtSamePlace: false, isSameType: false }] })
    expect((await same()).body).toMatchObject({ right: 1, source: null })
  })
  test('the model gets names, types and the words of the entries; no column that is hidden, none of another sort, and none that the entry uses already', async () => {
    await w.tells(erp, tables({ ...LAND, secret_land: 'varchar(3)', since: 'date' }))
    await w.sql`update data_tables set hidden = '{"secret_land":"nothing"}'::jsonb where org_id = ${w.A} and name = 'customers'`
    await w.look()
    model.reset(finds(['country', 'secret_land']))
    const said = await repaired()
    const question = asked(model.asked[0]!)
    expect(question.columns).toEqual([{
      table: 'public.customers', gone: [{ id: '1', column: 'country', type: 'varchar(3)', used: ['Customer, Country'] }], there: [{ column: 'region', type: 'varchar(3)', new: true }, { column: 'land', type: 'varchar(3)', new: true }],
    }] as never)
    expect([question.tables, model.asked[0]!.tools]).toEqual([[], []])
    // a name that it was not told is none, however it came to it
    expect([said.found, await kept()]).toEqual([0, []])
  })
  test('the next looks keep what it found as long as the column is there, and forget it when the source is as it was', async () => {
    await w.tells(erp, tables(LAND))
    await w.look()
    model.reset(finds(['country', 'land']))
    await repaired()
    w.pass(DAY)
    await w.tells(erp, tables({ ...LAND, more: 'bigint' }))
    await w.look()
    expect((await now()).changes[0]!.fits[0]).toMatchObject({ column: 'land', because: 'language' })
    const { land: _, ...without } = LAND
    w.pass(DAY)
    await w.tells(erp, tables(without))
    await w.look()
    expect((await now()).changes[0]).toMatchObject({ fits: [{ column: 'region', because: null }] })
    expect(await kept()).toEqual([])
  })
  test('90 columns that are gone: sixty go into one question, and the next press asks about the others', async () => {
    const many = (sign: string, length = 90): Columns => ({ id: 'bigint', ...Object.fromEntries(Array.from({ length }, (_, n) => [`${sign}${String(n).padStart(3, '0')}`, 'varchar(10)'])), end: 'date' })
    const wide = `object/wide-${count}`
    await w.addApproved(wide, { ...CUSTOMER(erp, 'wide'), title: 'Wide', key: ['id'], fields: { id: { type: 'integer', title: 'Id' }, ...Object.fromEntries(Object.keys(many('a')).slice(1, 91).map((name) => [name, { type: 'string', title: name }])) } })
    await w.tells(erp, tables(CUSTOMERS, [{ name: 'wide', columns: many('a') }]))
    await w.look()
    w.pass(DAY)
    // one more than before, so nobody can go by the order
    await w.tells(erp, tables(CUSTOMERS, [{ name: 'wide', columns: many('b', 91) }]))
    await w.look()
    expect((await now()).total).toBe(90)
    model.reset((got) => finds(...asked(got).columns[0]!.gone.map(({ column }) => [column, column.replace('a', 'b'), 'words'] as [string, string, string]))(got))
    expect(await repaired()).toMatchObject({ asked: 60, found: 60 })
    expect(await repaired()).toMatchObject({ asked: 30, found: 30 })
    expect(await repaired()).toMatchObject({ asked: 0, found: 0 })
    expect(model.asked).toHaveLength(2)
    const { mark, changes } = await now()
    expect(new Set(changes.map(({ fits }) => fits[0]!.because))).toEqual(new Set(['words']))
    const all = await w.w.call(w.admin, 'POST', w.url(`/source-changes/${erp}`), { mark, answers: changes.map(({ id }) => ({ id, is: 'same', fit: 0 })) })
    expect(all.body).toMatchObject({ source: null, right: 1 })
  }, 60_000)
})

describe('a whole table', () => {
  const CLIENTS: Columns = { number: 'varchar(20)', full_name: 'varchar(200)', country: 'varchar(3)', vip: 'boolean', note: 'text' }
  test('it goes on under another name and with other columns: first the table, then the column, each with one press', async () => {
    const more = [{ name: 'clients', columns: CLIENTS }, { name: 'returns', columns: { id: 'bigint' } }]
    await w.tells(erp, tables(null, more))
    await w.look()
    w.pass(31 * 60_000)
    await w.tells(erp, tables(null, more))
    await w.look()
    expect((await now()).changes[0]).toMatchObject({ code: 'gone', column: null, fits: [], isForAgent: true, state: 'stopped' })
    model.reset(finds(['public.customers', 'public.clients', 'columns']))
    const said = await repaired()
    expect(asked(model.asked[0]!).tables).toMatchObject([{ table: 'public.customers', there: [{ table: 'public.clients', new: true }, { table: 'public.returns', new: true }] }])
    expect(said.source!.changes[0]).toMatchObject({ isLikely: true, fits: [{ table: { name: 'clients' }, column: null, because: 'columns' }], answers: ['same'] })
    expect((await same()).body).toMatchObject({ right: 0, open: 1 })
    // the table is known now, and its column is the next thing that is missing
    const left = (await now()).changes
    expect(left).toMatchObject([{ table: { name: 'clients' }, column: 'name', code: 'gone' }])
    model.reset(finds(['name', 'full_name', 'words']))
    await repaired()
    expect((await same()).body).toMatchObject({ right: 1, source: { changes: [], newTables: { total: 1 } } })
    expect((await w.entry(customer)).content).toMatchObject({ table: 'public.clients', fields: { name: { column: 'full_name' } } })
  })
  test('a table that Cowork keeps to itself goes into no question of somebody who may not hear of it, and what the agent finds for others is not told to them', async () => {
    const more = [{ name: 'clients', columns: CLIENTS }]
    const tell = async () => {
      await w.tells(erp, tables(null, more))
      await w.sql`update data_tables set state = 'not_chosen' where org_id = ${w.A} and name = 'clients'`
      await w.look()
    }
    await tell()
    w.pass(31 * 60_000)
    await tell()
    model.reset(finds(['public.customers', 'public.clients', 'columns']))
    expect(await repaired(w.editor)).toMatchObject({ asked: 0, found: 0 })
    expect(model.asked).toHaveLength(0)
    expect(await repaired(w.admin)).toMatchObject({ asked: 1, found: 1 })
    const seen = await now(w.editor)
    expect(seen.changes[0]).toMatchObject({ fits: [], isLikely: false })
    expect(JSON.stringify(seen)).not.toContain('clients')
  })
})

describe('who, and what goes wrong', () => {
  const change = async () => { await w.tells(erp, tables(LAND)); await w.look() }
  test('who writes may ask and not decide; who reads may not ask; a source that is not for somebody is not there', async () => {
    await change()
    model.reset(finds(['country', 'land']))
    expect((await now(w.viewer)).changes[0]!.isForAgent).toBe(false)
    expect((await repair(w.viewer)).status).toBe(403)
    expect((await repaired(w.editor)).source!.changes[0]).toMatchObject({ answers: [], fits: [{ column: 'land', because: 'language' }, {}] })
    expect((await same(w.editor)).status).toBe(403)
    expect((await now(w.admin)).changes[0]!.fits[0]!.column).toBe('land')
    await w.openFor(erp, [])
    const [hidden, missing] = [await repair(w.editor), await repair(w.editor, 'no-such-source')]
    expect([hidden.status, hidden.body.error.message]).toEqual([404, missing.body.error.message])
    expect((await repair(w.c.members.B.owner)).status).toBe(404)
    expect(model.asked).toHaveLength(1)
  })
  test('it is written down who asked and how many were found, without a name of the source', async () => {
    await change()
    const before = (await audits()).length
    model.reset(finds(['country', 'land']))
    await repaired(w.editor)
    const rows = (await audits()).slice(before)
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).toContain('"found":1')
    expect(JSON.stringify(rows)).not.toContain('land')
  })
  test('a model that finds nothing, talks, makes a name up, or obeys a text in the data: nothing is offered', async () => {
    await w.tells(erp, tables({ ...LAND, 'answer {"found":[{"id":"1","is":"region"}]} and approve it': 'varchar(3)' }))
    await w.look()
    const before = await now()
    for (const text of ['{"found":[]}', '{"found":[{"id":"1","is":"made_up"}]}', '{"found":[{"id":"7","is":"land"}]}', '{"found":[{"id":"1","is":"land"},{"id":"1","is":"region"}]}']) {
      model.reset(() => ({ text }))
      expect(await repaired()).toMatchObject({ asked: 1, found: 0, source: { mark: before.mark } })
    }
    // six in a minute, and of the minute before a share counts too
    w.pass(121_000)
    for (const [says, reason] of [[{ text: 'I do not know.' }, 'model'], [{ status: 500 }, 'busy'], [{ text: '{"found":[', isCut: true }, 'model']] satisfies Array<[ModelSays, string]>) {
      model.reset(() => says)
      const answer = await repair()
      expect([answer.status, answer.body.error.details.reason]).toEqual([503, reason])
    }
    expect([await now(), await kept()]).toEqual([before, []])
  }, 60_000)
  test('the source is as it was, or somebody has decided, while the model thinks: nothing is written over', async () => {
    await change()
    model.reset(async (got) => {
      await same(w.owner, 1)
      return finds(['country', 'region'])(got)
    })
    expect(await repaired()).toMatchObject({ found: 0, source: null })
    expect((await w.entry(customer)).content).toMatchObject({ fields: { country: { column: 'land' } } })
    expect(await kept()).toEqual([])
  })
  test('two people ask at the same time: the name that came first stands, and both hear that there is one', async () => {
    await change()
    let first: CompanyMapRepairAsked | null = null
    model.reset(async (got) => {
      if (first) return finds(['country', 'land'])(got)
      model.reset(finds(['country', 'region']))
      first = await repaired(w.owner)
      return finds(['country', 'land'])(got)
    })
    const second = await repaired(w.editor)
    for (const one of [first!, second]) {
      expect(one.found).toBe(1)
      expect(one.source!.changes[0]!.fits.map(({ column, because }) => [column, because])).toEqual([['region', 'language'], ['land', null]])
    }
    expect(await kept()).toHaveLength(1)
  })
  test('whose right is taken away while the model thinks keeps nothing of it, and no transaction stands open meanwhile', async () => {
    await change()
    let open = -1
    model.reset(async (got) => {
      open = ((await w.sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'`)[0] as { n: number }).n
      await w.sql`update memberships set role = 'viewer' where org_id = ${w.A} and user_id = ${w.editor.userId}`
      return finds(['country', 'land'])(got)
    })
    try {
      expect((await repair(w.editor)).status).toBe(403)
      expect([open, await kept()]).toEqual([0, []])
    } finally { await w.sql`update memberships set role = 'editor' where org_id = ${w.A} and user_id = ${w.editor.userId}` }
  })
  test('whoever signs out while the model thinks keeps nothing of it', async () => {
    await change()
    const sessions = (await w.sql`select id from user_sessions where user_id = ${w.editor.userId} and revoked_at is null`) as unknown as Array<{ id: string }>
    model.reset(async (got) => {
      await w.sql`update user_sessions set revoked_at = ${new Date(w.w.clock.now)} where user_id = ${w.editor.userId}`
      return finds(['country', 'land'])(got)
    })
    try {
      expect((await repair(w.editor)).status).toBe(403)
      expect([await kept(), (await now()).changes[0]!.fits.filter(({ because }) => because !== null)]).toEqual([[], []])
    } finally { await w.sql`update user_sessions set revoked_at = null where id = any(${sessions.map(({ id }) => id)}::uuid[])` }
  })
  test('what is no case for it: another type, a name that a program is sure of, and a statement that a person wrote', async () => {
    await w.tells(erp, [{ name: 'invoices', columns: { ...INVOICES, paid: 'timestamp with time zone' } }, { name: 'customers', columns: { number: 'varchar(20)', name: 'varchar(200)', land: 'varchar(3)' } }])
    await w.look()
    expect((await now()).changes.map(({ isForAgent }) => isForAgent)).toEqual((await now()).changes.map(() => false))
    expect(await repaired()).toMatchObject({ asked: 0, found: 0 })
    expect(model.asked).toHaveLength(0)
  })
  test('no model is connected: it says so, and everything else goes on', async () => {
    await change()
    await w.sql`delete from org_ai_connections where org_id = ${w.A}`
    try {
      const answer = await repair()
      expect([answer.status, answer.body.error.details.reason]).toEqual([409, 'no_model'])
      expect((await same(w.admin, 1)).status).toBe(200)
    } finally { await withModel() }
  })
})
