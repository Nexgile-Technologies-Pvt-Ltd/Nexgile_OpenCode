/** Which columns somebody sees in the table of the runs, and how a view arranges it (SEE-2, #2195), through HTTP. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { giveRole, takeRole } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { COLUMN_IDS, COLUMNS } from '../runs/columns.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
let program: Program
let builder: TestCaller
let employee: TestCaller

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start({ parts: () => [] })
  builder = await addPerson(program, 'builder', { finance: ['builder'] })
  employee = await addPerson(program, 'employee', { finance: ['employee'] })
}, 60_000)
afterAll(() => t?.drop())

const asked = (caller: TestCaller, method: string, path: string, body?: unknown) => call(program, caller, method, `/api/v1/areas/finance${path}`, body)
const look = async (caller: TestCaller) => (await asked(caller, 'GET', '/run-look')).body
const choose = (caller: TestCaller, body: unknown) => asked(caller, 'PUT', '/run-look', body)
const ids = (columns: Array<{ id: string }>): string[] => columns.map(({ id }) => id)
const HIDDEN = COLUMN_IDS.filter((id) => 'isHidden' in COLUMNS[id])
const wide = (...columns: string[]) => columns.map((id) => ({ id, width: null }))

describe('the columns of a person', () => {
  test('are the usual ones until they choose, and there are more than 30 to choose from', async () => {
    const { columns, chosen, offered, cards } = await look(builder)
    expect(chosen).toEqual([])
    expect(ids(columns.run)).toEqual(['name', 'agent', 'version', 'begun', 'worked', 'cost', 'tools', 'state'])
    expect(ids(columns.conversation)).toEqual(['name', 'last', 'runs', 'tokens', 'first_word', 'score', 'cost'])
    expect(ids(columns.case)).toEqual(['name', 'agent', 'last', 'runs', 'worked', 'cost', 'state'])
    expect(cards).toHaveLength(6)
    expect([offered.run.length, offered.conversation.length, offered.case.length]).toEqual([35, 38, 38])
    expect(offered.run).not.toContain('runs')
  })

  test('stay in their order and width, for each kind of row by itself, beside the cards, and for nobody else', async () => {
    const wanted = [{ id: 'tokens', width: 120 }, { id: 'name', width: 480 }, { id: 'saved', width: null }]
    expect((await choose(builder, { cards: ['runs', 'saved'] })).status).toBe(200)
    const { status, body } = await choose(builder, { columns: { conversation: wanted } })
    expect([status, body.columns.conversation, body.chosen, body.cards]).toEqual([200, wanted, ['conversation'], ['runs', 'saved']])
    expect((await choose(builder, { columns: { run: [{ id: 'state' }] } })).body.columns).toMatchObject({ run: [{ id: 'state', width: null }], conversation: wanted })
    expect((await choose(builder, { cards: ['cost'] })).body).toMatchObject({ cards: ['cost'], chosen: ['run', 'conversation'] })
    expect((await look(employee)).chosen).toEqual([])
    const again = await choose(builder, { columns: { conversation: null } })
    expect([again.body.chosen, ids(again.body.columns.conversation)[0]]).toEqual([['run'], 'name'])
  })

  test('can be chosen before the cards, which then are the usual ones', async () => {
    const other = await addPerson(program, 'other', { finance: ['operator'] })
    expect((await choose(other, { columns: { case: wide('runs') } })).body).toMatchObject({ chosen: ['case'], columns: { case: wide('runs') }, cards: { length: 6 } })
    expect((await look(other)).cards).toHaveLength(6)
  })

  test.each([
    ['nothing', {}], ['no kind of row', { columns: {} }], ['a kind of row that nobody knows', { columns: { day: wide('name') } }], ['no column', { columns: { run: [] } }], ['a column that nobody knows', { columns: { run: wide('colour') } }],
    ['one of them twice', { columns: { run: wide('name', 'state', 'name') } }], ['one that these rows do not have', { columns: { run: wide('errors') } }], ['a width of nothing', { columns: { run: [{ id: 'name', width: 0 }] } }],
    ['a width beyond every screen', { columns: { run: [{ id: 'name', width: 5000 }] } }], ['a width that is a text', { columns: { run: [{ id: 'name', width: '100px' }] } }],
  ])('are not changed by %s', async (_, body) => {
    const before = await look(builder)
    expect((await choose(builder, body)).status).toBe(400)
    expect(await look(builder)).toEqual(before)
  })

  test('hold nothing that a role of a package does not show, and do not say that it is there', async () => {
    const { columns, offered } = await look(employee)
    for (const by of ['run', 'conversation', 'case']) for (const id of HIDDEN) expect([by, id, offered[by].includes(id), ids(columns[by]).includes(id)]).toEqual([by, id, false, false])
    for (const id of HIDDEN) {
      const { status, body } = await choose(employee, { columns: { case: wide('name', id) } })
      expect([id, status, body.error.reason]).toEqual([id, 403, 'not_shown'])
    }
    expect((await look(employee)).chosen).toEqual([])
  })

  test('lose one when the person loses the role that shows it, and leave out what only a later version knows', async () => {
    const person = await addPerson(program, 'moved', { finance: ['operator'] })
    await choose(person, { columns: { run: wide('cost', 'name'), case: wide('cost') } })
    await t.owner`update run_looks set columns = jsonb_set(columns, '{run,2}', '{"id": "of-tomorrow"}') where person_id = ${person.id}`
    expect(ids((await look(person)).columns.run)).toEqual(['cost', 'name'])
    await program.runtime.store.inArea('finance', async (tx) => {
      const at = program.runtime.clock.now()
      await giveRole(tx, { personId: person.id, role: 'employee', by: 'test', at })
      await takeRole(tx, { personId: person.id, role: 'operator' })
    })
    const { columns, chosen } = await look(person)
    expect([ids(columns.run), ids(columns.case), chosen]).toEqual([['name'], ['name', 'agent', 'last', 'runs', 'worked', 'state'], ['run']])
  })
})

describe('a view', () => {
  const LOOK = { rows: 'conversation', sort: 'cost', order: 'asc', columns: [{ id: 'cost', width: 90 }, { id: 'name', width: null }, { id: 'tags', width: null }, { id: 'tokens', width: 110 }] }
  const add = (caller: TestCaller, body: object) => asked(caller, 'POST', '/run-views', body)
  const views = async (caller: TestCaller) => (await asked(caller, 'GET', '/run-views')).body.views as any[]

  test('keeps the rows, the order and the columns beside its filter', async () => {
    const { status, body } = await add(builder, { name: 'Dear talks', filter: { last: '7d', moreTokensThan: '4000' }, isShared: true, look: LOOK })
    expect([status, body.look]).toEqual([201, { ...LOOK, hidden: 0 }])
    // whoever changes only the name does not lose them
    const change = (more: object) => asked(builder, 'PUT', `/run-views/${body.id}`, { name: 'Dear talks', isShared: true, filter: { last: '30d' }, ...more })
    expect((await change({ version: 1 })).body).toMatchObject({ version: 2, look: LOOK, filter: { last: '30d' } })
    expect((await change({ version: 2, look: { ...LOOK, columns: null } })).body.look).toEqual({ ...LOOK, columns: null, hidden: 0 })
    expect((await change({ version: 3, look: null })).body.look).toBeNull()
    expect((await change({ version: 4, look: LOOK })).body.look).toEqual({ ...LOOK, hidden: 0 })
  })

  test('of a colleague shows only what somebody may see, and says that there is more', async () => {
    const [seen] = await views(employee)
    expect(seen).toMatchObject({ name: 'Dear talks', mayChange: false, look: { rows: 'conversation', sort: 'at', order: 'desc', columns: [{ id: 'name', width: null }, { id: 'tokens', width: 110 }], hidden: 2 } })
    expect(JSON.stringify(seen.look)).not.toContain('cost')
    await add(builder, { name: 'Money', filter: {}, isShared: true, look: { rows: 'run', sort: 'saved', order: 'desc', columns: wide('cost', 'saved') } })
    expect((await views(employee)).find(({ name }) => name === 'Money').look).toEqual({ rows: 'run', sort: 'at', order: 'desc', columns: null, hidden: 2 })
  })

  test('of before has no look, and one of a later version is shown as far as this one knows it', async () => {
    const { body } = await add(builder, { name: 'Only a filter', filter: {} })
    expect(body.look).toBeNull()
    await t.owner`update run_views set look = '{"rows": "week", "sort": "colour", "order": "asc", "columns": [{"id": "of-tomorrow", "width": 100}]}' where id = ${body.id}`
    expect((await views(builder)).find(({ id }) => id === body.id).look).toEqual({ rows: 'run', sort: 'at', order: 'desc', columns: null, hidden: 1 })
  })

  test('is not kept with an order or a column that somebody may not see, or that is wrong', async () => {
    const before = (await views(employee)).length
    for (const [wrong, status] of [[{ sort: 'cost', columns: null }, 403], [{ sort: 'at' }, 403], [{ sort: 'at', columns: wide('mark') }, 403], [{ sort: 'colour', columns: null }, 400], [{ rows: 'run', sort: 'at', columns: wide('last') }, 400], [{ order: 'up', columns: null, sort: 'at' }, 400]] as const)
      expect([wrong, (await add(employee, { name: 'x', filter: {}, look: { ...LOOK, ...wrong } })).status]).toEqual([wrong, status])
    expect(await views(employee)).toHaveLength(before)
    expect((await add(employee, { name: 'Mine', filter: {}, look: { ...LOOK, sort: 'tokens', columns: wide('name', 'tokens') } })).status).toBe(201)
  })
})
