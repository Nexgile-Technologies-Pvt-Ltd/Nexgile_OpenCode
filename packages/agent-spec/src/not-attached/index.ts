/**
 * "The receipt is attached", and no receipt came (docs/agents/not-attached.md): whether a letter says that something is with it, and whether a text says that its
 * writer has such a thing before them. People forget a file, and mail programs leave large ones out. Without a model, and narrow on purpose. Pure.
 */
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { GREETING, SAYS_ATTACHED } from '../unfinished/attachments.ts'
import { withoutCode } from '../unfinished/gaps.ts'
import { withoutOlder } from '../unfinished/index.ts'
import { WORDS } from './words.ts'

/** More of a letter nobody reads for this. */
const MOST_READ = 100_000
const isOneOf = (all: readonly RegExp[], text: string): boolean => all.some((one) => one.test(text))

const sentencesWith = (text: string, holds: (sentence: string) => boolean): Stretch[] => {
  const read = withoutCode(withoutOlder(text.slice(0, MOST_READ).toWellFormed()))
  return sentencesOf(read).flatMap(({ start, end }) => {
    const sentence = read.slice(start, end)
    return holds(sentence) ? [{ start: start + (GREETING.exec(sentence)?.[0].length ?? 0), end }] : []
  })
}

/**
 * What kind of thing it is: whoever has looked at an invoice in a system has seen no photo. Null for a word that can be any of them, such as "the document".
 * In all languages at once: none of these words is another thing elsewhere.
 */
const KINDS = [
  ['picture', /(?<!\p{L})(?:\p{L}*(?:photo|foto|bild)|pictures?(?!\p{L})|pics?(?!\p{L})|imag|immagin|aufnahme|screen ?shot|captur|afbeelding|schermaf|zdję|obraz|zrzut)/iu],
  ['receipt', /(?<!\p{L})(?:receipt|invoice|bills?(?!\p{L})|proof|\p{L}*(?:rechnung|beleg|quittung|bon(?!\p{L}))|nachweis|reçu|facture|ticket|justificat|preuve|recibo|factura|comprob|ricevut|fattur|scontrin|prov[ae](?!\p{L})|factuur|facturen|kassabon|bon(?:nen|net)|bewij|fatura|nota fiscal|comprov|paragon|rachun|faktur|dow[oó]d)/iu],
  ['form', /(?<!\p{L})(?:forms?(?!\p{L})|\p{L}*formul|modul[oi])/iu],
  ['video', /(?<!\p{L})(?:v[ií]d[eé]o|recording|film)/iu],
  ['contract', /(?<!\p{L})(?:contra|\p{L}*vertr[aä]g|umow)/iu],
] as const
export type AttachedKind = (typeof KINDS)[number][0]
export const ATTACHED_KINDS: readonly AttachedKind[] = KINDS.map(([kind]) => kind)
const kindsIn = (sentence: string): AttachedKind[] => KINDS.flatMap(([kind, words]) => (words.test(sentence) ? [kind] : []))

export interface SaidAttached extends Stretch {
  /** What is attached. Empty: it says only that something is. */
  kinds: AttachedKind[]
}

/** The sentences of a letter that came in which say that something is with it. What is quoted below it has come with an earlier one. */
export const saysAttached = (letter: string): SaidAttached[] =>
  sentencesWith(letter, (sentence) => SAYS_ATTACHED.some((says, index) => {
    const own = WORDS[index]
    return own === undefined ? says.test(sentence) : (says.test(sentence) || isOneOf(own.attached, sentence)) && !own.notNow.test(sentence)
  })).map(({ start, end }) => ({ start, end, kinds: kindsIn(letter.slice(start, end)) }))

/** The sentences of a text whose writer has seen a photo, a receipt or another file, or thanks for it. `kinds`: only for such a thing. Empty or left out: for each. */
export const saysSeen = (text: string, kinds: readonly AttachedKind[] = []): Stretch[] => sentencesWith(text, (sentence) => WORDS.some(({ thing, seen, notHere }) => {
  const own = sentence.replace(thing, ' ')
  if (!isOneOf(seen, own) || notHere.test(own)) return false
  const named = kindsIn(own)
  return kinds.length === 0 || named.length === 0 || named.some((one) => kinds.includes(one))
}))

/** A place where somebody has put a file for us. Only its address stands in the letter. */
const PLACES = /(?<![\p{L}\d.-])(?:https?:\/\/)?(?:[\w-]+\.)*(?:sharepoint\.com|1drv\.ms|onedrive\.live\.com|drive\.google\.com|docs\.google\.com|photos\.google\.com|photos\.app\.goo\.gl|dropbox\.com|dropboxusercontent\.com|wetransfer\.com|we\.tl|icloud\.com|box\.com|mega\.nz|transfernow\.net|swisstransfer\.com)\/\S/iu
export const linksToFile = (letter: string): boolean => PLACES.test(withoutOlder(letter.slice(0, MOST_READ)))
