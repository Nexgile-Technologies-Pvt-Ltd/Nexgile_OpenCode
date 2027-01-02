/**
 * How many text messages a text is (docs/agents/as-it-arrives.md#how-many-messages-a-text-is). The networks count, and each part is paid for. As long as all signs stand in one
 * small table of 1985 (3GPP TS 23.038, 6.2.1), 160 of them go into one message. One sign that does not stand there, such as "–", and only 70 do. What is
 * longer goes out in parts, and each of these has less room, because it says to which message it belongs. Pure: nothing is asked.
 */
/** One place each. */
const TABLE = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà')
/** Two places each. */
const TWO = new Set('^{}\\[~]|€\f')
/** What a model, a word processor and a web page write in the place of a sign that stands in the table. Nobody misses them on a telephone. */
const PLAIN: Readonly<Record<string, string>> = {
  '“': '"', '”': '"', '„': '"', '‟': '"', '«': '"', '»': '"', '″': '"', '‘': "'", '’': "'", '‚': "'", '‛': "'", '‹': "'", '›': "'", '′': "'", '`': "'", '´': "'",
  '–': '-', '—': '-', '‒': '-', '―': '-', '‐': '-', '‑': '-', '−': '-', '•': '-', '·': '-', '▪': '-', '…': '...', '×': 'x', '→': '->', '\t': ' ',
  '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ', '\u2002': ' ', '\u2003': ' ', '\u2007': ' ', '\u3000': ' ', '\u00ad': '', '\u200b': '', '\u200c': '', '\u200d': '', '\u2060': '', '\ufeff': '', '\u200e': '', '\u200f': '',
}
/** A picture between words, with all that belongs to it. Nothing stands in its place. */
const PICTURE = /\p{Extended_Pictographic}[\p{Emoji_Modifier}\ufe0f\u20e3]*(?:\u200d\p{Extended_Pictographic}[\p{Emoji_Modifier}\ufe0f]*)*|\p{Regional_Indicator}{2}|[#*\d]\ufe0f?\u20e3/gu

export interface TextMessages {
  /** So many are paid for. */
  are: number
  /** So many it would be with the signs of the table in the place of those in `signs`. */
  could: number
  /** The signs because of which it is more, each once, as they stand there. A letter that the language needs is none. */
  signs: string[]
  /** How long the text is, as the networks count. */
  length: number
}

export function messagesOf(text: string): TextMessages {
  const { are, length } = count(text)
  const signs: string[] = []
  const note = (sign: string): void => void (signs.includes(sign) || signs.push(sign))
  const plain = [...text.replace(PICTURE, (sign) => (fits(sign) ? sign : (note(sign), '')))].map((sign) => {
    if (fits(sign) || !Object.hasOwn(PLAIN, sign)) return sign
    note(sign)
    return PLAIN[sign]!
  }).join('')
  const could = count(plain).are
  return could < are ? { are, could, signs, length } : { are, could: are, signs: [], length }
}
/** What stands in the place of a sign. Empty: nothing does. */
export const plainOf = (sign: string): string => (Object.hasOwn(PLAIN, sign) ? PLAIN[sign]! : '')

const fits = (text: string): boolean => [...text].every((sign) => TABLE.has(sign) || TWO.has(sign))

function count(text: string): { are: number; length: number } {
  const isInTable = fits(text)
  const sizes = [...text].map((sign) => (isInTable ? (TWO.has(sign) ? 2 : 1) : sign.length))
  const length = sizes.reduce((sum, size) => sum + size, 0)
  const [alone, part] = isInTable ? [160, 153] : [70, 67]
  if (length <= alone) return { are: 1, length }
  // a sign of two places is never cut in the middle
  let [are, room] = [1, part]
  for (const size of sizes) {
    if (size > room) [are, room] = [are + 1, part]
    room -= size
  }
  return { are, length }
}
