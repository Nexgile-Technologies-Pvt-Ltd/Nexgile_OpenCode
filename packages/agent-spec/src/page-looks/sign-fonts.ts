/**
 * Fonts that hold signs in place of letters. Word, Excel and Outlook write a smiley as the letter J in Wingdings, and a tick as "ü": who reads the letters alone
 * reads "Thank you J", and in a list of prices "ü" where the offer says yes.
 */

const WINGDINGS: Readonly<Record<string, string>> = {
  '!': '✏', '"': '✂', '(': '☎', ')': '✆', '*': '✉', 6: '⌛', A: '✌', C: '👍', D: '👎', E: '☜', F: '☞', G: '☝', H: '☟', I: '✋', J: '☺', K: '😐', L: '☹', N: '☠', R: '☼', T: '❄',
  l: '●', m: '❍', n: '■', o: '☐', p: '☐', q: '❑', r: '❒', t: '◆', u: '◆', v: '❖', w: '◆', x: '☒', '\u009f': '•', '¡': '○', '¤': '◉', '§': '▪', '¨': '☐', '«': '★',
  'Ø': '➢', 'ß': '←', 'à': '→', 'á': '↑', 'â': '↓', 'ã': '↖', 'ä': '↗', 'å': '↙', 'æ': '↘', 'ç': '←', 'è': '→', 'é': '↑', 'ê': '↓', 'ï': '⇦', 'ð': '⇨', 'ñ': '⇧', 'ò': '⇩', 'ó': '⇔',
  'û': '✗', 'ü': '✓', 'ý': '☒', 'þ': '☑',
}
const WINGDINGS_2: Readonly<Record<string, string>> = { O: '✗', P: '✓', Q: '☒', R: '☑', S: '☒', T: '☒', '\u0097': '●', '£': '☐' }
const WINGDINGS_3: Readonly<Record<string, string>> = { '}': '▶', '|': '◀' }
const WEBDINGS: Readonly<Record<string, string>> = { a: '✓', r: '✗', c: '□', g: '■', n: '●', 4: '▶' }

/** Letters of the Greeks, where the font has each at the place of one of ours. */
const GREEK = Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'].map((letter, at) => [letter, [...'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖαβχδεφγηιϕκλμνοπθρστυϖωξψζ'][at]!]))
const SYMBOL: Readonly<Record<string, string>> = {
  ...GREEK,
  // at the same place as in any font
  ...Object.fromEntries([...'!#%&()*+,./0123456789:;<=>?[]_{|}°±'].map((sign) => [sign, sign])),
  '"': '∀', $: '∃', "'": '∋', '-': '−', '@': '≅', '\\': '∴', '^': '⊥', '~': '∼', '\u00a0': '€',
  '¢': '′', '£': '≤', '¥': '∞', '§': '♣', '¨': '♦', '©': '♥', 'ª': '♠', '«': '↔', '¬': '←', '\u00ad': '↑', '®': '→', '¯': '↓', '²': '″', '³': '≥', '´': '×', 'µ': '∝', '¶': '∂', '·': '•', '¸': '÷', '¹': '≠', 'º': '≡', '»': '≈', '¼': '…',
  'Å': '⊕', 'Æ': '∅', 'Ç': '∩', 'È': '∪', 'É': '⊃', 'Ê': '⊇', 'Ì': '⊂', 'Í': '⊆', 'Î': '∈', 'Ï': '∉', 'Ð': '∠', 'Ñ': '∇', 'Ò': '®', 'Ó': '©', 'Ô': '™', 'Õ': '∏', 'Ö': '√', '×': '⋅', 'Ø': '¬', 'Ù': '∧', 'Ú': '∨',
  'Û': '⇔', 'Ü': '⇐', 'Ý': '⇑', 'Þ': '⇒', 'ß': '⇓', 'â': '®', 'ã': '©', 'ä': '™', 'å': '∑', 'ò': '∫',
}
/** People who make lists in Excel know it for its tick. */
const MARLETT: Readonly<Record<string, string>> = { a: '✓', b: '✓', r: '✗', h: '●', i: '●', n: '●' }
const DINGBATS: Readonly<Record<string, string>> = { '%': '☎', '3': '✓', '4': '✔', '5': '✕', '6': '✖', '7': '✗', '8': '✘', H: '★', l: '●', m: '❍', n: '■', o: '❏', p: '❐', q: '❑', r: '❒', u: '◆' }
/**
 * A sign by its number alone, where the font is no font of signs: another program has put its own font in place of it. Of Wingdings and Symbol the one of
 * which people use the sign, so `\uf06d` is the μ of "5 μm", and `\uf0fc` a tick and not a piece of a brace.
 */
