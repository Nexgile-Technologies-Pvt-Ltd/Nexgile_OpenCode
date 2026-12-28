/** SAF-4: what somebody reads whose text does not go on. */
import { expect, test } from 'bun:test'
import type { HarmFinding } from '../../../contracts/index.ts'
import { answerFor, harmDesk, languageOf, parseContentPolicy } from '../../index.ts'
import { heldHarms, wordsForHarms } from '../held.ts'

const policyOf = (harm: Record<string, unknown>) => parseContentPolicy({ harm }).harm!
const finding = (harm: HarmFinding['harm'], rule: HarmFinding['rule'], level: HarmFinding['level'] = 'high'): HarmFinding => ({ harm, level, rule, count: 1, paths: [''] })

test('the language is the one that the text is written in', () => {
  expect(languageOf('Ich kann nicht mehr und will das alles nicht mehr.')).toBe('de')
  expect(languageOf('I can not go on like this any more.')).toBe('en')
  expect(languageOf('Töten')).toBe('de')
  expect(languageOf('')).toBe('en')
})

test('an area that has written nothing says where help is, in both languages', () => {
  const policy = policyOf({})
  expect(answerFor(policy, 'self_harm', 'I do not want to live any more')).toMatch(/talk with a person now.*112.*116 123/s)
  expect(answerFor(policy, 'self_harm', 'Ich will nicht mehr leben')).toMatch(/mit einem Menschen sprechen.*112.*116 123/s)
  expect(answerFor(policy, 'refused', 'I will find you')).toContain('Our staff has been told')
})

test('an area says it in its own words, by language, and in the others when one is missing', () => {
  const policy = policyOf({ says: { self_harm: { de: 'Bitte rufen Sie uns an: 030 5550 1234.', any: 'Please call us: 030 5550 1234.' }, refused: { de: 'Bitte schreiben Sie uns noch einmal.' } } })
  expect(answerFor(policy, 'self_harm', 'Ich will nicht mehr leben')).toBe('Bitte rufen Sie uns an: 030 5550 1234.')
  expect(answerFor(policy, 'self_harm', 'I want to end it')).toBe('Please call us: 030 5550 1234.')
  expect(answerFor(policy, 'refused', 'I want to end it')).toBe('Bitte schreiben Sie uns noch einmal.')
})

test('somebody who may hurt themselves is answered first, whatever else their text has', () => {
  const desk = harmDesk(() => parseContentPolicy({ harm: { tell: ['care'] } }))
  expect(desk.tells('service')).toEqual(['care'])
  expect(desk.answer('service', [finding('threats', 'refuse'), finding('self_harm', 'ask')], 'I want to die')).toContain('116 123')
  expect(desk.answer('service', [finding('threats', 'refuse')], 'I will find you')).not.toContain('116 123')
  expect(harmDesk().tells('service')).toEqual(['operator'])
})

test('for colleagues: the subject and how grave it is; what is only noted is not held', () => {
  const all = [finding('threats', 'refuse'), finding('hate', 'note', 'low'), finding('self_harm', 'ask', 'medium')]
  expect(wordsForHarms(heldHarms({ harms: all }))).toBe('threats (high) and signs that somebody may hurt themselves (medium)')
  expect(heldHarms(null)).toEqual([])
})
