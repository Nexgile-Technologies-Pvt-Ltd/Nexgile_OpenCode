/** The recipes of a step that reshapes data (FLW-3): what is written into the package for each one, and which results open in the form again. */
import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate, type ExprType } from '@nexgile/agent-spec/expr'
import { resultsNow } from '@nexgile/agent-spec/forms'
import { lookAt } from '@nexgile/agent-spec/files'
import type { DataResult } from '@nexgile/agent-spec/schema'
import { example } from '../../edit/__tests__/examples'
import { EXAMPLES } from '../RecipeForm'
import { DAY_PATTERNS, fieldsOf, hasNames, isDay, isNumber, NEW, openIn, RECIPE_KINDS, recipeOf, resultOf, TIME_PATTERNS, whatIsOpen, type Column, type Recipe, type Rows, withColumns } from '../recipes'

const LINES = '${steps.order.output.lines}'
const written: [Recipe, DataResult][] = [
  [{ kind: 'merge', list: LINES, other: '${steps.prices.output}', keys: [{ field: 'part', other: 'number' }], keep: 'left' }, `merge(${LINES}, \${steps.prices.output}, "part = number", "left")`],
  [{ kind: 'merge', list: LINES, other: 'where(${input.all}, "plant", "==", "Ulm")', keys: [{ field: 'part', other: 'part' }, { field: 'at.plant', other: 'plant' }], keep: 'all' }, `merge(${LINES}, where(\${input.all}, "plant", "==", "Ulm"), "part, at.plant = plant", "all")`],
  [{ kind: 'sums', list: LINES, by: ['plant', 'currency'], sums: ['quantity', 'total'] }, `group_sum(${LINES}, "plant, currency", "quantity, total")`],
  [{ kind: 'days', list: LINES, field: 'delivery', pattern: 'dd.MM.yyyy HH:mm', zone: 'Europe/Berlin', language: '' }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd.MM.yyyy HH:mm", "Europe/Berlin")' } }],
  [{ kind: 'days', list: LINES, field: 'delivery', pattern: 'd MMMM yyyy', zone: '', language: 'de' }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "d MMMM yyyy", "de")' } }],
  [{ kind: 'days', list: LINES, field: 'delivery', pattern: 'dd. MMMM \'um\' HH:mm "x\\', zone: 'UTC', language: 'fr' }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd. MMMM \'um\' HH:mm \\"x\\\\", "UTC", "fr")' } }],
  [{ kind: 'share', list: LINES, amount: '${input.freight}', share: '', field: 'freight', digits: '' }, `share_out(${LINES}, \${input.freight}, "freight")`],
  [{ kind: 'share', list: LINES, amount: 'sum(${input.a}, "b")', share: 'weight', field: 'my-part', digits: '' }, `share_out(${LINES}, sum(\${input.a}, "b"), "my-part", "weight")`],
  [{ kind: 'share', list: LINES, amount: '${input.n}', share: 'at.weight', field: 'pallets', digits: '0' }, `share_out(${LINES}, \${input.n}, "pallets", "at.weight", 0)`],
  [{ kind: 'share', list: LINES, amount: '${input.n}', share: '', field: 'hours', digits: '1' }, `share_out(${LINES}, \${input.n}, "hours", 1)`],
]

