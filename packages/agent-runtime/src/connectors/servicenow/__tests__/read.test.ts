/** Reads from Servicely: names, conditions, pages, rights, choices, references, journals and times. */
import { afterAll, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { callOf, closeServicely, deskOf, done, ignoredBy, list, one, openServicely, text, type User } from './world.ts'

afterAll(closeServicely)

const INCIDENTS: JsonObject = { table: 'incident', columns: { number: 'number' }, order: [{ column: 'number', direction: 'up' }], limit: 50 }
const numbers = (output: unknown): string[] => (output as Array<{ number: string }>).map(({ number }) => number)
const read = async (operation: JsonObject, input: JsonObject = {}, outputSchema: JsonObject | null = null, user: User = 'svc.agents') => {
  const world = await openServicely()
  return { world, outcome: await deskOf(world, user).read(callOf(operation, input, { outputSchema })) }
}

describe('names', () => {
  test('Servicely ignores a wrong name in a query and gives too much. The connector refuses it before it is asked', async () => {
    const world = await openServicely()
    const wrong = { ...INCIDENTS, where: [{ column: 'categori', is: 'equals', value: 'billing' }, { column: 'state', is: 'equals', value: '1' }] }
    // what the documentation says, asked for by hand
    const answer = await fetch(`${world.urls.servicely}/api/now/table/incident?sysparm_query=categori=billing^state=1&sysparm_fields=number,categori`, { headers: { authorization: `Basic ${btoa('svc.agents:made-up-servicely-svc-password')}` } })
    expect(answer.status).toBe(200)
    expect(((await answer.json()) as { result: unknown[] }).result.length).toBe(4)
    expect(ignoredBy(world)).toEqual(['categori=billing', 'categori'])

    const before = world.calls.filter(({ path }) => path.includes('/incident')).length
    const outcome = await deskOf(world).read(callOf(wrong))
    expect(outcome).toEqual({ kind: 'refused', code: 'unknown_column', message: 'The table "incident" has no column "categori". ServiceNow would ignore this name without a word and give too much, so nothing was asked.' })
    expect(world.calls.filter(({ path }) => path.includes('/incident')).length).toBe(before)
  })

  test.each([
    ['a column that is read', { columns: { number: 'numbr' } }, 'numbr'],
    ['a column that is sorted by', { order: [{ column: 'openedat', direction: 'up' }] }, 'openedat'],
    ['a column behind a reference', { columns: { mail: 'caller_id.mail' } }, 'mail'],
    ['a name with signs of a query', { where: [{ column: 'state=1^ORactive', is: 'equals', value: 'true' }] }, 'state=1^ORactive'],
    ['a name with a comma, which would be two', { columns: { number: 'number,description' } }, 'number,description'],
    ['a name that ends in a point', { columns: { number: 'caller_id.' } }, 'caller_id.'],
  ])('%s and is wrong is refused', async (_, more, name) => {
    const { world, outcome } = await read({ ...INCIDENTS, ...more })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'unknown_column', message: expect.stringContaining(`"${name}"`) })
    expect(ignoredBy(world)).toEqual([])
  })

  test('a table that is not there, or has a path in its name', async () => {
    for (const table of ['incidents', '../../v1/table/incident', 'incident?x=1', 'Incident']) expect((await read({ ...INCIDENTS, table })).outcome).toMatchObject({ kind: 'refused', code: 'unknown_table' })
  })

  test('a column of the table above ("task"), of a table that nothing extends, and one behind a reference', async () => {
    const outputSchema = list({ number: text(), invoice: text(), mail: text({ format: 'email' }) })
    const { world, outcome } = await read({ table: 'incident', columns: { number: 'number', invoice: 'u_invoice_no', mail: 'caller_id.email' }, where: [{ column: 'caller_id.user_name', is: 'equals', value: 'rita.requester' }, { column: 'u_invoice_no', is: 'is_not_empty' }], order: [{ column: 'number', direction: 'down' }], limit: 2 }, {}, outputSchema)
    expect(done(outcome).output).toEqual([{ number: 'INC0010010', invoice: 'inv-1006', mail: 'rita@servicely.test' }, { number: 'INC0010003', invoice: 'inv-1009', mail: 'rita@servicely.test' }])
    expect(done(outcome).more).toBe(true)
    expect(ignoredBy(world)).toEqual([])
    const articles = await read({ table: 'kb_knowledge', columns: { title: 'short_description', body: 'text' }, where: [{ column: 'workflow_state', is: 'equals', value: 'published' }], limit: 10 })
    expect(done(articles.outcome).output).toHaveLength(3)
  })

  test('the names are looked up once a day, and once more when one is not known', async () => {
    let now = new Date('2026-12-25T08:00:00Z')
    const world = await openServicely()
    const desk = deskOf(world, 'svc.agents', { now: () => now })
    const looks = () => world.calls.filter(({ path }) => path.includes('/sys_dictionary')).length
    for (let i = 0; i < 3; i++) done(await desk.read(callOf(INCIDENTS)))
    expect(looks()).toBe(1)
    now = new Date('2026-12-26T07:59:00Z')
    done(await desk.read(callOf(INCIDENTS)))
    expect(looks()).toBe(1)
    // it can be a new one, but it is not asked for at each call of a model
    for (let i = 0; i < 3; i++) await desk.read(callOf({ ...INCIDENTS, columns: { a: 'u_new' } }))
    expect(looks()).toBe(2)
    now = new Date('2026-12-27T08:00:00Z')
    done(await desk.read(callOf(INCIDENTS)))
    expect(looks()).toBe(3)
  })

  test('a lookup of its names is needed before anything is asked, and says so when the system does not answer', async () => {
    const world = await openServicely()
    await fetch(`${world.url}/_dev/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fault: 'error_500', times: 100, path: '/sys_dictionary' }) })
    expect(await deskOf(world).read(callOf(INCIDENTS))).toMatchObject({ kind: 'not_known', code: 'server_error' })
    expect(world.calls.some(({ path }) => path.includes('/incident'))).toBe(false)
  })
})

describe('conditions', () => {
  test.each([
    ['equals', [{ column: 'category', is: 'equals', value: '${input.a}' }], { a: 'billing' }, ['INC0010001', 'INC0010003', 'INC0010010']],
    ['not_equals', [{ column: 'category', is: 'not_equals', value: 'hardware' }, { column: 'state', is: 'equals', value: 1 }], {}, ['INC0010008', 'INC0010009', 'INC0010010']],
    ['one_of', [{ column: 'number', is: 'one_of', value: '${input.a}' }], { a: ['INC0010002', 'INC0010004', 'INC0019999'] }, ['INC0010002', 'INC0010004']],
    ['begins_with', [{ column: 'short_description', is: 'begins_with', value: 'Invoice inv-1009' }], {}, ['INC0010003']],
    ['is_empty', [{ column: 'assigned_to', is: 'is_empty' }, { column: 'category', is: 'equals', value: 'billing' }], {}, ['INC0010010']],
    ['less', [{ column: 'priority', is: 'less', value: 3 }], {}, ['INC0010002', 'INC0010007']],
    ['at_most', [{ column: 'priority', is: 'at_most', value: 3 }, { column: 'category', is: 'equals', value: 'billing' }], {}, ['INC0010001', 'INC0010010']],
    ['more', [{ column: 'state', is: 'more', value: 6 }], {}, ['INC0010005', 'INC0010011']],
    ['at_least', [{ column: 'state', is: 'at_least', value: 6 }], {}, ['INC0010004', 'INC0010005', 'INC0010011']],
    ['truth', [{ column: 'active', is: 'equals', value: false }], {}, ['INC0010005', 'INC0010011']],
  ] as Array<[string, JsonObject[], JsonObject, string[]]>)('%s', async (_, where, input, wanted) => {
    const { world, outcome } = await read({ ...INCIDENTS, where }, input)
    expect(numbers(done(outcome).output)).toEqual(wanted)
    expect(ignoredBy(world)).toEqual([])
  })

  test('a value of a model never becomes a condition or a program', async () => {
    const world = await openServicely()
    const desk = deskOf(world)
    const operation = { ...INCIDENTS, where: [{ column: 'short_description', is: 'equals', value: '${input.a}' }] }
    for (const a of ['x^ORstate=7', 'x^NQactive=true', '^', 'javascript:gs.getUserID()', ' JavaScript : 1', 'x\ny', ' x', '', 'x'.repeat(1001)]) {
      expect([a, await desk.read(callOf(operation, { a }))]).toEqual([a, expect.objectContaining({ kind: 'refused', code: 'bad_input' })])
    }
    expect(await desk.read(callOf(operation, {}))).toMatchObject({ kind: 'refused', code: 'bad_input', message: 'The value for "short_description" is missing.' })
    const listed = { ...INCIDENTS, where: [{ column: 'number', is: 'one_of', value: '${input.a}' }] }
    for (const a of [['INC1,INC0010001'], [], 'INC1', [{ x: 1 }], Array.from({ length: 501 }, () => 'x')]) expect(await desk.read(callOf(listed, { a }))).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(world.calls.filter(({ path }) => path.includes('/incident'))).toEqual([])
    // these are signs of an address, and only a text for the query
    for (const a of ['100% & more?', 'a=b', 'a+b', '#1', 'Ünïcödé ✓']) expect(done(await desk.read(callOf(operation, { a }))).output).toEqual([])
  })

  test('a condition that ServiceNow cannot have is refused: on a journal, on what is only shown, on the beginning of a number', async () => {
    const world = await openServicely()
    for (const where of [{ column: 'work_notes', is: 'equals', value: 'x' }, { column: 'state.display_value', is: 'equals', value: 'New' }, { column: 'state', is: 'begins_with', value: '1' }]) {
      expect(await deskOf(world).read(callOf({ ...INCIDENTS, where: [where] }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
    }
    expect(await deskOf(world).read(callOf({ ...INCIDENTS, order: [{ column: 'work_notes', direction: 'up' }] }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
    expect(ignoredBy(world)).toEqual([])
  })
})

describe('limits and rights', () => {
  test('the limit cuts, and the answer says so. Without an order it also says that these are any of them', async () => {
    const [ordered, any, all] = await Promise.all([read({ ...INCIDENTS, limit: 3 }), read({ ...INCIDENTS, limit: 3, order: undefined as never }), read({ ...INCIDENTS, limit: 12 })])
    expect(done(ordered.outcome)).toMatchObject({ output: [{ number: 'INC0010001' }, { number: 'INC0010002' }, { number: 'INC0010003' }], more: true, notes: [] })
    expect(done(any.outcome)).toMatchObject({ more: true, notes: ['There are more records than the 3 that are asked for. The read names no order, so these are any of them.'] })
    expect(done(any.outcome).output).toHaveLength(3)
    expect(done(all.outcome)).toMatchObject({ more: false, notes: [] })
    expect(done(all.outcome).output).toHaveLength(12)
  })

  test('the system cuts before it looks at the rights: a person gets all of their records, however many of others stand before them', async () => {
    const others = Array.from({ length: 300 }, (_, i) => ({ short_description: `Of somebody else ${i}`, caller_id: 'mia.member' }))
    const own = ['one', 'two', 'three'].map((title) => ({ short_description: title, caller_id: 'rita.requester' }))
    const world = await openServicely({ incident: [own[0]!, ...others, own[1]!, own[2]!] })
    const operation = { table: 'incident', columns: { title: 'short_description' }, order: [{ column: 'number', direction: 'up' }], limit: 2 }
    const first = done(await deskOf(world, 'rita.requester').read(callOf(operation)))
    expect(first).toMatchObject({ output: [{ title: 'one' }, { title: 'two' }], more: true })
    const all = done(await deskOf(world, 'rita.requester').read(callOf({ ...operation, limit: 3 })))
    expect(all).toMatchObject({ output: [{ title: 'one' }, { title: 'two' }, { title: 'three' }], more: false, notes: [] })
    // each question names its columns, its limit and its order. Whether the account may sort is asked without one
    const questions = world.calls.filter(({ path }) => path.includes('/api/now/table/') && !path.includes('sysparm_fields=sys_id&'))
    expect(questions.length).toBeGreaterThan(2)
    for (const { path } of questions) for (const part of ['sysparm_fields=', 'sysparm_limit=', 'ORDERBY']) expect(path).toContain(part)
  })

  test('it does not look for ever: after ten pages it says that the rest is open', async () => {
    const others = Array.from({ length: 1000 }, () => ({ short_description: 'Of somebody else', caller_id: 'mia.member' }))
    const world = await openServicely({ incident: others, sc_request: [] })
    // pages of one record each would need a thousand calls; they grow
    expect(done(await deskOf(world, 'rita.requester').read(callOf({ ...INCIDENTS, limit: 1 })))).toMatchObject({ output: [], more: false })
    expect(world.calls.filter(({ path }) => path.includes('/incident')).length).toBeLessThanOrEqual(5)
  })

  test('a field that the account may not read is missing, with a note, and that is not the same as an empty one', async () => {
    const operation = { table: 'incident', columns: { number: 'number', notes: 'work_notes.display_value', invoice: 'u_invoice_no' }, where: [{ column: 'number', is: 'one_of', value: ['INC0010001', 'INC0010005'] }], order: [{ column: 'number', direction: 'up' }], limit: 5 }
    const outputSchema = list({ number: text(), notes: text(), invoice: text() }, ['number'])
    const [rita, eddie] = [await read(operation, {}, outputSchema, 'rita.requester'), await read(operation, {}, outputSchema, 'eddie.editor')]
    expect(done(rita.outcome)).toMatchObject({ output: [{ number: 'INC0010001', invoice: 'inv-1003' }, { number: 'INC0010005', invoice: '' }], notes: ['The account may not read "work_notes". It is left out there, which does not mean that it is empty.'] })
    expect(JSON.stringify(done(rita.outcome).output)).not.toContain('notes')
    expect(done(eddie.outcome)).toMatchObject({ output: [{ notes: expect.stringContaining('refund ref-000001 is booked') }, { notes: '' }], notes: [] })
    // a package that cannot do without it gets no record without it
    const needed = await read(operation, {}, list({ number: text(), notes: text() }, ['notes']), 'rita.requester')
    expect(needed.outcome).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('"work_notes"') })
  })

  test('somebody else gets nothing of another person, also with the id of the record', async () => {
    const world = await openServicely()
    const by = (user: User) => deskOf(world, user).read(callOf({ table: 'incident', columns: { id: 'sys_id', title: 'short_description' }, where: [{ column: 'number', is: 'equals', value: 'INC0010002' }], limit: 1 }, {}, { outputSchema: one({ id: text(), title: text() }) }))
    expect(done(await by('mia.member')).output).toMatchObject({ title: 'Cannot sign in to the warehouse scanner' })
    expect(done(await by('rita.requester'))).toMatchObject({ output: null, version: null, notes: ['Nothing was found.'] })
  })

  test('one record comes with its version. Several where one is wanted are refused', async () => {
    const wanted = one({ number: text(), priority: { type: 'integer' }, active: { type: 'boolean' }, opened: text({ format: 'date-time' }), closed: text({ format: 'date-time', nullable: true }), resolved: text({ format: 'date-time' }) }, ['number'])
    const columns = { number: 'number', priority: 'priority', active: 'active', opened: 'opened_at', closed: 'closed_at', resolved: 'resolved_at' }
    const { outcome } = await read({ table: 'incident', columns, where: [{ column: 'number', is: 'equals', value: 'INC0010001' }], limit: 2 }, {}, wanted)
    expect(done(outcome)).toMatchObject({ output: { number: 'INC0010001', priority: 3, active: true, opened: '2026-12-01T01:15:00Z', closed: null }, version: '0', more: false, notes: [] })
    expect(done(outcome).output).not.toHaveProperty('resolved')
    expect((await read({ table: 'incident', columns, limit: 2 }, {}, wanted)).outcome).toMatchObject({ kind: 'refused', code: 'several_rows' })
  })
})

describe('what is stored and what is shown', () => {
  test('the package says which one it means: the number of a state or its text, the id of a person or their name', async () => {
    const columns = { state: 'state', stateText: 'state.display_value', caller: 'caller_id', callerName: 'caller_id.display_value', group: 'assignment_group.display_value', manager: 'assignment_group.manager.display_value' }
    const { world, outcome } = await read({ table: 'incident', columns, where: [{ column: 'number', is: 'equals', value: 'INC0010001' }], limit: 1 }, {}, one({ state: { type: 'integer' }, stateText: text(), caller: text(), callerName: text(), group: text() }))
    expect(done(outcome).output).toEqual({ state: 2, stateText: 'In Progress', caller: expect.stringMatching(/^[0-9a-f]{32}$/), callerName: 'Rita Requester', group: 'Finance Systems' })
    expect(ignoredBy(world)).toEqual([])
  })

  test('a journal field gives no text of its own, so the read has to say where its text comes from', async () => {
    const where = [{ column: 'number', is: 'equals', value: 'INC0010001' }]
    const plain = await read({ table: 'incident', columns: { comments: 'comments' }, where, limit: 1 })
    expect(plain.outcome).toMatchObject({ kind: 'refused', code: 'bad_operation', message: expect.stringContaining('"comments.display_value"') })
    const shown = await read({ table: 'incident', columns: { comments: 'comments.display_value' }, where, limit: 1 }, {}, one({ comments: text() }))
    expect((done(shown.outcome).output as { comments: string }).comments).toContain('I am still waiting for the money.')
    const entries = await read({ table: 'sys_journal_field', columns: { text: 'value', at: 'sys_created_on' }, where: [{ column: 'element', is: 'equals', value: 'comments' }], order: [{ column: 'sys_created_on', direction: 'up' }], limit: 5 }, {}, list({ text: text(), at: text({ format: 'date-time' }) }))
    expect(done(entries.outcome).output).toEqual([{ text: 'I am still waiting for the money.', at: '2026-12-02T10:00:00Z' }, { text: expect.stringContaining('three days'), at: '2026-12-02T11:35:00Z' }])
  })

  test('a time is the same moment for everybody, whatever the zone of their account, and its shown form is refused', async () => {
    const operation = { table: 'incident', columns: { opened: 'opened_at' }, where: [{ column: 'number', is: 'equals', value: 'INC0010001' }], limit: 1 }
    for (const user of ['eddie.editor', 'rita.requester', 'svc.agents'] as const) expect(done((await read(operation, {}, one({ opened: text({ format: 'date-time' }) }), user)).outcome).output).toEqual({ opened: '2026-12-01T01:15:00Z' })
    expect((await read({ ...operation, columns: { opened: 'opened_at.display_value' } })).outcome).toMatchObject({ kind: 'refused', code: 'bad_operation' })
  })

  test.each([
    ['at_least', '2026-12-03T03:15:00Z', ['INC0010003', 'INC0010004']],
    ['more', '2026-12-03T04:15:00+01:00', ['INC0010004']],
    ['less', '2026-12-02 02:15:00', ['INC0010001']],
    ['at_most', '2026-12-02T02:15:00Z', ['INC0010001', 'INC0010002']],
    ['equals', '2026-12-01T19:15:00-07:00', ['INC0010002']],
    ['not_equals', '2026-12-02T02:15:00Z', ['INC0010001', 'INC0010003', 'INC0010004']],
  ])('times are compared as moments: %s %s', async (is, at, wanted) => {
    const where = [{ column: 'opened_at', is, value: '${input.at}' }, { column: 'number', is: 'at_most', value: 'INC0010004' }]
    expect(numbers(done((await read({ ...INCIDENTS, where }, { at }, null, 'eddie.editor')).outcome).output)).toEqual(wanted)
    expect((await read({ ...INCIDENTS, where }, { at: '2026-12-02T02:15:00' })).outcome).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('with its zone') })
  })
})

test('"person" of a database read, and a read of another kind of connection', async () => {
  const world = await openServicely()
  expect(await deskOf(world).read(callOf({ ...INCIDENTS, person: 'row_rules' }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
  await expect(deskOf(world).read(callOf({ method: 'GET', path: '/x' }))).rejects.toThrow('no read of ServiceNow')
  expect(done(await deskOf(world).read(callOf({ ...INCIDENTS, behind: '10m' }))).notes).toEqual(['The instance is a copy, and what stands in it can be 10 minutes old.'])
})
