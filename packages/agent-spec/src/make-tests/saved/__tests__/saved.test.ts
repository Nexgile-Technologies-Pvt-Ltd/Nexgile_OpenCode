import { describe, expect, test } from 'bun:test'
import { readSaved, type SavedFile } from '../read.ts'
import { type SavedCase, SavedCaseSchema } from '../case.ts'
import { asTable, inJsonLines, isSavedSet } from '../write.ts'
import { csvRows, writeCsvLine } from '../../../expr/csv-text.ts'
import type { AgentPackage } from '../../../schema/package.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const id = (number: number) => number.toString(16).padStart(16, '0')

/** What a file needs of a package: a workflow with one amount and one text, an action, and a rule. */
const pkg = {
  agents: {},
  rules: {
    'refund-allowed': {
      id: 'refund-allowed', title: 'Refund allowed',
      input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, days: { type: 'integer' }, vip: { type: 'boolean' }, bought: { type: 'string', format: 'date' }, note: { type: 'string' } }, required: ['amount', 'days'] },
      output: { type: 'object', properties: { allowed: { type: 'boolean' }, limit: { type: 'string', format: 'decimal' } } },
    },
  },
  workflows: { refund: { id: 'refund', title: 'Refund', input: { type: 'object', properties: { letter: { type: 'string' }, amount: { type: 'string', format: 'decimal' } }, required: ['letter'] }, steps: [{ id: 'paid', kind: 'end', title: 'Paid', result: 'paid' }, { id: 'refused', kind: 'end', title: 'Refused', result: 'refused' }] } },
  actions: { 'pay-refund': { id: 'pay-refund', title: 'Pay a refund', input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, pieces: { type: 'integer' }, reason: { type: 'string' } } } }, 'write-letter': { id: 'write-letter', title: 'Write a letter', input: { type: 'object', properties: {} } } },
} as unknown as AgentPackage

const settled = (number: number, over: Partial<SavedCase> = {}): SavedCase => SavedCaseSchema.parse({
  nexgile_case: 1, id: id(number), tests: { kind: 'rule', id: 'refund-allowed' }, state: 'ready', because: null, locked: false, input: { amount: '480.00', days: 7, vip: true, bought: '2026-12-01', note: 'Zoë wrote: “broken”, 1-2' }, start: null, day: '2026-12-03',
  said: [{ decision: { allowed: true, limit: '500.00' }, day: '2026-12-03', times: 2 }], right: { allowed: true, limit: '500.00' }, who: null, note: '', decided_by: null, decided_at: null, run: null, ...over,
})
const ran = (number: number, over: Partial<SavedCase> = {}, end: Record<string, unknown> = { result: 'paid', actions: [{ action: 'pay-refund', times: 1, with: { amount: '480.00', pieces: 1 } }] }): SavedCase => SavedCaseSchema.parse({
  nexgile_case: 1, id: id(number), tests: { kind: 'runs', id: 'refund' }, state: 'open', because: 'to_look_at', locked: false, input: { letter: 'One of the four chairs from inv-7001 is broken.\nJo Sample', amount: '480.00' }, start: null, day: '2026-12-01',
  said: [{ decision: end, day: '2026-12-01', times: 1 }], right: null, who: null, note: '', decided_by: null, decided_at: null,
  run: { test: { id: `run-${number}`, title: `Refund, ${number}`, workflow: 'refund', at: '2026-12-01T09:00:00Z', expect: { ...end, state: 'done' } }, says: 'open', version: '1.0.0', digest: 'a'.repeat(64), note: null, made: ['inv-7001', 'Jo Sample'] }, ...over,
})

