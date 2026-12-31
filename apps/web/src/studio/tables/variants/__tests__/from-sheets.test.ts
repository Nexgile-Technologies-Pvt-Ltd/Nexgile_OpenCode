/** Variants out of a workbook (STP-2): one sheet or one column for each, what is different from the basis, and what is said about the rest. */
import { describe, expect, test } from 'bun:test'
import { columnsOf, countOf, draftOf, readDraft, viewOf, type TableDraft } from '@nexgile/agent-spec/tables'
import { error, excelFile, formatted, formula, type ExcelParts, type Value } from '@nexgile/file-readers/testing/excel-file'
import { variantIn } from '../edits'
import { answerSheets, aligned } from '../from-sheets'
import { differencesOf, isTooMany, MOST_SHEETS, takeIn, THE_FILE, wrongInTaken, type HowMeant, type SheetsAnswer, type SheetsQuestion } from '../take-in'
import { FILE, madeUp } from './made-up'

const plain = FILE.replace(/\n  variants:[\s\S]*?(?=\nstate: approved\nsource)/, '')
const rule = (text = FILE) => madeUp(1, text).rule
const askedOf = (text = FILE) => { const of = rule(text); return { columns: columnsOf(of), draft: draftOf(of), input: of.input, by: draftOf(of).variants?.by ?? 'customer.region' } }
const file = (parts: ExcelParts | string) => (typeof parts === 'string' ? new TextEncoder().encode(parts) : excelFile(parts))
const answer = (parts: ExcelParts | string | Uint8Array, { text = FILE, name = 'Countries.xlsx', how = null }: { text?: string; name?: string; how?: SheetsQuestion['how'] } = {}): SheetsAnswer =>
  answerSheets(new Map([[THE_FILE, parts instanceof Uint8Array ? parts : file(parts)]]), { name, asked: askedOf(text), how })
const good = (...args: Parameters<typeof answer>) => {
  const said = answer(...args)
  if (!said.ok) throw new Error(said.why)
  return said
}
const HEAD = ['Amount', 'Broken', 'Result', 'Role']
const BASIS: Value[][] = [HEAD, ['<= 500', 'yes', 'pay', null], ['> 500', 'yes', 'ask', 'finance-head'], ['any', 'no', 'refuse', null]]
const sheet = (name: string, rows: Value[][]) => ({ name, rows })
const own = ({ variant: { changed, rows, without, otherwise } }: { variant: ReturnType<typeof variantIn> & object }) => ({
  cells: Object.fromEntries(Object.entries(changed).map(([row, { cells }]) => [row, cells.filter((text) => text !== null)])), more: rows.map(({ id }) => id), without, otherwise: otherwise !== null,
})
/** Everything that was found, taken in. */
const taken = (said: SheetsAnswer & { ok: true }, text = plain): TableDraft => {
  const { draft, by } = askedOf(text)
  return takeIn(draft, by, said.found.basis, said.found.variants.map((found) => ({ found, title: found.name, values: found.values.length > 0 ? found.values : [found.name] })))
}

