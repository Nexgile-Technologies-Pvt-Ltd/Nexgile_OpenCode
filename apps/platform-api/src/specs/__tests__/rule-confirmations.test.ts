/** RUL-2: what the seal of a confirmed rule in a repository says, without a database. */
import { describe, expect, test } from 'bun:test'
import { isSealed, sealConfirmation } from '../rule-confirmations.ts'
import { wordingKey } from '../rule-certainty.ts'

const KEY = new Uint8Array(32).fill(7)
const ORG = '01a2273d-97a2-7000-9e62-918f72541c90'
const BY = '01a2273d-97a2-7000-9e62-918f72541c91'
const said = { rule: 'REQ-BIL-001', text: 'At most 5 of an article.', at: '2026-12-23T10:00:00.000Z', by: BY }

describe('wordingKey: which changes of a rule count', () => {
  const same = (a: string, b: string) => wordingKey(a) === wordingKey(b)
  test.each([
    ['A Buyer has at most 5.', 'a buyer has AT MOST 5.', true],
    ['A buyer  has at most 5. ', 'A buyer has at most 5.', true],
    ['A buyer has at most 5.', 'A buyer has at most 7.', false],
    ['A buyer has at most 5.', 'A buyer has at most 5', false],
    ['A buyer may pay.', 'A buyer may not pay.', false],
    ['Grüße an die Käufer', 'grüsse an die käufer', false],
    ['买家最多可买 5 件', '买家最多可买 7 件', false],
  ])('%s | %s: %p', (a, b, expected) => expect(same(a, b)).toBe(expected))
})

describe('the seal of a confirmation', () => {
  const sealed = sealConfirmation(KEY, ORG, 'billing', said)

  test('holds for the same words, whatever their spaces and case, person and moment', () => {
    expect(isSealed([KEY], ORG, 'billing', sealed)).toBe(true)
    expect(isSealed([KEY], ORG.toUpperCase(), 'billing', { ...sealed, by: BY.toUpperCase(), text: 'at most 5  of an Article.' })).toBe(true)
    // the id of a rule is not sealed: a rule may get its id later, and the words are what was confirmed
    expect(isSealed([KEY], ORG, 'billing', { ...sealed, rule: undefined })).toBe(true)
    expect(isSealed([new Uint8Array(32).fill(8), KEY], ORG, 'billing', sealed)).toBe(true)
  })

  test('holds for nothing else', () => {
    const other = '01a2273d-97a2-7000-9e62-918f72541c99'
    expect(isSealed([KEY], other, 'billing', sealed)).toBe(false)
    expect(isSealed([KEY], ORG, 'payments', sealed)).toBe(false)
    expect(isSealed([new Uint8Array(32).fill(8)], ORG, 'billing', sealed)).toBe(false)
    expect(isSealed([], ORG, 'billing', sealed)).toBe(false)
    for (const change of [{ text: 'At most 7 of an article.' }, { by: other }, { by: undefined }, { at: '2026-12-23T10:00:00.001Z' }, { at: 'yesterday' }, { seal: '' }, { seal: `${sealed.seal}AA` }, { seal: 'ä'.repeat(43) }]) {
      expect([change, isSealed([KEY], ORG, 'billing', { ...sealed, ...change })]).toEqual([change, false])
    }
  })
})
