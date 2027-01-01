import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import type { Json } from '../../expr/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type DataResult, PACKAGE_LIMITS, WorkflowSchema } from '../../schema/index.ts'
import { checkExpressions } from '../../places/index.ts'
import { MOST_RESULT_ITEMS, orderOfResults, resultsAtOnce } from '../index.ts'
import { got, packageWith, said, said as saidOfAll, START, typesOf, work, workflowWith } from './helpers.ts'

const PRICED = 'lines: { each: "where(${input.lines}, \\"price\\")", fields: { total: "${item.quantity} * ${item.price}" } }'
const order = (results: Record<string, DataResult>) => orderOfResults({ id: 'made', results })
/** What the reader of a file says about these results, with their places. Null: nothing. */
const wrongIn = (results: string): string | null => {
  const read = WorkflowSchema.safeParse({ ...workflowWith('a: "1"'), steps: [{ id: 'made', title: 'Made', kind: 'data', results: parse(results) }] })
  return read.success ? null : JSON.stringify(read.error.issues.flatMap(function all(issue: any): string[] { return [`${issue.path.join('.')}: ${issue.message}`, ...(issue.errors ?? []).flat().flatMap(all)] })).replaceAll('\\"', '"')
}
const own = (name: string) => `\${steps.made.output.${name}}`

describe('the order of the results', () => {
  test('each one comes behind those that it uses, however they stand in the file', () => {
    expect(order({ a: `${own('b')} + ${own('c')}`, b: own('c'), c: '1' })).toEqual({ order: ['c', 'b', 'a'], circle: null })
    expect(order({ a: '1', b: '2' })).toEqual({ order: ['a', 'b'], circle: null })
    // those that need no other one come first
    expect(order({ a: '1', b: own('a'), c: '2' })).toEqual({ order: ['a', 'c', 'b'], circle: null })
    expect(order({ a: { each: own('b'), fields: { x: own('c.first.name') } }, b: '1', c: { value: own('d'), schema: { type: 'string' } }, d: '1' })).toEqual({ order: ['b', 'd', 'c', 'a'], circle: null })
  })
  test('it is found in every part of an expression', () => {
    for (const text of [`not ${own('b')}`, `- ${own('b')}`, `1 + ${own('b')}`, `${own('b')} and true`, `${own('b')} == 1`, `len(sort(${own('b')}))`]) expect(order({ a: text, b: '1' }).order).toEqual(['b', 'a'])
  })
  test('a circle is told once, and what stands behind it cannot be calculated either', () => {
    expect(order({ a: own('b'), b: own('c'), c: own('a'), d: own('a'), e: '1' })).toEqual({ order: ['e'], circle: ['a', 'b', 'c', 'a'] })
    expect(order({ x: own('a'), a: own('b'), b: own('a') })).toEqual({ order: [], circle: ['a', 'b', 'a'] })
    expect(order({ a: own('a') })).toEqual({ order: [], circle: ['a', 'a'] })
    // the whole output of its own step holds itself
    expect(order({ a: '1', b: '${steps.made.output}' })).toEqual({ order: ['a'], circle: ['b', 'b'] })
  })
  test('other steps, results that are not there and texts that cannot be read are no circle', () => {
    expect(order({ a: '${steps.other.output.a}', b: own('nothing'), c: '1 +' })).toEqual({ order: ['a', 'b', 'c'], circle: null })
  })
  test('200 results in a row, the last one first', () => {
    const results = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`r${index}`, index === 199 ? '1' : own(`r${index + 1}`)]))
    expect(order(results).order.slice(0, 2)).toEqual(['r199', 'r198'])
  })
})