describe('a workbook with one sheet for each variant', () => {
  test('gives each sheet as what is different from the basis, whatever the order of its columns', () => {
    const { how, found, sheets } = good({ sheets: [
      sheet('Basis', BASIS),
      sheet('AT', [['Refunds of Austria'], [], HEAD, ['<= 300', 'yes', 'pay', null], ['> 300', 'yes', 'ask', 'head-of-austria'], [null, 'no', 'refuse', null]]),
      sheet('CH', [['Result', 'Broken', 'Amount'], ['pay', true, '<= 500'], ['ask', true, '> 500'], ['pay', false, '<= 50'], ['refuse', false, '> 50']]),
      sheet('FR', BASIS.slice(0, 3)),
    ] }, { text: plain })
    expect(how).toEqual({ by: 'sheets', basis: 'Basis', sheet: 'Basis', column: expect.any(Number) })
    expect(sheets).toEqual([{ name: 'Basis', rows: 4 }, { name: 'AT', rows: 5 }, { name: 'CH', rows: 5 }, { name: 'FR', rows: 3 }])
    expect(found.left).toEqual([])
    expect(found.variants.map((one) => [one.name, one.takes, one.values, own(one), one.unread])).toEqual([
      ['AT', null, ['AT'], { cells: { small: ['<= 300'], large: ['> 300', 'head-of-austria'] }, more: [], without: [], otherwise: false }, []],
      // the sheet has no column for the role, so the role of the basis stays
      ['CH', null, ['CH'], { cells: { whole: ['> 50'] }, more: [expect.any(String)], without: [], otherwise: false }, []],
      ['FR', null, ['FR'], { cells: {}, more: [], without: ['whole'], otherwise: false }, []],
    ])
    const next = taken(good({ sheets: [sheet('Basis', BASIS), sheet('AT', [HEAD, ['<= 300', 'yes', 'pay', null], ['> 300', 'yes', 'ask', null], ['any', 'no', 'refuse', null]])] }, { text: plain }))
    const { table, mistakes, variants } = readDraft(rule(plain), next)
    expect([mistakes, variants, table?.variants?.of[0]!.cells?.small]).toEqual([[], [], { when: { amount: { at_most: '300' } }, basis: { when: { amount: { at_most: '500.00' } } } }])
    expect(next.variants!.of.map(({ id, title, values }) => [id, title, values])).toEqual([['at', 'AT', ['AT']]])
  })

  test('takes a number alone in the place of the number of the basis, and names what cannot be read', () => {
    const { found } = good({ formats: ['0.00'], sheets: [
      sheet('AT', [HEAD, [formatted(300, 0), true, 'pay', null], [formatted(300, 0), true, 'ask', 'finance-head'], [null, false, 'refuse', null]]),
      sheet('CH', [HEAD, ['about 400', true, 'maybe', null], ['> 500', true, 'ask', 'finance-head'], [error('#DIV/0!'), false, 'refuse', null]]),
      sheet('IT', [HEAD, [formula('A3*2'), true, 'pay', null], ['> 500', true, 'ask', 'finance-head'], [null, false, 'refuse', null]]),
    ] }, { text: plain })
    const [austria, switzerland, italy] = found.variants
    expect(own(austria!).cells).toEqual({ small: ['<= 300'], large: ['> 300'] })
    expect(switzerland!.unread.map(({ row, column, text }) => [row, askedOf(plain).columns[column]!.name, text])).toEqual([['small', 'amount', 'about 400'], ['small', 'result', 'maybe'], ['whole', 'amount', '#DIV/0!']])
    expect(italy!.unread.map(({ row, text }) => [row, text])).toEqual([['small', '#CALC!']])
  })

  test('knows a variant that is there by its name, its id or its value, and leaves its name, its values and its owner as they are', () => {
    const { found } = good({ sheets: [sheet('austria', [HEAD, ['<= 250', 'yes', 'pay', null], ['> 250', 'yes', 'ask', 'finance-head'], ['any', 'no', 'refuse', null]]), sheet('MC', BASIS), sheet('Italy', BASIS)] })
    expect(found.variants.map(({ name, takes, values, count }) => [name, takes, values, count])).toEqual([
      ['austria', 'austria', ['AT'], { cells: 2, more: 0, less: 0 }], ['MC', 'france', ['FR', 'MC'], { cells: 0, more: 0, less: 0 }],
      // no value of the field is called so: somebody says which one it is
      ['Italy', null, [], { cells: 0, more: 0, less: 0 }],
    ])
    const { draft, by } = askedOf()
    const next = takeIn(draft, by, null, [{ found: found.variants[0]!, title: 'x', values: ['x'] }, { found: found.variants[2]!, title: 'Italy', values: ['IT'] }])
    expect(next.variants!.of.map(({ id, title, values, owner }) => [id, title, values, owner])).toEqual([
      ['austria', 'Austria', ['AT'], 'role:head-of-austria'], ['switzerland', 'Switzerland', ['CH'], ''], ['france', 'France', ['FR', 'MC'], ''], ['italy', 'Italy', ['IT'], ''],
    ])
    expect(viewOf(next, 'austria').rows.map(({ cells }) => cells[1])).toEqual(['<= 250', '> 250', 'any'])
  })

  test('keeps the names of the rows of the basis, also when lines are new, gone or in another place', () => {
    const { found } = good({ sheets: [
      sheet('AT', [HEAD, ['<= 10', 'yes', 'pay', 'nobody'], ...BASIS.slice(1)]),
      sheet('CH', [HEAD, BASIS[1]!, BASIS[3]!]),
      sheet('FR', [['id', ...HEAD], ['whole', 'any', 'no', 'ask', 'finance-head'], ['small', '<= 500', 'yes', 'pay', null], ['large', '> 500', 'yes', 'ask', 'finance-head'], ['small', '<= 5', 'no', 'pay', null], ['Otherwise', null, null, 'ask', 'head-of-france']]),
    ] }, { text: plain })
    expect(found.variants.map((one) => [one.name, own(one)])).toEqual([
      ['AT', { cells: {}, more: [expect.any(String)], without: [], otherwise: false }],
      ['CH', { cells: {}, more: [], without: ['large'], otherwise: false }],
      ['FR', { cells: { whole: ['ask', 'finance-head'] }, more: [expect.any(String)], without: [], otherwise: true }],
    ])
  })

  test('says which sheets, columns and more it left out, and nothing of a hidden sheet', () => {
    const { found, more, sheets } = good({ sheets: [
      sheet('Read me', [['Ask Maja before you change something']]), sheet('AT', [[...HEAD, 'Checked by'], ['<= 500', 'yes', 'pay', null, 'Maja']]), { ...sheet('Old', BASIS), state: 'hidden' as const }, sheet('Empty', []), sheet('CH', BASIS),
    ] }, { text: plain })
    expect([sheets.map(({ name }) => name), more]).toEqual([['Read me', 'AT', 'Empty', 'CH'], 0])
    expect(found.left).toEqual([{ sheet: 'Read me', why: 'no_head', names: [] }, { sheet: 'AT', why: 'columns', names: ['Checked by'] }])
    expect(good({ sheets: Array.from({ length: MOST_SHEETS + 2 }, (_, at) => sheet(`P${at}`, BASIS)) }, { text: plain }).more).toBe(2)
  })

  test('takes the value of a column that chooses, when the whole sheet says the same in it', () => {
    const text = plain.replace('customer: { type: object, properties: { region: { type: string, enum: [DE, AT, CH, FR, MC, IT], title: Region } } }', 'region: { type: string, enum: [DE, AT, CH, FR, MC, IT], title: Region }')
    const asked = { ...askedOf(text), by: 'region' }
    const rows = (region: string, most: string): Value[][] => [['Region', ...HEAD], [region, `<= ${most}`, 'yes', 'pay', null], [region, `> ${most}`, 'yes', 'ask', 'finance-head'], [region, 'any', 'no', 'refuse', null]]
    const said = answerSheets(new Map([[THE_FILE, file({ sheets: [sheet('Austria 2027', rows('AT', '300')), sheet('Swiss', rows('CH', '500'))] })]]), { name: 'a.xlsx', asked, how: null })
    if (!said.ok) throw new Error(said.why)
    expect(said.found.variants.map((one) => [one.name, one.values, one.count.cells, one.count.more])).toEqual([['Austria 2027', ['AT'], 2, 0], ['Swiss', ['CH'], 0, 0]])
  })

  test('makes a whole table out of a workbook when there was none', () => {
    const empty = { ...askedOf(plain), draft: { ...askedOf(plain).draft, rows: [], otherwise: null } }
    const said = answerSheets(new Map([[THE_FILE, file({ sheets: [sheet('Everywhere', [...BASIS, ['otherwise', null, 'ask', 'nobody']]), sheet('AT', [HEAD, ['<= 300', 'yes', 'pay', null], ...BASIS.slice(2)])] })]]), { name: 'a.xlsx', asked: empty, how: null })
    if (!said.ok) throw new Error(said.why)
    expect(said.how.basis).toBe('Everywhere')
    const next = takeIn(empty.draft, empty.by, said.found.basis, said.found.variants.map((found) => ({ found, title: found.name, values: found.values })))
    expect([next.rows.length, next.otherwise?.slice(-2), next.variants!.of.map((one) => countOf(one).cells)]).toEqual([3, ['ask', 'nobody'], [1]])
  })
})

