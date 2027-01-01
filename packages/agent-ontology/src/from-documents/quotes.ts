/**
 * Finds a quote in a document, so that a sentence that a model made up never becomes a source.
 *
 * A model copies a sentence without its line breaks, with other quotation marks, or a table row without its bars. So spaces, hyphens and
 * the marks of Markdown are left out of the comparison, and capitals count for nothing. Everything that carries meaning is compared as it
 * is: letters, digits, signs and the other punctuation. A quote also begins and ends where a word or a number does: "able to pay" is not in
 * "unable to pay", and "10 days" is not in "5-10 days".
 *
 * What comes back is the whole sentence. A quote can leave out "In general," or "not" at its edge, and the sentence shows it.
 */
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { blockAt, placeOf, type Block, type ReadDocument } from './document.ts'

const DIGIT = /\p{N}/u
const WORD = /[\p{L}\p{M}\p{N}]/u
/** Writing without spaces between words: a quote may begin anywhere in it. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
/** Signs that nobody sees are left out too: a sentence is found with them and without them. */
const LEFT_OUT = /[\s\p{Pd}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800\u2212*_`|\\#>]/u
const SAME: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u201A': "'", '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u00AB': '"', '\u00BB': '"', '\u2026': '...' }
/** Stands for what was between two digits: "5 000" is not "5000" and not "50 00". */
const BETWEEN = '\u0001'
/** So few letters and digits are at many places, and prove nothing. */
const FEWEST_SIGNS = 8
/** Places of the same words that are looked at. */
const MOST_PLACES = 50
/** A sentence that begins so speaks about the one before it. */
const POINTS_BACK = /^(?:it|its|they|their|this|these|that|those|then|there|he|she|er|sie|es|dies(?:e[rsmn]?)?|dafür|davon|dabei|danach|dann|darüber|daneben|sein[er]?|ihr[er]?)(?!\p{L})/iu
/** A sentence up to this length is shown whole. */
const LONGEST_SENTENCE = 900

interface Signs {
  text: string
  /** For each unit of `text`, the place that it comes from. */
  from: number[]
  to: number[]
}

function addSigns(signs: { text: string[]; from: number[]; to: number[]; digit: boolean; skipped: boolean }, text: string, from: number, to: number): void {
  for (let at = from; at < to; ) {
    const sign = String.fromCodePoint(text.codePointAt(at)!)
    const next = at + sign.length
    if (LEFT_OUT.test(sign)) { signs.skipped = true; at = next; continue }
    const digit = DIGIT.test(sign)
    if (digit && signs.digit && signs.skipped) { signs.text.push(BETWEEN); signs.from.push(at); signs.to.push(at) }
    for (const unit of (SAME[sign] ?? sign.normalize('NFKC')).toLowerCase()) for (let part = 0; part < unit.length; part++) { signs.text.push(unit[part]!); signs.from.push(at); signs.to.push(next) }
    signs.digit = digit
    signs.skipped = false
    at = next
  }
}

const empty = () => ({ text: [] as string[], from: [] as number[], to: [] as number[], digit: false, skipped: false })

/** The signs of some words, to see whether two sentences are the same. */
export function signsOf(text: string): string {
  const signs = empty()
  addSigns(signs, text, 0, text.length)
  return signs.text.join('')
}

const ofDocuments = new WeakMap<ReadDocument, string>()
/** The signs of a whole document, once: every rule looks for its roles in them. */
export function signsOfDocument(document: ReadDocument): string {
  const known = ofDocuments.get(document) ?? signsOf(document.text)
  ofDocuments.set(document, known)
  return known
}

export interface FoundQuote {
  /** The whole sentence in the words of the document, in one line. For a row of a table, the row. */
  sentence: string
  /** The words that were asked for, as the document writes them. */
  exact: string
  /** The sentence before it, when this one begins with "It" or "They" and says nothing alone. */
  before?: string
  /** Where the sentence stands in the text of the document. */
  from: number
  to: number
  block: Block
  /** For people: "page 3". */
  place: string
  /** The model named another block, and the words are only here. */
  elsewhere: boolean
}

export type QuoteProblem = 'too_short' | 'not_there' | 'at_several_places'

/** A document, ready to look up many quotes. */
export class QuoteBook {
  readonly #signs: Signs
  constructor(readonly document: ReadDocument) {
    const signs = empty()
    for (const block of document.blocks) { signs.skipped = true; addSigns(signs, document.text, block.from, block.to) }
    this.#signs = { text: signs.text.join(''), from: signs.from, to: signs.to }
  }

  /** Looks up a quote. `near` is the number of the block in which a model says that it read it. */
  find(quote: string, near?: number): FoundQuote | QuoteProblem {
    const wanted = signsOf(quote)
    if ((wanted.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < FEWEST_SIGNS) return 'too_short'
    const { text, from, to } = this.#signs
    const places: { from: number; to: number; block: Block }[] = []
    for (let at = text.indexOf(wanted); at !== -1 && places.length < MOST_PLACES; at = text.indexOf(wanted, at + 1)) {
      const place = { from: from[at]!, to: to[at + wanted.length - 1]! }
      if (this.#isWhole(place.from, place.to)) places.push({ ...place, block: blockAt(this.document, place.from)! })
    }
    if (places.length === 0) return 'not_there'
    // The end of a sentence can stand in the next block, so the one before counts too
    const there = near === undefined ? places[0] : (places.find(({ block }) => block.id === near) ?? places.find((one) => one.block.id < near && near <= blockAt(this.document, one.to - 1)!.id))
    if (!there && places.length > 1) return 'at_several_places'
    const { block, ...place } = there ?? places[0]!
    const sentence = this.#sentenceAround(place.from, place.to, block)
    const before = POINTS_BACK.test(sentence.sentence) && block.kind !== 'row' ? this.#before(sentence.from, block) : null
    return { ...sentence, exact: inOneLine(this.document.text.slice(place.from, place.to)), ...(before ? { before } : {}), block, place: placeOf(this.document, sentence.from, sentence.to), elsewhere: !there }
  }

  /** Whether the words at this place begin and end where a word or a number does. */
  #isWhole(from: number, to: number): boolean {
    const { text } = this.document
    const [first, last] = [text[from]!, text[to - 1]!]
    const [before, after] = [text.slice(Math.max(0, from - 2), from), text.slice(to, to + 2)]
    if (WORD.test(first) && WORD.test(before.at(-1) ?? '') && !UNSPACED.test(first)) return false
    if (WORD.test(last) && WORD.test(after[0] ?? '') && !UNSPACED.test(last)) return false
    if (DIGIT.test(first) && /[\p{N}][.,'’\p{Pd}\u2212]$/u.test(before)) return false
    return !(DIGIT.test(last) && /^[.,'’\p{Pd}\u2212]\p{N}/u.test(after))
  }

  #before(from: number, block: Block): string | null {
    const { text } = this.document
    let end = from
    while (end > block.from && /[\s"“„(]/.test(text[end - 1]!)) end--
    if (end - block.from < 8) return null
    const place = this.#sentenceAround(end - 2, end - 1, block)
    return place.to <= from && place.to > place.from ? place.sentence : null
  }

  #sentenceAround(from: number, to: number, first: Block): { sentence: string; from: number; to: number } {
    const { text, language } = this.document
    const last = blockAt(this.document, to - 1) ?? first
    const whole = first.kind === 'row' || first.kind === 'heading' ? { from: first.from, to: last.to } : { from: sentenceStart(text, first.from, from, language), to: sentenceEnd(text, to, last.to, language) }
    const place = whole.to - whole.from <= LONGEST_SENTENCE ? whole : { from, to }
    return { sentence: inOneLine(text.slice(place.from, place.to)), ...place }
  }
}

/** Words in one line, as a person reads them. */
export function inOneLine(text: string): string {
  return withoutStrange(text.replace(/\r\n?|\f/g, '\n'))
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/(\p{Ll})-[ \t]*\s*\n\s*(?=\p{Ll})/gu, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+•])\s+/, '')
    .replace(/^\[\^[^\]\s]+\]:\s*/, '')
    .replace(/\[\^[^\]\s]+\]|(?<!\s)\s*↑\s*$/g, '')
    .replace(/\*{1,3}|`+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Short forms before whose next word no sentence begins. */
const SHORT = /(?:^|[\s(])(?:\p{L}|e\.g|i\.e|z\.\s?B|d\.\s?h|u\.\s?a|o\.\s?ä|bzw|ggf|inkl|exkl|ca|mind|nr|art|abs|vgl|evtl|dr|mr|mrs|ms|prof|st|str|approx|incl|tel)\.$/iu
/** Short forms, and one word, that a sentence often ends with: "fees, taxes etc." */
const OFTEN_LAST = /(?:^|[\s(])(?:etc|usw|usf|min|max|no)\.$/iu
/** "14." can be the 14th of something, the number of an item of a list, or the end of "up to EUR 14." */
const NUMBER = /(?:^|[\s(])(\d{1,3})\.$/u
const OF_A_LIST = /(?:^|[.!?:;]["'”“’»)\]]*|(?<!\s)(?=\s*\n))(?<!\s)\s*$/u
const COUNTED = /(?:€|\$|£|§|(?<!\p{L})(?:eur|euro|usd|gbp|chf|nr\.|no\.|abs\.|absatz|ziffer|section|abschnitt))\s*$/iu
const MONTH = /^(?:jan(?:uar|uary)?|feb(?:ruar|ruary)?|märz|mar(?:ch)?|apr(?:il)?|mai|may|june?|juni|july?|juli|aug(?:ust)?|sept?(?:ember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cz](?:ember)?)$/iu
/** Words with a capital letter that begin a sentence, and that no number counts: "14. Januar" and "3. Mahnung", but "14. Der". */
const BEGINS = new Set(
  ('the a an if when where in on at for from to by with without all any each every it this these those they there then after before otherwise above below only no nobody one what who until unless as and but or ' +
    'der die das dem den des ein eine einen einem einer wenn falls bei beim im in für alle jede jeder jedes es sie er wir ab bis über unter nach vor danach dann darüber darunter sonst andernfalls dies diese dieser dieses nur kein keine wer was wo ist sind wird werden kann muss müssen zum zur mit ohne auch hier und oder aber erst liegt').split(' '),
)
/** There is no 32nd of a month: a larger number with a point ends a sentence. */
const LARGEST_DAY = 31

function isEnd(text: string, at: number, language: ReadDocument['language']): boolean {
  if (!/[.!?。！？]/.test(text[at]!)) return false
  if (/[。！？]/.test(text[at]!)) return true
  const after = /^["'”“’»)\]]*(\s+)(\S)?/.exec(text.slice(at + 1, at + 12))
  if (!after) return at + 1 >= text.length
  if (text[at] !== '.') return true
  const words = text.slice(Math.max(0, at - 40), at + 1)
  if (SHORT.test(words) || /\p{Ll}/u.test(after[2] ?? '')) return false
  const number = NUMBER.exec(words)
  if (!number && !OFTEN_LAST.test(words)) return true
  const next = /^[^\p{L}\p{N}]*(\p{N}|\p{L}+)/u.exec(text.slice(at + 1, at + 40))?.[1] ?? ''
  if (number) {
    const before = words.slice(0, number.index + number[0].length - number[1]!.length - 1)
    if (COUNTED.test(before)) return true
    // no list goes on to its 100th item, but a line of a PDF can begin with the "500." of "up to EUR 500."
    if (number[1]!.length < 3 && /\s/.test(text[at + 1]!) && OF_A_LIST.test(before) && !SHORT.test(before.trimEnd())) return false
    if (Number(number[1]) > LARGEST_DAY) return true
    if (MONTH.test(next)) return false
  }
  return !DIGIT.test(next) && (language === 'en' || BEGINS.has(next.toLowerCase()))
}

/** A new line that begins with a mark or is set in is a line of a list. */
const newItem = (text: string, at: number) => text[at] === '\n' && /^\n(?:[ \t]{2,}\S|\s*[-*•–]\s)/.test(text.slice(at, at + 12))

function sentenceStart(text: string, least: number, from: number, language: ReadDocument['language']): number {
  for (let at = from - 1; at >= least; at--) if (newItem(text, at) || (isEnd(text, at, language) && at < from - 1)) return skipSpace(text, at + 1, from)
  return skipSpace(text, least, from)
}

const skipSpace = (text: string, at: number, most: number): number => { while (at < most && /["'”’»)\]\s]/.test(text[at]!) && !(/["']/.test(text[at]!) && /\S/.test(text[at + 1] ?? '') && /\s/.test(text[at - 1] ?? ' '))) at++; return at }

function sentenceEnd(text: string, to: number, most: number, language: ReadDocument['language']): number {
  // a sentence in quotation marks or brackets ends before them
  let from = Math.max(0, to - 1)
  while (from > 0 && /["'”“’»)\]]/.test(text[from]!)) from--
  for (let at = from; at < most; at++) {
    if (at >= to && newItem(text, at)) return at
    if (isEnd(text, at, language)) { let end = at + 1; while (end < most && /["'”“’»)\]]/.test(text[end]!)) end++; return Math.max(end, to) }
  }
  return most
}
