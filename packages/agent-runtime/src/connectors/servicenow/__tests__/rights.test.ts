/** What the account may search and sort by. Servicely closes columns in both ways that people report from a real instance: a part of the query is ignored, or nothing comes back. */
import { afterAll, describe, expect, test } from 'bun:test'
import type { ClosedColumn } from '../../../../../../infra/dev/fake-business/servicely.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import type { ColumnKind } from '../columns.ts'
import type { Instance } from '../instance.ts'
import { type Place, type Searched, type SearchRight, SearchRights } from '../rights.ts'
import { answersWith, callOf, closeServicely, deskOf, done, ignoredBy, openServicely, rowsOf } from './world.ts'

afterAll(closeServicely)

const closed = (column: string, right: SearchRight, gives: ClosedColumn['gives'], table = 'incident'): JsonObject => ({ table, column, right, gives })
const openClosed = (...columns: JsonObject[]) => openServicely({ closed_columns: columns })
const READ: JsonObject = { table: 'incident', columns: { number: 'number' }, limit: 50 }
const numbers = (output: unknown): string[] => (output as Array<{ number: string }>).map(({ number }) => number)
/** Questions about the table, without the ones about its columns. */
const asked = (world: Awaited<ReturnType<typeof openServicely>>): number => world.calls.filter(({ path }) => path.includes('/table/incident')).length

describe('nothing was found', () => {
  test.each<[string, JsonObject, string, SearchRight, string[]]>([
    ['exact values', { column: 'category', is: 'equals', value: 'billing' }, 'category', 'query_match', ['INC0010001', 'INC0010003', 'INC0010010']],
    ['one of several', { column: 'number', is: 'one_of', value: ['INC0010002'] }, 'number', 'query_match', ['INC0010002']],
    ['an empty column', { column: 'u_invoice_no', is: 'is_empty' }, 'u_invoice_no', 'query_match', []],
    ['a range of numbers', { column: 'priority', is: 'less', value: 3 }, 'priority', 'query_range', ['INC0010002', 'INC0010007']],
    ['the beginning of a text', { column: 'short_description', is: 'begins_with', value: 'Invoice' }, 'short_description', 'query_range', ['INC0010003']],
    ['a time, which is asked for as a range', { column: 'opened_at', is: 'equals', value: '2026-12-02T02:15:00Z' }, 'opened_at', 'query_range', ['INC0010002']],
    ['a column of another table', { column: 'caller_id.email', is: 'begins_with', value: 'rita' }, 'caller_id.email', 'query_range', []],
  ])('%s: without the right for it the read is refused, and with it the records come', async (_, condition, path, right, found) => {
    const operation = { ...READ, where: [condition] }
    const { is } = condition
    const [table, column] = path.includes('.') ? ['sys_user', path.split('.')[1]!] : ['incident', path]
    const outcome = await deskOf(await openClosed(closed(column, right, 'none', table))).read(callOf(operation))
    expect(outcome).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect((outcome as { message: string }).message).toBe(`The account may not search "incident" by "${path}" in the system "desk": a condition that holds for every record finds none either. So nobody knows whether there is such a record. The role of the account needs the right "${right}" for this column.`)
    // the other right on the same column is no reason, unless the condition leaves out the empty ones
    const other = right === 'query_match' ? 'query_range' : 'query_match'
    const otherClosed = await deskOf(await openClosed(closed(column, other, is === 'less' ? 'all' : 'none', table))).read(callOf(operation))
    expect(numbers(done(otherClosed).output)).toEqual(expect.arrayContaining(found))
    const none = await deskOf(await openClosed(closed(column, other, 'none', table), closed(column, right, 'none', table))).read(callOf(operation))
    expect(none).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining(`"${path}"`) })
    const open = done(await deskOf(await openServicely()).read(callOf(operation))).output
    expect((open as unknown[]).length).toBeGreaterThan(0)
    expect(numbers(open)).toEqual(expect.arrayContaining(found))
  })

  test('one of several columns is closed: the message names it, and not the others', async () => {
    const where = [{ column: 'state', is: 'equals', value: 1 }, { column: 'category', is: 'equals', value: 'billing' }, { column: 'priority', is: 'at_most', value: 3 }]
    const outcome = await deskOf(await openClosed(closed('priority', 'query_range', 'none'))).read(callOf({ ...READ, where }))
    expect(outcome).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('by "priority"') })
  })

  test('the account may not sort, and nothing comes back: that is no empty list either', async () => {
    const order = [{ column: 'opened_at', direction: 'down' }]
    expect(await deskOf(await openClosed(closed('opened_at', 'query_range', 'none'))).read(callOf({ ...READ, order }))).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('"opened_at"') })
    // every list is sorted by the id of its records at the end
    expect(await deskOf(await openClosed(closed('sys_id', 'query_range', 'none'))).read(callOf(READ))).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('"sys_id"') })
  })

  test('there really is none: it is asked once a day whether the account may search, and then never again for these columns', async () => {
    let now = new Date('2026-12-25T08:00:00Z')
    const world = await openServicely()
    const desk = deskOf(world, 'svc.agents', { now: () => now })
    const find = async (invoice: string, more: JsonObject[] = []) => {
      const before = asked(world)
      const outcome = await desk.read(callOf({ ...READ, where: [{ column: 'u_invoice_no', is: 'equals', value: invoice }, ...more] }))
      return [numbers(done(outcome).output), asked(world) - before]
    }
    expect(await find('inv-1006')).toEqual([['INC0010010'], 1])
    expect(await find('inv-none')).toEqual([[], 2])
    expect(await find('inv-none')).toEqual([[], 1])
    // another column is another right
    expect(await find('inv-none', [{ column: 'priority', is: 'less', value: 3 }])).toEqual([[], 2])
    now = new Date('2026-12-26T07:59:59Z')
    expect(await find('inv-none')).toEqual([[], 1])
    now = new Date('2026-12-26T08:00:00Z')
    expect(await find('inv-none')).toEqual([[], 2])
    expect(ignoredBy(world)).toEqual([])
  })

  test('there is none, and only the other right on this column is missing: that is an answer', async () => {
    const find = async (missing: SearchRight, condition: JsonObject) => done(await deskOf(await openClosed(closed('short_description', missing, 'none'))).read(callOf({ ...READ, where: [{ column: 'short_description', ...condition }] }))).output
    expect(await find('query_match', { is: 'begins_with', value: 'No such text' })).toEqual([])
    expect(await find('query_range', { is: 'equals', value: 'No such text' })).toEqual([])
  })

  test('there is none, and no right can be seen: a table without records, and a column that is empty in all of them', async () => {
    const where = [{ column: 'closed_at', is: 'at_least', value: '2026-12-01T00:00:00Z' }]
    for (const incident of [[], [{ short_description: 'Still open' }]]) expect(done(await deskOf(await openServicely({ incident })).read(callOf({ ...READ, where }))).output).toEqual([])
  })

  test('records that the account may not see are no reason to refuse', async () => {
    const world = await openServicely()
    const outcome = await deskOf(world, 'rita.requester').read(callOf({ ...READ, where: [{ column: 'number', is: 'equals', value: 'INC0010002' }] }))
    expect(done(outcome).output).toEqual([])
    expect(asked(world)).toBe(1)
  })
})

