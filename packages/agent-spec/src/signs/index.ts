/**
 * What a text holds that a person does not see, or takes for something else: signs without a picture, and letters of another alphabet that
 * look like Latin ones. Two different texts must never look the same to somebody who decides about them.
 */

import * as sets from './sets.ts'

export { lookedFor, lookedForIn, wordForm, wordsLookedForIn } from './looked.ts'

const UNSEEN = new RegExp(sets.UNSEEN, 'gu')
/** The flags of England, Scotland and Wales, the only ones that are written with tags. */
const FLAGS = String.raw`\u{1f3f4}\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f}`
/** One picture: with a tone of skin, as a coloured one, and joined to others. */
const PICTURE = String.raw`${sets.PICTURE}[\u{1f3fb}-\u{1f3ff}]?[\ufe0e\ufe0f]?`
/** Where such a sign belongs to what is written. */
const BELONGS = new RegExp(
  [FLAGS, String.raw`${PICTURE}(?:\u200d${PICTURE})*`, String.raw`[0-9#*]\ufe0f\u20e3`, String.raw`(?<=${sets.JOINED}${sets.MARK}*)[\u200c\u200d](?=${sets.JOINED})`, String.raw`(?<=${sets.MONGOLIAN})[\u180b-\u180d\u180f]`].join('|'), 'gu',
)

/**
 * A name, or another text of one line, in which everything can be seen, and every joiner is one that its people write: without it the name of
 * many a Persian or an Indian is another word, and a picture of a person at a desk is two.
 */
const LINE = new RegExp(String.raw`^(?:${FLAGS}|[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|(?<=${sets.JOINED}${sets.MARK}*)[\u200c\u200d](?=${sets.JOINED})|(?<=${PICTURE})\u200d(?=${PICTURE}))*$`, 'u')
export const isSeenLine = (text: string): boolean => LINE.test(text)

/** The text in parts. `isUnseen`: this part is one sign that nobody sees. A line break and a tab are none. */
export function partsOf(text: string): Array<{ text: string; isUnseen: boolean }> {
  const parts: Array<{ text: string; isUnseen: boolean }> = []
  const add = (one: string): void => {
    const last = parts.at(-1)
    if (one === '') return
    if (last && !last.isUnseen) last.text += one
    else parts.push({ text: one, isUnseen: false })
  }
  const split = (between: string): void => {
    let at = 0
    for (const { 0: sign, index } of between.matchAll(UNSEEN)) {
      if (sign === '\n' || sign === '\t') continue
      add(between.slice(at, index))
      parts.push({ text: sign, isUnseen: true })
      at = index + sign.length
    }
    add(between.slice(at))
  }
  // most texts have none
  if (text.search(UNSEEN) === -1) return text === '' ? [] : [{ text, isUnseen: false }]
  let at = 0
  for (const { 0: whole, index } of text.matchAll(BELONGS)) {
    split(text.slice(at, index))
    add(whole)
    at = index + whole.length
  }
  split(text.slice(at))
  return parts
}

const FROM_RIGHT = new RegExp(sets.FROM_RIGHT, 'u')
const DIRECTION = new RegExp(String.raw`(?<!${sets.OF_A_WORD})[\u200e\u200f\u061c]|[\u200e\u200f\u061c](?!${sets.OF_A_WORD})`, 'gu')
const BREAK = new RegExp(String.raw`(?<=${sets.WITHOUT_SPACES}${sets.MARK}*)\u200b(?=${sets.WITHOUT_SPACES})`, 'gu')
/** The form of a Chinese or Japanese letter, as in the name of a person. */
const FORM = new RegExp(String.raw`(?<=${sets.HAN})[\ufe00-\ufe02\u{e0100}-\u{e01ef}]`, 'gu')

/**
 * Those signs that have no reason to stand in a text that somebody wrote, with their place in it. A page marks more (`partsOf`), because
 * there two different values must never look the same. Here a text of any language is right as its people write it.
 */
export function strangeIn(text: string): Array<{ sign: string; at: number }> {
  const found: Array<{ sign: string; at: number }> = []
  let at = 0
  let home: Set<number> | null = null
  for (const part of partsOf(text)) {
    if (part.isUnseen) {
      home ??= new Set([...[BREAK, FORM].flatMap((pattern) => [...text.matchAll(pattern)]), ...linesFromRight(text)].map(({ index }) => index))
      if (!home.has(at)) found.push({ sign: part.text, at })
    }
    at += part.text.length
  }
  return found
}
/** The marks of direction in lines that have a letter of such a script. */
const linesFromRight = (text: string): Array<{ index: number }> =>
  [...text.matchAll(/.+/g)].flatMap(({ 0: line, index: start }) => (FROM_RIGHT.test(line) ? [...line.matchAll(DIRECTION)].map(({ index }) => ({ index: start + index })) : []))

