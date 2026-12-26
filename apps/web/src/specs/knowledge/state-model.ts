/** REG-3: the words for what a knowledge file is (a draft, valid, replaced), without React. */
import type { KnowledgeDocumentState, KnowledgeDocumentStateName, KnowledgeFile, KnowledgeStateMark, KnowledgeStatePlace } from '@nexgile/platform-client'

/** The kill switch: while off, no file shows a state and nobody can set one. */
export const KNOWLEDGE_STATES_FLAG = 'specs.knowledge_states'

type NamedState = KnowledgeStateMark['state']

const BADGES: Record<NamedState, { said: string; likely: string; look: string }> = {
  draft: { said: 'specs.knowledge.state.draft', likely: 'specs.knowledge.state.likelyDraft', look: 'border-info/40 text-info' },
  valid: { said: 'specs.knowledge.state.valid', likely: 'specs.knowledge.state.valid', look: 'border-success/40 text-success' },
  replaced: { said: 'specs.knowledge.state.replaced', likely: 'specs.knowledge.state.likelyReplaced', look: 'border-border text-foreground/70' },
}

export const badgeOf = ({ state, likely }: KnowledgeStateMark): { key: string; look: string } => ({ key: likely ? BADGES[state].likely : BADGES[state].said, look: BADGES[state].look })

/** What the badge of a file shows; null while nobody says anything of it, not even its own words. */
export function markOf(state: KnowledgeDocumentState): KnowledgeStateMark | null {
  if (state.state !== 'unknown') return { state: state.state, likely: false }
  return state.found ? { state: state.found.state, likely: true } : null
}

export const PLACE_KEYS: Record<KnowledgeStatePlace, string> = {
  header: 'specs.knowledge.state.found.header',
  first_page: 'specs.knowledge.state.found.firstPage',
  name: 'specs.knowledge.state.found.name',
  properties: 'specs.knowledge.state.found.properties',
}

/** Who says so and why: the words found, the person and the version, or the source's word. Null when nothing is said. */
export function reasonOf({ documentState: s }: Pick<KnowledgeFile, 'documentState'>, someone: string): { key: string; values: Record<string, string | number> } | null {
  if (s.found) return { key: PLACE_KEYS[s.found.place], values: { words: s.found.words } }
  if (s.by === 'source') return s.word === null ? null : { key: 'specs.knowledge.state.bySource', values: { word: s.word } }
  if (s.by !== 'person' || s.version === null) return null
  return { key: s.state === 'unknown' ? 'specs.knowledge.state.noneByPerson' : 'specs.knowledge.state.byPerson', values: { name: s.personName ?? someone, version: s.version } }
}

/** The choices of the form, in this order; `null`: nobody says anything, and what the source or the file's own words say shows. */
export const STATE_CHOICES: ReadonlyArray<{ state: KnowledgeDocumentStateName; key: string }> = [
  { state: 'draft', key: 'specs.knowledge.state.choose.draft' },
  { state: 'valid', key: 'specs.knowledge.state.choose.valid' },
  { state: 'replaced', key: 'specs.knowledge.state.choose.replaced' },
  { state: 'unknown', key: 'specs.knowledge.state.choose.none' },
]

export const DONE_KEYS: Record<KnowledgeDocumentStateName | 'undone', string> = {
  draft: 'specs.knowledge.state.done.draft',
  valid: 'specs.knowledge.state.done.valid',
  replaced: 'specs.knowledge.state.done.replaced',
  unknown: 'specs.knowledge.state.done.none',
  undone: 'specs.knowledge.state.done.undone',
}

/**
 * The file that counts instead, when the form is saved: the one that was chosen, or the only one with exactly the name that
 * was typed. `choose`: a name was typed and nothing chosen, so saving would drop it without a word.
 */
export function namedFile(by: { id: string; name: string } | null, typed: string, found: ReadonlyArray<{ id: string; name: string }> | null): { id: string } | null | 'choose' {
  const name = typed.trim().toLowerCase()
  if (name === '') return by
  const same = (found ?? []).filter((file) => file.name.toLowerCase() === name)
  return same.length === 1 ? same[0]! : 'choose'
}