describe('a part of the query is ignored', () => {
  test('a condition: nothing of the answer is used, and the message says what can be missing. Times are compared here, so they are right all the same', async () => {
    const world = await openClosed(closed('priority', 'query_range', 'all'), closed('opened_at', 'query_range', 'all'))
    expect(await deskOf(world).read(callOf({ ...READ, where: [{ column: 'priority', is: 'less', value: 3 }] }))).toMatchObject({ kind: 'refused', code: 'query_ignored', message: expect.stringContaining('(query_match or query_range)') })
    const outcome = await deskOf(world).read(callOf({ ...READ, where: [{ column: 'opened_at', is: 'at_most', value: '2026-12-02T02:15:00Z' }] }))
    expect(numbers(done(outcome).output).sort()).toEqual(['INC0010001', 'INC0010002'])
  })

  test('the order: the first ones are any of them, and the agent hears it', async () => {
    const newest = { ...READ, order: [{ column: 'opened_at', direction: 'down' }], limit: 1 }
    const right = done(await deskOf(await openServicely()).read(callOf(newest)))
    expect(right).toMatchObject({ more: true, notes: [] })

    const world = await openClosed(closed('opened_at', 'query_range', 'all'))
    const desk = deskOf(world)
    const wrong = done(await desk.read(callOf(newest)))
    expect(wrong.output).not.toEqual(right.output)
    expect(wrong).toMatchObject({ more: true, notes: ['The records are not sorted by "opened_at", because the account has no right to that (query_range). There are more records than these, and these are any of them.'] })
    // somebody may be adding the right, so it is looked for again each time
    expect(done(await desk.read(callOf(newest))).notes).toEqual(wrong.notes)
    expect(done(await desk.read(callOf({ ...newest, limit: 50 })))).toMatchObject({ more: false, notes: [expect.stringContaining('All of them are here, in any order.')] })
    // one record has no order
    expect(done(await desk.read(callOf({ ...newest, where: [{ column: 'number', is: 'equals', value: 'INC0010001' }] })))).toMatchObject({ output: [{ number: 'INC0010001' }], notes: [] })
  })

  test('an account that may sort is asked for it once a day', async () => {
    let now = new Date('2026-12-25T08:00:00Z')
    const world = await openServicely()
    const desk = deskOf(world, 'svc.agents', { now: () => now })
    const calls = async (order: JsonObject[]) => {
      const before = asked(world)
      expect(done(await desk.read(callOf({ ...READ, order, limit: 2 }))).notes).toEqual([])
      return asked(world) - before
    }
    const both = [{ column: 'priority', direction: 'up' }, { column: 'opened_at', direction: 'down' }]
    expect(await calls(both)).toBe(3)
    expect(await calls(both)).toBe(1)
    // of a reference and of yes and no nobody can ask for a range
    expect(await calls([{ column: 'caller_id', direction: 'up' }, { column: 'active', direction: 'up' }])).toBe(1)
    now = new Date('2026-12-26T08:00:00Z')
    expect(await calls(both)).toBe(3)
  })
})

