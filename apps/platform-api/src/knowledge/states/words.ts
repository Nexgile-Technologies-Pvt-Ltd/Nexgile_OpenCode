/**
 * REG-3: what the words that a source uses for the state of its documents mean here. SharePoint has four approval states
 * besides none; a Confluence site has the page statuses that its people made, and a Data Center only labels. An Admin says
 * what a word means, once for a connection (`knowledge_connections.state_map`); the words below mean it without that.
 */
import { KNOWLEDGE_STATE_WORD_MAX_CHARS, type KnowledgeWordMeaning } from '@nexgile/platform-client'

/** An Admin's words in small letters, each with how it was written and what it means. */
export type WordMap = Readonly<Record<string, { word: string; meaning: KnowledgeWordMeaning }>>
export type SourceState = Exclude<KnowledgeWordMeaning, 'none'>

const BY_ITSELF: Readonly<Record<SourceState, readonly string[]>> = {
  // SharePoint: Pending, Rejected, Draft, Scheduled. Confluence Cloud begins with: Rough draft, In progress, Ready for review
  draft: ['draft', 'pending', 'rejected', 'scheduled', 'rough draft', 'in progress', 'ready for review', 'in review', 'work in progress', 'wip', 'entwurf', 'in bearbeitung', 'in arbeit', 'in prüfung', 'ausstehend', 'abgelehnt', '草稿', '粗略草稿', '进行中', '编写中', '审批中', '审核中', '待审批', '待审核', '待定', '已拒绝'],
  valid: ['approved', 'verified', 'valid', 'final', 'released', 'in force', 'freigegeben', 'genehmigt', 'gültig', 'verabschiedet', '已批准', '已验证', '已发布', '有效', '定稿'],
  replaced: ['superseded', 'replaced', 'obsolete', 'deprecated', 'outdated', 'archived', 'withdrawn', 'veraltet', 'ersetzt', 'ungültig', 'archiviert', '已作废', '作废', '已废止', '已失效', '已过期', '已过时', '已归档'],
}
const MEANINGS: ReadonlyMap<string, SourceState> = new Map(Object.entries(BY_ITSELF).flatMap(([state, words]) => words.map((w) => [w, state as SourceState] as const)))
/** Of two words of one document, the one that warns more decides. */
const FIRST: readonly SourceState[] = ['replaced', 'draft', 'valid']

/** Words of one document that are kept. */
export const WORDS_MAX = 50

export const keyOf = (word: string): string => word.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase()

/** What a word means by itself, or as an Admin said. */
export function meaningOf(word: string, map: WordMap): { meaning: KnowledgeWordMeaning; mapped: boolean } {
  const key = keyOf(word)
  const said = Object.hasOwn(map, key) ? map[key] : undefined
  return said ? { meaning: said.meaning, mapped: true } : { meaning: MEANINGS.get(key) ?? 'none', mapped: false }
}

/** The state that a document's words give it, and the word that decides; null for words that mean nothing here. */
export function stateOfWords(words: readonly string[], map: WordMap): { state: SourceState; word: string } | null {
  for (const state of FIRST) {
    const word = words.find((w) => meaningOf(w, map).meaning === state)
    if (word !== undefined) return { state, word }
  }
  return null
}

/** The words as a source gives them, as they are stored: one line each, none twice. */
export function cleanWords(words: readonly string[]): string[] {
  const out = new Map<string, string>()
  for (const w of words) {
    const word = Array.from(w.replaceAll('\0', '').replace(/[\s\p{Cc}]+/gu, ' ').trim().toWellFormed()).slice(0, KNOWLEDGE_STATE_WORD_MAX_CHARS).join('').trim()
    if (word !== '' && !out.has(keyOf(word))) out.set(keyOf(word), word)
    if (out.size === WORDS_MAX) break
  }
  return [...out.values()]
}
