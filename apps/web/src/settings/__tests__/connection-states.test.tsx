/**
 * REG-3 on the Connections page: which connections offer "States", the words that are saved (only those somebody
 * decided), a word that is added by hand, and the sentence about where each system's words come from.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_KINDS, KNOWLEDGE_WORD_MEANINGS, KnowledgeConnectionStatesBody } from '@nexgile/platform-client'
import { en } from '../../specs/__tests__/fixtures'
import { hasStates, helpKey, knownWord, mapOf, MEANING_KEYS, newWord, withMeaning, type StateWord } from '../pages/ConnectionStatesDialog'

const words: StateWord[] = [
  { word: 'Approved, or needs no approval', meaning: 'none', mapped: false, files: 120 },
  { word: 'Pending', meaning: 'draft', mapped: false, files: 3 },
  { word: 'superseded', meaning: 'replaced', mapped: true, files: 0 },
]

describe("what a system's words mean", () => {
  test('document systems have words of their own, a tracker has none', () => {
    expect(KNOWLEDGE_CONNECTION_KINDS.filter(hasStates)).toEqual(['sharepoint', 'confluence_cloud', 'confluence_datacenter'])
    expect(en(helpKey('sharepoint'))).toContain('SharePoint')
    expect(en(helpKey('confluence_cloud'))).toContain('token may lack the right')
    expect(en(helpKey('confluence_datacenter'))).toContain('labels')
  })

  test('only the words somebody decided are saved: the others keep the meaning they have by themselves', () => {
    expect(mapOf(words)).toEqual({ words: [{ word: 'superseded', meaning: 'replaced' }] })
    const chosen = withMeaning(words, 'Approved, or needs no approval', 'valid')
    expect(KnowledgeConnectionStatesBody.parse(mapOf(chosen)).words).toEqual([{ word: 'Approved, or needs no approval', meaning: 'valid' }, { word: 'superseded', meaning: 'replaced' }])
    // also when somebody chose the meaning it had anyway: it stays when the app learns another one
    expect(mapOf(withMeaning(words, 'Pending', 'draft')).words).toContainEqual({ word: 'Pending', meaning: 'draft' })
  })

  test('a word no file has yet can be added once, whatever its capitals and spaces', () => {
    expect(newWord(words, '  In   review ')).toEqual({ word: 'In review', meaning: 'none', mapped: true, files: 0 })
    for (const typed of ['', '   ', 'PENDING', ' superseded']) expect(newWord(words, typed)).toBeNull()
    // Add does nothing for a word that is there, and the dialog names it
    expect(['', 'In review', 'PENDING', ' superseded'].map((typed) => knownWord(words, typed))).toEqual([null, null, 'Pending', 'superseded'])
  })

  test('every meaning has its words', () => {
    expect(KNOWLEDGE_WORD_MEANINGS.map((m) => en(MEANING_KEYS[m]))).toEqual(['Draft', 'Valid', 'Replaced', 'Says nothing'])
  })
})