describe('one sheet with a column for each variant', () => {
  const wide: Value[][] = [['id', 'Text', 'AT', 'CH', 'FR'], ['small', 'small refund', 300, 800, null], ['large', 'large refund', 300, 800, null], ['nobody', 'x', 1, 2, 3], ['small', 'again', 9, 9, 9]]

  test('reads the values of the column that they fit to, by the names of the rows', () => {
    const { how, found } = good({ sheets: [sheet('Amounts', wide)] }, { text: plain })
    const { columns } = askedOf(plain)
    expect([how.by, how.sheet, columns[how.column]!.name]).toEqual(['columns', 'Amounts', 'amount'])
    expect(found.variants.map((one) => [one.name, one.values, own(one).cells, one.unread.length])).toEqual([
      ['Text', [], { small: ['small refund'], large: ['large refund'] }, 2], ['AT', ['AT'], { small: ['<= 300'], large: ['> 300'] }, 0], ['CH', ['CH'], { small: ['<= 800'], large: ['> 800'] }, 0], ['FR', ['FR'], {}, 0],
    ])
    expect(found.left).toEqual([{ sheet: 'Amounts', why: 'rows', names: ['4'] }, { sheet: 'Amounts', why: 'twice', names: ['5'] }])
  })

  test('means the column of a text when an amount fits to too few of them', () => {
    const meant = (...cells: Value[]) => { const { how } = good({ sheets: [sheet('Roles', [['id', 'AT', 'CH'], ['small', ...cells.slice(0, 2)], ['large', ...cells.slice(2)]])] }, { text: plain }); return askedOf(plain).columns[how.column]!.name }
    expect([meant(300, 800, 300, 'on request'), meant(300, 'at 9', 300, 'on request'), meant('head-a', 'head-b', 'head-c', 'head-d')]).toEqual(['amount', 'role', 'role'])
  })

  test('finds the names of the columns below a title and a line of text', () => {
    const above: Value[][] = [['Amounts per country, from March'], [], ['id says which row it is']]
    const { how, found } = good({ sheets: [sheet('Amounts', [...above, ['id', 'AT', 'CH'], ['small', 300, 800], ['large', 300, 800]])] }, { text: plain })
    expect([how.by, askedOf(plain).columns[how.column]!.name]).toEqual(['columns', 'amount'])
    expect([found.variants.map((one) => [one.name, own(one).cells]), found.left]).toEqual([[['AT', { small: ['<= 300'], large: ['> 300'] }], ['CH', { small: ['<= 800'], large: ['> 800'] }]], []])
    // also when no name of the table stands in it
    const byOrder = good({ sheets: [sheet('Amounts', [['Amounts per country'], ['AT', 'CH'], [300, 800], [300, 800]])] }, { text: plain })
    expect([byOrder.how.by, byOrder.found.variants.map((one) => [one.name, own(one).cells])]).toEqual(['columns', [['AT', { small: ['<= 300'], large: ['> 300'] }], ['CH', { small: ['<= 800'], large: ['> 800'] }]]])
  })

  test('knows the rows by the other columns, or by their order', () => {
    const byCells = good({ sheets: [sheet('Results', [['Amount', 'Broken', 'AT', 'CH'], ['any', 'no', 'pay', 'refuse'], ['> 500', 'yes', 'ask', 'refuse'], ['otherwise', null, null, null]])] }, { text: plain })
    expect(byCells.how).toMatchObject({ by: 'columns', column: askedOf(plain).columns.findIndex(({ name }) => name === 'result') })
    expect(byCells.found.variants.map((one) => own(one).cells)).toEqual([{ whole: ['pay'] }, { large: ['refuse'] }])
    const how: HowMeant = { by: 'columns', basis: null, sheet: 'countries', column: askedOf(plain).columns.findIndex(({ name }) => name === 'amount') }
    const byOrder = good('AT;CH\n1.300,50;\n1.300,50;700\n;\n', { text: plain, name: 'countries.csv', how })
    expect(byOrder.found.variants.map((one) => own(one).cells)).toEqual([{ small: ['<= 1300.50'], large: ['> 1300.50'] }, { large: ['> 700'] }])
    expect(byOrder.found.left).toEqual([{ sheet: 'countries', why: 'order', names: [] }])
    // one line more than the table has rows: nobody can say which one is which
    expect(good('AT;CH\n1;\n2;\n3;\n4;\n', { text: plain, name: 'countries.csv', how }).found).toMatchObject({ variants: [{ count: { cells: 0 } }, { count: { cells: 0 } }], left: [{ why: 'rows', names: ['2', '3', '4', '5'] }] })
  })
})

