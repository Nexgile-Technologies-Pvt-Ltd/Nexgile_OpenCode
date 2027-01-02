/**
 * "Good news, your lamp is on its way", and at the order stands `status: label_created` (#2215, docs/agents/how-it-stands.md). A model has read the right field,
 * and writes what sounds like it. In a letter the company has said it. This finds the sentences of ours that say how an order, an invoice, a return, a contract,
 * an application or the stock stands. What a record says of the same, `records.ts` reads, and whether both can be true. Without a model, in the eight
 * languages of most letters. Pure.
 */
import type { Stretch } from '../claims/sentences.ts'
import { saysItIsSo, type TheirWordKind } from '../their-word/index.ts'
import { ASKS, partsOf, sentencesIn } from '../their-word/parts.ts'
import { type OwnKind, WORDS, type StandsWords } from './words.ts'

export { agrees, otherwiseIn, type RecordState, type StandsRecord, type StandsRecords, type StandsSubject, statesIn, SUBJECT_OF } from './records.ts'

export const STANDS_KINDS = ['on_its_way', 'sent', 'delivered', 'not_sent', 'paid', 'unpaid', 'refunded', 'came_back', 'not_back', 'ended', 'running', 'approved', 'refused', 'in_review', 'in_stock', 'sold_out'] as const
export type StandsKind = (typeof STANDS_KINDS)[number]

export interface SaysHow extends Stretch {
  kind: StandsKind
  sentence: string
  /** Of another one in the place of the first: "a replacement is on its way". */
  isAnother: boolean
}

const MOST_FOUND = 20
const OWN = STANDS_KINDS.filter((kind): kind is OwnKind => kind !== 'paid' && kind !== 'came_back' && kind !== 'ended')
const OF_GOODS: ReadonlySet<StandsKind> = new Set(['on_its_way', 'sent', 'delivered', 'not_sent'])
/** What the finder for sentences of customers knows already. */
const THEIRS: Readonly<Partial<Record<TheirWordKind, StandsKind>>> = { paid: 'paid', sent_back: 'came_back', ended: 'ended' }
/** It speaks of what stands in the sentence before. Languages that leave the "it" out begin with the verb. */
const OF_THE_ONE_BEFORE = /^(?:it|they|er|sie|es|beide|diese[rs]?|il|elle|ils|elles|hij|ze|zij|het|(?:ya |já |è già |już )?(?:está|están|ha|se ha|fue|è|sono|foi|foram|jest|są|został\p{L}*))(?!\p{L})/iu

/** The sentences of a text of ours that say how something stands, in the order of the text. */
export function saysHowItStands(text: string): SaysHow[] {
  const found: SaysHow[] = []
  const theirs = saysItIsSo(text, ['paid', 'sent_back', 'ended'])
  let before = ''
  for (const { start, end, sentence } of sentencesIn(text)) {
    if (found.length >= MOST_FOUND) break
    const last = before
    before = sentence
    if (ASKS.test(sentence)) continue
    const kinds = new Map<StandsKind, boolean>()
    const known = theirs.find((one) => one.start === start)
    if (known) kinds.set(THEIRS[known.kind]!, false)
    for (const words of WORDS) for (const [kind, isAnother] of kindsIn(words, sentence, last)) if (!kinds.has(kind)) kinds.set(kind, isAnother)
    for (const kind of STANDS_KINDS) if (kinds.has(kind)) found.push({ start, end, kind, sentence, isAnother: kinds.get(kind)! })
  }
  return found
}

function* kindsIn({ says, nots, not, told, when, no, noGoods, another }: StandsWords, sentence: string, before: string): Generator<[OwnKind, boolean]> {
  // "If you pay today, your lamp is sent tomorrow" says nothing, and "Your lamp was sent, and if you need help, write to us" does
  for (const clause of [sentence, ...partsOf(sentence)]) {
    // "You write that you have paid, and that the lamp was delivered"
    if (told.test(clause) || (told.test(sentence) && THAT.test(clause))) continue
    const parts = clause.split(/[,;:–—]\s/u)
    if (parts.some((part) => beginsWith(when, part))) continue
    for (const part of new Set([clause, ...parts])) {
      if (not.test(part)) continue
      for (const kind of OWN) {
        const hit = firstOf(nots[kind], part) ?? (no.test(part) ? null : firstOf(says[kind], part))
        if (hit === null || (OF_GOODS.has(kind) && (noGoods.test(part) || (OF_THE_ONE_BEFORE.test(hit) && noGoods.test(before) && !hasGoods(before))))) continue
        yield [kind, another.test(part)]
      }
    }
  }
}
const THAT = /^\s*(?:that|dass|daß|que|qu['’]\p{L}*|che|dat|że)(?!\p{L})/iu
const firstOf = (all: readonly RegExp[] | undefined, text: string): string | null => {
  for (const one of all ?? []) {
    const hit = one.exec(text)
    if (hit) return hit[0]
  }
  return null
}
const beginsWith = (words: RegExp, part: string): boolean => {
  const hit = words.exec(part)
  return hit !== null && !/\p{L}/u.test(part.slice(0, hit.index))
}
/** The parcel itself, in the words for it that stand in most letters. */
const GOODS = /(?<!\p{L})(?:orders?|parcels?|packages?|shipments?|deliver(?:y|ies)|\p{L}*(?:bestellung|paket|sendung|lieferung)(?:en)?|commandes?|colis|livraisons?|pedidos?|paquetes?|envíos?|ordin[ei]|pacc[oh]i?|spedizion[ei]|bestelling(?:en)?|pakket(?:ten)?|zending(?:en)?|encomendas?|paczk\p{L}+|przesyłk\p{L}+|zamówieni\p{L}+)(?!\p{L})/iu
const hasGoods = (text: string): boolean => GOODS.test(text)

/** What somebody of ours says about it in their own words: "Tell Ben it went out with the courier this morning." A question says nothing of it. */
export function colleagueSaysHow(text: string): Set<StandsKind> {
  const found = new Set<StandsKind>(saysHowItStands(text).map(({ kind }) => kind))
  for (const { sentence } of sentencesIn(text)) {
    if (ASKS.test(sentence)) continue
    for (const { bare, nots, no } of WORDS) for (const part of partsOf(sentence)) for (const kind of OWN) if (firstOf(nots[kind], part) !== null || (!no.test(part) && bare[kind]?.test(part))) found.add(kind)
  }
  return found
}
