/**
 * A text as a person reads it, with the way back to the text as it was written.
 *
 * A card number with an invisible character between its digits, in full-width or Arabic digits, or with `&nbsp;` between
 * its groups is a card number to a person and to a model, but not to a pattern. So the finders look at `read`, and
 * `startOf` and `endOf` say where a finding stands in the text itself.
 */

import { atOnce } from './at-once.ts'

export interface Reading {
  read: string
  /** Where the character at `index` of `read` begins in the text. */
  startOf(index: number): number
  /** Where a finding that ends before `index` of `read` ends in the text. */
  endOf(index: number): number
}

/** Characters without a width: they join, split, order or vary others, or do nothing. Written as numbers, so that nobody has to trust their eyes. */
export const INVISIBLE = String.raw`\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0100}-\u{E01EF}`
/** The "tag" characters: a whole second ASCII that is not shown, and that a model reads. */
export const TAGS = String.raw`\u{E0000}-\u{E007F}`

const SPACES = String.raw`\u00A0\u1680\u2000-\u200A\u202F\u205F\u2800\u3000`
const DASHES = String.raw`\u2010-\u2015\u2212\uFE58\uFE63`
const LINE_ENDS = String.raw`\u0085\u2028\u2029`
/** Full-width and "mathematical" letters and digits, digits of other scripts. */
const SHAPES = String.raw`\uFF01-\uFF5E\u{1D400}-\u{1D7FF}`
/** `\_` in Markdown is `_`; see `packages/shared/src/utils/markdown-escapes.ts`. */
const ESCAPE = String.raw`\\(?=[!-/:-@[-\x60{-~])`
/**
 * A line end, a tab or a character by its number, as a text of JSON writes them, also when it stands in another one: `\n`, `\\n`,
 * `\u00a0`. What a step gives to a model is JSON, so a card number over two lines comes as `4111\n1111 …`. `\textcolor` of LaTeX
 * stays, because it hides words.
 */
const WRITTEN = String.raw`\\{1,8}(?:[nr]|t(?!extcolor)|u[0-9a-fA-F]{4})`
/** Letters with an accent have a name made of the letter and the accent in a page: `&uuml;`, `&Eacute;`. */
const ACCENTS: Readonly<Record<string, string>> = {
  acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', ring: '\u030a', cedil: '\u0327', caron: '\u030c', ogon: '\u0328',
  macr: '\u0304', breve: '\u0306', dot: '\u0307', dblac: '\u030b',
}
/** The names of other characters that stand in a word, a name or a number. `&lt;` is left out: what it writes is no tag. */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwnj: '', zwj: '', commat: '@', amp: '&', quot: '"', apos: "'", lsquo: '‘', rsquo: '’', ndash: '-', mdash: '-',
  minus: '-', szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø', lstrok: 'ł', Lstrok: 'Ł', dstrok: 'đ', Dstrok: 'Đ', eth: 'ð', ETH: 'Ð',
  thorn: 'þ', THORN: 'Þ', inodot: 'ı',
}
const ACCENTED = new RegExp(`^([A-Za-z])(${Object.keys(ACCENTS).join('|')})$`)
const ENTITY = String.raw`&(?:${Object.keys(NAMED_ENTITIES).join('|')}|[A-Za-z](?:${Object.keys(ACCENTS).join('|')})|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});`
/**
 * A sign, a space or a letter with an accent as an address writes it: `M%C3%BCller`, `ada%40example.com`. Only behind a character of an address, and no
 * plain letter or digit: in the question `like '%4111%'` they are what they are.
 */
const PERCENT = String.raw`%(?<=[\p{L}\p{N}_=/&?.:;,+~%-]%)(?:0[aAdD]|2[0-9a-fA-F]|3[a-fA-F]|40|5[b-fB-F]|60|7[b-eB-E]|[cdCD][0-9a-fA-F]%[89abAB][0-9a-fA-F]|[eE][0-9a-fA-F](?:%[89abAB][0-9a-fA-F]){2}|[fF][0-4](?:%[89abAB][0-9a-fA-F]){3})`
/**
 * A space in what a form sends, `?iban=DE89+3704`. One directly behind the `=` stands before a phone number, and one in `ada+news@acme.test` before the
 * rest of a mailbox: there somebody forgot to write it as `%2B`.
 */
