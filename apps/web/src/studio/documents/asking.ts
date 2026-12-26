/** What an agent would find for a question, with the search of the Runtime (`@nexgile/agent-spec/documents`). */
import { Finder, partsOfDocument, searchDocuments, wordsOf, type Found, type Part } from '@nexgile/agent-spec/documents'
import type { PackageDocument } from '@nexgile/agent-spec/schema'

export interface ShelvedDocument {
  readonly id: string
  readonly title: string
  readonly parts: readonly Part[]
}
export type FoundParts = Found<ShelvedDocument>

/** Keeps the parts of each document as long as its text is the same: to cut 20 MB takes a second. */
export class Shelf {
  private readonly known = new Map<string, { body: string; shelved: ShelvedDocument }>()

  private of({ id, title, body }: PackageDocument): ShelvedDocument {
    const before = this.known.get(id)
    if (before?.body === body && before.shelved.title === title) return before.shelved
    const shelved = { id, title, parts: before?.body === body ? before.shelved.parts : partsOfDocument({ body }).parts }
    this.known.set(id, { body, shelved })
    return shelved
  }
  private *all(documents: readonly PackageDocument[]): Generator<ShelvedDocument> {
    for (const document of documents) yield this.of(document)
  }

  ask(question: string, documents: readonly PackageDocument[], limit: number, signal: AbortSignal): Promise<FoundParts> {
    return searchDocuments(question, this.all(documents), limit, signal)
  }
}

/** The text in pieces, and which of them are words of the question or another form of one. */
export function marked(text: string, words: readonly string[]): Array<{ text: string; isFound: boolean }> {
  const finder = new Finder(words)
  const pieces: Array<{ text: string; isFound: boolean }> = []
  const add = (piece: string, isFound: boolean) => {
    const last = pieces.at(-1)
    if (piece === '') return
    if (last && last.isFound === isFound && !isFound) last.text += piece
    else pieces.push({ text: piece, isFound })
  }
  let from = 0
  for (const { 0: word, index } of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    add(text.slice(from, index), false)
    add(word, finder.countIn(wordsOf(word)).size > 0)
    from = index + word.length
  }
  add(text.slice(from), false)
  return pieces
}