describe('a file that is none', () => {
  test('says why: a password, a damaged file, an empty one, and one that is far too much', () => {
    expect(answer(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2]))).toEqual({ ok: false, why: 'password' })
    expect(answer(new TextEncoder().encode('no workbook'))).toEqual({ ok: false, why: 'damaged' })
    expect(answer({ sheets: [sheet('One', [])] })).toEqual({ ok: false, why: 'nothing' })
    expect(answer('', { name: 'a.csv' })).toEqual({ ok: false, why: 'nothing' })
    expect(answerSheets(new Map(), { name: 'a.xlsx', asked: askedOf(), how: null })).toEqual({ ok: false, why: 'damaged' })
  })
})

describe('what is taken in', () => {
  const three = () => good({ sheets: [sheet('AT', [HEAD, ['<= 250', 'yes', 'pay', null], BASIS[3]!]), sheet('Austria', BASIS), sheet('IT', [HEAD, ['<= 5', 'yes', 'refuse', null], ...BASIS.slice(1)])] }).found.variants
  const chosen = (values: Record<string, string[]> = {}) => three().map((found) => ({ found, title: found.name, values: values[found.name] ?? found.values }))

  test('is refused while two are for one variant or one value, or one has no name or value', () => {
    const { draft, input, by } = askedOf()
    expect([...wrongInTaken({ draft, input, by }, chosen())]).toEqual([['Austria', { twice: 'AT' }]])
    expect([...wrongInTaken({ draft, input, by }, chosen().slice(1))]).toEqual([])
    expect([...wrongInTaken({ draft, input, by }, chosen({ IT: ['CH'] }).slice(2))]).toEqual([['IT', { values: { why: 'taken', value: 'CH', by: 'Switzerland' } }]])
    expect([...wrongInTaken({ draft, input, by }, [{ ...chosen()[2]!, title: ' ', values: [] }])]).toEqual([['IT', { title: 'empty', values: { why: 'empty' } }]])
    const two = good({ sheets: [sheet('DE', BASIS), sheet('IT', BASIS)] }).found.variants.map((found) => ({ found, title: found.name, values: ['DE'] }))
    expect([...wrongInTaken({ draft, input, by }, two)]).toEqual([['IT', { values: { why: 'taken', value: 'DE', by: 'DE' } }]])
    const full = { ...draft, variants: { ...draft.variants!, of: Array.from({ length: 200 }, () => draft.variants!.of[0]!) } }
    expect([isTooMany(full, chosen().slice(0, 2)), isTooMany(full, chosen())]).toEqual([false, true])
  })

  test('is said cell by cell before somebody takes it', () => {
    const { draft } = askedOf()
    expect(three().map(({ variant }) => differencesOf(draft, variant).map(({ row, is, own, basis }) => [is === 'more' ? 'new' : row, is, own, basis]))).toEqual([
      [['small', 'other', '<= 250', '<= 500.00'], ['large', 'less', '', '']], [], [['new', 'more', '', '']],
    ])
    expect(differencesOf(draft, draft.variants!.of[2]!).map(({ row, is, own }) => [row, is, own])).toEqual([['whole', 'less', ''], ['otherwise', 'other', 'ask'], ['otherwise', 'other', 'head-of-france']])
  })

  test('two columns with one name have two', () => {
    const { found } = good('id;AT;AT\nsmall;1;2\n', { name: 'a.csv', text: plain })
    expect(found.variants.map(({ name, values }) => [name, values])).toEqual([['AT', ['AT']], ['AT (2)', ['AT']]])
  })
})

