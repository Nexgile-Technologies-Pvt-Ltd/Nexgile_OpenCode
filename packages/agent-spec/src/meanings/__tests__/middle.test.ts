/** A number of the company that is the one in the middle, or how long nine of ten wait at most (#2215). */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, workOnLines } from '../../asked/index.ts'
import { FIGURES, read, TABLES, TODAY } from '../../asked/__tests__/world.ts'
import { NumberSchema, type PackageNumber } from '../../schema/index.ts'
import { checkAcross, checkFormula, checkNumber } from '../index.ts'
import { company, number } from '../across/__tests__/company.ts'

const order = FIGURES.objects.order!
const WAIT = 'days_between(order_day, shipped_day)'
const said = (text: string): string => checkFormula(text, order).errors.map(({ message }) => message).join(' ')
/** As the tree has it: the functions with their shares. */
const places = (text: string): unknown[] => {
  const { expr } = checkFormula(text, order)
  const found: unknown[] = []
  JSON.stringify(expr, (_, one: unknown) => { if (one !== null && typeof one === 'object' && 'share' in one) found.push([read(one as never), one.share]); return one })
  return found
}

describe('a formula with the one in the middle', () => {
  test('is one function with its share beside it, however it is written', () => {
    const [middle, nine] = [{ at: '0.5', isOne: false }, { at: '0.9', isOne: false }]
    expect(places(`median(${WAIT})`)).toEqual([[`percentile(${WAIT})`, middle]])
    expect(places(`percentile(${WAIT}, 0.9)`)).toEqual([[`percentile(${WAIT})`, nine]])
    expect(places('median(net_amount, region == "DE") - percentile(net_amount, 0.9, region == "DE") / 2')).toEqual([['percentile(net_amount, (region == "DE"))', middle], ['percentile(net_amount, (region == "DE"))', nine]])
    expect(places(`-median(${WAIT}) * 24`)).toHaveLength(1)
    expect(places('sum(net_amount)')).toEqual([])
  })
  test('comes out in what its values are, and days can have a half', () => {
    expect(checkFormula('median(net_amount)', order).type).toEqual({ kind: 'money', currency: 'EUR' })
    expect(checkFormula(`median(${WAIT})`, order).type).toEqual({ kind: 'decimal' })
    const { currency, problems } = checkNumber({ formula: 'percentile(net_amount, 0.9)', where: 'state != "cancelled"', day: 'order_day' }, order)
    expect([currency, problems]).toEqual(['EUR', []])
    expect(checkNumber({ formula: 'median(net_amount)', unit: 'USD' }, order).problems).toMatchObject([{ path: ['unit'], code: 'wrong_currency' }])
  })
  test('counts working days', () => {
    const { formula, problems } = checkNumber({ formula: 'median(working_days_between(order_day, shipped_day))' }, order, [])
    expect([problems, read(formula)]).toEqual([[], expect.stringMatching(/^percentile\(\(working_day_of\(shipped_day, .+\) - working_day_of\(order_day, .+\)\)\)$/)])
  })
  test('says what is missing', () => {
    for (const [text, words] of [
      ['median()', 'Write median(value) or median(value, condition).'], [`median(${WAIT}, region == "DE", 3)`, 'Write median(value)'], ['percentile()', 'Write percentile(value, 0.9)'],
      [`percentile(${WAIT})`, 'a number between 0 and 1 with at most 6 digits: percentile(hours_open, 0.9).'], [`percentile(${WAIT}, 90)`, 'Write 0.9 for 90 of a hundred.'], [`percentile(${WAIT}, 99.5)`, 'Write 0.995 for 99.5 of a hundred.'],
      [`percentile(${WAIT}, 1)`, 'between 0 and 1'], [`percentile(${WAIT}, 0.0)`, 'between 0 and 1'], [`percentile(${WAIT}, 1.0)`, 'between 0 and 1'], [`percentile(${WAIT}, -0.5)`, 'between 0 and 1'], [`percentile(${WAIT}, 0.1234567)`, 'between 0 and 1'],
      [`percentile(${WAIT}, region == "DE")`, 'between 0 and 1'], ['median(region)', '"region" is no number'], ['median(order_day)', 'is no number'], ['median(sum(net_amount))', '"sum" stands inside "median"'], ['sum(median(net_amount))', '"median" stands inside "sum"'],
      ['medain(net_amount)', 'Did you mean median?'], ['net_amount', 'Say what to make of them'],
    ] as const) expect([text, said(text)]).toEqual([text, expect.stringContaining(words)])
    const may = (...agents_may: string[]) => ({ fields: { rating: { type: 'integer', agents_may } } }) as unknown as typeof order
    expect(checkFormula('median(rating)', may('show')).errors).toEqual([])
    expect(checkFormula('median(rating)', may('group')).errors).toMatchObject([{ message: 'There is no median of "rating": its table says neither "show" nor "add_up" for it. Take another column, or add one of them.' }])
  })
})

