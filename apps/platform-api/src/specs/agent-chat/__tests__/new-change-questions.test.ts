/** EAS-2: with Specs in full depth the questions of a new change come one after the other; before, on one card. */
import { expect, test } from 'bun:test'
import { changeLines } from '../new-change.ts'

test('how the questions of a new change are asked', () => {
  const said = (over: Partial<Parameters<typeof changeLines>[1]>) => changeLines(null, { agreed: true, canAsk: true, onePage: false, ...over })[2]!
  expect(said({})).toContain('one card of at most three questions')
  expect(said({ oneByOne: true })).toContain('each on a card of its own once the one before is answered')
  expect(said({ oneByOne: true, canAsk: false })).toContain('you cannot ask with a card in this chat')
  // before the person agreed nothing is asked at all
  expect(said({ oneByOne: true, agreed: false })).toBe(said({ agreed: false }))
})
