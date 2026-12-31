/** The tables in a file of JSON (KNW-6): which lists become tables, what their columns are called, and which row belongs to which. */
import { describe, expect, test } from 'bun:test'
import { type JsonRead, type JsonTable, linkUp, noteWords, problemWords, readJsonTable, tablesOfJson, withoutLists } from '../index.ts'
import type { FoundTable } from '../read.ts'

const READING = { zone: 'Europe/Berlin', whenOdd: 'text' } as const
const read = (text: string, name = 'returns.json'): JsonTable[] => {
  const found = tablesOfJson(text, name)
  if (!found.ok) throw new Error(problemWords(found.problem))
  return found.tables
}
const saidOf = (found: JsonRead): string | null => (found.ok ? null : problemWords(found.problem))
const typed = (table: JsonTable): FoundTable => {
  const found = readJsonTable(table, READING)
  if (!found.ok) throw new Error(problemWords(found.problem))
  return found.table
}
/** Every table by its place, with its headings, its kinds and its rows. */
const shown = (text: string, name?: string) => read(text, name).map((table) => {
  const { columns, rows } = typed(table)
  return { path: table.path, columns: columns.map(({ heading, type }) => `${heading}: ${type}`), rows }
})
const links = (text: string): Array<string | null> => {
  const tables = read(text)
  return tables.map((table) => {
    if (!table.within) return null
    const link = linkUp(table, typed(table), typed(tables[table.within.table]!))!
    return `${table.path}.${link.column} = ${tables[table.within.table]!.path ?? 'the file'}.${link.of}`
  })
}