describe('a number of the company that is one', () => {
  const head = { state: 'approved', owner: 'role:sales', valid: { from: '2026-01-01', until: null }, source: { kind: 'person', ref: 'ops' } } as const
  const made = (id: string, formula: string, more: Partial<PackageNumber> = {}): PackageNumber => NumberSchema.parse({ ...head, id, title: id.replaceAll('-', ' '), object: 'order', formula, ...more })
  const numbers = { ...FIGURES.numbers, 'typical-wait': made('typical-wait', `median(${WAIT})`, { where: 'state != "cancelled"', day: 'order_day', unit: 'days' }), 'nine-of-ten': made('nine-of-ten', `percentile(${WAIT}, 0.9)`, { where: 'state != "cancelled"', day: 'order_day', unit: 'days' }) }
  const askable = askableOf({ ...FIGURES, numbers }, TABLES, TODAY)
  const asked = (query: string) => { const found = checkQuestion(query, askable, { today: TODAY, limit: 1000, overLines: 50_000 }); if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' ')); return found }

  test('is asked for like the question for it, with the rows that it counts', () => {
    const { question, toAsk } = asked("SELECT region, typical_wait, nine_of_ten FROM order WHERE during(order_day, 'last month') GROUP BY region")
    expect(question.columns.map(({ title, unit, kind, number: id }) => [title, unit, kind, id])).toEqual([['Region', null, 'text', null], ['typical wait', 'days', 'number', 'typical-wait'], ['nine of ten', 'days', 'number', 'nine-of-ten']])
    expect(question.used.numbers).toEqual(['typical-wait', 'nine-of-ten'])
    expect(read(question.where)).toContain('t0.state != "cancelled"')
    expect(toAsk.near?.places.map(({ share }) => share.at)).toEqual(['0.5', '0.9'])
    // region, days, how often, and the last one of a line that stands for several
    const lines = [['AT', '2', '9', '2'], ['AT', '40', '1', '40'], ['DE', '3', '1', '3'], ['DE', '4', '1', '4']]
    expect(workOnLines(toAsk, lines, false).rows).toEqual([['AT', '2', '5.8'], ['DE', '3.5', '3.9']])
  })
  test('can be taken for some of its rows, in a comparison and in an order', () => {
    const { toAsk } = asked('SELECT region, typical_wait FILTER (WHERE net_amount > 100) AS large, typical_wait FROM order GROUP BY region HAVING typical_wait > 3 ORDER BY typical_wait DESC')
    // region, days, how many large orders, how many of all, and the last one of a line that stands for several
    const lines = [['AT', '2', '0', '1', '2'], ['CH', '5', '1', '3', '5'], ['CH', '9', '1', '0', '9'], ['DE', '4', '0', '2', '4'], ['DE', '8', '2', '2', '8']]
    expect(workOnLines(toAsk, lines, false).rows).toEqual([['DE', '8', '6'], ['CH', '7', '5']])
  })
  test('stands in a number over several sources, and in the formula of another number', () => {
    const at = (...all: Parameters<typeof number>[]) => { const map = company(); for (const one of all) map.numbers[one[0]] = number(...one); return checkAcross(all[0]![0], map) }
    const wait = ['typical', { object: 'order', formula: 'median(shipping)', day: 'ordered_on' }] as [string, Partial<PackageNumber>]
    const inTheMiddle = { name: 'percentile', share: { at: '0.5' } }
    expect(at(wait)).toMatchObject({ problems: [], number: { currency: 'EUR', parts: [{ object: 'order', calls: [inTheMiddle] }] } })
    expect(at(['mine', { thing: 'order', formula: 'median(shipping)' }])).toMatchObject({ problems: [], number: { currency: 'EUR', parts: [{ object: 'order', calls: [inTheMiddle] }] } })
    expect(at(['mine', { thing: 'order', formula: '100 * typical / average(shipping)' }], wait)).toMatchObject({ problems: [], number: { parts: [{ number: 'typical', calls: [inTheMiddle] }, { number: 'mine', calls: [{ name: 'average' }] }] } })
    // the share is no value of a row, and a condition stands behind it
    expect(at(['mine', { thing: 'order', formula: 'percentile(shipping, 0.9, shipping > 5)' }])).toMatchObject({ problems: [], number: { parts: [{ calls: [{ name: 'percentile', args: [{ kind: 'reference' }, { kind: 'compare' }], share: { at: '0.9' } }] }] } })
    expect(at(['mine', { thing: 'order', formula: 'percentile(shipping, 9)' }])).toMatchObject({ number: null, problems: [{ path: ['formula'], code: 'wrong_arguments' }] })
  })
  test('has the currency, the tax and the unit of its values, and says what is wrong with them as an average does', () => {
    const map = company()
    Object.assign(map.objects.order!.fields, { shipping: { ...map.objects.order!.fields.shipping!, tax: 'included' }, weight: { ...map.objects.order!.fields.weight!, unit: 'kg' } })
    const at = (formula: string, more: Partial<PackageNumber>) => { map.numbers.mine = number('mine', { thing: 'order', formula, unit: undefined, ...more }); const { problems, number: made } = checkAcross('mine', map); return [made === null, ...problems.map(({ code, severity }) => `${code} ${severity}`)] }
    const all: Array<[string, Partial<PackageNumber>, Array<string | boolean>]> = [
      ['shipping', { unit: 'EUR' }, [false]], ['shipping', { unit: 'USD' }, [true, 'wrong_currency error']], ['net_amount', {}, [true, 'wrong_currency error']],
      ['shipping', { unit: 'EUR', tax: 'excluded' }, [true, 'wrong_tax error']], ['weight', { unit: 'kg' }, [false]], ['weight', { unit: 't' }, [true, 'wrong_unit error']],
    ]
    for (const [value, more, right] of all) for (const formula of [`average(${value})`, `median(${value})`, `percentile(${value}, 0.9)`]) expect([formula, more, at(formula, more)]).toEqual([formula, more, right])
  })
  test('beside numbers of other tables', () => {
    const map = company()
    map.numbers.typical = number('typical', { object: 'order', formula: 'median(shipping)', day: 'ordered_on' })
    const all = askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
    const check = (query: string) => checkQuestion(query, all, { today: '2026-12-31', limit: 500, overLines: 50_000 })
    expect(check('SELECT typical, claims_per_thousand')).toMatchObject({ ok: true, question: { across: { asked: [{ number: { id: 'typical' } }, { number: { id: 'claims-per-thousand' } }] } } })
    const alone = check("SELECT date_trunc('month', ordered_on) AS month, typical FROM order GROUP BY 1")
    expect(alone).toMatchObject({ ok: true, toAsk: { near: { places: [{ share: { at: '0.5' } }] } } })
  })
})