const table = async (cases: SavedCase[], separator: ',' | ';' = ',', decided: string[] = []): Promise<string> => {
  const written = await asTable(cases, separator, decided)
  if (!written.ok) throw new Error('too large')
  return written.text
}
const read = async (text: string | Uint8Array, options = {}): Promise<SavedFile> => {
  const found = await readSaved(typeof text === 'string' ? bytes(text) : text, { pkg, ...options })
  if (!found.ok) throw new Error(found.message)
  return found.file
}
/** The file as a person leaves it: `change` gets each row by its columns. */
function edited(text: string, change: (row: Record<string, string>, at: number) => Record<string, string> | null, { separator = ',', as = separator, begin = '\ufeff' }: { separator?: string; as?: string; begin?: string } = {}): string {
  const [head, ...rows] = [...csvRows(text, separator)].map(({ cells }) => cells)
  const lines = rows.flatMap((cells, at) => {
    const row = change(Object.fromEntries(head!.map((name, index) => [name, cells[index] ?? ''])), at)
    return row ? [head!.map((name) => row[name] ?? '')] : []
  })
  return begin + [head!, ...lines].map((cells) => writeCsvLine(cells, as)).join('')
}
const headOf = (text: string): string[] => [...csvRows(text, ',')][0]!.cells
const quiet = { problems: [], onlyShown: [], otherwise: 0, doubles: 0 }