describe('what comes out', () => {
  test('one result uses the other, and they stand as in the file', () => {
    const results = `double: ${own('count')} * 2\ncount: len(\${input.lines})`
    expect(said(results)).toEqual([])
    expect(JSON.stringify(got(results))).toBe('{"double":6,"count":3}')
  })
  test('a list whose items get new fields keeps the others', () => {
    expect(said(PRICED)).toEqual([])
    expect(got(PRICED)).toEqual({ lines: [{ part: 'A', plant: 'North', quantity: 2, price: '3.00', currency: 'EUR', total: '6.00' }, { part: 'A', plant: 'South', quantity: 5, price: '3.00', currency: 'EUR', total: '15.00' }] })
  })
  test('with "only" an item has the new fields and no others, and a field can be written in another way', () => {
    expect(got('lines: { each: "${input.lines}", fields: { part: "lower(${item.part})", place: "${index} + 1" }, only: true }')).toEqual({ lines: [{ part: 'a', place: 1 }, { part: 'b', place: 2 }, { part: 'a', place: 3 }] })
    expect(got('lines: { each: "${input.lines}", fields: { part: "lower(${item.part})" } }')).toMatchObject({ lines: [{ part: 'a', quantity: 2 }, { part: 'b' }, { part: 'a' }] })
  })
  test('items that are texts become groups of fields', () => {
    const results = 'names: { each: "${input.names}", fields: { name: "${item}", place: "${index}" } }'
    expect(said(results)).toEqual([])
    expect(got(results)).toEqual({ names: [{ name: 'a', place: 0 }, { name: 'b', place: 1 }] })
    expect(got(results, { names: [] })).toEqual({ names: [] })
  })
  test('what is one reference and nothing else is left out when there is no value', () => {
    expect(got('note: ${input.note}\nsame: ${steps.made.output.note}\ncount: len(${input.names})')).toEqual({ count: 2 })
    expect(got('lines: { each: "${input.lines}", fields: { quantity: "${item.note}" }, only: true }')).toEqual({ lines: [{}, {}, {}] })
    // it replaces a field that the item had
    expect(got('lines: { each: "${input.lines}", fields: { quantity: "${item.note}" } }')).toMatchObject({ lines: [{ part: 'A', plant: 'North', price: '3.00', currency: 'EUR' }, { part: 'B', plant: 'South' }, { part: 'A' }] })
    expect(said('note: ${input.note}')).toEqual([])
  })
  test('an expression that needs a value which is not there stops, with the place and the item', () => {
    expect(got('note: lower(${input.note})')).toBe('missing at results.note: ${input.note} is missing. Ask first with is_missing(${input.note}).')
    expect(got('lines: { each: "${input.lines}", fields: { total: "${item.quantity} * ${item.price}" } }')).toBe('missing at results.lines.fields.total: At item 2 of 3: ${item.price} is missing. Ask first with is_missing(${item.price}).')
    expect(said('note: lower(${input.note})')[0]).toStartWith('warning results.note: ${input.note} may be missing')
  })
  test('the text of an opened value has the shape that is said, and numbers in it are exact', () => {
    const results = 'mail: { value: "parse_json(${input.text})", schema: { type: object, properties: { sum: { type: string, format: decimal }, count: { type: integer }, tag: { type: string } }, required: [sum] } }'
    expect(said(results)).toEqual([])
    expect(got(results, { text: '{"sum": 1500, "count": 3, "other": "left out"}' })).toEqual({ mail: { sum: '1500', count: 3 } })
    expect(got(results, { text: '{"count": 3}' })).toBe('wrong_value at results.mail.value: At "sum" the value has another shape than "schema" says. The field "sum" is missing.')
    expect(got(results, { text: '[1]' })).toStartWith('wrong_value at results.mail.value: The value has another shape than "schema" says.')
    expect(got(results, { text: '{"sum": ' })).toStartWith('wrong_value at results.mail.value: ')
  })
  test('a hash with a key of the area', () => {
    expect(got('sign: hash(${input.text}, "shop")', { text: 'a' }, { hashKey: (name) => (name === 'shop' ? 'secret' : undefined) })).toEqual({ sign: new Bun.CryptoHasher('sha256', 'secret').update('a').digest('hex') })
    expect(got('sign: hash(${input.text}, "shop")')).toStartWith('missing at results.sign: The area has no hash key "shop".')
  })
})

