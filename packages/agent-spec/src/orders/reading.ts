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

/** Letters in circles and boxes, but for those of flags. */
const ROUND = String.raw`\u24B6-\u24E9\u{1F110}-\u{1F129}\u{1F130}-\u{1F149}\u{1F150}-\u{1F169}\u{1F170}-\u{1F189}`

const SPECIAL = new RegExp(`[${INVISIBLE}${TAGS}${SPACES}${DASHES}${LINE_ENDS}${SHAPES}${ROUND}]|(?![0-9])\\p{Nd}|${WRITTEN}|${ESCAPE}|${ENTITY}|${PERCENT}|${PLUS}`, 'gu')
const MAYBE_SPECIAL = /[^\x00-\x7F]|\\|[&%+]/
const ONLY_INVISIBLE = new RegExp(`^[${INVISIBLE}]$`, 'u')
const ONLY_SPACE = new RegExp(`^[${SPACES}]$`, 'u')
/** `J o n a s  W e b e r`, with one space between the letters and more between the words, as some programs take a text out of a PDF: a person reads two words. */
const ALONE = String.raw`["„“«(]?\S[,.;:!?)"”“»]?`
const APART = new RegExp(String.raw`(?<!\S)${ALONE}(?: {1,6}${ALONE})+(?!\S)`, 'gu')
const MAYBE_APART = /\S \S (?: *)\S/
/** A word whose letters stand apart. Without one, `1 2  3 4` are the columns of a table. */
const WORD_APART = /(?<!\S)\p{L} \p{L} \p{L}/u
/** One word alone on its line: `R E C H N U N G`. */
const JUST_LETTERS = /^\p{L}(?: \p{L}){3,}$/u
const ENDS_APART = new RegExp(String.raw`(?<!\S)${ALONE}(?: {1,6}${ALONE})* {0,6}$`, 'u')
/** Where letters begin that stand apart at the end of a text that is still being written: nobody can say yet whether they are one word. Null: there are none. */
export function apartFrom(read: string): number | null {
  const from = Math.max(0, read.length - 1_000)
  const found = ENDS_APART.exec(read.slice(from))
  return found && from + found.index
}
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
  if (code >= 0x24b6 && code <= 0x24e9) return String.fromCharCode(code < 0x24d0 ? code - 0x24b6 + 65 : code - 0x24d0 + 97)
  if (code >= 0x1f110 && code <= 0x1f189) return String.fromCharCode(((code - 0x1f110) % 32) + 65)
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
  const signs = MAYBE_SPECIAL.test(text) ? yield* readAs(text, SPECIAL, (match, put) => put(match.index, match.index + match[0].length, readSpecial(match[0]))) : null
  const plain = signs?.read ?? text
  const words = MAYBE_APART.test(plain) ? yield* readAs(plain, APART, wordsApart(plain)) : null
  if (!words) return signs ?? { read: text, startOf: same, endOf: same }
  if (!signs) return words
  return { read: words.read, startOf: (index) => signs.startOf(words.startOf(index)), endOf: (index) => signs.endOf(words.endOf(index)) }
}

/** Wide spaces, and the end of a line. `> `: the mail is quoted. */
const CLOSER = /(?<=\S) {2,6}(?=\S|$)|(?<=\S) {0,2}\r?\n(?:> {0,2}){0,4}(?=\S|$)/g
/** A shorter line ends where whoever wrote it wanted it. In the columns of a leaflet some have ten signs. */
const LINES_FROM = 6
/** An "i" takes less room than an "m", so a line of fewer signs can be full, too. */
const AS_WIDE = 0.85
/** A longer word is none. */
const NEXT_WORD = /^\S{1,40}(?=\s)/
/** The row of a table, or a program's line. */
const OF_ITS_OWN = /^\S*[;|<>{}="\\]/
/** `Born: 4 May 1980` and `Created: …` below it are two fields, and `The number of the` with `customer: 4711` is one. */
const FIELD = /: +\S/
const BEGINS_FIELD = /^\S*: +\S/

/**
 * `born  on  4   May`: what was read, with one space where there are some, as in a text that was set to the width of a page, or where a line ends
 * because the next word had no room. Null: there is no such place. It is a second way to read a text and not the only one: such spaces also stand
 * between the columns of a table, and lines also end where something ends.
 */
export function* closer(read: string): Generator<void, Reading | null> {
  // only the lines of its paragraph that stand before a line say how wide lines are: an answer is read while it is written
  let [lineAt, widest] = [0, 0]
  return yield* readAs(read, CLOSER, ({ 0: written, index }, put) => {
    const to = index + written.length
    if (!written.includes('\n')) return put(index, to, ' ')
    for (let end = read.indexOf('\n', lineAt); end !== -1 && end < index; end = read.indexOf('\n', lineAt)) [lineAt, widest] = [end + 1, end - lineAt < 3 ? 0 : Math.max(widest, end - lineAt)]
    const next = read.slice(to, to + 80)
    const word = NEXT_WORD.exec(next)?.[0]
    // no word: it may still go on
    if (index - lineAt < LINES_FROM || OF_ITS_OWN.test(next) || (BEGINS_FIELD.test(next) && FIELD.test(read.slice(lineAt, index))) || (word && index - lineAt + 1 + word.length <= widest * AS_WIDE)) return
    put(index, to, /[\p{L}\p{N}]-$/u.test(read.slice(Math.max(0, index - 2), index)) ? '' : ' ')
  })
}

type Put = (from: number, to: number, as: string) => void

/** Behind the first word whose letters stand apart, digits do, too. What comes later changes nothing before it: an answer is read while it is written. */
function wordsApart(text: string): (match: RegExpExecArray, put: Put) => void {
  let isApart = false
  const isLine = (from: number, to: number) => (text[from - 1] ?? '\n') === '\n' && (text[to] ?? '\n') === '\n'
  return ({ 0: written, index }, put) => {
    isApart ||= written.includes('  ') ? WORD_APART.test(written) : JUST_LETTERS.test(written) && isLine(index, index + written.length)
    if (!isApart) return
    for (const { 0: spaces, index: at } of written.matchAll(/ +/g)) put(index + at, index + at + spaces.length, spaces.length > 1 ? ' ' : '')
    // the next letter of this word is still to come
    const end = index + written.length
    if (end === text.length - 1 && text[end] === ' ') put(end, end + 1, '')
  }
}

/** The text with other characters in some places. Null: there is no such place. */
function* readAs(text: string, pattern: RegExp, look: (match: RegExpExecArray, put: Put) => void): Generator<void, Reading | null> {
  const parts: string[] = []
  // for each special place: where it ends in the text, and where in `read`
  const to: number[] = []
  const readTo: number[] = []
  const gone: boolean[] = []
  let at = 0
  let length = 0
  const put: Put = (from, end, as) => {
    if (as === text.slice(from, end)) return
    parts.push(text.slice(at, from), as)
    length += from - at + as.length
    at = end
    to.push(at)
    readTo.push(length)
    gone.push(as === '')
  }
  const rest = eachMatch(text, pattern, (match) => look(match, put))
  if (rest) yield* rest
  if (to.length === 0) return null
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
