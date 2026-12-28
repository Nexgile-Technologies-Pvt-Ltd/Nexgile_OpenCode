/** What a run is called in the lists: a try of one step alone has a name that people can read. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { caseInWords, nameOfRun, workflowOfRun } from '../name.ts'

test('a run has the name of what it is about, or the key of its case', () => {
  expect(nameOfRun({ subject: 'Invoice 4711', caseKey: 'inv-1' })).toBe('Invoice 4711')
  expect(nameOfRun({ subject: null, caseKey: 'inv-1' })).toBe('inv-1')
})

test('a case of a conversation without a name says that it is one, and not the number that nobody has given it', () => {
  const say = (language: 'en' | 'de', subject: string | null, isTalk: boolean) => caseInWords(textsOf(language).t, { subject, caseKey: '01a2-7' }, isTalk)
  expect([say('en', null, true), say('de', null, true)]).toEqual(['A conversation with an agent', 'Ein Gespräch mit einem Agenten'])
  expect([say('en', 'The lamp', true), say('en', null, false)]).toEqual(['The lamp', '01a2-7'])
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
