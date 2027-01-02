/** ONE-5 (#2445): the page's own routes over real databases: what each person sees of the fields, who has them counted, who gets the records, and what nobody gets. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ownProcess } from '@nexgile/agent-runtime/own-process'
import { DIFFER_PROCESS } from '@nexgile/data-across/differ'
import { MAP_LEADS_ROUTES, MapFieldDifferences, MapThingFields } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { FIELDS_JOB } from '../jobs.ts'
import { listDifferences } from '../view.ts'
import { CLIENTS, type ClientsWorld, clientsWorld, crmNo, PLANTED } from './clients-world.ts'

let w: ClientsWorld
beforeAll(async () => { w = await clientsWorld() }, 120_000)
afterAll(async () => { await w?.close() }, 60_000)

const inBoth = CLIENTS - PLANTED.onlyInCrm
const at = (rest = '', orgId = w.a.x.A) => `/api/v1/orgs/${orgId}/company-map/things/client/fields${rest}`
const call = (who: Person, method: string, rest = '', body?: unknown) => w.a.x.api.call(who, method, at(rest), body)
const view = async (who: Person = w.a.editor) => { const { status, body, text } = await call(who, 'GET'); expect([status, text.slice(0, 300)]).toEqual([200, expect.any(String)]); return MapThingFields.parse(body) }
const list = async (field: string, body: object = {}, who: Person = w.a.editor) => { const { status, body: found, text } = await call(who, 'POST', `/${field}/differences`, body); expect([status, text.slice(0, 300)]).toEqual([200, expect.any(String)]); return MapFieldDifferences.parse(found) }
const field = (of: MapThingFields, name: string) => of.fields.find((one) => one.field === name)
const jobs = async () => Number((await w.a.sql`select count(*)::int as n from jobs where kind = ${FIELDS_JOB}`)[0]!.n)
const change = async (content: Record<string, unknown>) => {
  const now = await w.a.map(w.a.editor, 'GET', '/entries/thing/client')
  await w.a.map(w.a.editor, 'PUT', '/entries/thing/client', { revision: now.revision, content: { ...now.content, ...content } })
}

describe('what the page shows', () => {
  test('before anybody has counted: who leads, who has not decided, and that the numbers are on their way', async () => {
    const seen = await view()
    expect(seen).toMatchObject({ counts: true, systems: [{ part: 'crm', name: 'CRM' }, { part: 'erp', name: 'ERP' }], counted: null, isCounting: true, why: null, may: { decide: true, count: true, list: true } })
    expect(seen.fields.map(({ title, parts, state }) => [title, parts.join(' '), state])).toEqual([
      ['Name', 'crm erp', 'decided'], ['Country', 'erp crm', 'decided'], ['Person in charge', 'crm erp', 'open'], ['Phone', 'crm', 'only'], ['Discount', 'crm erp', 'open'], ['Credit limit', 'erp', 'only'],
    ])
    expect(field(seen, 'in_charge')).toMatchObject({ numbers: null, proposal: { part: 'crm', reason: { why: 'entered' }, but: null } })
  })
  test('after it: the numbers, and what the program proposes out of them', async () => {
    expect(await w.count()).toBe('counted')
    const seen = await view()
    expect(seen).toMatchObject({ isCounting: false, counted: { at: new Date(w.a.x.w.clock.now).toISOString(), things: CLIENTS, part: null } })
    expect(field(seen, 'name')!.numbers).toEqual({ compared: inBoth, differ: PLANTED.name, spelling: PLANTED.spelling, apart: 0, empty: 0 })
    expect(field(seen, 'country')!.numbers).toEqual({ compared: inBoth - PLANTED.countryEmpty, differ: PLANTED.country, spelling: 0, apart: 0, empty: PLANTED.countryEmpty + PLANTED.onlyInCrm })
    // of the hundred that differ seventy were changed in the CRM last
    expect(field(seen, 'in_charge')!.proposal).toEqual({ part: 'crm', reason: { why: 'newer', times: PLANTED.newerInCrm, of: PLANTED.inCharge }, but: null })
    expect([field(seen, 'phone')!.numbers, field(seen, 'phone')!.proposal]).toEqual([null, null])
  })
  test('a decision is a change of the entry: it waits until somebody else approves it, and then it counts', async () => {
    await change({ leads: { name: 'crm', country: 'erp', in_charge: 'erp' } })
    expect(field(await view(), 'in_charge')).toMatchObject({ state: 'open', parts: ['crm', 'erp'], waits: 'erp' })
    // whoever only reads hears of what counts
    expect(field(await view(w.a.owner), 'country')).not.toHaveProperty('waits')
    await w.a.approve('thing/client')
    const seen = field(await view(), 'in_charge')
    // the numbers of two systems hold, whoever leads
    expect(seen).toMatchObject({ state: 'decided', parts: ['erp', 'crm'], numbers: { differ: PLANTED.inCharge } })
    expect(seen).not.toHaveProperty('waits')
    await change({ leads: { name: 'crm', country: 'erp' } })
    await w.a.approve('thing/client')
  })
  test('another text of one of its systems is approved: the numbers are on their way again, and nobody reads that nobody has ever counted', async () => {
    await w.a.change('object/erp-client', { description: 'Who buys on account.' })
    expect(await view()).toMatchObject({ isCounting: true, counted: null, why: null })
    await w.look()
    expect(await w.count()).toBe('counted')
    expect(await view()).toMatchObject({ isCounting: false, counted: { things: CLIENTS } })
  })
})

describe('counting again', () => {
  test('pressed twice at once it is counted once', async () => {
    const before = await jobs()
    const all = await Promise.all([1, 2, 3].map(() => call(w.a.editor, 'POST', '/count', {})))
    expect(all.map(({ status }) => status)).toEqual([200, 200, 200])
    expect([(await jobs()) - before, (await view()).isCounting]).toEqual([1, true])
    expect(await w.count()).toBe('counted')
    expect((await view()).isCounting).toBe(false)
  })
})

describe('the records', () => {
  test('are those that were planted, with both values, and only those of the kinds that were asked for', async () => {
    const found = await list('in_charge', { most: 5 })
    expect(found).toMatchObject({ parts: [{ part: 'crm', name: 'CRM' }, { part: 'erp', name: 'ERP' }], leads: null, all: PLANTED.inCharge, part: null, why: null })
    expect(found.items).toEqual(Array.from({ length: 5 }, (_, n) => ({ key: [crmNo(n + 1)], label: `Client ${n + 1} GmbH`, is: 'different', values: [`Person ${(n + 1) % 9}`, 'Somebody else'], newest: 'crm' })))
    const names = await list('name', { kinds: ['spelling'], most: 1_000 })
    expect([names.all, names.items.length, names.items[0]!.values, names.leads]).toEqual([PLANTED.spelling, PLANTED.spelling, ['Client 51 GmbH', 'CLIENT  51 GMBH'], 'crm'])
    expect((await list('country', { most: 1_000 })).items.map(({ key }) => key[0]).toSorted()).toEqual(Array.from({ length: PLANTED.country }, (_, n) => crmNo(n + 1)))
  })
  test('are read for this person and kept nowhere', async () => {
    await w.a.sql`delete from data_questions`
    await list('in_charge')
    const asked = await w.a.sql`select distinct user_id as "userId", title, state from data_questions`
    expect(asked.map((row: object) => ({ ...row }))).toEqual([{ userId: w.a.editor.userId, title: 'The records that differ: Person in charge', state: 'ok' }])
    const tables = (await w.a.sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as unknown as Array<{ name: string }>
    for (const { name } of tables) expect([name, (await w.a.sql`select count(*)::int as n from ${w.a.sql(name)} t where t::text like '%Somebody else%' or t::text like '%K-0000%'`)[0]!.n]).toEqual([name, 0])
  }, 60_000)
  test('a source that is away: no list, and why', async () => {
    await w.a.set(w.a.erp, { isPaused: true })
    expect(await list('in_charge')).toMatchObject({ items: [], all: 0, why: { reason: 'away', said: expect.stringMatching(/^"ERP" gave no answer\. .+/) } })
    await w.a.set(w.a.erp, { isPaused: false })
  })
})

describe('who', () => {
  test('a right too few, another organisation, a wrong body and nobody signed in', async () => {
    const { viewer, editor, admin } = w.a
    // a viewer may ask no database, so there is no thing over two of them
    expect((await call(viewer, 'GET')).status).toBe(404)
    for (const rest of ['/count', '/name/differences']) { const { status, body } = await call(viewer, 'POST', rest, {}); expect([rest, status, body.error.code]).toEqual([rest, 403, 'forbidden']) }
    for (const { method } of Object.values(MAP_LEADS_ROUTES)) for (const rest of method === 'GET' ? [''] : ['/count', '/name/differences']) expect([rest, (await call(w.a.x.outsider, method, rest, method === 'GET' ? undefined : {})).status]).toEqual([rest, 404])
    for (const body of [{ kinds: [] }, { kinds: ['all'] }, { most: 0 }, { most: 50_001 }, { more: true }]) expect([body, (await call(editor, 'POST', '/name/differences', body)).status]).toEqual([body, 400])
    expect((await call(editor, 'POST', '/count', { now: true })).status).toBe(400)
    for (const name of ['phone', 'no', 'nothing', '__proto__', "name'; drop table x; --"]) expect([name, (await call(admin, 'POST', `/${encodeURIComponent(name)}/differences`, {})).status]).toEqual([name, 404])
    expect((await w.a.x.api.call(editor, 'GET', at().replace('client', 'nobody'))).status).toBe(404)
  })
  test('whoever may not ask the ERP: one system, no number, no word about another one', async () => {
    await w.a.set(w.a.erp, { audience: { of: 'people', people: [w.a.owner.userId] } })
    const { body, text } = await call(w.a.editor, 'GET')
    const seen = MapThingFields.parse(body)
    expect(seen).toMatchObject({ systems: [{ part: 'crm', name: 'CRM' }], counted: null, isCounting: false, why: null, may: { decide: false, count: false } })
    expect(seen.fields.map(({ title, state, numbers }) => [title, state, numbers])).toEqual([['Name', 'only', null], ['Country', 'elsewhere', null], ['Person in charge', 'only', null], ['Phone', 'only', null], ['Discount', 'only', null]])
    expect(text).not.toMatch(/erp/i)
    expect((await call(w.a.editor, 'POST', '/name/differences', {})).status).toBe(404)
    expect((await call(w.a.editor, 'POST', '/count', {})).status).toBe(409)
    await w.a.set(w.a.erp, { audience: { of: 'everyone', people: [] } })
  })
  test('whoever loses the right while the records are read gets none of them', async () => {
    const { erp, editor, x } = w.a
    const everyone = { audience: { of: 'everyone', people: [] }, rows: { by: 'everyone', tables: [] }, hidden: [] } as never
    const asks = (during?: Parameters<typeof w.a.set>[1]) => listDifferences(w.env, x.A, editor.userId, { entryId: 'client', field: 'country' }, { kinds: ['different'], most: 10 }, AbortSignal.timeout(20_000), during && {
      own: { async run(...given) { await w.a.set(erp, during); return ownProcess(DIFFER_PROCESS).run(...given) } },
    })
    expect((await asks()).items).toHaveLength(10)
    const clients = { schema: 'sales', table: 'debtors_of_clients' }
    for (const during of [
      { audience: { of: 'people', people: [w.a.owner.userId] } },
      { rows: { by: 'column', tables: [{ schema: 'sales', name: clients.table, sees: 'own', column: 'country', is: 'field', field: 'country' }] } },
      { hidden: [{ ...clients, column: 'country', shown: 'nothing' }] },
    ] as Array<Parameters<typeof w.a.set>[1]>) {
      expect([during, await asks(during).then(() => 'a list', (error: { code?: string }) => error.code)]).toEqual([during, 'forbidden'])
      await w.a.set(erp, everyone)
    }
    // what has nothing to do with it does not take it away
    expect((await asks({ about: 'Another sentence.' } as never)).items).toHaveLength(10)
  })
  test('whoever gets only some rows of one of them sees no number and no record', async () => {
    await w.a.set(w.a.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'debtors_of_clients', sees: 'own', column: 'country', is: 'field', field: 'country' }] } })
    const seen = await view()
    expect([seen.counted, seen.fields.every(({ numbers }) => numbers === null), seen.may.count]).toEqual([null, true, false])
    expect(await list('name')).toMatchObject({ all: 0, items: [], why: { reason: 'nothing' } })
    await w.a.set(w.a.erp, { rows: { by: 'everyone', tables: [] } } as never)
  })
  test('a hidden column has no number and no record', async () => {
    await w.a.set(w.a.erp, { hidden: [{ schema: 'sales', table: 'debtors_of_clients', column: 'in_charge', shown: 'nothing' }] })
    const seen = await view()
    expect([field(seen, 'in_charge')!.numbers, field(seen, 'name')!.numbers?.differ]).toEqual([null, PLANTED.name])
    expect(await list('in_charge')).toMatchObject({ all: 0, items: [], why: { reason: 'nothing' } })
    await w.a.set(w.a.erp, { hidden: [] })
  })
  test('a field that the map keeps from every question in one system alone: whoever decides hears where', async () => {
    const said = async () => (await view()).fields.flatMap((one) => (one.kept ? [[one.field, one.kept]] : []))
    const keep = async (key: 'object/crm-client' | 'object/erp-client', isKept: boolean) => {
      const now = await w.a.map(w.a.editor, 'GET', `/entries/${key}`)
      await w.a.map(w.a.editor, 'PUT', `/entries/${key}`, { revision: now.revision, content: { ...now.content, fields: { ...now.content.fields, in_charge: { ...now.content.fields.in_charge, agents_may: isKept ? 'never' : ['show', 'group', 'join'] } } } })
      await w.a.approve(key)
    }
    expect(await said()).toEqual([])
    await keep('object/erp-client', true)
    expect(await said()).toEqual([['in_charge', ['erp']]])
    // in both of them: no decision opens it
    await keep('object/crm-client', true)
    expect(await said()).toEqual([])
    await keep('object/crm-client', false)
    await keep('object/erp-client', false)
    expect(await said()).toEqual([])
  })
  test('with the switch off every route says so', async () => {
    await w.a.flag('cloud.company_map', false)
    for (const [method, rest] of [['GET', ''], ['POST', '/count'], ['POST', '/name/differences']] as const) {
      const { status, body } = await call(w.a.admin, method, rest, method === 'GET' ? undefined : {})
      expect([rest, status, body.error.code]).toEqual([rest, 403, 'feature_disabled'])
    }
    await w.a.flag('cloud.company_map', true)
  })
})
