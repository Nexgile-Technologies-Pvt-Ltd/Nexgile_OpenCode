/** How a text is found by somebody who looks for it: in the browser (`lookedFor`), and in a table of a database (`lookedForIn`). */

/**
 * Letters without a mark of their own in Unicode, which other keyboards write as another one (ς is the small sigma at the end of a word), and the
 * apostrophes, quotation marks and dashes that Word, a Mac and a PDF put in the place of those on a keyboard.
 */
const OTHER_SIGNS: Readonly<Record<string, string>> = {
  ß: 'ss', ø: 'o', đ: 'd', ł: 'l', ı: 'i', ς: 'σ',
  ...Object.fromEntries([...'’‘‚‛ʼʹʻ`′'].map((sign) => [sign, "'"])), ...Object.fromEntries([...'“”„‟'].map((sign) => [sign, '"'])), ...Object.fromEntries([...'‐‒–—―−'].map((sign) => [sign, '-'])),
}
const OTHER = new RegExp(`[${Object.keys(OTHER_SIGNS).join('')}]`, 'g')
/**
 * A text as somebody looks for it: what they type and what is there are compared in this form. So "muller", "MÜLLER" and the "Müller" of a PDF or
 * a Mac (with two signs for the "ü") find each other, and "o'brien" finds "O’Brien". It is not for what has to be told apart.
 */
export const lookedFor = (text: string): string => text.replaceAll('´', "'").normalize('NFKD').replace(/[\u0300-\u036f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g, '').toLowerCase().replace(OTHER, (sign) => OTHER_SIGNS[sign]!)

/** The vowels above and below the letters of Arabic and Hebrew, and the hamza on an alef: whoever types leaves them out. */
const VOWELS = '\\u0591-\\u05BD\\u05BF\\u05C1\\u05C2\\u05C4\\u05C5\\u05C7\\u0610-\\u061A\\u064B-\\u065F\\u0670'
const UNTYPED = new RegExp(`['${VOWELS}]`, 'g')
/**
 * A text as the words of a search are compared in a list: as `lookedFor` has it, and without what many people leave out, so that "oconnor" finds "O’Connor"
 * too. `holdsWords` of `apps/platform-api/src/text-search` is the same for a table of a database.
 */
export const wordForm = (text: string): string => lookedFor(text).replace(UNTYPED, '')

/** What can stand behind each letter and is not looked for: marks of their own, and signs that nobody sees. */
const BETWEEN = '[\\u0300-\\u036F\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF]*'
/** Only the signs of ASCII stand there as they are: a database with an older character set takes no text with a letter that it does not have. */
const quoted = (sign: string): string => {
  if (/[a-z0-9]/i.test(sign)) return sign
  const code = sign.codePointAt(0)!
  return code > 0xffff ? `\\U${code.toString(16).padStart(8, '0')}` : `\\u${code.toString(16).padStart(4, '0')}`
}
const oneOf = (signs: string): string => (signs.length === 1 ? quoted(signs) : `[${[...signs].map(quoted).join('')}]`)

let forms: Map<string, string> | null = null
/** Which signs are looked for as these letters: for "u" each one with a mark, for "ss" the "ß", and for "fi" the one sign that a PDF has for both. */
function formsOf(): Map<string, string> {
  if (forms) return forms
  forms = new Map()
  for (let code = 0x21; code < 0xfffe; code++) {
    if (code >= 0xd800 && code < 0xe000) continue
    const sign = String.fromCharCode(code)
    const as = lookedFor(sign)
    if (as !== sign && as !== '' && as.length <= 3) forms.set(as, (forms.get(as) ?? '') + sign)
  }
  return forms
}

/**
 * The same as a regular expression, for PostgreSQL (`name ~ …`): what is kept stays as it was written, and needs no column and no index of its
 * own. It takes as long as `ilike`. An empty text finds everything.
 */
export function lookedForIn(text: string): string {
  const all = formsOf()
  const letters = [...lookedFor(text)]
  const written: string[] = []
  for (let at = 0; at < letters.length; ) {
    const one = (letter: string): string => oneOf(letter + (all.get(letter) ?? ''))
    // two or three letters that one sign can stand for, the longest first
    const many = [3, 2].find((count) => at + count <= letters.length && all.has(letters.slice(at, at + count).join(''))) ?? 1
    written.push(many === 1 ? one(letters[at]!) : `(?:${waysOf(letters.slice(at, at + many), all).join('|')})`)
    at += many
  }
  const found = written.join(BETWEEN)
  return /^[\x00-\x7f]*$/.test(text) ? found : `(?:${found}|${asBytes(text)})`
}

/** For a database that knows no character set (SQL_ASCII): its texts are bytes, two for an "ü". There, such a letter is found as it was typed. */
const asBytes = (text: string): string => [...new TextEncoder().encode(text)].map((byte) => {
  const sign = String.fromCharCode(byte)
  return /[a-z]/i.test(sign) ? `[${sign.toLowerCase()}${sign.toUpperCase()}]` : quoted(sign)
}).join('')

/** Each way to write these few letters: "ffi" in three signs, in two or in one. */
function waysOf(letters: readonly string[], all: ReadonlyMap<string, string>): string[] {
  if (letters.length === 0) return ['']
  return letters.flatMap((_, last) => {
    const begun = letters.slice(0, last + 1)
    const signs = (begun.length === 1 ? begun[0]! : '') + (all.get(begun.join('')) ?? '')
    if (signs === '') return []
    return waysOf(letters.slice(last + 1), all).map((rest) => oneOf(signs) + (rest === '' ? '' : BETWEEN + rest))
  })
}