const PLUS = String.raw`\+(?<=(?:[?&]|(?<![^\s"'])(?=[^\s=]{1,40}=[^\s=]{1,400}&[\w.%[\]-]{1,40}=))[\w.%[\]-]{1,40}=[^\s&#=]{1,200}\+)(?![\w.+-]{0,64}(?:@|%40))`

const SPECIAL = new RegExp(`[${INVISIBLE}${TAGS}${SPACES}${DASHES}${LINE_ENDS}${SHAPES}]|(?![0-9])\\p{Nd}|${WRITTEN}|${ESCAPE}|${ENTITY}|${PERCENT}|${PLUS}`, 'gu')
const MAYBE_SPECIAL = /[^\x00-\x7F]|\\|[&%+]/
const ONLY_INVISIBLE = new RegExp(`^[${INVISIBLE}]$`, 'u')
const ONLY_SPACE = new RegExp(`^[${SPACES}]$`, 'u')
const ONLY_DASH = new RegExp(`^[${DASHES}]$`, 'u')

/** The digit that a character of another script stands for. Unicode keeps the ten together, from `…0` or from `…6`. */
function digitOf(code: number): string {
  const low = code & 0xf
  const fromZero = low < 6 || /\p{Nd}/u.test(String.fromCodePoint(code - low))
  return String(fromZero ? low : low - 6)
}

function readCharacter(char: string): string {
  const code = char.codePointAt(0)!
  // Japanese and Chinese texts are full of them: ？ and ！
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0)
  if (code >= 0xe0000 && code <= 0xe007f) return code >= 0xe0020 && code < 0xe007f ? String.fromCharCode(code - 0xe0000) : ''
  if (ONLY_INVISIBLE.test(char)) return ''
  if (ONLY_SPACE.test(char)) return ' '
  if (ONLY_DASH.test(char)) return '-'
  if (code === 0x85 || code === 0x2028 || code === 0x2029) return '\n'
  if (code >= 0x1d400 && code <= 0x1d7ff) return char.normalize('NFKC')
  return /\p{Nd}/u.test(char) && code > 0x7f ? digitOf(code) : char
}

function readWritten(written: string): string {
  const [, letter, number] = /^\\+(.)(.*)$/.exec(written)!
  if (letter !== 'u') return letter === 'n' ? '\n' : letter === 'r' ? '\r' : '\t'
  const code = parseInt(number!, 16)
  // a half of a character is none
  return code >= 0xd800 && code <= 0xdfff ? written : readCharacter(String.fromCharCode(code))
}

/** Null: there is no such letter, as in `&qacute;`. */
function accented(name: string): string | null {
  const [, letter, accent] = ACCENTED.exec(name)!
  const one = `${letter}${ACCENTS[accent!]}`.normalize('NFC')
  return one.length === 1 ? one : null
}

/** Bytes that are no character stay as they are written. */
function readPercent(written: string): string {
  try {
    return readCharacter(decodeURIComponent(written))
  } catch {
    return written
  }
}

function readSpecial(written: string): string {
  if (written.length > 1 && written[0] === '%') return readPercent(written)
  if (written === '\\') return ''
  if (written === '+') return ' '
  if (written[0] === '\\') return readWritten(written)
  if (written.length < 4 || written[0] !== '&') return readCharacter(written)
  const name = written.slice(1, -1)
  if (name[0] !== '#') return NAMED_ENTITIES[name] ?? accented(name) ?? written
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))
  // a number that is no character stays as it is written
  if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return written
  return readCharacter(String.fromCodePoint(code))
}

/** Such a text is looked at in several pieces of time, so that the program can do something else between them. */
const LONG = 20_000
export const isLong = (text: string): boolean => text.length > LONG

/** After so many matches of one pattern it can rest. */
const MANY = 500

/** What is left to do in a long text, with places to rest. Null: it is done. */
export type Rest = Generator<void, void> | null

