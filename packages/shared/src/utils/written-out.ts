/**
 * What a person says yes to, as it is: signs that nobody sees, or that turn the order of a line around, are written out (`\u{202e}`).
 * A command with such a sign reads differently than it runs, and the yes would be to something else.
 *
 * Two kinds stay where they belong to what is seen: the sign that joins letters or the parts of an emoji, and the one that chooses the
 * form of the sign before it, each after a letter or an emoji that is not of ASCII.
 */
const UNSEEN = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu
const UNSEEN_ONE = new RegExp(UNSEEN.source, 'u')
const PLAIN = /^[\x20-\x7e\n\t]*$/
/** Joins two letters or two parts of an emoji, or keeps them apart; and the forms of a sign */
const BELONGS = /[\u200c\u200d\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u
const SEEN = /[\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}]/u

/** The sign that ends at `at`. */
function before(text: string, at: number): string {
  const last = text[at - 1] ?? ''
  return /[\udc00-\udfff]/.test(last) ? text.slice(at - 2, at) : last
}

export function writtenOut(text: string): string {
  if (PLAIN.test(text)) return text
  const whole = text.replace(/\r\n/g, '\n')
  return whole.replace(UNSEEN, (sign, at: number) => {
    const one = before(whole, at)
    // The number keys: 1, the form, and the key around both
    if (sign === '\ufe0f' && whole[at + 1] === '\u20e3') return sign
    if (BELONGS.test(sign) && one > '\x7f' && (one === '\ufe0f' ? sign === '\u200d' : SEEN.test(one) && !UNSEEN_ONE.test(one))) return sign
    return `\\u{${sign.codePointAt(0)!.toString(16)}}`
  })
}