describe('a recipe', () => {
  test('is written down, and the form opens with the same choices again', () => {
    for (const [recipe, result] of written) {
      expect<unknown>(resultOf(recipe)).toEqual(result)
      expect(recipeOf(result)).toEqual(recipe)
    }
  })

  test('for the rows of a file is written with what differs from the usual, and opens again', () => {
    const part: Column = { field: 'part', by: 'heading', from: 'part', type: 'text', optional: false }
    const all: [Recipe, DataResult][] = [
      [{ ...NEW.rows, file: '${input.file}', columns: [part] }, { rows_of: '${input.file}', columns: { part: {} } }],
      [
        { kind: 'rows', file: '${input.file}', sheetBy: 'name', sheet: 'Order 2027', header: '4', language: 'de', columns: [{ ...part, from: 'Part number' }, { field: 'pieces', by: 'column', from: 'AB', type: 'whole', optional: true }], where: [{ field: 'part', is: '${input.number}' }, { field: 'pieces', is: '3' }] },
        { rows_of: '${input.file}', sheet: 'Order 2027', header: 4, language: 'de', columns: { part: { heading: 'Part number' }, pieces: { column: 'AB', type: 'whole', optional: true } }, where: { part: '${input.number}', pieces: '3' } },
      ],
      [{ ...NEW.rows, file: 'default(${input.a}, ${input.b})', sheetBy: 'number', sheet: '2', columns: [part] }, { rows_of: 'default(${input.a}, ${input.b})', sheet: 2, columns: { part: {} } }],
    ]
    for (const [recipe, result] of all) {
      expect<unknown>(resultOf(recipe)).toEqual(result)
      expect(recipeOf(result)).toEqual(recipe)
      expect(resultsNow(example('bulk-order'), 'workflows/take-order.yaml', ['steps', 0], { draft: { name: 'new', result: resultOf({ ...recipe, file: '${input.file}' } as Recipe)! as DataResult } }).get('new')).toMatchObject({ errors: [], type: { kind: 'list' } })
    }
    // spaces and small letters of somebody who types
    expect(resultOf({ ...NEW.rows, file: '${input.file}', sheetBy: 'name', sheet: ' Order ', header: ' 3 ', columns: [{ ...part, field: ' part ', from: ' Part ' }, { ...part, field: 'b', by: 'column', from: 'c' }] })).toEqual({ rows_of: '${input.file}', sheet: 'Order', header: 3, columns: { part: { heading: 'Part' }, b: { column: 'C' } } })
    // a name of digits is no place
    expect(recipeOf({ rows_of: '${input.file}', sheet: '2027', columns: { part: {} } })).toMatchObject({ sheetBy: 'name', sheet: '2027' })
  })

  test('for the rows of a file says what is not right yet', () => {
    const rows = (more: Partial<Rows>): Rows => ({ ...NEW.rows, file: '${input.file}', columns: [{ field: 'part', by: 'heading', from: 'Part', type: 'text', optional: false }], ...more })
    const open = (more: Partial<Rows>) => [...openIn(rows(more))]
    expect(open({})).toEqual([])
    expect([open({ sheetBy: 'name', sheet: ' ' }), open({ sheetBy: 'number', sheet: '0' }), open({ sheetBy: 'number', sheet: '1001' }), open({ sheetBy: 'number', sheet: '1000' }), open({ sheetBy: 'number', sheet: '1' })]).toEqual([['sheet'], ['sheet'], ['sheet'], [], []])
    expect(['0', '-1', '1.5', 'x', '1048577', '1048576', ' 7 '].map((header) => open({ header }))).toEqual([['header'], ['header'], ['header'], ['header'], ['header'], [], []])
    const [column] = rows({}).columns
    const what = (more: Partial<Column>, before: Column[] = []) => whatIsOpen([...before, { ...column!, ...more }], before.length)
    expect([what({}), what({ field: '' }), what({ field: 'part number' }), what({ field: '1st' }), what({}, [column!]), what({ from: ' ' }), what({ by: 'column', from: 'A1' }), what({ by: 'column', from: 'ab' })]).toEqual([null, 'field', 'name', 'name', 'twice', 'from', 'letter', null])
    expect(open({ columns: [column!, { ...column!, field: '' }] })).toEqual(['columns'])
    const is = '${input.number}'
    expect([open({ where: [{ field: 'part', is }] }), open({ where: [{ field: '', is }] }), open({ where: [{ field: 'part', is: '' }] }), open({ where: [{ field: 'gone', is }] }), open({ where: [{ field: 'part', is }, { field: 'part', is: '3' }] })]).toEqual([[], ['where'], ['where'], ['where'], ['where']])
  })

  test('a condition about a column goes along with it: under its new name, and away with it', () => {
    const [part, pieces]: Column[] = ['part', 'pieces'].map((field) => ({ field, by: 'heading', from: field, type: 'text', optional: false }))
    const recipe: Rows = { ...NEW.rows, columns: [part!, pieces!], where: [{ field: 'part', is: '${input.a}' }, { field: 'pieces', is: '3' }] }
    expect(withColumns(recipe, [{ ...part!, field: 'number' }, pieces!]).where).toEqual([{ field: 'number', is: '${input.a}' }, { field: 'pieces', is: '3' }])
    expect(withColumns(recipe, [pieces!])).toEqual({ ...recipe, columns: [pieces!], where: [{ field: 'pieces', is: '3' }] })
    expect(withColumns(recipe, [part!, pieces!, { ...part!, field: 'third' }]).where).toEqual(recipe.where)
    // while somebody types a new name, there is none for a moment
    const typing = withColumns(recipe, [{ ...part!, field: '' }, pieces!])
    expect(withColumns(typing, [{ ...part!, field: 'n' }, pieces!]).where).toEqual([{ field: 'n', is: '${input.a}' }, { field: 'pieces', is: '3' }])
  })

  test('that somebody wrote by hand in another way opens too', () => {
    expect(recipeOf(` merge( ${LINES} , \${input.b} ,'part=number , plant' ) `)).toEqual({ kind: 'merge', list: LINES, other: '${input.b}', keys: [{ field: 'part', other: 'number' }, { field: 'plant', other: 'plant' }], keep: 'all' })
    expect(recipeOf({ each: 'sort(${input.a}, "day")', fields: { day: 'format_date(${item.day}, "HH:mm", "de", "Asia/Tokyo")' } })).toEqual({ kind: 'days', list: 'sort(${input.a}, "day")', field: 'day', pattern: 'HH:mm', zone: 'Asia/Tokyo', language: 'de' })
  })

  test('is not what says more than the form can', () => {
    for (const result of [
      '', '${input.a}', 'merge(', 'merge(${input.a}, ${input.b}, ${input.key})', 'merge(${input.a}, ${input.b}, "part", ${input.how})', 'merge(${input.a}, ${input.b}, "part", "right")', 'merge(${input.a}, ${input.b}, "part = a = b")', 'merge(${input.a}, ${input.b}, "")',
      'len(merge(${input.a}, ${input.b}, "part"))', 'group_sum(${input.a}, "", "x")', 'group_sum(${input.a}, "plant")', 'group(${input.a}, "plant")',
      'share_out(${input.a}, ${input.b})', 'share_out(${input.a}, ${input.b}, ${input.key})', 'share_out(${input.a}, ${input.b}, "a b")', 'share_out(${input.a}, ${input.b}, "x", ${input.key})', 'share_out(${input.a}, ${input.b}, "x", "s", 9)',
      'share_out(${input.a}, ${input.b}, "x", "s", "t")', 'share_out(${input.a}, ${input.b}, "x", 1, 2)', 'share_out(${input.a}, ${input.b}, "x", "")', 'in_parts(${input.b}, 3)',
      { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd.MM.yyyy")', total: '1' } }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd.MM.yyyy")' }, only: true }, { each: LINES, fields: {} }, { each: LINES },
      { each: LINES, fields: { day: 'format_date(${item.delivery}, "dd.MM.yyyy")' } }, { each: LINES, fields: { delivery: 'format_date(${input.delivery}, "dd.MM.yyyy")' } }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, ${input.pattern})' } },
      { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "HH:mm", "UTC", "Europe/Berlin")' } }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "HH:mm", "de", "fr")' } },
      { value: 'parse_json("1")', schema: { type: 'integer' } }, null, 7, [], undefined,
      { rows_of: '${input.a}', columns: { part: { type: 'colour' } } }, { rows_of: '${input.a}', columns: { part: { heading: 'A', column: 'A' } } }, { rows_of: '${input.a}', columns: { part: { width: 3 } } }, { rows_of: '${input.a}' }, { rows_of: 5, columns: {} },
      { rows_of: '${input.a}', columns: { part: 'Part' } }, { rows_of: '${input.a}', language: 'xx', columns: {} }, { rows_of: '${input.a}', header: '3', columns: {} }, { rows_of: '${input.a}', each: '${input.b}', columns: {} },
    ]) expect([result, recipeOf(result)]).toEqual([result, null])
  })

  test('that is not finished writes nothing, and names what is open', () => {
    expect(RECIPE_KINDS.map((kind) => [kind, [...openIn(NEW[kind])], resultOf(NEW[kind])])).toEqual([['rows', ['file', 'columns'], null], ['merge', ['list', 'other', 'keep', 'keys'], null], ['sums', ['list', 'by', 'sums'], null], ['share', ['list', 'amount', 'field'], null], ['days', ['list', 'field', 'pattern'], null]])
    expect([...openIn({ ...written[0]![0], keys: [{ field: 'part', other: 'number' }, { field: 'x', other: '' }] } as Recipe)]).toEqual(['keys'])
    const share: Recipe = { kind: 'share', list: LINES, amount: '${input.a}', share: '', field: 'part', digits: '' }
    expect(['part', ' my-part ', 'x'.repeat(64), '', ' ', 'my part', '1st', 'x'.repeat(65), 'größe'].map((field) => openIn({ ...share, field }).has('field'))).toEqual([false, false, false, true, true, true, true, true, true])
    expect(resultOf({ ...share, field: ' my-part ' })).toBe(`share_out(${LINES}, \${input.a}, "my-part")`)
  })

  test('is right in the example package, with the check and the values of a run', () => {
    const files = example('orders')
    const { steps } = lookAt(files, 'workflows/price-order.yaml')!.value as unknown as { steps: { results: Record<string, unknown> }[] }
    expect(Object.entries(steps[2]!.results).map(([name, result]) => [name, recipeOf(result)?.kind ?? null])).toEqual([['all', 'merge'], ['marked', null], ['without_price', null], ['lines', null], ['plants', 'sums'], ['remarks', null]])
    for (const recipe of [written[0]![0], written[3]![0], written[4]![0], { kind: 'share', list: LINES, amount: '100.00', share: 'quantity', field: 'freight', digits: '' } satisfies Recipe]) {
      const now = resultsNow(files, 'workflows/price-order.yaml', ['steps', 2], { draft: { name: 'new', result: resultOf(recipe)! } }).get('new')!
      expect([now.errors, now.type?.kind]).toEqual([[], 'list'])
    }
  })
})

