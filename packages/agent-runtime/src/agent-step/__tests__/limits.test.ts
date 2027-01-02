import { describe, expect, test } from 'bun:test'
import { asMoney, emptyUse, limitForModelCall, limitForToolCalls, moneyToBillionths, type StepLimits } from '../limits.ts'

const limits: StepLimits = {
  costUsd: '0.10',
  tokens: 10_000,
  modelCalls: 5,
  toolCalls: 4,
  activeMs: 60_000,
}
const small = { cost: moneyToBillionths('0.01'), tokens: 1000 }

describe('the next model call', () => {
  test('may start when its highest use fits exactly, and not when it is one unit too much', () => {
    const use = { ...emptyUse(), cost: moneyToBillionths('0.09') }
    expect(limitForModelCall(use, limits, small)).toBeNull()
    expect(limitForModelCall({ ...use, cost: use.cost + 1 }, limits, small)?.code).toBe('budget_reached')
  })

  test('is refused before the first one when it could cost more than the whole budget', () => {
    const hit = limitForModelCall(emptyUse(), limits, { ...small, cost: moneyToBillionths('0.11') })
    expect(hit?.code).toBe('budget_reached')
    expect(hit?.message).toContain('0.10 US dollars')
    expect(hit?.message).toContain('0.11')
  })

  test('is refused when nobody knows the price, but only if there is a money limit', () => {
    const unknown = { ...small, cost: null }
    expect(limitForModelCall(emptyUse(), limits, unknown)?.code).toBe('price_unknown')
    expect(limitForModelCall(emptyUse(), { ...limits, costUsd: null }, unknown)).toBeNull()
  })

  test('counts tokens with the most that the call can use', () => {
    expect(limitForModelCall({ ...emptyUse(), tokens: 9000 }, limits, small)).toBeNull()
    expect(limitForModelCall({ ...emptyUse(), tokens: 9001 }, limits, small)?.code).toBe('too_many_tokens')
    expect(limitForModelCall({ ...emptyUse(), tokens: 9001 }, { ...limits, tokens: null }, small)).toBeNull()
  })

  test('says how many calls count with the most because nobody knows what they used, since the record shows less', () => {
    const [money, tokens] = [{ cost: moneyToBillionths('0.095') }, { tokens: 9500 }]
    expect(limitForModelCall({ ...emptyUse(), ...money }, limits, small)?.message).toEndWith('can cost up to 0.01.')
    expect(limitForModelCall({ ...emptyUse(), ...money, unsaid: 1 }, limits, small)?.message).toEndWith('can cost up to 0.01. One call was cut off, so nobody knows what it used: it counts with the most.')
    expect(limitForModelCall({ ...emptyUse(), ...tokens, unsaid: 2 }, limits, small)?.message).toEndWith('can use up to 1000. 2 calls were cut off, so nobody knows what they used: they count with the most.')
  })

  test('leaves out what the words of the Runtime itself cost, in this call and in those before it', () => {
    const highest = { cost: moneyToBillionths('0.03'), tokens: 3000, ofRuntime: { cost: moneyToBillionths('0.01'), tokens: 1000 } }
    const use = { ...emptyUse(), modelCalls: 2, cost: moneyToBillionths('0.10') }
    expect(limitForModelCall(use, limits, highest)).toBeNull()
    expect(limitForModelCall({ ...use, cost: use.cost + 1 }, limits, highest)?.code).toBe('budget_reached')
    expect(limitForModelCall({ ...emptyUse(), modelCalls: 2, tokens: 10_000 }, limits, highest)).toBeNull()
    expect(limitForModelCall({ ...emptyUse(), modelCalls: 2, tokens: 10_001 }, limits, highest)?.code).toBe('too_many_tokens')
  })

  test('stops at the number of calls and at the time', () => {
    expect(limitForModelCall({ ...emptyUse(), modelCalls: 4 }, limits, small)).toBeNull()
    expect(limitForModelCall({ ...emptyUse(), modelCalls: 5 }, limits, small)?.code).toBe('too_many_calls')
    expect(limitForModelCall({ ...emptyUse(), activeMs: 60_000 }, limits, small)?.code).toBe('too_slow')
  })
})

describe('the tool calls of one answer', () => {
  test('start all together or not at all', () => {
    expect(limitForToolCalls({ ...emptyUse(), toolCalls: 1 }, limits, 3)).toBeNull()
    expect(limitForToolCalls({ ...emptyUse(), toolCalls: 2 }, limits, 3)?.code).toBe('too_many_calls')
  })

  test('an answer without a tool call never meets this limit', () => {
    expect(limitForToolCalls({ ...emptyUse(), toolCalls: 4, activeMs: 99_999 }, limits, 0)).toBeNull()
  })

  test('do not start when the time is over', () => {
    expect(limitForToolCalls({ ...emptyUse(), activeMs: 60_000 }, limits, 1)?.code).toBe('too_slow')
  })
})

describe('money', () => {
  test('is exact where floating point numbers are not', () => {
    expect(moneyToBillionths('0.10') + moneyToBillionths('0.20')).toBe(moneyToBillionths('0.30'))
    expect(moneyToBillionths('999999.999999999')).toBe(999_999_999_999_999)
  })

  test('behind the ninth digit a limit is rounded down and a cost is rounded up', () => {
    expect(moneyToBillionths('0.0000000019')).toBe(1)
    expect(moneyToBillionths('0.0000000011', 'up')).toBe(2)
    expect(moneyToBillionths('0.0000000010', 'up')).toBe(1)
  })

  test('is written with two digits, or with as many as it needs', () => {
    expect(['0', '0.1', '12', '0.000000001', '3.145'].map((text) => asMoney(moneyToBillionths(text)))).toEqual([
      '0.00',
      '0.10',
      '12.00',
      '0.000000001',
      '3.145',
    ])
  })

  test.each(['', '-1', '1,5', '1e3', ' 1', '.5', '1.', 'NaN', '1000000'])('refuses %p', (text) => {
    expect(() => moneyToBillionths(text)).toThrow()
  })
})