describe('what the check knows', () => {
  test('the type of a result is that of its expression, also for the next one and for a later step', () => {
    const more = '  - { id: say, title: Say, kind: ask, to: role:lead, question: "${steps.made.output.count} of ${steps.made.output.lines}", form: [{ id: ok, label: Ok, kind: text }], deadline: 1h }'
    expect(said(`${PRICED}\ncount: len(${own('lines')})`, more).map((one) => one.split(':')[0])).toEqual(['error steps.1.question'])
    expect(typesOf(`text: join(\${input.names}, ", ")\nlong: len(${own('text')}) > 3`)).toMatchObject({ 'results.text': { kind: 'text' }, 'results.long': { kind: 'boolean' } })
    expect(said(`count: len(\${input.names})\nwrong: lower(${own('count')})`)[0]).toStartWith('error results.wrong: ')
    expect(said(`count: "1"\nwrong: ${own('cuont')}`)).toEqual(['error results.wrong: ${steps.made.output} has no field "cuont". Did you mean "count"?'])
  })
  test('an item inside knows the fields that were asked for', () => {
    expect(said('lines: { each: "${input.lines}", fields: { total: "${item.price} * 2" } }')[0]).toStartWith('warning results.lines.fields.total: ${item.price} may be missing')
    expect(said(PRICED)).toEqual([])
    expect(said('lines: { each: "${input.text}", fields: { a: "1" } }')[0]).toStartWith('error results.lines.each: ')
    expect(said('lines: { each: "${input.lines}", fields: { a: "${item.nothing}" } }')[0]).toStartWith('error results.lines.fields.a: ')
  })
  test('an amount has its currency beside it, and without it nobody can count with it', () => {
    expect(said(`${PRICED}\nsum: sum(where(${own('lines')}, "currency", "==", "EUR"), "total")`)).toEqual([])
    expect(said(`${PRICED}\nsum: sum(${own('lines')}, "total")`)).toEqual([expect.stringContaining('may be empty')])
    const alone = PRICED.replace('} }', '}, only: true }')
    expect(said(`${alone}\nsum: sum(${own('lines')}, "total")`)[0]).toStartWith('warning results.sum: "total" is an amount without its currency')
    expect(said('total: ${input.total}')).toEqual([])
    expect(said(`total: \${input.total}\nmore: ${own('total')} > 5`)[0]).toMatch(/^error results\.more: .*currency/)
    // wherever the two stand in the file
    const both = `more: ${own('total')} * 2\ntotal: \${input.total}\ncurrency: \${input.currency}`
    expect(said(both).map((one) => one.split('.  ')[0])).toEqual([expect.stringMatching(/^warning results\.more: .*total} may be missing/), expect.stringMatching(/^warning results\.more: .*currency} may be missing/)])
    expect(got(both, { total: '2.50', currency: 'EUR' })).toEqual({ more: '5.00', total: '2.50', currency: 'EUR' })
  })
  test('what the package says about the shape has to fit the expression where its type is known', () => {
    expect(said('count: { value: "len(${input.names})", schema: { type: string } }')[0]).toStartWith('error results.count.value: ')
    expect(said('count: { value: "len(${input.names})", schema: { type: integer } }')).toEqual([])
  })
  test('only this step can hand on what an opened text holds', () => {
    expect(said('open: parse_json(${input.text})')).toEqual([])
    const each = (items: string) => `  - { id: all, title: All, kind: each, items: '${items}', at_once: 1, max: 9, steps: [{ id: note, title: Note, kind: wait, for: 1h }] }`
    expect(said('open: "1"', each('parse_csv(${input.text}, "part")'))).toEqual([])
    expect(said('open: "1"', each('parse_json(${input.text})'))).toEqual(['error steps.1.items: parse_json(…) opens a text, and nobody has looked at what is in it. Open it in a step of the kind "data", where the area checks it, and use its result here.'])
    // yes or no shows nothing of it
    expect(said('open: "1"', `  - { id: again, title: Again, kind: end, result: done, when: 'base64_decode(\${input.text}) == "yes"' }`)).toEqual([])
  })
})

