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
 * Letters that look like Latin ones and are not, in words where nobody expects them: beside Latin letters (`pаypal`), or in a word of
 * such letters alone, such as `АВС-100`, when nothing else in the text is written in that alphabet. Each one once.
 */
export function lookAlikes(text: string): string[] {
  const others = text.match(OTHER)
  if (!others) return []
  // whoever writes Russian or Greek has other letters too
  const isOfThatAlphabet = others.some((letter) => !isLike(letter))
  const found = new Set<string>()
  for (const [word] of text.matchAll(WORDS)) {
    const own = (word.match(OTHER) ?? []).filter(isLike)
    if (own.length > 0 && (/\p{Script=Latin}/u.test(word) || !isOfThatAlphabet)) for (const letter of own) found.add(letter)
  }
  return [...found]
}