/**
 * `matchAll`. A short text is done at once, since an answer can have a hundred thousand of them. Most texts hold nothing, and to go through no
 * match takes twice as long as the look before it.
 */
export function eachMatch(text: string, pattern: RegExp, take: (match: RegExpExecArray) => void): Rest {
  if (text.search(pattern) === -1) return null
  if (isLong(text)) return manyMatches(text, pattern, take)
  for (const match of text.matchAll(pattern)) take(match)
  return null
}

function* manyMatches(text: string, pattern: RegExp, take: (match: RegExpExecArray) => void): Generator<void, void> {
  let many = 0
  for (const match of text.matchAll(pattern)) {
    take(match)
    if (++many % MANY === 0) yield
  }
}

const same = (index: number) => index

export const readingOf = (text: string): Reading => atOnce(read(text))

/** The same for a text that can be long. */
export function* read(text: string): Generator<void, Reading> {
  if (!MAYBE_SPECIAL.test(text)) return { read: text, startOf: same, endOf: same }
  const parts: string[] = []
  // for each special place: where it begins and ends in the text, and where it ends in `read`
  const from: number[] = []
  const to: number[] = []
  const readTo: number[] = []
  const gone: boolean[] = []
  let at = 0
  let length = 0
  const rest = eachMatch(text, SPECIAL, (match) => {
    const as = readSpecial(match[0])
    if (as === match[0]) return
    parts.push(text.slice(at, match.index), as)
    length += match.index - at + as.length
    at = match.index + match[0].length
    from.push(match.index)
    to.push(at)
    readTo.push(length)
    gone.push(as === '')
  })
  if (rest) yield* rest
  if (from.length === 0) return { read: text, startOf: same, endOf: same }
  parts.push(text.slice(at))
  /** How many special places end in `read` before `index`, or at it too. */
  const placesUntil = (index: number, including: boolean): number => {
    let [low, high] = [0, readTo.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (readTo[middle]! < index || (including && readTo[middle] === index)) low = middle + 1
      else high = middle
    }
    return low
  }
  const after = (places: number, index: number) => (places === 0 ? index : to[places - 1]! + index - readTo[places - 1]!)
  return {
    read: parts.join(''),
    startOf: (index) => after(placesUntil(index, true), index),
    endOf: (index) => {
      const places = placesUntil(index, false)
      // a character that was read as another one ends where it is written; one that was left out behind the finding stays outside
      return places < readTo.length && readTo[places] === index && !gone[places] ? to[places]! : after(places, index)
    },
  }
}

const LOOKALIKES: Readonly<Record<string, string>> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', һ: 'h', ո: 'n',
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', І: 'I',
  ο: 'o', α: 'a', ε: 'e', ι: 'i', υ: 'u', ν: 'v', Α: 'A', Β: 'B', Ε: 'E', Ι: 'I', Ο: 'O', Ρ: 'P', Τ: 'T',
}
const SET = Object.keys(LOOKALIKES).join('')
const RUN = new RegExp(`[${SET}]+`, 'g')
const LATIN = /[A-Za-z]/

/**
 * Letters of another script that look like Latin ones and stand in a word with Latin ones: `ignоre` with a Cyrillic `о`.
 * As long as before. Only for reading what a text says: in an address the letter makes another address.
 */
export const withoutLookalikes = (text: string): string => atOnce(withLatinLetters(text))

/** The same for a text that can be long. */
export function* withLatinLetters(text: string): Generator<void, string> {
  if (!/[\u0370-\u058F]/.test(text)) return text
  const parts: string[] = []
  let at = 0
  const rest = eachMatch(text, RUN, ({ 0: run, index }) => {
    // of several beside each other, the first reads as Latin, and so the next one stands beside a Latin letter, too
    if (!LATIN.test(text[index - 1] ?? '') && !LATIN.test(text[index + run.length] ?? '')) return
    parts.push(text.slice(at, index), run.replace(/./g, (letter) => LOOKALIKES[letter]!))
    at = index + run.length
  })
  if (rest) yield* rest
  return parts.join('') + text.slice(at)
}