describe('saved and taken in again', () => {
  const all = [
    settled(1), settled(2, { state: 'open', because: 'two_decisions', right: null, said: [{ decision: { allowed: true }, day: null, times: 1 }, { decision: { allowed: false, limit: '0.00' }, day: '2026-01-31', times: 3 }] }), settled(3, { state: 'left_out', right: null, note: '=not a formula' }),
    settled(4, { right: { allowed: false }, who: 'other', note: 'two\nlines, and "marks"', decided_by: 'Olivia Owner', decided_at: '2026-12-30T10:00:00.000Z', locked: true, start: { ledgerly: { invoices: [{ amount: '1.00' }] } }, input: { amount: '-1.00', days: 0, note: '' } }),
  ]
  const runs = [ran(1), ran(2, { state: 'ready', because: null, right: { result: 'refused', actions: [{ action: 'pay-refund', times: 0 }], text: 'She has to send a photo first.' }, who: 'other' }), ran(3, { because: 'was_wrong' }), ran(4, { input: { letter: '李雷 שלום 👩‍👩‍👧 <b>x</b>\u2028' } }, { state: 'failed' })]

  test('a table is the same set, with each separator', async () => {
    for (const cases of [all, runs]) {
      for (const separator of [',', ';'] as const) {
        const file = await read(await table(cases, separator))
        expect(file).toMatchObject({ kind: 'csv', separator, characters: 'utf-8', ...quiet })
        expect(file.cases).toEqual(cases.map((one) => ({ place: expect.any(Number), one, changed: [] })))
        expect(await table(file.cases.map(({ one }) => one), separator)).toBe(await table(cases, separator))
      }
    }
  })

  test('JSON lines are the same set, and a list of them too', async () => {
    for (const cases of [all, runs]) {
      const text = inJsonLines(cases)
      expect(text.split('\n')).toHaveLength(cases.length + 1)
      const file = await read(text)
      expect(file).toMatchObject({ kind: 'lines', separator: null, ...quiet })
      expect(file.cases).toEqual(cases.map((one, at) => ({ place: at + 1, one, changed: null })))
      expect((await read(JSON.stringify(cases, null, 2))).cases.map(({ one }) => one)).toEqual(cases)
      expect(inJsonLines(file.cases.map(({ one }) => one))).toBe(text)
    }
  })

  test('the columns: what went in, what came out, whether it was right, and what is right', async () => {
    expect(headOf(await table([runs[1]!], ',', ['do.write-letter']))).toEqual([
      'id', 'input.letter', 'input.amount', 'was.result', 'was.do.pay-refund', 'was.do.pay-refund.amount', 'was.do.pay-refund.pieces', 'is_it_right', 'right.result', 'right.do.pay-refund', 'right.do.pay-refund.amount', 'right.do.pay-refund.pieces', 'right.do.write-letter', 'right.text', 'note', 'decided_by', 'decided_at', 'day', 'locked', 'nexgile_data_1',
    ])
    expect(headOf(await table([all[3]!], ',', ['allowed', 'limit']))).toEqual(['id', 'input.amount', 'input.days', 'input.note', 'was.allowed', 'was.limit', 'is_it_right', 'right.allowed', 'right.limit', 'note', 'decided_by', 'decided_at', 'day', 'locked', 'nexgile_data_1'])
    const [, row] = [...csvRows(await table([all[3]!]), ',')]
    expect(row!.cells.slice(0, 13)).toEqual([id(4), '-1.00', '0', '', 'true', '500.00', 'wrong', 'false', '', 'two\nlines, and "marks"', 'Olivia Owner', '2026-12-30T10:00:00.000Z', '2026-12-03'])
    // an empty set has a head, and is a file without rows
    expect(await readSaved(bytes(await table([])), { pkg })).toEqual({ ok: false, message: 'The table has a head and no rows.' })
  })

  test('a long text is cut for people and whole for the set, and a large case is packed into several cells', async () => {
    const letter = Array.from({ length: 60_000 }, (_, at) => `word ${at * 7919 % 10_007} `).join('')
    const long = ran(9, { input: { letter } })
    const text = await table([long, ran(1)])
    const rows = [...csvRows(text, ',')]
    expect(Math.max(...rows.flatMap(({ cells }) => cells.map((cell) => cell.length)))).toBeLessThanOrEqual(30_000)
    expect(rows[0]!.cells.filter((name) => name.startsWith('nexgile_data_')).length).toBeGreaterThan(3)
    // no cell of the data is a number, a day or a formula for a spreadsheet
    for (const { cells } of rows.slice(1)) for (const cell of cells.slice(rows[0]!.cells.indexOf('nexgile_data_1'))) expect(cell).toMatch(/^(?:\{|gz:|~|$)/)
    const file = await read(text)
    expect(file.cases.map(({ one }) => one)).toEqual([long, ran(1)])
    const changed = await read(edited(text, (row) => ({ ...row, 'input.letter': `${row['input.letter']}!` })))
    expect(changed.problems).toEqual([{ place: 2, column: 'input.letter', message: expect.stringContaining('too long for a cell') }])
  })

  test('which file it is, also after another program has saved it', async () => {
    const text = await table(runs)
    const utf16 = new Uint8Array(Buffer.from(`\ufeff${text.slice(1)}`, 'utf16le'))
    for (const file of [bytes(text), bytes(inJsonLines(runs)), bytes(JSON.stringify(runs, null, 2)), utf16]) expect(isSavedSet(file)).toBe(true)
    expect((await read(utf16)).cases.map(({ one }) => one)).toEqual(runs)
    for (const file of ['id,amount\n1,2\n', '[{"id":1}]', '']) expect(isSavedSet(bytes(file))).toBe(false)
  })
})

describe('a table that went through a spreadsheet', () => {
  /** What Excel makes of the cells where people write 480,5 and 31.12.2026, and saves without the signs that its character set does not have. */
  const german = (cell: string): string => {
    if (/^-?\d+\.\d+$/.test(cell)) return String(Number(cell)).replace('.', ',')
    if (/^0\d+$/.test(cell)) return String(Number(cell))
    const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(cell) ?? []
    if (year) return `${day}.${month}.${year}`
    return cell === 'true' ? 'WAHR' : cell === 'false' ? 'FALSCH' : cell
  }
  const american = (cell: string): string => {
    if (/^-?\d+\.\d+$/.test(cell)) return String(Number(cell))
    const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(cell) ?? []
    return year ? `${Number(month)}/${Number(day)}/${year}` : cell === 'true' ? 'TRUE' : cell === 'false' ? 'FALSE' : cell
  }
  const western = (text: string): Uint8Array => {
    const signs = [...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, at) => at))]
    return Uint8Array.from([...text].flatMap((sign) => (signs.includes(sign) ? [signs.indexOf(sign)] : Array(sign.length).fill(63))))
  }
  const cases = [settled(1), settled(2, { input: { amount: '1200.50', days: 12, vip: false, bought: '2026-02-03', note: '李雷 pays 007' }, right: { allowed: false, limit: '0.00' }, who: 'other' }), settled(3, { input: { amount: '7.00', days: 1, note: '1-2' } })]
  const through = (text: string, cell: (cell: string) => string, separator: string, as: string) => edited(text, (row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, cell(value)])), { separator, as, begin: '' })

  test('nothing has changed, however it writes its cells', async () => {
    const files: Array<[Uint8Array, string]> = [
      [western(through(await table(cases, ';'), german, ';', ';')), 'windows-1252'], [bytes(through(await table(cases, ';'), german, ';', ';')), 'utf-8'], [bytes(through(await table(cases), american, ',', ',')), 'utf-8'], [bytes(through(await table(cases), american, ',', '\t')), 'utf-8'],
      [new Uint8Array(Buffer.from(through(await table(cases), american, ',', '\t'), 'utf16le')), 'utf-16le'],
    ]
    for (const [file, characters] of files) {
      const found = await read(file)
      expect(found).toMatchObject({ characters, problems: [], onlyShown: [], doubles: 0 })
      expect(found.otherwise).toBeGreaterThan(5)
      expect(found.cases).toEqual(cases.map((one) => ({ place: expect.any(Number), one, changed: [] })))
    }
  })

  test('what a person changed there is taken as they write it there', async () => {
    const text = edited(through(await table(cases, ';'), german, ';', ';'), (row, at) => (at === 0 ? { ...row, 'input.amount': '1.234,5', 'input.bought': '24.12.2026', is_it_right: 'falsch', 'right.allowed': 'nein', 'right.limit': '99,90', note: 'Über der Grenze' } : row), { separator: ';' })
    const { cases: [first, second], problems } = await read(text)
    expect(problems).toEqual([])
    expect(first).toEqual({
      place: 2, changed: ['input.amount', 'input.bought', 'is_it_right', 'right.allowed', 'right.limit', 'note'],
      one: { ...cases[0]!, input: { ...cases[0]!.input, amount: '1234.5', bought: '2026-12-24' }, right: { allowed: false, limit: '99.90' }, who: 'other', note: 'Über der Grenze' },
    })
    expect(second!.changed).toEqual([])
  })
})