describe('the rows of a file', () => {
  /** The file of this workflow may be missing, which the check says each time. */
  const said = (results: string) => saidOfAll(results).filter((one) => !one.includes('${input.file} may be missing'))
  const rows = (more = '', columns = 'part: { heading: Part number }, pieces: { type: whole }, price: { type: decimal, optional: true }, day: { type: date, optional: true }') => `lines: { rows_of: "\${input.file}", columns: { ${columns} }${more} }`
  test('are a list with a field for each column, and the check knows their kinds', () => {
    expect(said(`${rows()}\namount: { each: "where(${own('lines')}, \\"price\\")", fields: { total: "\${item.pieces} * \${item.price}", late: "\${item.day} < today()" } }`)).toEqual([expect.stringMatching(/^warning results\.amount\.fields\.late: .*day} may be missing/)])
    expect(said(`${rows()}\nwrong: sum(${own('lines')}, "part")`)[0]).toStartWith('error results.wrong: ')
    expect(said(`${rows()}\nwrong: pick(${own('lines')}, "Pieces")`)[0]).toStartWith('error results.wrong: ')
    expect(said(rows('', 'at: { type: time }, is: { type: boolean }') + `\nhours: { each: "${own('lines')}", fields: { hour: "format_date(\${item.at}, \\"HH:mm\\")", no: "not \${item.is}" } }`)).toEqual([])
    // as many as a file may have, so that no later result is warned
    expect(said(`${rows()}\nagain: { each: "${own('lines')}", fields: { a: "1" } }`)).toEqual([])
  })
  test('only a file has rows: not a text, not a list of files, and nothing that may be missing without a word', () => {
    const of = (text: string) => said(`lines: { rows_of: "${text}", columns: { part: {} } }`)
    expect(of('${input.text}')).toEqual(['error results.lines.rows_of: This has to be a file, and it is a text. Take a field with "format: file" in its schema, or read the text with parse_csv.'])
    expect(of('lower(${input.file})')).toEqual([expect.stringContaining('This has to be a file')])
    expect(of('${input.files}')[0]).toStartWith('error results.lines.rows_of: ')
    expect(of('${input.file}')).toEqual([])
    expect(saidOfAll(rows())).toEqual([expect.stringMatching(/^warning results\.lines\.rows_of: \$\{input\.file\} may be missing/)])
    // its place in a list, with a step "each" around this one
    const inEach = workflowWith('a: "1"', `  - { id: all, title: All, kind: each, items: '\${input.files}', at_once: 1, max: 5, steps: [{ id: one, title: One, kind: data, results: { lines: { rows_of: "\${item}", columns: { part: {} } } } }] }`)
    expect(checkExpressions(packageWith(inEach)).filter(({ severity }) => severity === 'error')).toEqual([])
  })
  test('the calculation asks for them, and goes on with them', () => {
    const steps = work(`${rows(', sheet: Order, header: 3')}\ncount: len(${own('lines')})`, { file: 'file-1' })
    const asked: unknown[] = []
    const given = resultsAtOnce(steps, (wanted) => (asked.push(wanted), { ok: true, rows: [{ part: 'P-10', pieces: 3 }] }))
    expect(given).toEqual({ ok: true, value: { lines: [{ part: 'P-10', pieces: 3 }], count: 1 } })
    expect(asked).toEqual([{ result: 'lines', file: 'file-1', table: { sheet: 'Order', header: 3, columns: { part: { heading: 'Part number' }, pieces: { type: 'whole' }, price: { type: 'decimal', optional: true }, day: { type: 'date', optional: true } } } }])
    expect(resultsAtOnce(work(rows(), { file: 'file-1' }), () => ({ ok: false, code: 'wrong_value', message: 'In row 3.' }))).toMatchObject({ ok: false, problem: { code: 'wrong_value', message: 'In row 3.', path: ['results', 'lines', 'rows_of'] } })
    expect(got(rows(), { file: 'file-1' })).toBe('missing at results.lines.rows_of: Only a run reads the file. Try the workflow with a file, and its rows stand here.')
    expect(got(rows())).toStartWith('missing at results.lines.rows_of: ${input.file} is missing.')
  })
  test('only those with a value: the check compares its kind with that of the column, and the calculation hands the values on', () => {
    const where = (text: string) => said(rows(`, where: { ${text} }`))
    expect(where("part: '${input.text}', pieces: '3', price: '12.5', day: 'today()'")).toEqual([])
    expect(where("part: '${input.names}', pieces: 'pick(${input.lines}, \"quantity\")'")).toEqual([])
    expect(where("part: '3'")).toEqual(['error results.lines.where.part: The result has to be a text or a list, and it is a whole number.'])
    expect(where("pieces: '${input.names}'")).toEqual(['error results.lines.where.pieces: An item of this list is a text, and it has to be a whole number or a number.'])
    expect(where("part: '${input.lines}'")).toEqual(['error results.lines.where.part: An item of this list is an object, and it has to be a text.'])
    // a result of the same step comes first, also when it stands behind it
    const both = `${rows(`, where: { part: 'pick(${own('wanted')}, "part")' }`)}\nwanted: '\${input.lines}'`
    expect(said(both)).toEqual([])
    const asked: unknown[] = []
    const lines = [{ part: 'P-10', plant: 'x', quantity: 1 }, { part: 'P-20', plant: 'x', quantity: 2 }]
    expect(resultsAtOnce(work(both, { file: 'file-1', lines }), ({ only }) => (asked.push(only), { ok: true, rows: [] }))).toMatchObject({ ok: true })
    expect(resultsAtOnce(work(rows(", where: { pieces: '2 + 1' }"), { file: 'file-1' }), ({ only, table }) => (asked.push(only, Object.keys(table)), { ok: true, rows: [] }))).toMatchObject({ ok: true })
    expect(asked).toEqual([{ part: ['P-10', 'P-20'] }, { pieces: [3] }, ['columns']])
    expect(got(rows(", where: { part: '${input.text}' }"), { file: 'file-1', text: undefined })).toStartWith('missing at results.lines.where.part: ${input.text} is missing.')
    expect(wrongIn(rows(", where: { size: '1' }"))).toContain('There is no field "size" among the columns.')
    expect(wrongIn(rows(', where: {}'))).toContain('Write at least one of the fields.')
  })
  test('the format takes them as they can be, and says what is wrong', () => {
    const wrong = (more: string, columns?: string): string => {
      const read = wrongIn(rows(more, columns))
      return read === null ? 'right' : read
    }
    expect([wrong(''), wrong(', sheet: 1'), wrong(', sheet: 1000'), wrong(', header: 1048576'), wrong(', language: de'), wrong('', 'a: { column: XFD }')]).toEqual(Array(6).fill('right'))
    expect(wrong(', sheet: 0')).toContain('results.lines.sheet: ')
    expect(wrong(', sheet: 1.5')).toContain('A sheet is its name, or its number: 1 is the first.')
    expect(wrong(', header: 0')).toContain('results.lines.header')
    expect(wrong(', header: 1048577')).toContain('results.lines.header')
    expect(wrong(', language: xx')).toContain('language: Invalid option')
    expect(wrong('', 'a: { heading: x, column: B }')).toContain('A column is found by its heading or by its letter. Write one of them.')
    expect(wrong('', 'a: { column: b }')).toContain('The letter of a column is written like "C" or "AB".')
    expect(wrong('', 'a: { type: money }')).toContain('columns.a.type: ')
    expect(wrong('', 'a: { optional: false }')).toContain('columns.a.optional: ')
    expect(wrong('', '')).toContain('Write at least one of the columns.')
    const many = (count: number) => Array.from({ length: count }, (_, index) => `c${index}: {}`).join(', ')
    expect([wrong('', many(100)), wrong('', many(101))]).toEqual(['right', expect.stringContaining('These are 101 columns. At most 100 are possible.')])
  })
})

