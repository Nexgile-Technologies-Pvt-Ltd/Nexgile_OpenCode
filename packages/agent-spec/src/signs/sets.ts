/**
 * The sets of signs that `index.ts` works with, as the inside of a pattern with the flag `u`. The kit for Python has the same ones as a
 * table (`scripts/python-kit-signs.ts`): its own knowledge of Unicode is older, and it does not know every property.
 */

const scripts = (...names: string[]): string => names.map((name) => String.raw`\p{Script=${name}}`).join('')

/**
 * Signs that change the direction, have no width, or have no picture: a control sign, half a character, a filler, a second alphabet of
 * tags, a place that Unicode has given to nobody. U+2800 and U+FFFC are blank, although Unicode calls them signs with a picture.
 */
export const UNSEEN = String.raw`[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\ufffc]`
/** Scripts whose letters are written with the two joiners: without them it is another word. */
export const JOINED = `[${scripts('Arabic', 'Syriac', 'Mongolian', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Khmer', 'Myanmar', 'Tibetan')}]`
/** Where words stand without a space, U+200B says where a line may break. */
export const WITHOUT_SPACES = `[${scripts('Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan', 'Han', 'Hiragana', 'Katakana')}]`
/** Hebrew, Arabic and others that are written from right to left. There a mark of direction puts a comma or a number at its place. */
export const FROM_RIGHT = `[${scripts('Hebrew', 'Arabic', 'Syriac', 'Thaana', 'Nko')}]`
/** A letter or a number of another alphabet: a mark of direction does not belong within such a word. */
export const OF_A_WORD = String.raw`(?!${FROM_RIGHT})[\p{L}\p{N}]`
export const MARK = String.raw`\p{M}`
export const PICTURE = String.raw`\p{Extended_Pictographic}`
export const MONGOLIAN = String.raw`\p{Script=Mongolian}`
export const HAN = String.raw`\p{Script=Han}`