describe('what becomes a table', () => {
  const ORDERS = [
    { no: 'R-1', customer: { name: 'Muster GmbH', city: 'Köln' }, total: 120.5, lines: [{ sku: 'S-1', pieces: 2 }, { sku: 'S-2', pieces: 1 }] },
    { no: 'R-2', customer: { name: 'Beispiel AG' }, total: 80, lines: [{ sku: 'S-1', pieces: 5 }] },
    { no: 'R-3', customer: { name: 'Beispiel AG', city: null }, total: 0, lines: [] },
  ]
  test('a list of orders and the list of their lines are two tables, and each line names its order', () => {
    const [orders, lines, ...others] = shown(JSON.stringify(ORDERS))
    expect(orders).toEqual({ path: null, columns: ['no: text', 'customer.name: text', 'customer.city: text', 'total: decimal'], rows: [['R-1', 'Muster GmbH', 'Köln', '120.5'], ['R-2', 'Beispiel AG', null, '80'], ['R-3', 'Beispiel AG', null, '0']] })
    expect(lines).toEqual({ path: 'lines', columns: ['no: text', 'sku: text', 'pieces: whole'], rows: [['R-1', 'S-1', '2'], ['R-1', 'S-2', '1'], ['R-2', 'S-1', '5']] })
    expect(others).toEqual([])
    expect(links(JSON.stringify(ORDERS))).toEqual([null, 'lines.no = the file.no'])
  })

  test('one object for each line gives the same as a list of them, with empty lines between them and with both ends of a line', () => {
    const whole = shown(JSON.stringify(ORDERS))
    expect(shown(ORDERS.map((order) => JSON.stringify(order)).join('\n'))).toEqual(whole)
    expect(shown(`\uFEFF\n${ORDERS.map((order) => JSON.stringify(order)).join('\r\n\r\n')}\r\n`, 'returns.jsonl')).toEqual(whole)
    // several objects behind each other, each over several lines
    expect(shown(ORDERS.map((order) => JSON.stringify(order, null, 2)).join('\n'))).toEqual(whole)
  })

  test('lists inside of one object are a table each, and the fields around them are one row', () => {
    const text = JSON.stringify({ exported: '2027-03-01', by: 'shop', orders: [{ no: 1, at: '2027-02-01' }, { no: 2, at: '2027-02-03' }], customers: [{ no: 7, name: 'A' }] })
    expect(shown(text)).toEqual([
      { path: null, columns: ['exported: date', 'by: text'], rows: [['2027-03-01', 'shop']] },
      { path: 'orders', columns: ['no: whole', 'at: date'], rows: [['1', '2027-02-01'], ['2', '2027-02-03']] },
      { path: 'customers', columns: ['no: whole', 'name: text'], rows: [['7', 'A']] },
    ])
    expect(read(text).map(({ isSingle }) => isSingle)).toEqual([true, false, false])
    // the one object is around all of them, so none of them has to say so
    expect(links(text)).toEqual([null, null, null])
    expect(read('{"data":{"orders":[{"a":1},{"a":2}]}}').map(({ path }) => path)).toEqual(['data.orders'])
  })

  test('lists inside of lists name the row above each, by its own number or by one that is made', () => {
    const text = JSON.stringify([
      { id: 10, lines: [{ no: 1, serials: ['a1', 'a2'] }, { no: 2, serials: ['b1'] }] },
      { id: 11, lines: [{ no: 1, serials: ['c1'] }] },
    ])
    expect(shown(text)).toEqual([
      { path: null, columns: ['id: whole'], rows: [['10'], ['11']] },
      { path: 'lines', columns: ['id: whole', 'no: whole', 'lines row: whole'], rows: [['10', '1', '1'], ['10', '2', '2'], ['11', '1', '3']] },
      { path: 'lines.serials', columns: ['lines row: whole', 'serials: text'], rows: [['1', 'a1'], ['1', 'a2'], ['2', 'b1'], ['3', 'c1']] },
    ])
    expect(links(text)).toEqual([null, 'lines.id = the file.id', 'lines.serials.lines_row = lines.lines_row'])
  })

  test('a line with a number of its own has that of its order under another name', () => {
    const text = JSON.stringify([{ id: 1, lines: [{ id: 'a1', serials: [{ id: 'x1' }] }] }, { id: 2, lines: [{ id: 'a2', serials: [{ id: 'x2' }] }] }])
    expect(shown(text).map(({ path, columns }) => [path, columns])).toEqual([[null, ['id: whole']], ['lines', ['returns id: whole', 'id: text']], ['lines.serials', ['lines id: text', 'id: text']]])
    expect(links(text)).toEqual([null, 'lines.returns_id = the file.id', 'lines.serials.lines_id = lines.id'])
  })

  test('nothing tells the rows apart: the number of the row does', () => {
    const text = JSON.stringify([{ name: 'A', tags: ['x', 'y'] }, { name: 'A', tags: ['x'] }])
    expect(shown(text)).toEqual([
      { path: null, columns: ['name: text', 'row: whole'], rows: [['A', '1'], ['A', '2']] },
      { path: 'tags', columns: ['row: whole', 'tags: text'], rows: [['1', 'x'], ['1', 'y'], ['2', 'x']] },
    ])
    expect(links(text)).toEqual([null, 'tags.row = the file.row'])
    // a number that is there twice, one that is missing in a row, an amount and a day do not tell them apart
    for (const [key, values] of [['no', [1, 1]], ['no', [1, null]], ['price', [1.5, 2.5]], ['day', ['2027-01-01', '2027-01-02']], ['mail', ['a1@x.test', 'a2@x.test']]] as const) {
      expect([key, shown(JSON.stringify(values.map((value) => ({ [key]: value, tags: ['x'] }))))[1]!.columns[0]]).toEqual([key, 'row: whole'])
    }
  })

  test('one value where others have a list is a list of one', () => {
    expect(shown('[{"no":1,"tags":"a"},{"no":2,"tags":["b","c"]},{"no":3},{"no":4,"tags":null}]')).toEqual([
      { path: null, columns: ['no: whole'], rows: [['1'], ['2'], ['3'], ['4']] }, { path: 'tags', columns: ['no: whole', 'tags: text'], rows: [['1', 'a'], ['2', 'b'], ['2', 'c']] },
    ])
    expect(shown('[{"no":1,"lines":{"sku":"a","parts":["p","q"]}},{"no":2,"lines":[{"sku":"b","parts":["r"]}]}]')).toEqual([
      { path: null, columns: ['no: whole'], rows: [['1'], ['2']] },
      { path: 'lines', columns: ['no: whole', 'sku: text', 'lines row: whole'], rows: [['1', 'a', '1'], ['2', 'b', '2']] },
      { path: 'lines.parts', columns: ['lines row: whole', 'parts: text'], rows: [['1', 'p'], ['1', 'q'], ['2', 'r']] },
    ])
  })

  test('a list of lists is read as a sheet, and a list in a list of an item stands in its cell', () => {
    expect(shown('[["Name","Amount"],["A",1.5],["B",2]]')).toEqual([{ path: null, columns: ['Name: text', 'Amount: decimal'], rows: [['A', '1.5'], ['B', '2']] }])
    expect(shown('[{"no":1,"at":[[7.1,50.2],[7.2,50.3]]}]')[1]).toEqual({ path: 'at', columns: ['no: whole', 'at: text'], rows: [['1', '[7.1,50.2]'], ['1', '[7.2,50.3]']] })
    expect(shown('[1,2,3]')).toEqual([{ path: null, columns: ['value: whole'], rows: [['1'], ['2'], ['3']] }])
  })

  test('an empty list, and items without a field, are no table', () => {
    expect(shown('[{"no":1,"lines":[]},{"no":2,"lines":[]}]')).toEqual([{ path: null, columns: ['no: whole'], rows: [['1'], ['2']] }])
    for (const text of ['[]', '{}', '', '  \n ', '5', '"a"', 'null', '{"a":[],"b":{}}']) expect([text, saidOf(tablesOfJson(text, 'a.json'))]).toEqual([text, 'There is no table in it: it needs a list of objects, or one object on each line.'])
  })
})

