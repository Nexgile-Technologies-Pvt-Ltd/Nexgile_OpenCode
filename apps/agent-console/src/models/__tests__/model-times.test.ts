/** The models with their days, as the page shows how long they take (SEE-1). */
import { expect, test } from 'bun:test'
import { keyOfModel, type TimesOfModel, withDays } from '../model-times.ts'

const one = (model: string, day: string | null, calls = 1, connection = 'own'): TimesOfModel => ({ connection, model, day, calls, failed: 0, firstWord: null, whole: { of: 1, half: 1, p95: 1, p99: 1 }, thinking: null, wordsInSecond: null }) as TimesOfModel

test('each model has its own days, the newest first, in the order of the answer', () => {
  const found = withDays({ models: [one('large', null, 3), one('large', '2026-12-28'), one('large', '2026-12-30', 2), one('small', null), one('small', '2026-12-29'), one('large', null, 1, 'other'), one('large', '2026-12-29', 1, 'other')] })
  expect(found.map(({ all, days }) => [all.connection, all.model, all.calls, days.map(({ day }) => day)])).toEqual([['own', 'large', 3, ['2026-12-30', '2026-12-28']], ['own', 'small', 1, ['2026-12-29']], ['other', 'large', 1, ['2026-12-29']]])
  expect(new Set(found.map(({ key }) => key)).size).toBe(3)
  expect(withDays({ models: [] })).toEqual([])
})

test('two names that look the same when they are put together are two models', () => {
  expect(keyOfModel({ connection: 'a', model: 'b/c' })).not.toBe(keyOfModel({ connection: 'a/b', model: 'c' }))
})