describe('what a person can change', () => {
  const change = async (one: SavedCase, cells: Record<string, string>, decided: string[] = ['do.write-letter']) => {
    const { cases, problems, onlyShown } = await read(edited(await table([one], ',', decided), (row) => ({ ...row, ...cells })))
    return problems.length > 0 ? problems.map(({ column, message }) => [column, message]) : { ...cases[0]!.one, onlyShown: onlyShown.map(({ column }) => column) }
  }
  const paid = { result: 'paid', actions: [{ action: 'pay-refund', times: 1, with: { amount: '480.00', pieces: 1 } }] }

  test('a run: right, wrong, what would be right, open again, and left out', async () => {
    expect(await change(ran(1), { is_it_right: 'right' })).toMatchObject({ state: 'ready', because: null, right: paid, who: 'person' })
    expect(await change(ran(1), { is_it_right: 'Wrong' })).toMatchObject({ state: 'open', because: 'was_wrong', right: null, who: null })
    expect(await change(ran(1), { is_it_right: 'wrong', 'right.text': '1,200 pieces' })).toMatchObject({ state: 'ready', right: { ...paid, text: '1,200 pieces' }, who: 'other' })
    // without a word about the mark: what is right says it, and what stays empty is as it came out
    expect(await change(ran(1), { 'right.result': 'refused', 'right.do.write-letter': '1', 'right.do.pay-refund': '0' })).toMatchObject({ state: 'ready', right: { result: 'refused', actions: [{ ...paid.actions[0]!, times: 0 }, { action: 'write-letter', times: 1 }] }, who: 'other' })
    const done = ran(1, { state: 'ready', because: null, right: paid, who: 'person' })
    expect(await change(done, { 'right.do.pay-refund.amount': '1200' })).toMatchObject({ state: 'ready', right: { result: 'paid', actions: [{ action: 'pay-refund', times: 1, with: { amount: '1200', pieces: 1 } }] }, who: 'other' })
    expect(await change(done, { is_it_right: 'open' })).toMatchObject({ state: 'open', because: 'to_look_at', right: null, who: null })
    expect(await change(done, { is_it_right: 'wrong' })).toMatchObject({ state: 'open', because: 'was_wrong', right: null })
    expect(await change({ ...done, locked: true }, { is_it_right: 'left out' })).toMatchObject({ state: 'left_out', because: null, right: null, locked: false })
    const otherwise = ran(1, { state: 'ready', because: null, right: { result: 'refused' }, who: 'other' })
    expect(await change(otherwise, { is_it_right: 'right' })).toMatchObject({ state: 'ready', right: paid, who: 'person' })
    expect(await change(otherwise, { note: 'seen again', locked: 'yes' })).toMatchObject({ state: 'ready', right: { result: 'refused' }, who: 'other', note: 'seen again', locked: true })
  })

  test('a settled case', async () => {
    const two = settled(2, { state: 'open', because: 'two_decisions', right: null, said: [{ decision: { allowed: true }, day: null, times: 1 }, { decision: { allowed: false }, day: null, times: 3 }] })
    expect(await change(two, { is_it_right: 'right' }, ['allowed', 'limit'])).toMatchObject({ state: 'ready', right: { allowed: true }, who: 'person' })
    expect(await change(two, { 'right.allowed': 'no' }, ['allowed', 'limit'])).toMatchObject({ state: 'ready', right: { allowed: false }, who: 'person' })
    expect(await change(two, { 'right.limit': '12' }, ['allowed', 'limit'])).toMatchObject({ state: 'ready', right: { allowed: true, limit: '12' }, who: 'other' })
    expect(await change(settled(1), { is_it_right: 'left out' }, [])).toMatchObject({ state: 'left_out', right: null })
    expect(await change(settled(1), { is_it_right: 'wrong' }, [])).toEqual([['is_it_right', expect.stringContaining('Say in the columns')]])
    expect(await change(settled(1), { is_it_right: 'open' }, [])).toEqual([['is_it_right', expect.stringContaining('does not become open again')]])
    expect(await change(settled(1), { 'input.note': '' }, [])).toMatchObject({ input: { amount: '480.00', days: 7, vip: true, bought: '2026-12-01' } })
  })

  test('what cannot be read is named with its column, and what only shows something is named too', async () => {
    expect(await change(ran(1), { is_it_right: 'perhaps' })).toEqual([['is_it_right', '"perhaps" is none of: right, wrong, open, left out.']])
    expect(await change(settled(1), { 'input.days': 'many' }, [])).toEqual([['input.days', expect.stringContaining('whole number')]])
    expect(await change(settled(1), { 'input.amount': '=1+1' }, [])).toEqual([['input.amount', expect.stringContaining('formula')]])
    expect(await change(settled(1), { locked: 'maybe' }, [])).toEqual([['locked', '"maybe" is neither yes nor no.']])
    expect(await change(ran(1), { locked: 'yes' })).toEqual([['locked', 'Only a case that is ready can be locked.']])
    expect(await change(settled(1), { note: 'x'.repeat(1_001) }, [])).toEqual([['note', 'A note has at most 1,000 characters.']])
    expect(await change(settled(1), { 'was.allowed': 'no', decided_by: 'Somebody', day: '2020-01-01', id: 'abc' }, [])).toEqual({ ...settled(1), onlyShown: ['id', 'was.allowed', 'decided_by', 'day'] })
    expect(await change(ran(1), { nexgile_data_1: '{}' })).toEqual([['nexgile_data_1', expect.any(String)]])
    expect(await change(ran(1), { nexgile_data_1: '{"nexgile_case":1' })).toEqual([['nexgile_data_1', expect.stringContaining('were changed')]])
    expect(await change(ran(1), { nexgile_data_1: '' })).toEqual([['nexgile_data_1', expect.stringContaining('copy a whole row')]])
  })

  test('a copy with another input is a case of its own, and always the same one', async () => {
    const text = await table([settled(1)])
    const [head, row] = [...csvRows(text, ',')].map(({ cells }) => cells) as [string[], string[]]
    const other = row.map((cell, at) => (head[at] === 'input.amount' ? '500.00' : cell))
    const file = (...rows: string[][]) => [head, ...rows].map((cells) => writeCsvLine(cells, ',')).join('')
    const found = await read(file(other, row, row, other))
    expect([found.doubles, found.problems]).toEqual([2, []])
    expect(found.cases.map(({ one }) => [one.id === id(1), one.input.amount])).toEqual([[false, '500.00'], [true, '480.00']])
    expect((await read(file(row, other))).cases.map(({ one }) => one.id).sort()).toEqual(found.cases.map(({ one }) => one.id).sort())
    // alone it is the case itself with another input, unless its id is empty
    expect((await read(file(other))).cases[0]!.one.id).toBe(id(1))
    expect((await read(file(other.map((cell, at) => (head[at] === 'id' ? '' : cell))))).cases[0]!.one.id).toBe(found.cases[0]!.one.id)
    expect((await read(file(row.map((cell, at) => (head[at] === 'id' ? '' : cell))))).cases[0]!.one.id).toBe(id(1))
    // two rows of one case that do not agree
    const noted = row.map((cell, at) => (head[at] === 'note' ? 'x' : cell))
    expect((await read(file(row, noted))).problems).toEqual([{ place: 3, column: null, message: expect.stringContaining('stands in line 2 too') }])
  })

  test('columns that somebody deleted or added change nothing', async () => {
    const text = await table([ran(1), ran(2)])
    const [head, ...rows] = [...csvRows(text, ',')].map(({ cells }) => cells) as [string[], ...string[][]]
    const at = head.indexOf('nexgile_data_1')
    const less = [['nexgile_data_1', 'my own'], ...rows.map((cells) => [cells[at]!, ''])].map((cells) => writeCsvLine(cells, ',')).join('')
    expect(await read(less)).toMatchObject({ problems: [], onlyShown: [], cases: [{ one: ran(1), changed: [] }, { one: ran(2), changed: [] }] })
  })
})