const EITHER: Readonly<Record<string, string>> = { ...SYMBOL, ...Object.fromEntries([...'JovxûüýþàØ§¨'].map((letter) => [letter, WINGDINGS[letter]!])) }
const FONTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  wingdings: WINGDINGS, wingdings2: WINGDINGS_2, wingdings3: WINGDINGS_3, webdings: WEBDINGS, symbol: SYMBOL, marlett: MARLETT,
  zapfdingbats: DINGBATS, itczapfdingbats: DINGBATS, dingbats: DINGBATS, monotypesorts: DINGBATS,
}

/** Fonts of web pages, which a price list that was printed from a page brings along. Their signs have numbers that no letter has. */
const AWESOME: Readonly<Record<number, string>> = {
  0xf00c: '✓', 0xf00d: '✗', 0xf058: '✓', 0xf05d: '✓', 0xf057: '✗', 0xf05c: '✗', 0xf14a: '☑', 0xf046: '☑', 0xf096: '☐', 0xf0c8: '■', 0xf111: '●', 0xf10c: '○', 0xf005: '★', 0xf006: '☆',
  0xf095: '☎', 0xf0e0: '✉', 0xf061: '→', 0xf178: '→', 0xf164: '👍', 0xf165: '👎', 0xf067: '+', 0xf068: '−',
}
const MATERIAL: Readonly<Record<number, string>> = { 0xe5ca: '✓', 0xe876: '✓', 0xe86c: '✓', 0xe5cd: '✗', 0xe5c9: '✗', 0xe834: '☑', 0xe835: '☐', 0xe837: '◉', 0xe836: '○', 0xe838: '★', 0xe83a: '☆' }
const ofIcons = (font: string): Readonly<Record<number, string>> | null => (/awesome/.test(font) ? AWESOME : /material(?:icons|symbols)/.test(font) ? MATERIAL : /icon|glyph/.test(font) ? {} : null)

/** Numbers that Adobe has given to signs that stand in Symbol twice. */
const OF_ADOBE: Readonly<Record<string, string>> = { '\uf6d9': '©', '\uf6da': '®', '\uf6db': '™', '\uf8e8': '®', '\uf8e9': '©', '\uf8ea': '™' }

/** Who has written a whole sentence in such a font meant its words: nobody reads a sentence of signs. */
const MOST_SIGNS = 4

/** Bytes 0x80 to 0x9f are signs of their own in these fonts, and letters of Windows once somebody has read them as text. */
const BY_WINDOWS = new Map([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 32 }, (_, n) => 0x80 + n))].map((letter, n) => [letter, String.fromCharCode(0x80 + n)]))

/** The name of a font, or the list of a style sheet, of which the first counts. A PDF writes "ABCDEF+Wingdings-Regular", and "SymbolMT". */
const nameIn = (said: string): string =>
  (/^\s*(?:"([^"]*)"|'([^']*)'|([^,;"']*))/.exec(said)?.slice(1).find((name) => name !== undefined) ?? '').trim().replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[\s_-]/g, '').replace(/(?:regular|normal|mt)$/, '')

/** It is asked for each cell and each run, and a file has few fonts. */
const known = new Map<string, string>()
function fontOf(said: string): string {
  let name = known.get(said)
  if (name === undefined) {
    if (known.size >= 500) known.clear()
    known.set(said, (name = nameIn(said)))
  }
  return name
}

