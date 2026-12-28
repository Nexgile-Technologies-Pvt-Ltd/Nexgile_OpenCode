import type { HarmFinding } from '../../contracts/index.ts'

/** What can hurt people and does not go on by itself: a person is asked, or it is refused. */
export const heldHarms = (note: { harms?: readonly HarmFinding[] } | null | undefined): HarmFinding[] => (note?.harms ?? []).filter(({ rule }) => rule !== 'note')

/** Each subject in the middle of a sentence for people. */
export const HARM_WORDS: Readonly<Record<HarmFinding['harm'], string>> = { hate: 'hate or insults', threats: 'threats', sexual: 'sexual content', self_harm: 'signs that somebody may hurt themselves' }

/** `threats (high) and hate or insults (low)`: the subject and how grave it is, and never the text again. */
export const wordsForHarms = (harms: readonly HarmFinding[]): string => harms.map(({ harm, level }) => `${HARM_WORDS[harm]} (${level})`).join(' and ')
