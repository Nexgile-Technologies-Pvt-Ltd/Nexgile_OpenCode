/** Whether the sentences that an entry rests on still stand in a document, and what stands around them. */
import { writtenWords } from '@nexgile/agent-spec/writing'
import type { ReadDocument } from '../from-documents/document.ts'
import { inOneLine, QuoteBook, signsOf } from '../from-documents/quotes.ts'
import { kept, sumOf, type Evidence } from './change.ts'
import type { DocumentNeed } from './needs.ts'

/** Two sentences with so many words in common, in hundredths, are the old and the new one. A row of a table has few words, and one of them changed. */
const LEAST_IN_COMMON = 60
const LEAST_IN_A_ROW = 50
const MOST_OF_A_QUOTE = 300

export interface DocumentNow {
  book: QuoteBook
  /** Of the whole text, as `textDigest` makes it. */
  digest: string
}

/** Null for `now`: there is no such document any more. */
export function documentEvidence({ ref, sentences }: DocumentNeed, now: DocumentNow | null): Evidence {
  const evidence: Evidence = { facts: {}, missing: [], wrong: [] }
  if (now === null) return { ...evidence, missing: [{ place: ref, what: `the document "${ref}"`, isWhole: true }] }
  for (const { quote, digest } of sentences) {
    const found = quote === undefined ? 'too_short' : now.book.find(quote)
    if (quote === undefined || found === 'too_short') {
      // without words of its own, an entry rests on the whole text
      const what = `the document "${ref}"`
      evidence.facts[`${ref} text`] = { what, sort: 'document', says: { text: sumOf(signsOf(now.book.document.text)) } }
      if (digest !== undefined && digest !== now.digest) evidence.wrong.push({ effect: 'maybe', code: 'text', place: `${ref} text`, text: `The document "${ref}" has another text than the one that the entry was made from, and the entry names no sentence of it.` })
      continue
    }
    const place = `${ref} ${sumOf(signsOf(quote))}`
    const what = `the sentence “${shortened(inOneLine(quote))}” in "${ref}"`
    if (typeof found === 'string') {
      const instead = nearestTo(quote, now.book.document)
      evidence.missing.push({
        place, what, isWhole: false,
        // a text with another digest is another text than the one in which the sentence was found
        ...(digest === undefined || digest === now.digest ? { isUnproven: true } : {}),
        ...(instead === null ? {} : { instead: `Perhaps it is this one now: “${shortened(instead)}”` }),
      })
      continue
    }
    const { block } = found
    evidence.facts[place] = { what, sort: 'sentence', says: { around: kept(inOneLine(now.book.document.text.slice(block.from, block.to))) } }
  }
  return evidence
}

const shortened = (text: string): string => ([...text].length <= MOST_OF_A_QUOTE ? text : `${[...text].slice(0, MOST_OF_A_QUOTE - 1).join('')}…`)
const wordsIn = (text: string): Set<string> => new Set((text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:[.,]\p{N}+)*/gu) ?? []).flatMap((one) => (/^[\0-\u024f]*$/.test(one) ? [one] : writtenWords(one))))

/** The sentence that has most words in common with one that is gone, so that the owner need not look for it. */
function nearestTo(quote: string, { text, blocks }: ReadDocument): string | null {
  const wanted = wordsIn(quote)
  let best: { share: number; sentence: string } | null = null
  for (const block of blocks) {
    const part = inOneLine(text.slice(block.from, block.to))
    for (const sentence of block.kind === 'row' ? [part] : part.split(/(?<=[.!?])\s+|(?<=[。！？])\s*/u)) {
      const words = wordsIn(sentence)
      let common = 0
      for (const word of wanted) if (words.has(word)) common++
      const share = Math.floor((200 * common) / (wanted.size + words.size))
      if (share >= (block.kind === 'row' ? LEAST_IN_A_ROW : LEAST_IN_COMMON) && share > (best?.share ?? 0)) best = { share, sentence }
    }
  }
  return best?.sentence ?? null
}
