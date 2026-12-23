/** RPL-1.2: which new features the agent reads first, and the folders of the old side it goes through. */
import { describe, expect, test } from 'bun:test'
import { parityShop } from '../../../../test/skill-harness/parity-shop.ts'
import { mostAlike, nameWordsOf, wordsOf, type AlikeFeature } from '../alike.ts'
import { foldersOf, nextFolder } from '../folders.ts'

const f = (id: string, title: string, rules: string[] = [], code: string[] = []): AlikeFeature => ({ id, title, rules, code })
const first = (old: AlikeFeature, now: AlikeFeature[], max = 5) => mostAlike([old], now, max).get(old.id)

describe('the words of a feature', () => {
  test('lower case, without accents and plural ends, code names taken apart, no numbers and no small words', () => {
    expect(wordsOf('The Zahlungsmethoden of orderExports, Café_bills at 30')).toEqual(['zahlungsmethod', 'order', 'export', 'cafe', 'bill'])
    expect(wordsOf('')).toEqual([])
  })
  test('a name keeps its numbers and short words, and what else would leave nothing', () => {
    expect([nameWordsOf('Form 7'), nameWordsOf('QR code'), nameWordsOf('Users'), nameWordsOf('注文 一覧'), nameWordsOf('🎁')]).toEqual([['form', '7'], ['qr', 'code'], ['user'], ['注文', '一覧'], []])
  })
})

describe('mostAlike', () => {
  test('one of the same name comes first, whatever the rules say', () => {
    const rules = ['The system shall send the receipt of a payment by email.']
    expect(first(f('o', 'Users', rules), [f('a', 'Receipts', rules), f('b', 'users')])).toEqual(['b', 'a'])
    expect(first(f('o', 'Form 7'), [f('a', 'Form 1'), f('b', 'Form 7'), f('c', 'Form 77')], 1)).toEqual(['b'])
  })
  test('by the words of the rules, their numbers with units, and the names of the files', () => {
    const now = [f('a', 'Alpha', ['A session ends after 30 minutes.']), f('b', 'Beta', ['Keeps ten rows.']), f('c', 'Gamma', [], ['web//src/billing/InvoiceMailer.ts'])]
    expect(first(f('o', 'Omega', ['Logged out after 1800 seconds.']), now)).toEqual(['a'])
    expect(first(f('o', 'Omega', [], ['shop.php//lib/invoice_mailer.php']), now)).toEqual(['c'])
  })
  test('nothing in common: none; at most as many as asked for; the same order each time', () => {
    expect(first(f('o', 'Omega'), [f('a', 'Alpha')])).toEqual([])
    expect(first(f('o', 'Omega'), [])).toEqual([])
    const many = Array.from({ length: 9 }, (_, n) => f(`n${n}`, `Order ${n}`))
    expect(first(f('o', 'Order'), many, 3)).toEqual(['n0', 'n1', 'n2'])
  })
  test('the made-up shop: 45 of 50 partners are among the five', () => {
    const { old, new: now, answers } = parityShop()
    const as = (x: (typeof old)[number]) => f(x.id, x.name, x.rules.map((r) => r.text))
    const found = mostAlike(old.map(as), now.map(as), 5)
    const paired = [...answers].filter(([, a]) => a.with.length > 0)
    expect(paired.length).toBe(50)
    expect(paired.filter(([id, a]) => a.with.every((x) => found.get(id)!.includes(x))).length).toBeGreaterThanOrEqual(45)
  })
})

describe('folders', () => {
  const tree = (...places: Array<[string, number, boolean?]>) => places.map(([id, depth, left = true]) => ({ id, depth, left }))
  test('a feature with others below it leads its folder; those alone at the top are the last one', () => {
    const t = tree(['a', 1], ['a1', 2], ['a2', 2], ['a2x', 3], ['b', 1], ['c', 1], ['c1', 2])
    expect(Object.fromEntries(foldersOf(t))).toEqual({ a: 'a', a1: 'a', a2: 'a2', a2x: 'a2', b: null, c: 'c', c1: 'c' })
    expect(foldersOf([])).toEqual(new Map())
  })
  test('a run goes on with the folder of the first feature that is left', () => {
    expect(nextFolder(tree(['b', 1], ['c', 1], ['c1', 2]))).toBe('c')
    expect(nextFolder(tree(['b', 1], ['c', 1, false], ['c1', 2]))).toBe('c')
    expect(nextFolder(tree(['b', 1], ['c', 1, false], ['c1', 2, false]))).toBeNull()
    expect(nextFolder(tree(['b', 1, false]))).toBeUndefined()
    expect(nextFolder([])).toBeUndefined()
  })
})
