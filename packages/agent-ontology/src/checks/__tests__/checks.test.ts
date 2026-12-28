/** Where the checks draw their lines, with made-up answers. What a real database answers: packages/agent-runtime/src/ontology-checks. */
import { describe, expect, test } from 'bun:test'
import { entryDigest, type BusinessMap, type EntryContent, type MapEntry } from '../../entry/index.ts'
import { ConnectionLost, type DatabaseReader, type TableDescription } from '../../from-sql/index.ts'
import { memoryDatabase, table, type MadeTable } from '../../from-sql/__tests__/memory-database.ts'
import { checkMap, perhapsSame, sqlServerRows, timeColumns, withFewer, withResults, type Answer, type CheckOptions, type Fill, type Partners, type RowQuestions, type Twice } from '../index.ts'
import { exactOf } from '../../questions/index.ts'
import { withPersonalMarks } from '../private.ts'
import { listed, percent, shownValue } from '../say.ts'
import { keepsOldRows } from '../time.ts'

const TODAY = '2026-12-25'
const source = { kind: 'database', ref: 'shop' } as const
const entry = (kind: 'object' | 'link' | 'number', content: EntryContent): MapEntry => ({ kind, content: { source, ...content }, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
const text = { type: 'string', nullable: true }

interface Said { fill?: Partial<Fill>; twice?: Partial<Twice>; partners?: Partial<Partners>; number?: string | null }
const rowsThat = ({ fill, twice, partners, number = null }: Said): RowQuestions => ({
  fill: async ({ columns, times }) => ({ ok: true, value: { rows: 100, all: true, empty: columns.map(() => 0), newest: times.map(() => null), ...fill, same: (fill?.same ?? []).filter((pair) => pair.every((name) => columns.includes(name))) } }),
  twice: async () => ({ ok: true, value: { rows: 100, all: true, twice: 0, empty: 0, examples: [], ...twice } }),
  partners: async () => ({ ok: true, value: { rows: 100, all: true, found: 100, several: 0, without: [], withSeveral: [], ...partners } }),
  number: async () => ({ ok: true, value: number === null ? null : exactOf(number) }),
})
const SHOP: MadeTable[] = [table('public.orders', { id: 'integer', customer: 'text?', note: 'text?', changed_at: 'moment?', wanted_on: 'date?' }), table('public.customers', { id: 'text', name: 'text?' })]
const order = entry('object', { id: 'order', title: 'Order', table: 'public.orders', key: ['id'], fields: { id: { type: 'integer' }, customer: text, note: text } })
const customer = entry('object', { id: 'customer', title: 'Customer', table: 'public.customers', key: ['id'], fields: { id: { type: 'string' }, name: text } })
const link = (more: object = {}) => entry('link', { id: 'customer-of-order', title: 'Customer of the order', from: { object: 'order', fields: ['customer'] }, to: { object: 'customer', fields: ['id'] }, many: 'from', ...more })
const mapOf = (...entries: MapEntry[]): BusinessMap => ({ entries, removed: [] })
const look = async (said: Said, entries = [order, customer, link()], reader: DatabaseReader = memoryDatabase(SHOP), more: { examples?: boolean } = {}) => checkMap({ map: mapOf(...entries), databases: new Map([['shop', { reader, rows: rowsThat(said) }]]), today: TODAY, ...more })
const resultsOf = async (key: string, said: Said) => Object.fromEntries((await look(said)).get(key)!.results.map(({ name, outcome, note }) => [name, note === undefined ? outcome : `${outcome}: ${note}`]))

describe('where the lines are', () => {
  test('a link holds from 90 of 100 rows on', async () => {
    const at = async (found: number) => (await resultsOf('link/customer-of-order', { partners: { found, without: [['7', 'x']] } })).partner
    expect(await at(100)).toBe('passed')
    expect(await at(99)).toBe('passed: 1 of 100 rows (1%) finds no partner, such as id "7", customer "x".')
    expect(await at(90)).toStartWith('passed: 10 of 100 rows (10%) find no partner')
    expect(await at(89)).toStartWith('failed: 11 of 100 rows (11%) find no partner')
  })
  test('a field is nearly always empty from 90 of 100 rows on, and not when there are only a few', async () => {
    const at = async (rows: number, empty: number) => (await resultsOf('object/order', { fill: { rows, empty: [0, 0, empty] } })).fields
    expect([await at(100, 89), await at(9, 9)]).toEqual(['passed', 'passed'])
    expect(await at(100, 90)).toBe('passed: "note" is empty in 90 of 100 rows.')
    expect(await at(1_000, 1_000)).toBe('passed: "note" is empty in all 1,000 rows.')
  })
  test('two fields that say the same are told from ten rows on', async () => {
    const at = async (rows: number) => (await resultsOf('object/order', { fill: { rows, same: [['customer', 'note']] } })).fields
    expect(await at(9)).toBe('passed')
    expect(await at(10)).toBe('passed: "customer" and "note" say the same in all 10 rows that were looked at.')
  })
  test('a table is old after a year without a row. A day that is not the time of the row only shows that it is in use', async () => {
    const at = async (changed: string | null, wanted: string | null) => { const found = (await look({ fill: { newest: [changed, wanted] } })).get('object/order')!; return [found.object!.newest?.in ?? null, found.results.find(({ name }) => name === 'age')?.note?.slice(0, 32) ?? null] }
    expect(await at('2025-12-25', null)).toEqual(['changed_at', null])
    expect(await at('2025-12-24', null)).toEqual(['changed_at', 'The newest row is of 2025-12-24 '])
    expect(await at('2025-12-24', '2026-12-24')).toEqual(['changed_at', 'The newest row is of 2025-12-24 '])
    expect(await at(null, '2026-12-24')).toEqual(['wanted_on', null])
    expect(await at(null, '1999-01-01')).toEqual([null, null])
  })
  test('without examples the age of a table is said, and not the day of its newest row', async () => {
    const at = async (day: string) => (await look({ fill: { newest: [day, null] } }, undefined, undefined, { examples: false })).get('object/order')!.results.find(({ name }) => name === 'age')!.note
    expect(await at('2025-12-24')).toBe('The newest row is more than a year old ("changed_at"). Does anybody still use this?')
    expect(await at('2020-01-31')).toBe('The newest row is more than 6 years old ("changed_at"). Does anybody still use this?')
  })
  test('an empty part of the key is told, and a key of the table of which one part may be empty is counted', async () => {
    const nameless = { ...customer, content: { ...customer.content, key: ['id', 'name'] } }
    const found = await look({ twice: { empty: 1 } }, [nameless])
    const part = async (all: boolean, uniqueKeys: string[][]) => (await look({ twice: { all } }, [customer], memoryDatabase([{ ...SHOP[1]!, primaryKey: null, uniqueKeys, columns: SHOP[1]!.columns.map((one) => ({ ...one, nullable: true })) }]))).get('object/customer')!.results[1]
    expect([await part(false, []), await part(false, [['id']]), await part(true, [])]).toEqual([{ name: 'key', outcome: 'passed', note: 'Only 100 rows were looked at.' }, { name: 'key', outcome: 'passed' }, { name: 'key', outcome: 'passed' }])
    expect(found.get('object/customer')!.results[1]).toMatchObject({ name: 'key', outcome: 'failed', note: 'One of "id" and "name" is empty in 1 of 100 rows, and a key is never empty.' })
  })
})

describe('a draft that is not complete', () => {
  test('without a key, with a key that is no field, without a table, and a link without an object', async () => {
    const without = (more: object) => entry('object', { ...order.content, ...more })
    const first = async (one: MapEntry, all = [one, customer]) => (await look({}, all)).get(`${one.kind}/${one.content.id}`)!.results.find(({ outcome }) => outcome !== 'passed')
    expect(await first(without({ key: undefined }))).toMatchObject({ name: 'key', outcome: 'failed' })
    expect(await first(without({ key: ['number'] }))).toEqual({ name: 'key', outcome: 'failed', note: '"number" is a part of the key and no field of the object.' })
    expect(await first(without({ table: undefined }))).toEqual({ name: 'table', outcome: 'not_run', note: 'This object does not say in which table it lies.' })
    expect(await first(without({ source: { kind: 'service', ref: 'shop' } }))).toEqual({ name: 'table', outcome: 'not_run', note: 'Nobody said where its database is.' })
    expect(await first(link())).toEqual({ name: 'partner', outcome: 'failed', note: 'One of its two objects is not in the map.' })
    expect(await first(link({ to: { object: 'customer', fields: ['number'] } }), [order, customer, link({ to: { object: 'customer', fields: ['number'] } })])).toEqual({ name: 'partner', outcome: 'failed', note: 'One of its fields is no field of its object any more.' })
  })
  test('an entry without a source does not become "tested", although everything has passed', async () => {
    const map = mapOf(entry('object', { ...order.content, source: undefined }), order)
    const digest = await Promise.all(map.entries.map(entryDigest))
    const passed = { results: [{ name: 'key', outcome: 'passed' as const }] }
    const one = mapOf({ ...map.entries[0]!, content: { ...map.entries[0]!.content, id: 'other' } }, order)
    const after = await withResults(one, new Map([['object/other', { ...passed, digest: await entryDigest(one.entries[0]!) }], ['object/order', { ...passed, digest: digest[1]! }]]), { kind: 'program', name: 'checks' }, '2026-12-25T00:00:00Z')
    expect(after.entries.map(({ state, checks }) => [state, checks!.results[0]!.name])).toEqual([['draft', 'source'], ['tested', 'key']])
  })
})

test('the database is asked once for all tables, and only for those that are needed', async () => {
  const only = async (key: string, reader = memoryDatabase(SHOP)) => { await checkMap({ map: mapOf(order, customer, link()), databases: new Map([['shop', { reader, rows: rowsThat({}) }]]), today: TODAY, only: (one) => one.content.id === key }); return reader.asked.map(({ method, about }) => `${method} ${(JSON.parse(about) as ({ name: string } | string[])[] | null)?.map((one) => (Array.isArray(one) ? one.join('.') : one.name)).join() ?? ''}`.trim()) }
  expect(await only('customer-of-order')).toEqual(['find public.orders,public.customers', 'describe orders,customers'])
  expect(await only('order')).toEqual(['find public.orders', 'describe orders'])
  // the list of all tables is long in a warehouse, so only a name that leads nowhere is looked for in it
  expect(await only('order', memoryDatabase([]))).toEqual(['find public.orders', 'list'])
})

describe('many entries', () => {
  const [tables, objects] = [Array.from({ length: 12 }, (_, n) => table(`public.t${n}`, { id: 'integer' })), Array.from({ length: 12 }, (_, n) => entry('object', { id: `t${n}`, title: `T${n}`, table: `public.t${n}`, key: ['id'], fields: { id: { type: 'integer' } } }))]
  /** `answer` gets the number of the question. */
  const run = async (answer: (nth: number) => Promise<Answer<Fill>>, more: Partial<CheckOptions> = {}) => {
    let [asked, now, most] = [0, 0, 0]
    const rows: RowQuestions = { ...rowsThat({}), fill: async (question) => { most = Math.max(most, ++now); try { await Bun.sleep(1); const said = await answer(++asked); return said.ok ? rowsThat({}).fill(question) : said } finally { now-- } } }
    const looks = await checkMap({ map: mapOf(...objects), databases: new Map([['shop', { reader: memoryDatabase(tables), rows }]]), today: TODAY, ...more })
    return { asked, most, outcomes: [...looks.values()].map(({ results }) => results.at(-1)!.outcome), looks }
  }
  const good = { ok: true, value: {} } as Answer<Fill>
  const lost = () => Promise.reject(new ConnectionLost('gone'))

  test('are looked at two at a time, because the database has other work to do', async () => {
    expect((await run(async () => good)).most).toBe(2)
  })
  test('go on after a connection that broke now and then, and end after three in a row', async () => {
    const [now, all] = [await run((nth) => (nth % 2 === 0 ? lost() : Promise.resolve(good))), await run(lost)]
    expect([now.asked, now.outcomes.filter((one) => one === 'passed').length]).toEqual([12, 6])
    expect(all.asked).toBeLessThanOrEqual(4)
    expect(all.outcomes).toEqual(Array.from({ length: 12 }, () => 'not_run' as const))
  })
  test('end when somebody ends them, with what is done so far', async () => {
    const stop = new AbortController()
    const { looks } = await run(async (nth) => { if (nth === 4) stop.abort(); return good }, { signal: stop.signal })
    expect(looks.size).toBeGreaterThanOrEqual(4)
    expect(looks.size).toBeLessThanOrEqual(5)
  })
  test('a mistake of ours is no result of a check', async () => {
    await expect(run(() => Promise.reject(new TypeError('ours')))).rejects.toThrow('ours')
  })
  test('one that fails after its time is over ends nothing', async () => {
    const { outcomes } = await run(async (nth) => { if (nth > 1) return good; await Bun.sleep(30); throw new ConnectionLost('late') }, { timeoutMs: 10 })
    await Bun.sleep(40)
    expect(outcomes.filter((one) => one === 'not_run')).toHaveLength(1)
  })
})

test('a table that the database lists and does not describe says nothing about its object', async () => {
  const reader = memoryDatabase(SHOP)
  const deaf: DatabaseReader = { ...reader, describe: async (tables) => ({ tables: [], notRead: tables.map((one) => ({ table: one, why: 'failed' as const, message: 'The database cannot read it (42P17).' })) }) }
  const found = await look({}, [order], deaf)
  expect(found.get('object/order')!.results).toEqual([{ name: 'table', outcome: 'not_run', note: 'The database cannot read it (42P17).' }])
})

describe('which fields are personal', () => {
  test('those that a person has marked, also without a table', () => {
    const marked = withPersonalMarks(new Map([['a', { id: 'a', title: 'a', fields: { x: { type: 'string', personal: true }, y: text } } as EntryContent]]), [], () => null)
    expect(marked.get('a')!.fields).toEqual({ x: { type: 'string', personal: true }, y: text })
  })
  test('those that a link compares with one, also through another link, and no others', () => {
    const [a, b, c] = [table('public.a', { x: 'text' }), table('public.b', { y: 'text', z: 'text' }), table('public.c', { email: 'text' })]
    const objects = new Map(([['a', ['x']], ['b', ['y', 'z']], ['c', ['email']]] as const).map(([id, fields]) => [id, { id, title: id, fields: Object.fromEntries(fields.map((name) => [name, text])) } as EntryContent]))
    const links = [{ id: '1', title: '', from: { object: 'a', fields: ['x'] }, to: { object: 'b', fields: ['y'] } }, { id: '2', title: '', from: { object: 'b', fields: ['y'] }, to: { object: 'c', fields: ['email'] } }]
    const marked = withPersonalMarks(objects, links, (id) => (({ a, b, c }) as Record<string, TableDescription>)[id]!)
    const personal = [...marked.values()].flatMap(({ id, fields }) => Object.entries(fields as Record<string, { personal?: boolean }>).filter(([, shape]) => shape.personal).map(([name]) => `${id}.${name}`))
    expect(personal).toEqual(['a.x', 'b.y', 'c.email'])
    // the same from a mark of a person, where no name says it
    const own = new Map([...objects].map(([id, one]) => [id, id === 'a' ? { ...one, fields: { x: { ...text, personal: true } } } : one] as const))
    expect((withPersonalMarks(own, links.slice(0, 1), () => null).get('b')!.fields as Record<string, object>)).toEqual({ y: { ...text, personal: true }, z: text })
    expect((objects.get('a')!.fields as Record<string, object>).x).toEqual(text)
  })
})

test('the results stand in the order of the map, whichever answer comes first', async () => {
  const answers = rowsThat({})
  let isFirst = true
  const rows: RowQuestions = { ...answers, twice: async (question) => { if (isFirst) { isFirst = false; await Bun.sleep(20) } return await answers.twice(question) } }
  const looks = await checkMap({ map: mapOf(order, customer, link()), databases: new Map([['shop', { reader: memoryDatabase(SHOP), rows }]]), today: TODAY })
  expect([...looks.keys()]).toEqual(['object/order', 'object/customer', 'link/customer-of-order'])
})

test('without examples no answer has a key or a value, and the database is not asked for one', async () => {
  const asked: unknown[] = []
  const answers = rowsThat({ twice: { twice: 2, examples: [['7']] }, partners: { found: 99, several: 1, without: [['8', 'x']], withSeveral: [['9', 'y']] } })
  const rows: RowQuestions = { ...answers, twice: (question) => (asked.push(question.show), answers.twice(question)), partners: (question) => (asked.push(question.show), answers.partners(question)) }
  const said = async (examples: boolean) => [...(await checkMap({ map: mapOf({ ...order, content: { ...order.content, key: ['customer'] } }, customer, link()), databases: new Map([['shop', { reader: memoryDatabase(SHOP), rows }]]), today: TODAY, examples })).values()].flatMap(({ results }) => results.flatMap(({ note }) => note ?? []))
  const full = await said(true)
  expect(full).toEqual([
    '"customer" is not different in each row: 2 of 100 rows share theirs with another one, such as customer "7".',
    '"id" is not different in each row: 2 of 100 rows share theirs with another one, such as id "7".',
    '1 of 100 rows (1%) finds no partner, such as customer "8".',
    '1 of 100 rows finds more than one partner, such as customer "9". This entry says that there is only one.',
  ])
  expect(asked.splice(0).flat()).not.toEqual([])
  expect(await said(false)).toEqual(full.map((one) => one.replace(/, such as \w+ "\d"/, '')))
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.flat()).toEqual([])
})

test('which columns say when a row was written', () => {
  const kinds = { created_at: 'moment', AEDAT: 'date', 'geändert_am': 'date', opened_on: 'date', valid_until: 'moment', due_date: 'date', birth_date: 'date', shippedAt: 'moment', created_by: 'text' }
  expect(timeColumns(table('public.x', { a: 'text' }))).toEqual({ written: [], other: [] })
  const columns = Object.entries(kinds).map(([name, kind]) => ({ name, kind: kind as 'date', type: kind, nullable: true }))
  expect(timeColumns({ ...table('public.x', { a: 'text' }), columns })).toEqual({ written: ['created_at', 'AEDAT', 'geändert_am', 'shippedAt'], other: ['opened_on'] })
  expect([['archive', 'orders'], ['public', 'price_history'], ['public', 'orders']].map(([schema, name]) => keepsOldRows({ schema: schema!, name: name! }))).toEqual([true, true, false])
})

test('only columns that can say the same are compared, and not more than 200 pairs', () => {
  const column = (name: string, more: object = {}) => ({ name, kind: 'text', empty: 1, letters: 40, varies: true, ...more })
  expect(perhapsSame([column('a'), column('b'), column('c', { letters: 41 }), column('d', { empty: 2 }), column('e', { kind: 'integer' }), column('f', { varies: false }), column('g', { empty: null }), column('h')])).toEqual([['a', 'b'], ['a', 'h'], ['b', 'h']])
  expect(perhapsSame(Array.from({ length: 200 }, (_, n) => column(`c${n}`)))).toHaveLength(200)
})

test('what takes too long is asked about fewer rows once, and everything else is not', async () => {
  const asked: number[] = []
  const answers = (...all: Answer<number>[]) => { asked.length = 0; return withFewer(50_000, async (rows) => { asked.push(rows); return all.shift()! }) }
  expect([await answers({ ok: false, why: 'too_slow' }, { ok: true, value: 1 }), [...asked]]).toEqual([{ ok: true, value: 1 }, [50_000, 1_000]])
  expect([await answers({ ok: false, why: 'too_slow' }, { ok: false, why: 'too_slow' }), [...asked]]).toEqual([{ ok: false, why: 'too_slow' }, [50_000, 1_000]])
  expect([await answers({ ok: false, why: 'no_right' }), [...asked]]).toEqual([{ ok: false, why: 'no_right' }, [50_000]])
})

test('what a value may do to a sentence', () => {
  expect(shownValue('a\nb\u202Ec\u0007')).toBe('"a b c "')
  expect(shownValue('x'.repeat(61))).toBe(`"${'x'.repeat(59)}…"`)
  expect([shownValue('x'.repeat(60)).length, shownValue(null)]).toEqual([62, 'nothing'])
  expect([listed(['a']), listed(['a', 'b', 'c'])]).toEqual(['"a"', '"a", "b" and "c"'])
  expect([percent(0, 0), percent(0, 9), percent(1, 9_999), percent(9_998, 9_999), percent(9, 9), percent(1, 3)]).toEqual(['0%', '0%', 'less than 1%', 'more than 99%', '100%', '33%'])
})

test('SQL Server gives its numbers in columns, and its examples as JSON', async () => {
  const [orders, texts] = [SHOP[0]!, [] as string[]]
  const rows = sqlServerRows({
    async query(text) {
      texts.push(text)
      if (text.includes('has_perms_by_name')) return [{ name: 'id' }, { name: 'customer' }, { name: 'note' }, { name: 'changed_at' }]
      if (text.includes('as t0')) return [{ t0: '2026-12-01' }]
      return [{ looked: 20, e0: 0, l0: 30, d0: 1, e1: 2, l1: 50, d1: 1, e2: 2, l2: 50, d2: 1, x0: 0, found: 19, several: 1, twice: 2, empty: 3, examples: '[{"v0":7}]', without: '[{"s0":"1","s1":null}]', with_several: null }]
    },
  })
  expect(await rows.fill({ table: orders, columns: ['id', 'customer', 'note', 'wanted_on'], times: ['changed_at', 'wanted_on'], today: TODAY })).toEqual({ ok: true, value: { rows: 20, all: true, empty: [0, 2, 2, null], same: [['customer', 'note']], newest: ['2026-12-01', null] } })
  expect(await rows.twice({ table: orders, columns: ['id', 'note'], show: ['id'] })).toEqual({ ok: true, value: { rows: 20, all: true, twice: 2, empty: 3, examples: [['7']] } })
  expect(await rows.partners({ from: { table: orders, columns: ['customer'] }, to: { table: SHOP[1]!, columns: ['id'] }, when: { column: 'note', equals: 'x' }, show: ['id', 'customer'] })).toEqual({ ok: true, value: { rows: 20, all: true, found: 19, several: 1, without: [['1', null]], withSeveral: [] } })
  expect(texts.filter((one) => /\b(?:insert|update|delete|drop|alter|exec)\b/i.test(one))).toEqual([])
})

describe('a number with one meaning', () => {
  const fields = { id: { type: 'integer', agents_may: ['add_up'] }, customer: { ...text, agents_may: ['show'] }, note: text }
  const asked = entry('object', { ...order.content, fields, questions: { connection: 'shop', rows: [] } })
  const number = (more: object = {}) => entry('number', { id: 'total', title: 'Total', object: 'order', formula: 'sum(id)', unit: 'EUR', ...more })
  const said = async (more: object, value: string | null, objects = [asked]) => (await look({ number: value }, [...objects, number(more)])).get('number/total')!.results.map(({ name, outcome, note }) => [name, outcome, note ?? ''].join(' | '))
  const known = { known: { is: '1200.50' } }

  test('the known answer is compared up to its last digit, and the text says both', async () => {
    expect(await said(known, '1200.5049')).toEqual(['formula | passed | ', 'known answer | passed | '])
    expect(await said(known, '1200.51')).toEqual(['formula | passed | ', 'known answer | failed | The known answer is 1,200.50 EUR, and it comes out at 1,200.51 EUR. Either the formula is not the one that gave it, or somebody has changed the data of that time.'])
    expect((await said(known, null))[1]).toContain('there is no number')
    expect(await said({}, '7')).toEqual(['formula | passed | Over all rows it is 7 EUR now. Nobody has written down a known answer, so nobody notices when it changes.'])
  })
  test('without examples the distance is said, and never the number', async () => {
    const at = async (value: string) => (await look({ number: value }, [asked, number(known)], undefined, { examples: false })).get('number/total')!.results[1]!.note
    expect([await at('1200.51'), await at('1100'), await at('1'), await at('-1200.49')].map((note) => /differently[^.]*/.exec(note!)![0])).toEqual(['differently, by less than 1%', 'differently, by less than 10%', 'differently, by more than 10%', 'differently'])
  })
  test('a formula with a mistake, a table that is not there, and an object that nobody has', async () => {
    expect(await said({ formula: 'sum(note)' }, '7')).toEqual([expect.stringContaining('formula | failed | "formula": Agents may never use "note"')])
    expect(await said({ formula: 'sum(' }, '7')).toEqual([expect.stringContaining('formula | failed | "formula"')])
    expect(await said(known, '7', [entry('object', { ...asked.content, table: 'public.gone' })])).toEqual([expect.stringContaining('formula | failed | "Order" cannot be looked at.')])
    expect(await said(known, '7', [])).toEqual(['formula | failed | The object over whose rows it goes is not in the map.'])
    expect((await said({ ...known, object: 7 }, '7'))[0]).toStartWith('formula | failed')
  })
  test('a table without a key can be added up, when agents may ask for it', async () => {
    const keyOf = async (object: MapEntry) => (await look({}, [object])).get('object/order')!.results.find(({ name }) => name === 'key')!.outcome
    expect([await keyOf(entry('object', { ...asked.content, key: [] })), await keyOf(entry('object', { ...order.content, key: [] }))]).toEqual(['passed', 'failed'])
  })
})
