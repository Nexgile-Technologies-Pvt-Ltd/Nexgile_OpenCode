import { HARM_WORDS } from '@nexgile/agent-spec/own-questions'
import type { HarmFinding } from '../../contracts/index.ts'

/** What can hurt people and does not go on by itself: a person is asked, or it is refused. */
export const heldHarms = (note: { harms?: readonly HarmFinding[] } | null | undefined): HarmFinding[] => (note?.harms ?? []).filter(({ rule }) => rule !== 'note')

/** `threats (high) and hate or insults (low)`: the subject and how grave it is, and never the text again. */
export const wordsForHarms = (harms: readonly HarmFinding[]): string => harms.map(({ harm, level }) => `${HARM_WORDS.en[harm]} (${level})`).join(' and ')
