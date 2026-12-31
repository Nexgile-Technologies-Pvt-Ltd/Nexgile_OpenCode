/** What a person sends when they try what an agent gets, and how the page explains the order. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type AgentToTry, bodyOf, NOTHING, scoreText } from '../try.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const agent = (field: string | null): AgentToTry => ({ package: 'refund', agent: 'reader', title: 'Reads', field })

test('only what somebody has typed goes along, and nothing about whom for an agent with one memory for all', () => {
  expect(bodyOf({ ...NOTHING, about: ' C-1 ', words: ' How long? ' }, agent('customer'))).toEqual({ package: 'refund', agent: 'reader', about: 'C-1', words: 'How long?' })
  expect(bodyOf({ ...NOTHING, about: 'C-1', caseKey: ' K-1', words: '  ' }, agent(null))).toEqual({ package: 'refund', agent: 'reader', case: 'K-1' })
})

test('the numbers stand there with two places, in the way of the language', () => {
  const score = { score: 0.8648, fits: 0.94, worth: 0.92, age: 1 }
  expect(scoreText(en, { score, by: 'both' }, false)).toBe('meaning 0.94 · weight 0.92 · age 1.00')
  expect(scoreText(de, { score, by: 'words' }, false)).toBe('Wörter 0,94 · Gewicht 0,92 · Alter 1,00')
  // where no meaning was compared, nothing speaks of one, also not for an entry that does not say what was asked
  expect(scoreText(en, { score: { ...score, fits: 0 }, by: null }, true)).toBe('words 0.00 · weight 0.92 · age 1.00')
  expect(scoreText(en, { score: { ...score, fits: 0.2 }, by: null }, false)).toBe('meaning 0.20 · weight 0.92 · age 1.00')
  // only the weight counts
  expect(scoreText(en, { score: { ...score, fits: null, age: 0.001 }, by: 'words' }, true)).toBe('weight 0.92 · age < 0.01')
})