describe('what stands in a cell', () => {
  const kindsOf = (values: readonly string[]) => {
    const [table] = shown(`[${values.map((value) => `{"v":${value}}`).join(',')}]`)
    return [table!.columns[0], table!.rows.map(([value]) => value)]
  }
  test('a number keeps its digits, and one with more of them than a program counts with is a text', () => {
    expect(kindsOf(['1', '999999999999999'])).toEqual(['v: whole', ['1', '999999999999999']])
    expect(kindsOf(['1', '1000000000000000'])).toEqual(['v: text', ['1', '1000000000000000']])
    expect(kindsOf(['9007199254740993', '12345678901234567890'])).toEqual(['v: text', ['9007199254740993', '12345678901234567890']])
    expect(kindsOf(['1.10', '-0.05', '1.5e3', '2E-3', '-0'])).toEqual(['v: decimal', ['1.10', '-0.05', '1500', '0.002', '0']])
    expect(kindsOf(['0.1234567890123456789'])).toEqual(['v: decimal', ['0.1234567890123456789']])
    expect(kindsOf(['1e400', '1'])).toEqual(['v: text', ['1e400', '1']])
  })

  test('a column with numbers here and texts there holds texts, and the note names them', () => {
    const [table] = read(`[{"v":12.5},{"v":"12"},{"v":"lots"},${Array.from({ length: 30 }, (_, index) => `\n{"v":${index}}`).join(',')}]`)
    const { columns, notes } = typed(table!)
    expect(columns.map(({ type }) => type)).toEqual(['text'])
    expect(notes.map(noteWords)).toEqual(['A column holds texts, because not all of its values are numbers: "lots" in line 1, "v". So nobody can add it up or compare it by size.'])
  })

  test('days and times as texts, flags and nothing', () => {
    expect(kindsOf(['"2027-03-28"', 'null', '""', '"2027-03-29"'])).toEqual(['v: date', ['2027-03-28', '2027-03-29']])
    expect(kindsOf(['"2027-03-28T01:30:00Z"', '"2027-03-28T00:30:00Z"'])).toEqual(['v: time', ['2027-03-28T01:30:00Z', '2027-03-28T00:30:00Z']])
    expect(kindsOf(['true', 'false'])).toEqual(['v: boolean', ['true', 'false']])
  })

  test('what an export of MongoDB writes for a value is that value', () => {
    const text = '{"_id":{"$oid":"65f0c0ffee0000000000000a"},"at":{"$date":"2027-03-01T08:00:00Z"},"was":{"$date":{"$numberLong":"1800000000000"}},"total":{"$numberDecimal":"12.50"},"n":{"$numberInt":"7"},"big":{"$numberLong":"9007199254740993"},"odd":{"$numberDouble":"NaN"},"ref":{"$ref":"x"}}'
    expect(shown(`${text}\n${text.replace('000a', '000b')}`)).toEqual([{
      path: null, columns: ['_id: text', 'at: time', 'was: time', 'total: decimal', 'n: whole', 'big: text', 'odd: text', 'ref.$ref: text'],
      rows: ['a', 'b'].map((end) => [`65f0c0ffee000000000000${`0${end}`}`, '2027-03-01T08:00:00Z', '2027-01-15T08:00:00Z', '12.50', '7', '9007199254740993', null, 'x']),
    }])
  })

  test('a name with a point, a dollar sign, umlauts, an emoji or a tag is a heading as it is written', () => {
    const [table] = shown('[{"a.b":1,"$total":2,"Größe":3,"🎉":4,"<b>x</b>":5,"__proto__":6,"constructor":7}]')
    expect(table!.columns).toEqual(['a.b: whole', '$total: whole', 'Größe: whole', '🎉: whole', '<b>x</b>: whole', '__proto__: whole', 'constructor: whole'])
    expect(table!.rows).toEqual([['1', '2', '3', '4', '5', '6', '7']])
    // the same name twice in one object: the last one counts, as everywhere else
    expect(shown('[{"a":1,"a":2}]')[0]!.rows).toEqual([['2']])
  })

  test('a field with a text that is too long for a cell is left out, and the note says so', () => {
    const [table] = read(JSON.stringify([{ no: 1, page: 'x'.repeat(4001) }, { no: 2, page: 'y' }]))
    const { columns, notes } = typed(table!)
    expect(columns.map(({ name }) => name)).toEqual(['no'])
    expect(notes.map(noteWords)).toEqual(['"page" holds a text of more than 4,000 characters, and was left out.'])
  })
})