/** The text without them, or with what `write` gives for each one. */
export function withoutStrange(text: string, write: (sign: string) => string = () => '', keep: (part: string) => string = (part) => part): string {
  const found = strangeIn(text)
  let from = 0
  const parts = found.map(({ sign, at }) => {
    const part = keep(text.slice(from, at))
    from = at + sign.length
    return part + write(sign)
  })
  return parts.join('') + keep(text.slice(from))
}

/** `U+202E` */
export const nameOfSign = (sign: string): string => `U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`

/** A name in Arabic or Hebrew that a page of ours holds in its place in a sentence, with two signs around it, and one more before it at the beginning (`@nexgile/ui/from-right`). */
const HELD = /(\u200e?\u2068[^\n\u2068\u2069]*\u2069)/

/**
 * The text with each sign that nobody sees written out by `write`: as `[U+202E]`. Two signs that hold such a name in its place stay as they are, so that
 * a sentence of ours can stand in another one; around a name that needs none they are written out like every other.
 */
export const written = (text: string, write: (sign: string) => string = (sign) => `[${nameOfSign(sign)}]`): string => {
  const plain = (part: string): string => partsOf(part).map((one) => (one.isUnseen ? write(one.text) : one.text)).join('')
  const held = (part: string): string => {
    const from = part.indexOf('\u2068') + 1
    return `${part.slice(0, from)}${plain(part.slice(from, -1))}\u2069`
  }
  return text.split(HELD).map((part, at) => (at % 2 === 1 && FROM_RIGHT.test(part) ? held(part) : plain(part))).join('')
}

/** The same for a name, in which a blank of another width looks like the one of the keyboard: `[U+00A0]rounds`. */
export const nameWritten = (name: string): string => written(name).replace(/[^\P{Zs} ]/gu, (blank) => `[${nameOfSign(blank)}]`)

/**
 * What a person sees in a text that they copied: without the strange signs, every blank as the one of the keyboard, every end of a line as
 * one, and each letter as one sign (a PDF and a Mac write "ü" as "u" and two dots).
 */
export const asSeen = (text: string): string => withoutStrange(text.replace(/\r\n?|[\u000b\u000c\u0085\u2028\u2029]/g, '\n')).replace(/\p{Zs}/gu, ' ').normalize('NFC')

/** The nought of the digits that other keyboards write: Arabic, Persian and Urdu, Hindi, Bengali, Thai. */
const NOUGHTS = [0x660, 0x6f0, 0x966, 0x9e6, 0xe50]
/**
 * A number, a day or a condition as another keyboard writes it, with the signs of the usual one: `１２．５`, `＞＝ １００`, `٣٫٥`. Whoever writes
 * Japanese gets them from the same keys, and sees no difference. Small digits (`m²`) are no digits here.
 */
export const asTyped = (text: string): string => text.replace(/[\uff01-\uff5e\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0e50-\u0e59\u066b\u066c]/g, (sign) => {
  const code = sign.charCodeAt(0)
  if (code >= 0xff01) return String.fromCharCode(code - 0xfee0)
  return sign === '٫' ? '.' : sign === '٬' ? ',' : String(code - NOUGHTS.find((nought) => code >= nought && code <= nought + 9)!)
})

/** A code out of an email or an app, as somebody types or pastes it: its digits, whatever stands between them and whatever the keyboard. */
export const digitsIn = (text: string): string => asTyped(text).replace(/\D/gu, '')

/** Two titles with the same `asRead` are one for whoever reads them: `Amount` and `amount `. */
export const asRead = (title: string): string => title.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase()

/** Letters that have the same picture as a Latin letter, in Cyrillic and in Greek. */
const LIKE_LATIN = 'аеорсухіјѕԁһԛԝӏАВЕКМНОРСТУХІЈЅԌԚԜӀοАΑΒΕΖΗΙΚΜΝΟΡΤΥΧϲϹϳͿ'
const WORDS = /[\p{L}\p{M}\p{N}]+/gu
const isLike = (letter: string): boolean => LIKE_LATIN.includes(letter)
const OTHER = /[\p{Script=Cyrillic}\p{Script=Greek}]/gu

/**
 * Words that hold a letter that looks like a Latin one and is none, where nobody expects it: beside Latin letters (`pаypal`), or in a word
 * of such letters alone, such as `АВС-100`, when nothing else in the text is written in that alphabet.
 */
export function wordsWithLookAlikes(text: string): Array<{ word: string; at: number; letters: string[] }> {
  const others = text.match(OTHER)
  if (!others) return []
  // whoever writes Russian or Greek has other letters too
  const isOfThatAlphabet = others.some((letter) => !isLike(letter))
  return [...text.matchAll(WORDS)].flatMap(({ 0: word, index: at }) => {
    const letters = [...new Set((word.match(OTHER) ?? []).filter(isLike))]
    return letters.length > 0 && (/\p{Script=Latin}/u.test(word) || !isOfThatAlphabet) ? [{ word, at, letters }] : []
  })
}

/** Their letters, each one once. */
export const lookAlikes = (text: string): string[] => [...new Set(wordsWithLookAlikes(text).flatMap(({ letters }) => letters))]
