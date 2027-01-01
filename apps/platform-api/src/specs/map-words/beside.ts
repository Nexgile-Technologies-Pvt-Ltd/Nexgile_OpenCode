/**
 * A term beside the company map when it belongs to no entry of it (USE-5): one of a project that not everybody may read, which no program reads for the map (CMP-6), or one that nobody has agreed yet.
 * It says whether the map has the same word, and whether the two say the same. Nothing of it is kept: it is asked at each request, with the rights of whoever asks.
 */
import type { OrgTx } from '@nexgile/db'
import { compareTexts, isSameTerm, otherMeaning, wordsOf } from '@nexgile/agent-ontology/sayings'
import type { OnCompanyMap } from '@nexgile/platform-client'
import type { Viewer } from '../../company-map/access.ts'
import { namesOfPeople } from '../../company-map/people.ts'
import { type CountingWord, countingWords } from './words.ts'

const KINDS = ['word', 'number', 'thing']
const BY_CHARS = 200
const TEXT_CHARS = 2_000

/** The words of the map, so that a term is not compared with every one of them. */
export class WordsByStart {
  private readonly byStart = new Map<string, CountingWord[]>()
  private static startOf(term: string): string { const words = wordsOf(term); return `${words.length} ${(words[0] ?? '').slice(0, 2)}` }
  constructor(words: readonly CountingWord[]) {
    // of two of the same name it is the one that says what the word means
    for (const word of [...words].sort((a, b) => KINDS.indexOf(a.key.kind) - KINDS.indexOf(b.key.kind))) {
      for (const start of new Set([word.title, ...word.also].map(WordsByStart.startOf))) this.byStart.set(start, [...(this.byStart.get(start) ?? []), word])
    }
  }
  find(term: string): CountingWord | undefined {
    const among = this.byStart.get(WordsByStart.startOf(term)) ?? []
    return among.find(({ title }) => isSameTerm(title, term)) ?? among.find(({ also }) => also.some((one) => isSameTerm(one, term)))
  }
}

/** The few words of the map that say something else than this text, as far as a program sees them. */
export function otherwise(own: string, map: string): string | null {
  return otherMeaning(own, map)?.slice(0, BY_CHARS) ?? null
}

/** By the id of the term. One whose word the map does not have is not in it. */
export async function besideMap(tx: OrgTx, viewer: Viewer, now: number | Date, terms: ReadonlyArray<{ id: string; term: string; meaning: string }>): Promise<Map<string, OnCompanyMap>> {
  if (terms.length === 0) return new Map()
  const map = new WordsByStart(await countingWords(tx, viewer, now))
  const found = terms.flatMap(({ id, term, meaning }) => { const word = map.find(term); return word ? [{ id, meaning, word }] : [] })
  const nameOfPerson = await namesOfPeople(tx, found.map(({ word }) => word.owner))
  return new Map(found.map(({ id, meaning, word }) => {
    const compared = compareTexts(meaning, word.meaning)
    const state = compared === null ? 'known' : compared.is
    return [id, {
      state, entry: word.entry, title: word.title, text: word.meaning.slice(0, TEXT_CHARS), responsible: nameOfPerson(word.owner)?.name?.slice(0, 200) ?? null,
      ...(compared?.is === 'differs' && { by: compared.by.slice(0, BY_CHARS) }),
    }]
  }))
}
