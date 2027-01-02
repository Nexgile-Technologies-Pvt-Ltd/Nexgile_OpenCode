/** A condition over the rows of a table as lines that a person chooses (DAT-4), and back to the text of the package. */
import { describe, expect, test } from 'bun:test'
import { amountOf, fitsFormula, formulaText, partsOf, simpleFormula, SIMPLE_FORMULAS, textOfParts } from '../conditions'

describe('a condition', () => {
  test('that lines can say comes back as it was written', () => {
    for (const where of [
      '', 'region == "DE"', 'region == "DE" and state != "cancelled"', 'items >= 3 and items < 10', 'is_paid == true', 'sales_person == ${person.email}', 'sales_person == ${person.id} and region != "AT"',
      'note == "a \\"b\\" \\\\ c"', 'note == "größe 退款 🙂 المبلغ"', '${row.not} == "x"', 'delay == -4', 'note == ""',
    ]) expect(textOfParts(partsOf(where)!), where).toBe(where)
  })
  test('that says more stays a text', () => {
    for (const where of ['region == "DE" or region == "AT"', 'not region == "DE"', 'one_of(region, "DE", "AT")', '"DE" == region', 'net > 3.5', 'day == 2025-01-01', 'a == b', 'region ==', 'a + 1 == 2', '${input.a} == 1', 'region == "DE" and (state == "a" or state == "b")']) {
      expect(partsOf(where), where).toBeNull()
    }
  })
  test('in brackets is the same without them', () => {
    expect(textOfParts(partsOf('region == "DE" and (state != "a" and state != "b")')!)).toBe('region == "DE" and state != "a" and state != "b"')
  })
})

describe('a formula', () => {
  test('over one column can be chosen from lists', () => {
    for (const how of SIMPLE_FORMULAS) {
      const text = formulaText(how, how === 'count' ? null : 'net_amount')
      expect(simpleFormula(text), text).toEqual({ how, column: how === 'count' ? null : 'net_amount' })
    }
    expect(simpleFormula(' sum( net_amount ) ')).toEqual({ how: 'sum', column: 'net_amount' })
    expect(simpleFormula('sum()')).toEqual({ how: 'sum', column: '' })
    expect(formulaText('percentile', 'hours')).toBe('percentile(hours, 0.9)')
    expect(['percentile(hours,.90)', 'percentile(, 0.9)'].map(simpleFormula)).toEqual([{ how: 'percentile', column: 'hours' }, { how: 'percentile', column: '' }])
  })
  test('that says more stays a text', () => {
    for (const formula of ['', 'sum(a) / count()', 'sum(a, b == "c")', 'count(a)', 'median(a, b == "c")', 'sum(a, 0.9)', 'percentile(a)', 'percentile(a, 0.95)', 'a', 'sum(a) + sum(b)']) expect(simpleFormula(formula), formula).toBeNull()
  })
  test('without a column yet is one that waits for it', () => {
    expect(formulaText('sum', null)).toBe('sum()')
  })
})

test('an amount is read as people write it, and what is no number is none', () => {
  const READ: [typed: string, amount: string | null][] = [
    ['4812330.10', '4812330.10'], ['4,812,330.10', '4812330.10'], ['4.812.330,10', '4812330.10'], ['4 812 330,10', '4812330.10'], ['4\u202F812\u00A0330.10', '4812330.10'], ["4'812'330", '4812330'], ['4.812.330', '4812330'],
    ['4,812', '4812'], ['4.812', '4.812'], ['12,5', '12.5'], ['4812330,10', '4812330.10'], [' 94.2 ', '94.2'], ['-1,000.5', '-1000.5'], ['−3', '-3'], ['+7', '7'], ['0', '0'],
    ['', null], ['EUR 5', null], ['5 %', null], ['1,23,456', null], ['4,812.330,10', null], ['1.2.3', null], ['4,812 330', null], ['1e5', null], ['.5', null], ['-', null], ['٤', null],
  ]
  expect(READ.map(([typed]) => [typed, amountOf(typed)])).toEqual(READ)
})

test('a price has an average and no sum, and a text has neither', () => {
  const fits = (isAmount: boolean, ...may: string[]) => SIMPLE_FORMULAS.filter((how) => fitsFormula(how, { isAmount, may }))
  const some = SIMPLE_FORMULAS.filter((how) => !['sum', 'average', 'median', 'percentile'].includes(how))
  expect(fits(true, 'show', 'add_up')).toEqual([...SIMPLE_FORMULAS])
  expect(fits(true, 'add_up')).toEqual([...SIMPLE_FORMULAS])
  expect(fits(true, 'show')).toEqual(SIMPLE_FORMULAS.filter((how) => how !== 'sum'))
  expect(fits(true, 'group')).toEqual(some)
  expect(fits(false, 'show', 'group')).toEqual(some)
  expect(fits(true)).toEqual([])
})
