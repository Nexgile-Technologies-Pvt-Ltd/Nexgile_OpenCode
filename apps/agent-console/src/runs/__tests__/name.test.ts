/** What a run is called in the lists: a try of one step alone has a name that people can read. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { caseInWords, nameOfRun, namesBeside, workflowOfRun } from '../name.ts'
import { timesIn } from '../times.ts'

test('a run has the name of what it is about, or the key of its case', () => {
  expect(nameOfRun({ subject: 'Invoice 4711', caseKey: 'inv-1' })).toBe('Invoice 4711')
  expect(nameOfRun({ subject: null, caseKey: 'inv-1' })).toBe('inv-1')
})

test('a case of a conversation without a name says that it is one, and not the number that nobody has given it', () => {
  const say = (language: 'en' | 'de', subject: string | null, isTalk: boolean) => caseInWords(textsOf(language).t, { subject, caseKey: '01a2-7' }, isTalk)
  expect([say('en', null, true), say('de', null, true)]).toEqual(['A conversation with an agent', 'Ein Gespräch mit einem Agenten'])
  expect([say('en', 'The lamp', true), say('en', null, false)]).toEqual(['The lamp', '01a2-7'])
})

test('a case that has only the long number of its run says that it is a case, with as much of the number as the search needs', () => {
  const caseKey = '019b75a1-7c2b-7f3a-8d10-5a1f0c9e2b44' // gitleaks:allow: a test value, not a secret (OPS-05)
  const say = (language: 'en' | 'de', subject: string | null = null) => caseInWords(textsOf(language).t, { subject, caseKey }, false)
  expect([say('en'), say('de'), say('en', 'The lamp')]).toEqual(['Case 019b75a1-7c2b', 'Fall 019b75a1-7c2b', 'The lamp'])
  expect(caseInWords(textsOf('en').t, { subject: null, caseKey: `${caseKey}-2` }, false)).toBe(`${caseKey}-2`)
  // "Case: 019b75a1-7c2b", and not "Case: Case …"
  expect(caseInWords(textsOf('en').t, { subject: null, caseKey }, false, true)).toBe('019b75a1-7c2b')
})

test('its workflow has its title, and what was tried alone says so', () => {
  const say = (language: 'en' | 'de', workflow: string, workflowTitle: string | null = null) => workflowOfRun(textsOf(language).t, { workflow, workflowTitle })
  expect(say('en', 'look-at-rent', 'Look at a late rent')).toBe('Look at a late rent')
  expect(say('en', 'look-at-rent')).toBe('look-at-rent')
  expect(say('en', 'step:look-at-rent:days-late')).toBe('The step “days-late” of “look-at-rent” alone')
  expect(say('de', 'step:look-at-rent:days-late')).toBe('Nur der Schritt „days-late“ von „look-at-rent“')
  expect(say('en', 'agent:checker')).toBe('The agent “checker” alone')
  expect(say('de', 'agent:checker')).toBe('Nur der Agent „checker“')
})

test('two runs beside each other never have the same name', () => {
  const run = (createdAt: string, caseKey = 'INV-1', subject: string | null = null) => ({ createdAt, caseKey, subject })
  const beside = (one: ReturnType<typeof run>, other: ReturnType<typeof run>) => namesBeside([one, other], timesIn('en', 'Europe/Berlin', one.createdAt, other.createdAt))
  expect(beside(run('2026-12-28T17:57:38Z'), run('2026-12-28T18:07:27Z', 'INV-2'))).toEqual(['INV-1', 'INV-2'])
  // a run and its repeat: on the same day, on another one, and in the same minute
  expect(beside(run('2026-12-28T17:57:38Z'), run('2026-12-28T18:07:27Z'))).toEqual(['18:57 · INV-1', '19:07 · INV-1'])
  expect(beside(run('2026-12-27T17:57:38Z'), run('2026-12-28T17:57:38Z'))).toEqual(['27 Dec 2026, 18:57 · INV-1', '28 Dec 2026, 18:57 · INV-1'])
  expect(beside(run('2026-12-28T17:57:38Z'), run('2026-12-28T17:57:40Z', 'INV-3', 'INV-1'))).toEqual(['1 · INV-1', '2 · INV-1'])
})
