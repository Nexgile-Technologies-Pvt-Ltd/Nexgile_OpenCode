/** The recipes of a step that reshapes data (FLW-3): what is written into the package for each one, and which results open in the form again. */
import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate, type ExprType } from '@nexgile/agent-spec/expr'
import { resultsNow } from '@nexgile/agent-spec/forms'
import { lookAt } from '@nexgile/agent-spec/files'
import type { DataResult } from '@nexgile/agent-spec/schema'
import { example } from '../../edit/__tests__/examples'
import { EXAMPLES } from '../RecipeForm'
import { DAY_PATTERNS, fieldsOf, hasNames, isDay, isNumber, NEW, openIn, RECIPE_KINDS, recipeOf, resultOf, TIME_PATTERNS, type Recipe } from '../recipes'

const LINES = '${steps.order.output.lines}'
const written: [Recipe, DataResult][] = [
  [{ kind: 'merge', list: LINES, other: '${steps.prices.output}', keys: [{ field: 'part', other: 'number' }], keep: 'left' }, `merge(${LINES}, \${steps.prices.output}, "part = number", "left")`],
  [{ kind: 'merge', list: LINES, other: 'where(${input.all}, "plant", "==", "Ulm")', keys: [{ field: 'part', other: 'part' }, { field: 'at.plant', other: 'plant' }], keep: 'all' }, `merge(${LINES}, where(\${input.all}, "plant", "==", "Ulm"), "part, at.plant = plant", "all")`],
  [{ kind: 'sums', list: LINES, by: ['plant', 'currency'], sums: ['quantity', 'total'] }, `group_sum(${LINES}, "plant, currency", "quantity, total")`],
  [{ kind: 'days', list: LINES, field: 'delivery', pattern: 'dd.MM.yyyy HH:mm', zone: 'Europe/Berlin', language: '' }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd.MM.yyyy HH:mm", "Europe/Berlin")' } }],
  [{ kind: 'days', list: LINES, field: 'delivery', pattern: 'd MMMM yyyy', zone: '', language: 'de' }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "d MMMM yyyy", "de")' } }],
  [{ kind: 'days', list: LINES, field: 'delivery', pattern: 'dd. MMMM \'um\' HH:mm "x\\', zone: 'UTC', language: 'fr' }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd. MMMM \'um\' HH:mm \\"x\\\\", "UTC", "fr")' } }],
]

describe('a recipe', () => {
  test('is written down, and the form opens with the same choices again', () => {
    for (const [recipe, result] of written) {
      expect<unknown>(resultOf(recipe)).toEqual(result)
      expect(recipeOf(result)).toEqual(recipe)
    }
  })

  test('that somebody wrote by hand in another way opens too', () => {
    expect(recipeOf(` merge( ${LINES} , \${input.b} ,'part=number , plant' ) `)).toEqual({ kind: 'merge', list: LINES, other: '${input.b}', keys: [{ field: 'part', other: 'number' }, { field: 'plant', other: 'plant' }], keep: 'all' })
    expect(recipeOf({ each: 'sort(${input.a}, "day")', fields: { day: 'format_date(${item.day}, "HH:mm", "de", "Asia/Tokyo")' } })).toEqual({ kind: 'days', list: 'sort(${input.a}, "day")', field: 'day', pattern: 'HH:mm', zone: 'Asia/Tokyo', language: 'de' })
  })

  test('is not what says more than the form can', () => {
    for (const result of [
      '', '${input.a}', 'merge(', 'merge(${input.a}, ${input.b}, ${input.key})', 'merge(${input.a}, ${input.b}, "part", ${input.how})', 'merge(${input.a}, ${input.b}, "part", "right")', 'merge(${input.a}, ${input.b}, "part = a = b")', 'merge(${input.a}, ${input.b}, "")',
      'len(merge(${input.a}, ${input.b}, "part"))', 'group_sum(${input.a}, "", "x")', 'group_sum(${input.a}, "plant")', 'group(${input.a}, "plant")',
      { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd.MM.yyyy")', total: '1' } }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "dd.MM.yyyy")' }, only: true }, { each: LINES, fields: {} }, { each: LINES },
      { each: LINES, fields: { day: 'format_date(${item.delivery}, "dd.MM.yyyy")' } }, { each: LINES, fields: { delivery: 'format_date(${input.delivery}, "dd.MM.yyyy")' } }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, ${input.pattern})' } },
      { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "HH:mm", "UTC", "Europe/Berlin")' } }, { each: LINES, fields: { delivery: 'format_date(${item.delivery}, "HH:mm", "de", "fr")' } },
      { value: 'parse_json("1")', schema: { type: 'integer' } }, null, 7, [], undefined,
    ]) expect([result, recipeOf(result)]).toEqual([result, null])
  })

  test('that is not finished writes nothing, and names what is open', () => {
    expect(RECIPE_KINDS.map((kind) => [kind, [...openIn(NEW[kind])], resultOf(NEW[kind])])).toEqual([['merge', ['list', 'other', 'keep', 'keys'], null], ['sums', ['list', 'by', 'sums'], null], ['days', ['list', 'field', 'pattern'], null]])
    expect([...openIn({ ...written[0]![0], keys: [{ field: 'part', other: 'number' }, { field: 'x', other: '' }] } as Recipe)]).toEqual(['keys'])
  })

  test('is right in the example package, with the check and the values of a run', () => {
    const files = example('orders')
    const { steps } = lookAt(files, 'workflows/price-order.yaml')!.value as unknown as { steps: { results: Record<string, unknown> }[] }
    expect(Object.entries(steps[2]!.results).map(([name, result]) => [name, recipeOf(result)?.kind ?? null])).toEqual([['all', 'merge'], ['marked', null], ['without_price', null], ['lines', null], ['plants', 'sums'], ['remarks', null]])
    for (const [recipe] of [written[0]!, written[3]!, written[4]!]) {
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
