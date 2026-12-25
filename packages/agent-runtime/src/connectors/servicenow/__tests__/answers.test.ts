/** Answers that Servicely does not give: other forms of a value, pages without a word about more, and an instance that ignores a condition. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { answer, openWire, type WireServer } from '../../http/__tests__/world.ts'
import { callOf, connected, done, list, one, text } from './world.ts'

let wire: WireServer | undefined
afterEach(async () => { await wire?.close(); wire = undefined })

type Row = Record<string, unknown>
const column = (name: string, element: string, internal_type = 'string', more: Row = {}): Row => ({ name, element, internal_type, reference: '', max_length: '40', read_only: 'false', ...more })
const DICTIONARY = [column('task', 'sys_id', 'GUID'), column('task', 'number'), column('task', 'opened_at', 'glide_date_time'), column('task', 'secret_note'), column('task', 'caller', 'reference', { reference: 'sys_user' }), column('incident', 'state', 'integer')]
const TABLES: Record<string, Row[]> = { incident: [{ name: 'incident', 'super_class.name': 'task' }], task: [{ name: 'task', 'super_class.name': '' }] }

type Reply = (params: URLSearchParams) => unknown[] | Uint8Array
/** An instance with a table "incident" that extends "task". A test says what each of the three tables answers. */
async function instance(records: Reply, { tables = (params) => TABLES[params.get('sysparm_query')!.match(/^name=(\w+)/)![1]!] ?? [], dictionary = () => DICTIONARY }: { tables?: Reply; dictionary?: Reply } = {}) {
  wire = await openWire(({ line }) => {
    const { pathname, searchParams } = new URL(line.split(' ')[1]!, 'http://x')
    // whether the account may sort by the number: no record is up to "a" and from "b" on
    const mayIt = searchParams.get('sysparm_query') === 'number<=a^number>=b'
    const reply = mayIt ? [] : { sys_db_object: tables, sys_dictionary: dictionary, incident: records }[pathname.split('/').at(-1)!]!(searchParams)
    return reply instanceof Uint8Array ? reply : answer(200, JSON.stringify({ result: reply }))
  })
  return connected({ url: wire.url, sign_in: { header: 'x-sn-apikey' } }, 'made-up-key').connector
}
/** What was asked of a table, without the questions about a right. */
const asked = (table: string) => wire!.seen.map(({ line }) => new URL(line.split(' ')[1]!, 'http://x')).filter(({ pathname, searchParams }) => pathname.endsWith(`/${table}`) && searchParams.get('sysparm_fields') !== 'sys_id').map(({ searchParams }) => Object.fromEntries(searchParams))
const READ: JsonObject = { table: 'incident', columns: { number: 'number' }, order: [{ column: 'number', direction: 'up' }], limit: 2 }
const record = (number: string, more: Row = {}): Row => ({ sys_id: number, number, sys_mod_count: '3', ...more })

test('what is asked: the address of the instance, the key in its header, checked names, an order that is the same for every page', async () => {
  const desk = await instance(() => [record('A')])
  expect(done(await desk.read(callOf({ ...READ, where: [{ column: 'state', is: 'one_of', value: [1, 2] }] }, {}, {}))).output).toEqual([])
  expect(wire!.seen.every(({ headers }) => headers['x-sn-apikey'] === 'made-up-key' && headers['accept'] === 'application/json')).toBe(true)
  expect(wire!.seen.at(-1)!.line).toStartWith('GET /api/now/table/incident?')
  expect(asked('incident')).toEqual([{ sysparm_query: 'stateIN1,2^ORDERBYnumber^ORDERBYsys_id', sysparm_fields: 'sys_id,sys_mod_count,number,state', sysparm_limit: '3', sysparm_offset: '0', sysparm_display_value: 'false', sysparm_exclude_reference_link: 'true' }])
  // an empty number is less than each other one in some instances
  await desk.read(callOf({ ...READ, where: [{ column: 'state', is: 'less', value: 3 }] }))
  expect(asked('incident')[1]!['sysparm_query']).toBe('stateISNOTEMPTY^state<3^ORDERBYnumber^ORDERBYsys_id')
  expect(asked('sys_dictionary')[0]!['sysparm_query']).toBe('nameINincident,task^elementISNOTEMPTY^ORDERBYsys_id')
})