test('two hundred sheets with two hundred rows are read in a few seconds, and are the tables that stand in them', () => {
  const many = plain.replace(/rows:[\s\S]*?(?=\nstate:)/, `rows:\n${Array.from({ length: 200 }, (_, at) => `    - { id: r-${at}, when: { amount: "${at}.00", broken: true }, then: { result: ask, role: role-${at} } }`).join('\n')}`).replace('enum: [DE, AT, CH, FR, MC, IT], ', '')
  const rows = (own: number): Value[][] => [HEAD, ...Array.from({ length: 200 }, (_, at): Value[] => [at, true, 'ask', at === own ? 'somebody' : `role-${at}`])]
  const start = performance.now()
  const said = good({ sheets: Array.from({ length: 200 }, (_, at) => sheet(`P${at}`, rows(at))) }, { text: many })
  const next = taken(said, many)
  expect(performance.now() - start).toBeLessThan(20_000)
  expect(next.variants!.of).toHaveLength(200)
  for (const [at, { id }] of next.variants!.of.entries()) if (at % 40 === 7) expect(viewOf(next, id).rows.map(({ cells }) => cells.at(-1))).toEqual(rows(at).slice(1).map((cells) => String(cells[3])))
}, 60_000)

test('the most alike rows belong together, in one order', () => {
  const { columns } = askedOf(plain)
  const at = (amount: string, broken: string, result: string, role = '') => ['', amount, broken, result, role].slice(-columns.length)
  const basis = [at('<= 10', 'yes', 'pay'), at('<= 20', 'yes', 'pay'), at('<= 30', 'yes', 'ask', 'a'), at('any', 'no', 'refuse')]
  expect(aligned(columns, basis, [basis[1]!, basis[0]!, basis[3]!], false)).toEqual([1, 0, 3])
  expect(aligned(columns, basis, [basis[1]!, basis[0]!, basis[3]!], true)).toEqual([0, 1, 3])
  expect(aligned(columns, basis, [], true)).toEqual([])
  expect(aligned(columns, [], [basis[0]!], true)).toEqual([-1])
})
