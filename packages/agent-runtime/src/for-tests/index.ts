/**
 * How everything that leaves an area for tests (`forTests` in the settings) says so: an email, a message in a chat program, a report, an alert, a file, the card of an agent for other programs.
 * Whoever reads one sees no page of the Console around it, and would take it for real work, or wait for somebody to do what nobody will do.
 * docs/agents/runtime.md has the whole list. Nothing that comes from an area for real work has such a word, so an email without it is real.
 */
import type { AreaRow } from '../store/index.ts'

type Language = 'en' | 'de'

/** Before the subject of an email and the title of a card. The same word in both languages, and the first one, so that a narrow list of emails shows it. */
const FIRST = 'Test: '
const KIND: Record<Language, string> = { en: 'test area', de: 'Testbereich' }
const SAID: Record<Language, { inside: string; outside: string; agent: string }> = {
  en: { inside: 'This comes from an area for tests, not from the real work.', outside: 'This is a test. It is about nothing real.', agent: 'This agent is there for tests, not for real work.' },
  de: { inside: 'Das kommt aus einem Testbereich, nicht aus der echten Arbeit.', outside: 'Das ist ein Test. Es geht um nichts Echtes.', agent: 'Dieser Agent ist für Tests da, nicht für echte Arbeit.' },
}

/** Whether the settings say that this area is for trying things out. Of a Runtime in development, only where they say it of the area itself. */
export const isForTests = ({ settings }: Pick<AreaRow, 'settings'>): boolean => (settings as { forTests?: unknown } | null)?.forTests === true

/** The subject of an email, or the title of a card. */
export const firstWords = (isTest: boolean | undefined, subject: string): string => (isTest ? `${FIRST}${subject}` : subject)

/** `Finance (test area)`, where a sentence or a line names the area. */
export const areaInWords = (name: string, isTest: boolean | undefined, language: Language = 'en'): string => (isTest ? `${name} (${KIND[language]})` : name)

/** The first sentence, for somebody who works there, or for somebody outside the company, who knows of no areas, or of an agent in the list of another program. Nothing for real work. */
export const testSentence = (isTest: boolean | undefined, language: Language = 'en', to: 'inside' | 'outside' | 'agent' = 'inside'): string[] => (isTest ? [SAID[language][to]] : [])

export { type RealPeopleAsked, RealPeopleInTests, type RealPeopleParts } from './real-people.ts'
