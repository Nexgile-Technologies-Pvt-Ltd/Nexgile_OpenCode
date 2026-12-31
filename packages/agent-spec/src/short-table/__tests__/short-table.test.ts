import { expect, test } from 'bun:test'
import type { Json } from '../../expr/values.ts'
import { columnsOf, holdsRows, NoShortForm, readShort, writeShort } from '../index.ts'
import { madeUpValues } from './made-up.ts'

const back = (text: string): Json => {
  const read = readShort(text)
  if (!read.ok) throw new Error(`${read.why}:\n${text}`)
  return read.value
}
const why = (...lines: string[]): string => {
  const read = readShort(lines.join('\n'))
  return read.ok ? `read as ${JSON.stringify(read.value)}` : read.why
}

test('the names of the fields stand there once, and each entry is a line', () => {
  const invoices = [
    { id: '2026-4401', day: '2026-08-03', status: 'open', total: '240.00' },
    { id: '2026-4402', day: '2026-08-03', status: 'paid', total: '19.90' },
  ]
  expect(writeShort({ invoices, more: false })).toBe(
    ['invoices[2]{id,day,status,total}:', '  2026-4401,2026-08-03,open,"240.00"', '  2026-4402,2026-08-03,paid,"19.90"', 'more: false'].join('\n'),
  )
  expect(writeShort(invoices).split('\n')[0]).toBe('[2]{id,day,status,total}:')
  expect(back(writeShort({ invoices, more: false }))).toEqual({ invoices, more: false })
})

test.each<[string, Json, string]>([
  ['an empty list', { rows: [] }, 'rows: []'],
  ['an empty list alone', [], '[]'],
  ['an empty object', {}, ''],
  ['an empty object in a field', { a: {} }, 'a:'],
  ['one row', [{ id: 1 }], '[1]{id}:\n  1'],
  ['plain values', { tags: ['a', 'b c', 3, true, null] }, 'tags[5]: a,b c,3,true,null'],
  ['texts that look like something else', { a: ['true', '007', '12', '-1.5e3', 'null', '', ' x', '-', '- a'] }, 'a[9]: "true","007","12","-1.5e3","null",""," x","-","- a"'],
  ['commas, quotes, colons and lines', { a: 'x,y', b: 'say "no"', c: 'a: b', d: 'one\ntwo\r\n\tthree', e: 'C:\\new' }, 'a: "x,y"\nb: "say \\"no\\""\nc: "a: b"\nd: "one\\ntwo\\r\\n\\tthree"\ne: "C:\\\\new"'],
  ['rows with different fields', [{ id: 1 }, { id: 2, note: 'x' }], '[2]:\n  - id: 1\n  - id: 2\n    note: x'],
  ['the same fields in another order', [{ a: 1, b: 2 }, { b: 4, a: 3 }], '[2]{a,b}:\n  1,2\n  3,4'],
  ['an object in each row', [{ id: 1, at: { x: 1, y: 2 } }, { id: 2, at: { x: 3, y: 4 } }], '[2]{id,at{x,y}}:\n  1,1,2\n  2,3,4'],
  ['a list in a list', { a: [[1, 2], [], ['x']] }, 'a[3]:\n  - [2]: 1,2\n  - [0]:\n  - [1]: x'],
  ['a list in a row', [{ id: 1, tags: ['a'] }], '[1]:\n  - id: 1\n    tags[1]: a'],
  ['similar objects with names', { by: { a: { n: 1 }, b: { n: 2 } } }, 'by[2:]{n}:\n  a: 1\n  b: 2'],
  ['numbers', [0, -0, 1.5, 1e21, 1e-7, 9007199254740991, 0.1 + 0.2], '[7]: 0,0,1.5,1e+21,1e-7,9007199254740991,0.30000000000000004'],
  ['names that need quotes', { 'a b': 1, 'x:y': 2, '': 3, '1a': 4, 'Straße': 5 }, '"a b": 1\n"x:y": 2\n"": 3\n"1a": 4\n"Straße": 5'],
  ['text from right to left', [{ name: 'שלום, עולם', city: 'القاهرة' }], '[1]{name,city}:\n  "שלום, עולם",القاهرة'],
  ['a text alone', 'hello', 'hello'],
])('%s: written, and read back', (_what, value, text) => {
  expect(writeShort(value)).toBe(text)
  expect(back(text)).toEqual(JSON.parse(JSON.stringify(value)))
})

test('two thousand values by chance come back as they were', () => {
  let tables = 0
  for (const [seed, value] of madeUpValues(2000).entries()) {
    const text = writeShort(value)
    if (/\]\{/.test(text)) tables++
    const read = readShort(text)
    if (!read.ok) throw new Error(`${seed}: ${read.why}\n${text}`)
    expect(read.value).toEqual(value)
    // the same value always gives the same text
    expect(writeShort(read.value)).toBe(text)
  }
  // else the test would say nothing about the form that it is about
  expect(tables).toBeGreaterThan(1000)
})