describe('a text that is no JSON', () => {
  test('names the line and the character', () => {
    const at = (text: string) => { const found = tablesOfJson(text, 'a.json'); return found.ok ? null : found.problem }
    expect(at('{"a":1}\n{"a":2,}\n{"a":3}')).toEqual({ code: 'broken_json', line: 2, column: 8 })
    expect(at('[\n  {"a": 1},\n  {"a": 2\n]')).toEqual({ code: 'broken_json', line: 4, column: 1 })
    expect(at('[{"a":1}] x')).toEqual({ code: 'broken_json', line: 1, column: 11 })
    expect(at('{"a":1}\n\nnot json\n')).toEqual({ code: 'broken_json', line: 3, column: 1 })
    expect(saidOf(tablesOfJson('{"a":1}\n{"a":"x', 'a.json'))).toBe('Line 2 is no complete JSON: character 6 of it does not fit. Nothing of the file was taken.')
    for (const text of ['{', '[', '{"a"', '{"a":', '{"a":1', '{a:1}', "{'a':1}", '[1,]', '[,1]', '[01]', '[1.]', '[+1]', '[.5]', '[NaN]', '["\t"]', String.raw`["\x"]`, String.raw`["\u12"]`, '[tru]', '[1 2]', '{"a":1 "b":2}', '["a']) expect([text, at(text)?.code]).toEqual([text, 'broken_json'])
  })

  test('with thousands of levels is refused in words, and 60 of them are read', () => {
    const nested = (levels: number) => `[${'{"a":'.repeat(levels)}1${'}'.repeat(levels)}]`
    expect(saidOf(tablesOfJson(nested(100_000), 'a.json'))).toBe('Line 1 has more than 60 levels inside of each other. Nothing of the file was taken.')
    expect(tablesOfJson(`[${'['.repeat(100_000)}`, 'a.json')).toMatchObject({ ok: false, problem: { code: 'too_deep' } })
    expect(tablesOfJson(nested(60), 'a.json').ok).toBe(true)
    expect(tablesOfJson(nested(61), 'a.json').ok).toBe(false)
  })
})