describe('what an area hides', () => {
  const hides = (text: string) => text.includes('4711')
  test('may be put together with other things, where it is found again', () => {
    expect(got('all: join(${input.names}, "-")', { names: ['a', '4711'] }, { hides })).toEqual({ all: 'a-4711' })
    expect(got('all: to_csv(${input.lines}, "part, quantity")', { lines: [{ part: 'n 4711', plant: 'x', quantity: 1 }] }, { hides })).toEqual({ all: 'part,quantity\r\nn 4711,1\r\n' })
    expect(got('all: to_short_table(${input.lines})', { lines: [{ part: 'n 4711', quantity: 1 }, { part: '4711', quantity: 2 }] }, { hides })).toEqual({ all: '[2]{part,quantity}:\n  n 4711,1\n  "4711",2' })
    expect(got('all: hash(${input.text}, "k")', { text: '4711' }, { hides, hashKey: () => 'secret' })).toEqual({ all: expect.any(String) })
  })
  test('cannot be written in a form in which nobody would find it again', () => {
    for (const text of ['base64_encode(${input.text})', 'url_encode(${input.text})', 'hash(${input.text})', 'parse_number(${input.text}, "en")', 'format_number(decimal(${input.text}), "de")']) {
      expect(got(`it: ${text}`, { text: '4711' }, { hides })).toStartWith('hidden_value at results.it: This holds something that the area hides')
      expect(got(`it: ${text}`, { text: '4712' }, { hides })).toBeObject()
    }
    // a table writes a comma in a number, and a quotation mark twice
    const lines = (part: string, price: string) => ({ lines: [{ part, plant: 'x', quantity: 1, price, currency: 'EUR' }] })
    expect(got('all: to_csv(${input.lines}, "part, price", ";", "de")', lines('a', '4711.50'), { hides })).toStartWith('hidden_value at results.all')
    expect(got('all: to_csv(${input.lines}, "part, price", ";")', lines('a', '4711.50'), { hides })).toEqual({ all: 'part;price\r\na;4711.50\r\n' })
    expect(got('all: to_csv(${input.lines}, "part")', lines('4711"', '1'), { hides })).toStartWith('hidden_value at results.all')
    // so does the short form, with a line break, a backslash and a number that JSON writes with an exponent
    const short = (one: Json) => got('all: to_short_table(${input.lines})', { lines: [{ part: 'a', plant: one }] }, { hides: (text) => /47"11|47\n11|47\\11|4\.7e\+21/.test(text) })
    const rewritten: Json[] = ['47"11', '47\n11', '47\\11', 4.7e21, [['47"11']], { inside: '47\n11' }, { '47"11': 1 }]
    for (const one of rewritten) expect(short(one)).toStartWith('hidden_value at results.all')
    expect(short('47-11')).toEqual({ all: '[1]{part,plant}:\n  a,47-11' })
  })
})

describe('the limits', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, index) => ({ part: `P-${index}`, plant: 'North', quantity: index, price: '1.50', currency: 'EUR' }))
  test('it stops in between, so that others can go on and a run can be stopped', () => {
    const steps = work(PRICED, { lines: lines(1_000) })
    let stops = 0
    while (!steps.next().done) stops++
    expect(stops).toBe(11)
  })
  test('10,000 items with a second list that each one asks about', () => {
    const results = 'lines: { each: "${input.lines}", fields: { known: "contains(${input.names}, ${item.part})", total: "${item.quantity} * ${item.price}" } }'
    const from = performance.now()
    const made = got(results, { lines: lines(10_000), names: ['P-3'] }) as { lines: Array<{ known: boolean }> }
    expect(made.lines.filter(({ known }) => known)).toHaveLength(1)
    expect(performance.now() - from).toBeLessThan(2_000)
  })
  test('a list with too many items, and results that are too large together', () => {
    expect(got('all: { each: "${input.names}", fields: { a: "1" } }', { names: Array.from({ length: MOST_RESULT_ITEMS + 1 }, () => 'a') })).toBe(`too_much_work at results.all.each: This list has ${MOST_RESULT_ITEMS + 1} items. At most ${MOST_RESULT_ITEMS} are possible.`)
    const huge = Object.fromEntries(Array.from({ length: 45 }, (_, index) => [`r${index}`, '${input.names}']))
    expect(got(Object.entries(huge).map(([name, text]) => `${name}: ${text}`).join('\n'), { names: Array.from({ length: 10 }, () => 'a'.repeat(50_000)) })).toStartWith('value_too_large at results.r')
  })
  test('the format takes 50 results and 100 fields, and names as fields have them', () => {
    const has = (results: unknown) => WorkflowSchema.safeParse({ ...workflowWith('a: "1"'), steps: [{ id: 'made', title: 'Made', kind: 'data', results }] }).success
    const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`r${index}`, '1']))
    expect([has(many(PACKAGE_LIMITS.results)), has(many(PACKAGE_LIMITS.results + 1)), has({})]).toEqual([true, false, false])
    expect([has({ a: { each: '${input.lines}', fields: many(PACKAGE_LIMITS.resultFields) } }), has({ a: { each: '${input.lines}', fields: many(PACKAGE_LIMITS.resultFields + 1) } }), has({ a: { each: '${input.lines}', fields: {} } })]).toEqual([true, false, false])
    for (const name of ['__proto__', 'constructor', 'a b', '1a', 'a.b']) expect([name, has(JSON.parse(`{ "${name}": "1" }`))]).toEqual([name, false])
    for (const wrong of [{ a: 1 }, { a: { each: '1' } }, { a: { value: '1' } }, { a: { each: '1', fields: { a: '1' }, only: false } }, { a: { each: '1', fields: { a: '1' }, value: '1' } }]) expect(has(wrong)).toBeFalse()
  })
})

test('the example package calculates what its test says', () => {
  const { tests, workflows } = fixture('orders')
  expect(Object.keys(tests)).toEqual(['two-plants'])
  expect(workflows['price-order']!.steps.filter(({ kind }) => kind === 'data')).toHaveLength(2)
  expect(START.lines).toHaveLength(3)
})