test('a value with the text that a person sees, and a reference with a link', async () => {
  const desk = await instance(() => [record('A', { state: { display_value: 'New', value: '1' }, caller: { display_value: 'Ada ✓', value: 'u-1', link: 'https://x.example.com/u-1' } })])
  const columns = { state: 'state', stateText: 'state.display_value', caller: 'caller', callerName: 'caller.display_value' }
  expect(done(await desk.read(callOf({ ...READ, columns }, {}, { outputSchema: one({ state: { type: 'integer' }, stateText: text(), caller: text(), callerName: text() }) })))).toMatchObject({ output: { state: 1, stateText: 'New', caller: 'u-1', callerName: 'Ada ✓' }, version: '3' })
  await wire!.close()
  const plain = await instance(() => [record('A', { caller: { value: 'u-1', link: 'https://x.example.com/u-1' }, state: null })])
  expect(done(await plain.read(callOf({ ...READ, columns: { state: 'state', caller: 'caller' } }))).output).toEqual([{ state: null, caller: 'u-1' }])
})

describe('an instance that is not what it should be', () => {
  test('it ignores a condition: nothing of its answer is used', async () => {
    const desk = await instance(() => [record('A', { state: '1' }), record('B', { state: '7' })])
    expect(await desk.read(callOf({ ...READ, where: [{ column: 'state', is: 'equals', value: 1 }] }))).toMatchObject({ kind: 'refused', code: 'query_ignored' })
  })

  test('the account may not read the column that is compared: the record is left out, because nobody can tell', async () => {
    const desk = await instance(() => [record('A', { secret_note: 'x' }), record('B'), record('C')])
    expect(done(await desk.read(callOf({ ...READ, limit: 5, where: [{ column: 'secret_note', is: 'equals', value: 'X' }] })))).toMatchObject({ output: [{ number: 'A' }], more: false, notes: ['2 records are left out, because the account may not read a column that the conditions compare.'] })
  })

  test.each([
    ['an error behind a good beginning', '{"result":[{"number":"A"}],"error":{"message":"Transaction cancelled: maximum execution time exceeded"},"status":"failure"}', 'cut_off'],
    ['nothing but an error', '{"error":{"message":"x"},"status":"failure"}', 'cut_off'],
    ['no result', '{"records":[]}', 'bad_answer'],
    ['one record for a list', '{"result":{"number":"A"}}', 'bad_answer'],
    ['records that are texts', '{"result":["A"]}', 'bad_answer'],
    ['a list', '[]', 'bad_answer'],
    ['the page of an instance that sleeps', '<html>Your instance is hibernating</html>', 'bad_answer'],
  ])('%s', async (_, body, code) => {
    const desk = await instance(() => answer(200, body))
    expect(await desk.read(callOf(READ))).toMatchObject({ kind: 'refused', code })
    expect(asked('incident')).toHaveLength(1)
  })

  test('its account may not read which columns there are', async () => {
    const none = await instance(() => [], { tables: () => [] })
    expect(await none.read(callOf(READ))).toMatchObject({ kind: 'refused', code: 'unknown_table', message: expect.stringContaining('sys_db_object') })
    await wire!.close()
    const half = await instance(() => [], { dictionary: () => [] })
    expect(await half.read(callOf(READ))).toMatchObject({ kind: 'refused', code: 'no_dictionary', message: expect.stringContaining('sys_dictionary') })
    expect(asked('incident')).toEqual([])
  })

  test('it gives any table for a name that it does not know, and tables that extend each other', async () => {
    const any = await instance(() => [], { tables: () => [{ name: 'cmdb_ci', 'super_class.name': '' }] })
    expect(await any.read(callOf(READ))).toMatchObject({ kind: 'refused', code: 'unknown_table' })
    await wire!.close()
    const circle = await instance(() => [record('A')], { tables: (params) => (params.get('sysparm_query')!.startsWith('name=task^') ? [{ name: 'task', 'super_class.name': 'incident' }] : TABLES['incident']!) })
    expect(done(await circle.read(callOf(READ))).output).toEqual([{ number: 'A' }])
  })
})

