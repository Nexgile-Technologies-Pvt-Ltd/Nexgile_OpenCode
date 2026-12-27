/** The meters (PLT-11 step 1): units, kinds and caps, the rollup keys of an event, dimension values as stored. */
import { describe, expect, test } from 'bun:test'
import { dimensionValue, METER_NAMES, METERS, quantityProblem, rollupKeys } from '../meters.ts'

describe('meters', () => {
  test('every meter has a unit, a kind, a cap and a source; whole numbers only, within the cap', () => {
    expect(METER_NAMES.length).toBeGreaterThanOrEqual(10)
    for (const m of METER_NAMES) {
      const s = METERS[m]
      expect([m, typeof s.unit, ['counter', 'gauge'].includes(s.kind), Number.isSafeInteger(s.cap) && s.cap > 0, s.source.length > 0]).toEqual([m, 'string', true, true, true])
    }
    expect(quantityProblem('ai.tokens.input', 1.5)).toBe('not_an_integer')
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, '5', null]) expect(quantityProblem('ai.tokens.input', bad)).toBe('not_an_integer')
    expect(quantityProblem('ai.tokens.input', -1)).toBe('negative')
    expect([quantityProblem('ai.tokens.input', 1_000_000_000), quantityProblem('ai.tokens.input', 1_000_000_001)]).toEqual([null, 'over_cap'])
    // one event is a whole turn: a long one sends a hundred requests, and each reads the conversation again
    for (const meter of ['ai.tokens.input', 'ai.tokens.cache_read', 'ai.tokens.cache_creation'] as const) expect([meter, quantityProblem(meter, 100 * 180_000)]).toEqual([meter, null])
    expect([quantityProblem('runner.seconds', 3600), quantityProblem('runner.seconds', 3601)]).toEqual([null, 'over_cap'])
    expect(quantityProblem('members', 0)).toBeNull()
  })

  test('rollup keys: the total, then each rollup dimension present, in order; other dimensions are not rolled up', () => {
    expect(rollupKeys('runner.seconds', { resourceClass: 'small', workspaceId: 'w-1' })).toEqual(['', 'resourceClass=small', 'workspaceId=w-1'])
    expect(rollupKeys('ai.tokens.input', { model: 'deepseek-chat', connectionKind: 'platform', userId: 'u-1' })).toEqual(['', 'model=deepseek-chat', 'connectionKind=platform', 'userId=u-1'])
    expect(rollupKeys('ai.tokens.input', { model: 'has space', other: 'x' })).toEqual(['', 'model=has space'])
    expect(rollupKeys('members', { anything: 'x' })).toEqual([''])
  })

  test('dimension values: control characters become one space, lone surrogates are mended, 200 code points at most, empty left out', () => {
    expect(dimensionValue('line\nbreak\r\n\tend')).toBe('line break end')
    expect(dimensionValue('a\u2028b')).toBe('a b')
    expect(dimensionValue('  =HYPERLINK("x"), "q"  ')).toBe('=HYPERLINK("x"), "q"')
    expect(dimensionValue('\ud800x')).toBe('\ufffdx')
    expect(dimensionValue('עברית \u200f🚀')).toBe('עברית \u200f🚀')
    expect(dimensionValue('🚀'.repeat(201))).toBe('🚀'.repeat(200))
    expect(Array.from(dimensionValue('m'.repeat(500))!)).toHaveLength(200)
    for (const empty of ['', '   ', '\n\t', 5, null, undefined]) expect(dimensionValue(empty)).toBeNull()
    expect(rollupKeys('ai.tokens.input', { model: '\n', connectionKind: 'byok' })).toEqual(['', 'connectionKind=byok'])
  })
})
