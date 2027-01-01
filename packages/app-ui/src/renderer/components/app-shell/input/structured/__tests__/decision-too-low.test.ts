import { expect, test } from 'bun:test'
import { isDecisionTooLow } from '../DecisionCard'

// A person saw Yes and No and not what for: on a phone turned to its side, with the keyboard open, with letters at 200 %
test('a card that has no line left for its question scrolls as a whole', () => {
  // On its side: 155 px for the card, 104 for Yes, No and the line under them
  expect(isDecisionTooLow({ card: 155, others: 104, body: 210, rem: 16 })).toBe(true)
  // Upright: the question scrolls above its buttons, as always
  expect(isDecisionTooLow({ card: 270, others: 156, body: 210, rem: 16 })).toBe(false)
  // Six lines' worth of larger letters need more room
  expect(isDecisionTooLow({ card: 270, others: 156, body: 210, rem: 32 })).toBe(true)
  // A short question needs no more than it is high
  expect(isDecisionTooLow({ card: 100, others: 60, body: 40, rem: 16 })).toBe(false)
  // The hidden copy that is measured, and a card on its own: as high as what they hold
  expect(isDecisionTooLow({ card: 314, others: 104, body: 210, rem: 16 })).toBe(false)
})