test('JSON that a person broke is named by its line', async () => {
  const lines = inJsonLines([ran(1), ran(2), settled(3)]).split('\n')
  const file = await read([lines[0], '{"nexgile_case":1', JSON.stringify({ ...ran(2), state: 'ready' }), JSON.stringify({ ...settled(3), more: 1 }), JSON.stringify({ ...settled(3), nexgile_case: 2 }), JSON.stringify({ ...ran(1), note: 'x' })].join('\n'))
  expect(file.cases.map(({ place }) => place)).toEqual([1])
  expect(file.problems.map(({ place, message }) => [place, message])).toEqual([
    [2, 'This line is no JSON.'], [3, '"right": A case that is ready says what is right, and no other one does.'], [4, expect.any(String)], [5, '"nexgile_case": This file was written by a newer program.'], [6, 'This case stands in line 1 too, and says something else there. Leave one of them out.'],
  ])
  expect(await readSaved(bytes('PK\u0003\u0004'), { pkg })).toEqual({ ok: false, message: expect.stringContaining('Save the table as CSV') })
  expect(await readSaved(new Uint8Array(0), { pkg })).toEqual({ ok: false, message: 'The file is empty.' })
})

test('10,000 cases are written and read in a few seconds', async () => {
  const cases = Array.from({ length: 10_000 }, (_, at) => settled(at + 1, { input: { amount: `${at}.50`, days: at, note: `case ${at}` } }))
  const started = performance.now()
  const file = await read(await table(cases))
  expect(file.cases).toHaveLength(10_000)
  expect(file).toMatchObject(quiet)
  expect((await read(inJsonLines(cases))).cases).toHaveLength(10_000)
  expect(performance.now() - started).toBeLessThan(15_000)
}, 60_000)