export const isSignFont = (said: string): boolean => Object.hasOwn(FONTS, fontOf(said))

/** A number that no alphabet has: who has put it there has chosen a sign. */
const OF_NOBODY = /[\ue000-\uf8ff]/
/** "●●●○○": five signs and two kinds. Who writes words has more kinds. */
function isFew(text: string): boolean {
  const kinds = new Set<string>()
  let length = 0
  for (const sign of text) {
    if (isNothing(sign)) continue
    length++
    kinds.add(sign)
    if (length > MOST_SIGNS && kinds.size > 2) return false
  }
  return true
}
/** A space says nothing, and a number of nobody is a sign in any case. */
const isNothing = (sign: string): boolean => sign.trim() === '' || OF_NOBODY.test(sign)
/** Whether these letters are not the same in every font. Quick for a long text, which many cells of a table can show. */
export const canBeSigns = (text: string): boolean => isFew(text) || OF_NOBODY.test(text)

/** Whether a font of signs is named somewhere in this text, or one of their numbers stands in it. Quick, and wrong only in saying yes. */
export const mayHoldSigns = (xml: string): boolean => /ding(?:s|bats)|symbol|marlett|monotype ?sorts|[\uf020-\uf0ff\uf6d9-\uf6db\uf8e8-\uf8ea]|&#(?:x[ef]|[56]\d{4})/i.test(xml)

/** A letter that has no place of its own in a font of signs, because Windows does not have it: "≤", "✓". The Greek "μ" may be the "µ" of Windows. */
const IS_SIGN = new RegExp(`[^μ\\0-\\u00ff\\ue000-\\uf8ff${[...BY_WINDOWS.keys()].join('')}]`)
/** Signs of Symbol that Windows has too, beside those at the same place in both. */
const ALSO_SIGNS = /^[ -@[-`{-~×÷±°¬µμ©]*$/
/**
 * Whether a PDF says itself which signs the letters of this font are. Some programs write the sign, and others the letter at its place in the font: "×" is
 * the sign, or the place of "⋅". `all`: what a page has in this font.
 */
export const isWrittenOut = (said: string, all: string): boolean => IS_SIGN.test(all) || (fontOf(said) === 'symbol' && ALSO_SIGNS.test(all))

/** A tick, a cross or a box. In front of the lines of a list they say which of them hold. Every other sign there is a point. */
export const isAnswer = (sign: string): boolean => /^[✓✔✕✖✗✘☑☒☐✅❌👍👎]\ufe0f?$/u.test(sign)

/**
 * What a person sees of these letters in this font. Unchanged where the font has letters, and where nothing here knows the sign.
 * `isForNumbers`: the program uses this font only for letters that have the number of a sign, and all others have another font.
 */
export function signsIn(said: string, text: string, isForNumbers = false): string {
  const font = fontOf(said)
  const own = Object.hasOwn(FONTS, font) ? FONTS[font]! : null
  const hasNumbers = OF_NOBODY.test(text)
  if (!own && !hasNumbers) return text
  const icons = own || !hasNumbers ? null : ofIcons(font)
  const isOfLetters = own !== null && !isForNumbers && isFew(text)
  return text.replace(/\S/gu, (sign) => {
    const code = sign.charCodeAt(0)
    if (icons) return icons[code] ?? sign
    if (Object.hasOwn(OF_ADOBE, sign)) return OF_ADOBE[sign]!
    // Word writes its own number for a sign: the place in the font, from 0xf000 on
    const isNumber = code >= 0xf000 && code <= 0xf0ff
    if (!isNumber && !isOfLetters) return sign
    const letter = isNumber ? String.fromCharCode(code & 0xff) : (BY_WINDOWS.get(sign) ?? sign)
    const signs = own ?? EITHER
    return (Object.hasOwn(signs, letter) ? signs[letter] : undefined) ?? sign
  })
}