test('in whatever zone an instance reads the times of a query, the same records come back, and none without a time', async () => {
  const rows = ['', '2026-12-01 09:59:59', '2026-12-01 10:00:00', '2026-12-01 10:00:01'].map((opened_at, i) => record(`N${i}`, { opened_at }))
  const wanted: Record<string, string[]> = { less: ['N1'], at_most: ['N1', 'N2'], equals: ['N2'], one_of: ['N2'], at_least: ['N2', 'N3'], more: ['N3'] }
  for (const hours of [-12, 0, 14]) {
    const local = (stored: string) => new Date(Date.parse(`${stored.replace(' ', 'T')}Z`) + hours * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
    // an empty time is less than each other one, as in a database that sorts it first
    const holds = (part: string, { opened_at }: Row) => {
      const [, is, value] = /^opened_at(>=|<=|ISNOTEMPTY)(.*)$/.exec(part) ?? []
      const at = opened_at === '' ? '' : local(opened_at as string)
      return is === undefined || (is === '>=' ? at >= value! : is === '<=' ? at <= value! : at !== '')
    }
    const desk = await instance((params) => rows.filter((row) => params.get('sysparm_query')!.split('^').every((part) => holds(part, row))))
    for (const [is, numbers] of Object.entries(wanted)) {
      const at = '2026-12-01T10:00:00Z'
      const answered = done(await desk.read(callOf({ ...READ, limit: 5, where: [{ column: 'opened_at', is, value: is === 'one_of' ? [at] : at }] })))
      expect([hours, is, answered.output, answered.notes]).toEqual([hours, is, numbers.map((number) => ({ number })), []])
    }
    expect(asked('incident')[0]!['sysparm_query']).toContain('opened_atISNOTEMPTY^')
    await wire!.close()
  }
})

describe('pages', () => {
  const all = Array.from({ length: 7 }, (_, i) => record(`N${i}`, { opened_at: i % 3 === 0 ? '2026-12-02 00:00:00' : '2026-12-01 20:00:00' }))
  const page = (params: URLSearchParams): Row[] => all.slice(Number(params.get('sysparm_offset')), Number(params.get('sysparm_offset')) + Number(params.get('sysparm_limit')))
  const where = [{ column: 'opened_at', is: 'at_least', value: '2026-12-02T00:00:00Z' }]
  const wanted = { output: [{ number: 'N0' }, { number: 'N3' }, { number: 'N6' }], more: false, notes: [] }

  test('it says that there is more with "Link", with "X-Total-Count", or not at all', async () => {
    const heads: Array<(params: URLSearchParams) => Record<string, string>> = [
      (params) => ({ link: `<http://x/?a=1>;rel="first",<http://x/?a=2>;rel="${Number(params.get('sysparm_offset')) + Number(params.get('sysparm_limit')) < 7 ? 'next' : 'prev'}"` }),
      () => ({ 'x-total-count': '7' }),
      () => ({}),
    ]
    for (const head of heads) {
      const desk = await instance((params) => answer(200, JSON.stringify({ result: page(params) }), head(params)))
      expect(done(await desk.read(callOf({ ...READ, limit: 3, where })))).toMatchObject(wanted)
      expect(asked('incident').map(({ sysparm_offset, sysparm_limit }) => [sysparm_offset, sysparm_limit])).toEqual([['0', '4'], ['4', '100']])
      await wire!.close()
    }
  })

  test('a record that slips to the next page, because one was made in between, is there once', async () => {
    const desk = await instance((params) => answer(200, JSON.stringify({ result: params.get('sysparm_offset') === '0' ? all.slice(0, 4) : all.slice(3) }), { link: params.get('sysparm_offset') === '0' ? '<http://x/>;rel="next"' : '<http://x/>;rel="prev"' }))
    expect(done(await desk.read(callOf({ ...READ, limit: 3, where })))).toMatchObject(wanted)
  })

  test('after ten pages it stops and says that the rest is open', async () => {
    const desk = await instance((params) => answer(200, JSON.stringify({ result: params.get('sysparm_offset') === '0' ? [all[0]] : [] }), { link: '<http://x/>;rel="next"' }))
    expect(done(await desk.read(callOf({ ...READ, limit: 3 })))).toMatchObject({ output: [{ number: 'N0' }], more: true, notes: [expect.stringMatching(/^The first [\d,]+ records that the system "desk" looked at are read\. Behind them there are more/)] })
    expect(asked('incident')).toHaveLength(10)
    expect(Math.max(...asked('incident').map(({ sysparm_limit }) => Number(sysparm_limit)))).toBe(1000)
  })
})

test('a value that is not what its column or the package says is refused, and never bent', async () => {
  const wanted = list({ at: text({ format: 'date-time' }), state: { type: 'integer' } })
  for (const more of [{ opened_at: 'soon', state: '1' }, { opened_at: '2026-12-01 01:15:00', state: 'one' }]) {
    const desk = await instance(() => [record('A', more)])
    expect(await desk.read(callOf({ ...READ, columns: { at: 'opened_at', state: 'state' } }, {}, { outputSchema: wanted }))).toMatchObject({ kind: 'refused', code: 'bad_answer' })
    await wire!.close()
  }
})
