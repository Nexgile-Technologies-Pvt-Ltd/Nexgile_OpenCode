/**
 * Fonts that hold signs in place of letters. Word and Outlook write a smiley as the letter J in Wingdings, and a tick as "ü": who reads the letters alone reads
 * "Thank you J", and in a list of prices "ü" where the offer says yes.
 */

const WINGDINGS: Readonly<Record<string, string>> = {
  '!': '✏', '"': '✂', '(': '☎', ')': '✆', '*': '✉', 6: '⌛', A: '✌', C: '👍', D: '👎', E: '☜', F: '☞', G: '☝', H: '☟', I: '✋', J: '☺', K: '😐', L: '☹', N: '☠', R: '☼', T: '❄',
  l: '●', m: '❍', n: '■', o: '□', p: '□', q: '❑', r: '❒', t: '◆', u: '◆', v: '❖', w: '◆', x: '☒', '\u009f': '•', '¡': '○', '¤': '◉', '§': '▪', '¨': '□', '«': '★',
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
  '"': '∀', $: '∃', "'": '∋', '*': '∗', '-': '−', '@': '≅', '\\': '∴', '^': '⊥', '~': '∼', '\u00a0': '€',
  '¢': '′', '£': '≤', '¥': '∞', '§': '♣', '¨': '♦', '©': '♥', 'ª': '♠', '«': '↔', '¬': '←', '\u00ad': '↑', '®': '→', '¯': '↓', '²': '″', '³': '≥', '´': '×', 'µ': '∝', '¶': '∂', '·': '•', '¸': '÷', '¹': '≠', 'º': '≡', '»': '≈', '¼': '…',
  'Å': '⊕', 'Æ': '∅', 'Ç': '∩', 'È': '∪', 'É': '⊃', 'Ê': '⊇', 'Ì': '⊂', 'Í': '⊆', 'Î': '∈', 'Ï': '∉', 'Ð': '∠', 'Ñ': '∇', 'Ò': '®', 'Ó': '©', 'Ô': '™', 'Õ': '∏', 'Ö': '√', '×': '⋅', 'Ø': '¬', 'Ù': '∧', 'Ú': '∨',
  'Û': '⇔', 'Ü': '⇐', 'Ý': '⇑', 'Þ': '⇒', 'ß': '⇓', 'å': '∑', 'ò': '∫',
}
const FONTS: Readonly<Record<string, Readonly<Record<string, string>>>> = { wingdings: WINGDINGS, 'wingdings 2': WINGDINGS_2, 'wingdings 3': WINGDINGS_3, webdings: WEBDINGS, symbol: SYMBOL }

/** Who has written a whole sentence in such a font meant its words: nobody reads a sentence of signs. */
const MOST_SIGNS = 4

/** Bytes 0x80 to 0x9f are signs of their own in these fonts, and letters of Windows once somebody has read them as text. */
const BY_WINDOWS = new Map([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 32 }, (_, n) => 0x80 + n))].map((letter, n) => [letter, String.fromCharCode(0x80 + n)]))

/** The name of a font, or the list of a style sheet, of which the first counts. */
const fontOf = (said: string): string => (/^\s*(?:"([^"]*)"|'([^']*)'|([^,;"']*))/.exec(said)?.slice(1).find((name) => name !== undefined) ?? '').trim().toLowerCase()

export const isSignFont = (said: string): boolean => Object.hasOwn(FONTS, fontOf(said))

/** What a person sees of these letters in this font. Unchanged where the font has letters, and where nothing here knows the sign. */
export function signsIn(said: string, text: string): string {
  const signs = isSignFont(said) ? FONTS[fontOf(said)]! : null
  if (!signs || text.replace(/\s+/g, '').length > MOST_SIGNS) return text
  // Word writes its own number for a sign: the place in the font, from 0xf000 on
  return text.replace(/\S/gu, (sign) => {
    const code = sign.charCodeAt(0)
    const letter = code >= 0xf000 && code <= 0xf0ff ? String.fromCharCode(code & 0xff) : (BY_WINDOWS.get(sign) ?? sign)
    return (Object.hasOwn(signs, letter) ? signs[letter] : undefined) ?? sign
  })
}