describe('against the reader of the language', () => {
  /** Always the same numbers, so that a failure can be repeated. */
  const chance = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648 }
  const signs = ['a', 'ä', '"', '\\', '\n', '\t', '/', '\u0000', '🎉', '}', ']', ',', ':', ' ', '\u2028', '€']
  function value(next: () => number, depth: number): unknown {
    const kind = Math.floor(next() * (depth > 3 ? 6 : 8))
    if (kind === 0) return null
    if (kind === 1) return next() < 0.5
    if (kind === 2) return Math.floor(next() * 1000)
    if (kind === 3) return Number((next() * 1000 - 500).toFixed(3))
    if (kind < 6) return Array.from({ length: Math.floor(next() * 6) }, () => signs[Math.floor(next() * signs.length)]).join('')
    if (kind === 6) return Array.from({ length: Math.floor(next() * 4) }, () => value(next, depth + 1))
    return Object.fromEntries(Array.from({ length: Math.floor(next() * 5) }, (_, index) => [`f${index}`, value(next, depth + 1)]))
  }

  test('2,000 files made by chance: each value of the rows is the one that stands there', () => {
    const next = chance(7)
    for (let round = 0; round < 2_000; round++) {
      const items = Array.from({ length: 1 + Math.floor(next() * 4) }, () => ({ first: Math.floor(next() * 100), then: value(next, 0) }))
      const [table] = read(JSON.stringify(items, null, next() < 0.5 ? 2 : undefined))
      expect(table!.rows.map(({ cells }) => (cells.get(0) as { exact: string }).exact)).toEqual(items.map(({ first }) => String(first)))
      const column = table!.headings!.indexOf('then')
      if (column < 0) continue
      for (const [index, { then }] of items.entries()) {
        const cell = table!.rows[index]!.cells.get(column)
        const expected = then === null || typeof then === 'object' || (typeof then === 'string' && then.trim() === '') ? undefined : typeof then === 'number' ? String(then) : then
        expect<unknown>(cell && (cell.kind === 'text' ? cell.text : cell.kind === 'number' ? cell.exact : cell.kind === 'boolean' ? cell.is : cell)).toEqual(expected)
      }
    }
  })

  test('3,000 broken files: whatever that reader refuses is refused, and nothing else', () => {
    const next = chance(11)
    for (let round = 0; round < 3_000; round++) {
      const text = JSON.stringify([value(next, 0), value(next, 0)])
      const at = Math.floor(next() * text.length)
      const broken = next() < 0.5 ? text.slice(0, at) + text.slice(at + 1) : text.slice(0, at) + signs[Math.floor(next() * signs.length)] + text.slice(at)
      let isJson = true
      try { JSON.parse(broken) } catch { isJson = false }
      const found = tablesOfJson(broken, 'a.json')
      expect([broken, found.ok || found.problem.code !== 'broken_json']).toEqual([broken, isJson])
    }
  })
})

describe('a file without some of its lists', () => {
  const pathsOf = (text: string) => read(text).map(({ path }) => path)
  const TEXT = '[{"no":1,"big":12345678901234567890,"lines":[{"sku":"S-1","parts":[{"p":1.50}]}],"tags":["a","b"],"to":{"stops":[{"at":"Köln \\u0041"}]}},\n {"no":2,"lines":{"sku":"S-2"},"tags":[]}]'

  test('has the tables that are left, and each of their values as it was written', () => {
    expect(pathsOf(TEXT)).toEqual([null, 'lines', 'lines.parts', 'tags', 'to.stops'])
    const less = withoutLists(TEXT, new Set(['lines', 'to.stops']))
    // a list goes with the ones inside of it, and also where one item has a single value in its place
    expect(less).toBe('[{"no":1,"big":12345678901234567890,"tags":["a","b"],"to":{}},{"no":2,"tags":[]}]')
    expect(pathsOf(less)).toEqual([null, 'tags'])
    expect(pathsOf(withoutLists(TEXT, new Set(['lines.parts'])))).toEqual([null, 'lines', 'tags', 'to.stops'])
    expect(withoutLists(TEXT, new Set(['lines.parts']))).toContain('"Köln \\u0041"')
  })

  test('stays as it is when all of them are wanted, and keeps one object for each line', () => {
    expect(withoutLists(TEXT, new Set())).toBe(TEXT)
    const lines = '{"a":1,"l":[1,2]}\n{"a":2,"l":[3]}\n'
    expect(withoutLists(lines, new Set(['l']))).toBe('{"a":1}\n{"a":2}')
    expect(pathsOf(withoutLists(lines, new Set(['l'])))).toEqual([null])
    // of an object with two lists one can go
    expect(pathsOf(withoutLists('{"returns":[{"a":1}],"customers":[{"b":2}]}', new Set(['customers'])))).toEqual(['returns'])
  })
})

test('a file of 16 MB on one line, with signs that are written in another way only at its end, is read in seconds', () => {
  const text = `[${Array.from({ length: 100_000 }, (_, index) => JSON.stringify({ no: `R-${index}`, customer: { name: `Customer ${index % 500}`, city: 'Köln' }, total: index * 1.25, at: '2027-03-01', lines: [{ sku: `S-${index % 40}`, pieces: index % 7 }, { sku: 'S-1', pieces: 2 }] })).join(',')},{"no":"R-x\\n","lines":[]}]`
  const from = performance.now()
  const tables = read(text)
  expect(tables.map(({ rows }) => rows.length)).toEqual([100_001, 200_000])
  expect(performance.now() - from).toBeLessThan(15_000)
  expect(read(withoutLists(text, new Set(['lines']))).map(({ rows }) => rows.length)).toEqual([100_001])
  expect(performance.now() - from).toBeLessThan(30_000)
}, 60_000)