describe('a record whose answer was lost', () => {
  const NUMBER = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
  const call = callOf({ table: 'incident', change: 'create', values: { short_description: 'Only once' } }, {}, { attemptId: NUMBER })
  const made = (world: Awaited<ReturnType<typeof openServicely>>) => rowsOf(world).filter((row) => row['correlation_id'] === NUMBER)

  test.each([['correlation_id', 'query_match'], ['sys_created_on', 'query_range']] as const)('the account may not search or sort by "%s": nobody says that the record is not there', async (column, right) => {
    const world = await openClosed(closed(column, right, 'none'))
    const desk = deskOf(world)
    done(await desk.write(call))
    expect(made(world)).toHaveLength(1)
    expect(await desk.findWrite!(call)).toMatchObject({ kind: 'not_known', code: 'not_allowed', message: expect.stringContaining(`"${column}"`) })
  })

  test('the record is there, and the account may not see it', async () => {
    const world = await openServicely()
    done(await deskOf(world).write(call))
    const unseen = answersWith((method, url) => method === 'GET' && url.pathname.endsWith('/incident'), () => JSON.stringify({ result: [] }))
    expect(await deskOf(world, 'svc.agents', { fetch: unseen }).findWrite!(call)).toMatchObject({ kind: 'not_known', code: 'not_readable' })
  })

  test('it is not there, and the account may search: that is an answer', async () => {
    const world = await openServicely()
    const desk = deskOf(world)
    for (const calls of [2, 1]) {
      const before = asked(world)
      expect(await desk.findWrite!(call)).toEqual({ kind: 'not_found' })
      expect(asked(world) - before).toBe(calls)
    }
  })
})

describe('what is kept of a right', () => {
  const column = (path: string, kind: ColumnKind = 'text') => ({ path, kind })
  /** An instance that finds something for the queries that `finds` takes. */
  const placeOf = (rights: SearchRights, finds: (query: string) => boolean, more: Partial<Place> = {}): { at: Place; asked: string[] } => {
    const asked: string[] = []
    const instance = { name: 'x', finds: async (_table: string, query: string) => (asked.push(query), finds(query)) } as unknown as Instance
    return { at: { instance, dictionary: null as never, rights, place: 'one', account: 'a', ...more }, asked }
  }

  test('it is one for each instance, account, table and column, and a missing one is not kept', async () => {
    const rights = new SearchRights(() => new Date('2026-12-25T08:00:00Z'))
    const searched: Searched[] = [[column('a'), 'query_match']]
    const missing = placeOf(rights, (query) => query === '')
    for (let i = 0; i < 2; i++) await expect(rights.checkEmpty(missing.at, 't', searched)).rejects.toMatchObject({ code: 'not_allowed' })
    const { at, asked } = placeOf(rights, () => true)
    await rights.checkEmpty(at, 't', searched)
    await rights.checkEmpty(at, 't', searched)
    expect(asked).toEqual(['aISEMPTY^ORaISNOTEMPTY'])
    for (const other of [{ ...at, account: 'b' }, { ...at, place: 'two' }]) await rights.checkEmpty(other, 't', searched)
    await rights.checkEmpty(at, 'u', searched)
    await rights.checkEmpty(at, 't', [[column('b'), 'query_match']])
    expect(asked).toHaveLength(5)
    // that something was found does not say that it was sorted
    await rights.checkEmpty(at, 't', [[column('c'), 'query_range']])
    expect(await rights.unsorted(at, 't', [column('c')])).toBe('c')
  })

  test('what is asked holds for each record, or for none, whatever stands in the column', async () => {
    const kinds: ColumnKind[] = ['text', 'whole', 'decimal', 'day', 'moment', 'truth', 'reference']
    const { at, asked } = placeOf(new SearchRights(() => new Date()), (query) => !query.includes('>=') || query.includes('^OR'))
    for (const kind of kinds) {
      await at.rights.checkEmpty(at, 't', [[column(kind, kind), 'query_range']])
      expect(await at.rights.unsorted(at, 't', [column(kind, kind)])).toBeNull()
    }
    expect(asked).toEqual([
      'text<=b^ORtext>=a', 'text<=a^text>=b',
      'whole<=1^ORwhole>=0', 'whole<=0^whole>=1',
      'decimal<=1^ORdecimal>=0', 'decimal<=0^decimal>=1',
      'day<=2000-01-02^ORday>=2000-01-01', 'day<=2000-01-01^day>=2000-01-02',
      'moment<=2000-01-02 00:00:00^ORmoment>=2000-01-01 00:00:00', 'moment<=2000-01-01 00:00:00^moment>=2000-01-02 00:00:00',
      'truthISEMPTY^ORtruthISNOTEMPTY', 'referenceISEMPTY^ORreferenceISNOTEMPTY',
    ])
  })
})
