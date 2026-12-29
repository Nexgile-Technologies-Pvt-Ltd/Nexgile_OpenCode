/** The check of a package and the program in the box have the same buttons in mind, so nobody reads "it will ask" and it does not, or the other way round. */
import { expect, test } from 'bun:test'
import * as inTheBox from '../agent-runtime/browser/words.ts'
import { ALWAYS_ASKED, alwaysAsked, WORDS_THAT_ASK } from '../../packages/agent-spec/src/computers/index.ts'

test('the check and the box know a button by the same words', () => {
  const told = (all: readonly RegExp[]) => all.map(String)
  expect(told(WORDS_THAT_ASK.buy)).toEqual(told([inTheBox.PAYS, inTheBox.ORDERS]))
  expect(told(WORDS_THAT_ASK.delete)).toEqual(told([inTheBox.DELETES]))
  expect(told(WORDS_THAT_ASK.terms)).toEqual(told([inTheBox.TERMS]))
  expect(Object.keys(WORDS_THAT_ASK)).toEqual([...ALWAYS_ASKED])
})

test('what always asks, and what does not', () => {
  for (const words of ['Buy now', 'Order', 'Order now', 'Jetzt kaufen', 'Zahlungspflichtig bestellen', 'Check out']) expect(alwaysAsked(words), words).toBe('buy')
  for (const words of ['Delete A-7001', 'Remove this entry', 'Cancel my subscription', 'Close account']) expect(alwaysAsked(words), words).toBe('delete')
  for (const words of ['Accept all', 'I agree', 'Akzeptieren', 'I have read the terms']) expect(alwaysAsked(words), words).toBe('terms')
  for (const words of ['Search', 'Next page', 'Orders', 'Order history', 'Payments', 'Repay plan', 'Show prices']) expect(alwaysAsked(words), words).toBeNull()
})
