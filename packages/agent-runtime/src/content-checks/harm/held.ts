import { HARM_WORDS } from '@nexgile/agent-spec/own-questions'
import type { HarmFinding } from '../../contracts/index.ts'
import type { ContentNote } from '../note.ts'

/** What can hurt people and does not go on by itself: a person is asked, or it is refused. */
export const heldHarms = (note: { harms?: readonly HarmFinding[] } | null | undefined): HarmFinding[] => (note?.harms ?? []).filter(({ rule }) => rule !== 'note')

/** `threats (high) and hate or insults (low)`: the subject and how grave it is, and never the text again. */
export const wordsForHarms = (harms: readonly HarmFinding[]): string => harms.map(({ harm, level }) => `${HARM_WORDS.en[harm]} (${level})`).join(' and ')

/** What says that the writer may hurt themselves, when nothing else holds the text back. Null: something else does, or nothing. */
export function onlyInDanger(note: Pick<ContentNote, 'found' | 'harms' | 'checks' | 'gaps' | 'refusedBy'>): HarmFinding[] | null {
  const held = heldHarms(note)
  const isHeldElse = note.refusedBy !== undefined || note.gaps.length > 0 || note.found.some(({ rule }) => rule === 'ask' || rule === 'refuse') || (note.checks ?? []).some(({ says }) => says === 'ask' || says === 'refuse')
  return held.length > 0 && !isHeldElse && held.every(({ harm }) => harm === 'self_harm') ? held : null
}
