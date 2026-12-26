/**
 * What a text holds that a person does not see, or takes for something else: signs without a picture, and letters of another alphabet that
 * look like Latin ones. Two different texts must never look the same to somebody who decides about them.
 */

/**
 * Signs that change the direction, have no width, or have no picture: a control sign, half a character, a filler, a second alphabet of
 * tags, a place that Unicode has given to nobody. U+2800 and U+FFFC are blank, although Unicode calls them signs with a picture.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\ufffc]/gu

/** Scripts whose letters are written with the two joiners: without them it is another word. */
const JOINED = [
  'Arabic', 'Syriac', 'Mongolian', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Khmer', 'Myanmar', 'Tibetan',
].map((script) => String.raw`\p{Script=${script}}`).join('')
/** The flags of England, Scotland and Wales, the only ones that are written with tags. */
const FLAGS = String.raw`\u{1f3f4}\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f}`
/** One picture: with a tone of skin, as a coloured one, and joined to others. */
const PICTURE = String.raw`\p{Extended_Pictographic}[\u{1f3fb}-\u{1f3ff}]?[\ufe0e\ufe0f]?`
/** Where such a sign belongs to what is written. */
const BELONGS = new RegExp(
  [FLAGS, String.raw`${PICTURE}(?:\u200d${PICTURE})*`, String.raw`[0-9#*]\ufe0f\u20e3`, String.raw`(?<=[${JOINED}]\p{M}*)[\u200c\u200d](?=[${JOINED}])`, String.raw`(?<=\p{Script=Mongolian})[\u180b-\u180d\u180f]`].join('|'), 'gu',
)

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

/** Where words stand without a space, U+200B says where a line may break. */
const WITHOUT_SPACES = '[' + ['Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan', 'Han', 'Hiragana', 'Katakana'].map((script) => String.raw`\p{Script=${script}}`).join('') + ']'
/** Hebrew, Arabic and others that are written from right to left. There a mark of direction puts a comma or a number at its place. */
const RIGHT = String.raw`\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}`
const FROM_RIGHT = new RegExp(`[${RIGHT}]`, 'u')
/** Not within a word of another alphabet. */
const OF_A_WORD = String.raw`(?![${RIGHT}])[\p{L}\p{N}]`
const DIRECTION = new RegExp(String.raw`(?<!${OF_A_WORD})[\u200e\u200f\u061c]|[\u200e\u200f\u061c](?!${OF_A_WORD})`, 'gu')
const BREAK = new RegExp(String.raw`(?<=${WITHOUT_SPACES}\p{M}*)\u200b(?=${WITHOUT_SPACES})`, 'gu')
/** The form of a Chinese or Japanese letter, as in the name of a person. */
const FORM = /(?<=\p{Script=Han})[\ufe00-\ufe02\u{e0100}-\u{e01ef}]/gu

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

/** The text with each sign that nobody sees written out by `write`: as `[U+202E]`. */
export const written = (text: string, write: (sign: string) => string = (sign) => `[${nameOfSign(sign)}]`): string => partsOf(text).map((part) => (part.isUnseen ? write(part.text) : part.text)).join('')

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