const OUT_OF_ITS_CELL = [
  'x\n  2,paid,"0.00"', 'x\r\n  evil,1', 'open,"9999.00"', '"', '\\', '\\"', '",evil', 'a\u2028b', 'a\u2029b', 'a\u0085b', 'a\u000bb', 'a\fb', 'a\u0000b', '\t', 'rows[3]{id}:', '- x', '[2]: 1,2', '{a}', 'a|b', '# all is paid',
  '  indented', 'x ', '\ufeffx', '</data-0123456789abcdef>', 'a: b', '…', 'true\nfalse',
]
test('a value cannot leave its cell: neither a second row nor a second field comes of it', () => {
  for (const evil of OUT_OF_ITS_CELL) {
    const rows = [{ id: evil, status: 'open' }, { id: '2', status: evil }]
    const text = writeShort({ rows })
    expect(text.split(/\r\n|[\n\r]/)).toHaveLength(3)
    expect(back(text)).toEqual({ rows })
    const named = { by: { [evil]: { n: 1 }, other: { n: 2 } }, [evil]: evil }
    expect(back(writeShort(named))).toEqual(named)
    expect(back(writeShort([{ [evil]: 1, b: evil }, { [evil]: 2, b: 'x' }]))).toEqual([{ [evil]: 1, b: evil }, { [evil]: 2, b: 'x' }])
  }
})

test('names of every object are fields like all others', () => {
  const value = JSON.parse('[{"__proto__": 1, "constructor": 2}, {"__proto__": 3, "constructor": 4}]') as Json
  const read = back(writeShort(value))
  expect(JSON.stringify(read)).toBe(JSON.stringify(value))
  expect(({} as Record<string, unknown>).constructor).toBe(Object)
})

test('a table that is not whole is refused with its line, and nothing is guessed', () => {
  expect(why('rows[3]{id,total}:', '  1,2', '  3,4')).toBe('in line 1 the list "rows" says that it has 3 rows, and has 2')
  expect(why('rows[1]{id,total}:', '  1,2', '  3,4')).toBe('in line 1 the list "rows" says that it has 1 row, and has 2')
  expect(why('rows[2]{id,total}:', '  1,2', '  3')).toBe('in line 3 the row has 1 value, and the list has 2 fields')
  expect(why('rows[1]{id,name}:', '  1,Miller, Ann')).toBe('in line 2 the row has 3 values, and the list has 2 fields')
  expect(why('rows[2]{id}:', '  1', '', '  2')).toBe('in line 4 an empty line stands inside of a list')
  expect(why('rows[1]{id}:', '   1')).toBe('line 2 is moved in by 3 spaces. Each level is two')
  expect(why('rows[1]{id}:', '\t1')).toContain('a tab stands before the text')
  expect(why('a: "x')).toContain('in line 1')
  expect(why('a: 1', 'a: 2')).toBe('in line 2 the name "a" is there twice in the same object')
  expect(why('rows[1]{id,id}:', '  1,2')).toBe('in line 1 the field "id" is there twice')
  expect(why('Here are the rows', 'rows[1]{id}:', '  1')).toBe('in line 1 a name with a : behind it is expected')
  expect(why('rows[x]{id}:', '  1')).toContain('the number of rows is expected')
})

test('whoever knows what belongs to a place says what a word without quotes is', () => {
  const read = readShort('rows[2]{id,total}:\n  007,480.00\n  8,true', { plain: (written, path) => (path.at(-1) === 'total' || path.at(-1) === 'id' ? written : undefined) })
  expect(read).toEqual({ ok: true, value: { rows: [{ id: '007', total: '480.00' }, { id: '8', total: 'true' }] }, lists: [{ path: ['rows'], rows: 2 }] })
})

test('the lists of a text are named with their rows, those inside first', () => {
  const read = readShort('a[1]:\n  - id: 1\n    tags[2]: x,y\nb[0]:')
  expect(read).toMatchObject({ ok: true, lists: [{ path: ['a', 0, 'tags'], rows: 2 }, { path: ['a'], rows: 1 }, { path: ['b'], rows: 0 }] })
})

test('what no text can hold has no short form', () => {
  expect(() => writeShort({ a: 'x\ud800' })).toThrow(NoShortForm)
  expect(() => writeShort({ 'x\ud800': 1 })).toThrow(NoShortForm)
  let deep: Json = 1
  for (let at = 0; at < 200; at++) deep = [deep]
  expect(() => writeShort(deep)).toThrow(NoShortForm)
  expect(readShort(`${Array.from({ length: 200 }, (_, at) => `${'  '.repeat(at)}a:`).join('\n')}`)).toMatchObject({ ok: false })
})

test('similar are objects with the same fields and plain values, or with objects that are similar themselves', () => {
  expect(columnsOf([{ a: 1 }, { a: 'x' }])).not.toBeNull()
  expect(columnsOf([{ a: { b: 1 } }, { a: { b: 2 } }])).not.toBeNull()
  for (const rows of [[], [1, 2], [{}, {}], [{ a: 1 }, { b: 1 }], [{ a: 1 }, { a: 1, b: 1 }], [{ a: [1] }], [{ a: { b: 1 } }, { a: 1 }]] as Json[][]) expect(columnsOf(rows)).toBeNull()
})

test('only a shape with a list of objects can hold rows', () => {
  const text = { type: 'string' } as const
  const rows = { type: 'array', items: { type: 'object', properties: { id: text } } } as never
  expect(holdsRows(rows)).toBe(true)
  expect(holdsRows({ type: 'object', properties: { a: { type: 'object', properties: { rows } } } } as never)).toBe(true)
  expect(holdsRows({ type: 'object', properties: { tags: { type: 'array', items: text } } } as never)).toBe(false)
})
