import { describe, expect, test } from 'bun:test'
import { compareConditions } from '../index.ts'
import { sameExpression } from '../conditions.ts'

const amount = 'decimal(${input.amount})'
const opposite = { wider: 'narrower', narrower: 'wider', same: 'same', unknown: 'unknown' } as const
function check(before: string | undefined, after: string | undefined, says: keyof typeof opposite) {
  expect([before, after, compareConditions(before, after)]).toEqual([before, after, says])
  expect([after, before, compareConditions(after, before)]).toEqual([after, before, opposite[says]])
}

describe('a condition that holds more often or less often', () => {
  test('one other number', () => {
    check(`${amount} > 500`, `${amount} > 800`, 'narrower')
    check(`${amount} < 500`, `${amount} < 800`, 'wider')
    check(`${amount} >= 500`, `${amount} > 500`, 'narrower')
    check(`${amount} <= 500`, `${amount} < 500`, 'narrower')
    check(`${amount} == 500`, `${amount} >= 500`, 'wider')
    check(`${amount} == 500`, `${amount} > 500`, 'unknown')
    check(`${amount} == 500`, `${amount} != 800`, 'wider')
    check(`${amount} > 500`, `${amount} != 500`, 'wider')
    check(`${amount} < 500`, `${amount} > 500`, 'unknown')
    check(`${amount} > -5`, `${amount} > -6`, 'wider')
    check('${input.count} > 5', '${input.count} > 12', 'narrower')
    check(`500 < ${amount}`, `${amount} > 800`, 'narrower')
    check(`${amount} > decimal('500')`, `${amount} > decimal('500.01')`, 'narrower')
    check(`${amount} > 0.30`, `${amount} > 0.3`, 'same')
    check(`${amount} > 999999999999999999.999998`, `${amount} > 999999999999999999.999999`, 'narrower')
  })

  test('one more condition, or one less', () => {
    check(`${amount} > 500`, `${amount} > 500 and \${input.urgent}`, 'narrower')
    check(`${amount} > 500`, `${amount} > 500 or \${input.urgent}`, 'wider')
    check(`${amount} > 500 and \${input.urgent}`, `\${input.urgent} and ${amount} > 500`, 'same')
    check(`${amount} > 500 and \${input.urgent}`, `${amount} > 800 and \${input.urgent}`, 'narrower')
    check(`${amount} > 500 or \${input.urgent}`, `${amount} > 800 or \${input.urgent}`, 'narrower')
    check(`${amount} > 500 and \${input.urgent}`, `${amount} > 800`, 'unknown')
    check(`not (${amount} > 500)`, `not (${amount} > 800)`, 'wider')
    check("${input.country} == 'DE'", "${input.country} == 'DE' or ${input.country} == 'FR'", 'wider')
  })

  test('no condition holds always', () => {
    check(undefined, `${amount} > 500`, 'narrower')
    check('true', undefined, 'same')
    check('false', `${amount} > 500`, 'wider')
    check(undefined, undefined, 'same')
  })

  test('another value, another field or a text that is no expression: nobody knows', () => {
    check(`${amount} > 500`, 'decimal(${input.total}) > 500', 'unknown')
    check("${input.country} == 'DE'", "${input.country} == 'FR'", 'unknown')
    check(`${amount} > 500`, 'amount above 500', 'unknown')
    check('(((', ')))', 'unknown')
  })

  test('a long one is given up in time, and says so on both ways', () => {
    const many = (count: number, word: string, from = 0) => Array.from({ length: count }, (_, index) => `\${input.a${index + from}}`).join(` ${word} `)
    const [a, b] = [many(100, 'and'), many(100, 'or', 50)]
    const start = performance.now()
    check(a, b, 'wider')
    const deep = (seed: number) => Array.from({ length: 24 }, (_, index) => `(\${input.x${index * seed}} or \${input.y${index}} and \${input.z${index * seed}})`).join(' and ')
    expect(['unknown', 'wider', 'narrower']).toContain(compareConditions(deep(1), deep(7)))
    expect(performance.now() - start).toBeLessThan(500)
  })
})

test('the same expression in another way', () => {
  expect(sameExpression('${input.a}  >  5', '${input.a} > 5.00')).toBe(true)
  expect(sameExpression('${input.a} > 5', '${input.a} >= 5')).toBe(false)
  expect(sameExpression("${input.a} == '5'", '${input.a} == 5')).toBe(false)
  expect(sameExpression('days(2)', 'days(2, 3)')).toBe(false)
})