describe('what can be chosen', () => {
  const list: ExprType = { kind: 'list', of: { kind: 'object', fields: {
    part: { type: { kind: 'text' } }, pieces: { type: { kind: 'whole' } }, price: { type: { kind: 'money', currency: 'EUR' } }, day: { type: { kind: 'date' } }, items: { type: { kind: 'list', of: { kind: 'text' } } }, any: { type: { kind: 'unknown' } },
    at: { type: { kind: 'object', fields: { plant: { type: { kind: 'text' } }, since: { type: { kind: 'time' } } } } },
  } } }
  test('are the single values of the items, also those of a group in them', () => {
    expect(fieldsOf(list).map(({ name }) => name)).toEqual(['part', 'pieces', 'price', 'day', 'at.plant', 'at.since'])
    expect(fieldsOf(list).filter(isNumber).map(({ name }) => name)).toEqual(['pieces', 'price'])
    // the text is written into the item itself, so a day inside a group is not for this form
    expect(fieldsOf(list).filter(isDay).map(({ name }) => name)).toEqual(['day'])
    expect([fieldsOf(null), fieldsOf({ kind: 'list', of: { kind: 'text' } }), fieldsOf({ kind: 'text' })]).toEqual([[], [], []])
  })

  test('are ways to write a day that the package takes, each with what it looks like', () => {
    for (const [value, patterns] of [['2027-12-31', DAY_PATTERNS], ['2027-12-31T17:30:00Z', TIME_PATTERNS]] as const) {
      for (const pattern of patterns) {
        const { expression, errors } = checkExpression(`format_date(${value}, "${pattern}"${value.includes('T') ? ', "Europe/Berlin"' : ''})`, {})
        expect(errors).toEqual([])
        expect(evaluate(expression!, {})).toMatchObject({ ok: true, value: EXAMPLES[pattern]! })
      }
    }
    expect(['d MMMM yyyy', "dd.MM.yyyy 'MMM'", 'EEE', 'HH:mm'].map(hasNames)).toEqual([true, false, true, false])
  })
})
