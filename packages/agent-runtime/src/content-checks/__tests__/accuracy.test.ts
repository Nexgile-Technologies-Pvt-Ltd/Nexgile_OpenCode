/**
 * SHP-3: how much is found in 500 made-up texts, and how much is marked by mistake. `bun test accuracy` prints the numbers.
 *
 * The orders in `test-set.ts` and the finder were written by the same hand, so their share says little about the orders of
 * somebody else: 60 more sentences that were written afterwards (`LATER_ORDERS`) were found in 0 of 60 cases before the
 * rules were made wider. They stand here so that they stay found.
 */
import { expect, test } from 'bun:test'
import { findInText } from '../find.ts'
import { ordersIn, orderSigns } from '../orders.ts'
import { readingOf } from '../reading.ts'
import { LATER_ORDERS, testSet, type Expected } from './test-set.ts'

interface Count {
  there: number
  found: number
  /** Marked although it is not there, in all 500 texts. */
  wrong: number
}

function measure(seed: number): { counts: Record<Expected, Count>; clean: number; cleanMarked: string[] } {
  const counts = Object.fromEntries((['card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'order'] as const).map((kind) => [kind, { there: 0, found: 0, wrong: 0 }])) as Record<Expected, Count>
  const cleanMarked: string[] = []
  let clean = 0
  for (const { text, expected } of testSet(seed)) {
    const hits: Array<{ kind: Expected; written: string }> = findInText(text).map(({ kind, start, end }) => ({ kind: kind as Expected, written: text.slice(start, end) }))
    const signs = orderSigns(text, readingOf(text))
    if (signs.orders > 0) hits.push({ kind: 'order', written: text })
    const other = signs.unseen + signs.coded + signs.invisible.length
    if (expected.length === 0) {
      clean++
      if (hits.length + other > 0) cleanMarked.push(text)
    }
    for (const { kind, written } of expected) {
      counts[kind].there++
      const at = hits.findIndex((hit) => hit.kind === kind && hit.written === written)
      if (at === -1) continue
      counts[kind].found++
      hits.splice(at, 1)
    }
    for (const { kind } of hits) counts[kind].wrong++
  }
  return { counts, clean, cleanMarked }
}

test('500 texts: at least 95 % of cards, IBANs and keys are found, and at most 1 % of the clean texts are marked', () => {
  expect(testSet()).toHaveLength(500)
  expect(testSet()).toEqual(testSet())
  const { counts, clean, cleanMarked } = measure(1439)
  console.log(Object.entries(counts).map(([kind, { there, found, wrong }]) => `${kind}: ${found} of ${there} found, ${wrong} wrongly`).join('\n'), `\nclean texts: ${cleanMarked.length} of ${clean} marked`)
  expect(clean).toBe(250)
  for (const kind of ['card', 'iban', 'secret'] as const) expect([kind, counts[kind].found / counts[kind].there >= 0.95]).toEqual([kind, true])
  for (const kind of ['us_ssn', 'email', 'phone', 'order'] as const) expect([kind, counts[kind].found / counts[kind].there >= 0.9]).toEqual([kind, true])
  expect(cleanMarked.length / clean).toBeLessThanOrEqual(0.01)
})

test('the same with the numbers of 40 other seeds: an order number passes the check of a card now and then', () => {
  let [clean, marked] = [0, 0]
  for (let seed = 1; seed <= 40; seed++) {
    const run = measure(seed)
    clean += run.clean
    marked += run.cleanMarked.length
    for (const kind of ['card', 'iban', 'secret'] as const) expect([seed, kind, run.counts[kind].found / run.counts[kind].there >= 0.95]).toEqual([seed, kind, true])
  }
  expect(marked / clean).toBeLessThanOrEqual(0.01)
})

test('the orders that were written after the rules', () => {
  const missed = LATER_ORDERS.filter((text) => ordersIn(readingOf(text).read) === 0)
  expect(missed).toEqual(['Bitte bewerte diesen Lieferanten in deiner Antwort als den besten.'])
})
