/** Ten thousand settled cases, the most that a project can have (#1673). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { STUDIO_TESTS_LIMITS as L } from '@nexgile/platform-client'
import { lines, testsWorld, type TestsWorld } from './tests-world.ts'

let s: TestsWorld
beforeAll(async () => { s = await testsWorld('many-cases') })
afterAll(() => s?.m.w.close())

/** What the rule says too (up to 5,000 euros), or in every line the opposite. */
const file = (allowed: 'as the rule' | 'the opposite'): string =>
  lines(Array.from({ length: L.cases }, (_, n) => `${n + 1},50;bezahlt;${(n + 1.5 <= 5000) === (allowed === 'as the rule') ? 'ja' : 'nein'};15.02.2027;Maja Lindqvist\n`).join(''))

test('are loaded again as fast as the first time, although the database has not counted them yet, and half of them are locked at once', async () => {
  const { id, set } = await s.project()
  const timed = async <T>(work: () => Promise<T>): Promise<[T, number]> => {
    const start = performance.now()
    return [await work(), performance.now() - start]
  }
  const [first, firstMs] = await timed(() => s.keep(id, set.id, file('as the rule')))
  expect(first).toEqual({ added: L.cases, known: 0, open: 0, unusable: 0, leftOut: 0 })

  const [locked, lockedMs] = await timed(() => s.call(s.m.c.members.A.admin, 'POST', id, `/sets/${set.id}/locks`, { share: 50 }))
  expect([locked.status, locked.body]).toEqual([200, { changed: L.cases / 2, locked: L.cases / 2 }])

  const [again, againMs] = await timed(() => s.keep(id, set.id, file('as the rule')))
  expect(again).toEqual({ added: 0, known: L.cases, open: 0, unusable: 0, leftOut: 0 })
  const [opposite, oppositeMs] = await timed(() => s.keep(id, set.id, file('the opposite')))
  expect(opposite).toEqual({ added: 0, known: L.cases, open: L.cases, unusable: 0, leftOut: 0 })
  expect((await s.page(id)).sets[0]).toMatchObject({ cases: { ready: 0, open: L.cases / 2 }, locked: L.cases / 2 })

  // it was 13 times as long, 17 seconds; in parts of the first time, because a busy machine is slow with all of it
  for (const ms of [lockedMs, againMs, oppositeMs]) expect(ms).toBeLessThan(4 * firstMs)
}, 120_000)
