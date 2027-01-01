/** What a person asks when they try what an agent gets from its memory (docs/agents/memory.md, "Trying what an agent gets"). */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { numberOf } from './weight.ts'

export type Tried = Answer<'memory.try'>
export type TriedEntry = Tried['entries'][number]
export type AgentToTry = Answer<'memory.agents'>['agents'][number]

/** As the Runtime takes them. */
export const MOST_WORDS = 300
export const MOST_VALUE = 300

/** What stands in the form. */
export interface Written {
  /** `<package>/<agent>`. Empty: the first one. */
  agent: string
  about: string
  caseKey: string
  words: string
}
export const NOTHING: Written = { agent: '', about: '', caseKey: '', words: '' }

export const nameOf = ({ package: name, agent }: Pick<AgentToTry, 'package' | 'agent'>): string => `${name}/${agent}`

/** What goes to the Runtime. The sentence is not needed: without it the agent gets the newest entries. */
export const bodyOf = ({ about, caseKey, words }: Written, { package: name, agent, field }: AgentToTry) => ({
  package: name, agent, ...(field !== null && { about: about.trim() }), ...(caseKey.trim() && { case: caseKey.trim() }), ...(words.trim() && { words: words.trim() }),
})

/** "meaning 0.94 · weight 0.92 · age 1.00": the numbers whose product is the score. `isWordsOnly`: no meaning was compared. */
export function scoreText({ t, language }: Pick<Texts, 't' | 'language'>, { score: { fits, worth, age }, by }: Pick<TriedEntry, 'score' | 'by'>, isWordsOnly: boolean): string {
  const [weight, old] = [t('memoryTry.weight', { number: numberOf(language, worth) }), t('memoryTry.age', { number: numberOf(language, age) })]
  if (fits === null) return [weight, old].join(' · ')
  const how = isWordsOnly || by === 'words' ? 'words' : 'meaning'
  return [t(`memoryTry.fits.${how}`, { number: numberOf(language, fits) }), weight, old].join(' · ')
}
