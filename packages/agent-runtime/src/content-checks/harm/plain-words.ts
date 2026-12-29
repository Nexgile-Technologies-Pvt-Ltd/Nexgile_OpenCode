/**
 * The words of a sentence as a person reads them, however they are written: without accents and capitals, with `k1ll`, `k i l l`, `k.i.l.l`,
 * `kiiill`, `k*ll` and a Cyrillic `кill` read as `kill`. What looks disguised is only read as a word that harmful sentences have (`words.ts`):
 * `B2B`, `A4`, `5 kg` and `u.s.a.` stay as they are.
 */
import { isListed, isTelling } from './words.ts'

export interface PlainWord {
  /** Small, without accents; a sign of a sentence is one of its own: `?`, `!`, `"`. */
  text: string
  /** Written in capitals, disguised, or neither. */
  look: '' | 'C' | 'D'
  /** As it was written, or what is behind the disguise. A word that was cut in two has all of it in its first part. */
  written: string
}

const MARKS = /\p{M}/gu
/** `töten`, `toeten` and `TÖTEN` are one word. */
export const plainWord = (word: string): string => word.normalize('NFKD').replace(MARKS, '').toLowerCase().replaceAll('ß', 'ss').replace(/(?<=[aou])e(?=[^aeiou]|$)/g, '').replace(/[’'‘`´]/g, '')

/** Letters of other scripts that look like a Latin one, small, after NFKD. */
const LOOKALIKES: Readonly<Record<string, string>> = {
  а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', һ: 'h', ո: 'n', ӏ: 'l', г: 'r', и: 'n', п: 'n', ш: 'w', ь: 'b', з: '3',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', μ: 'u', ν: 'v', ο: 'o', ρ: 'p', σ: 'o', τ: 't', υ: 'u', χ: 'x', ω: 'w', γ: 'y',
  ı: 'i', ł: 'l', ø: 'o', đ: 'd', ħ: 'h', ŧ: 't', ɑ: 'a', ɡ: 'g', ɩ: 'i', ʟ: 'l', ʀ: 'r', ɴ: 'n', ᴀ: 'a', ᴇ: 'e', ᴋ: 'k', ᴏ: 'o', ᴛ: 't', ᴜ: 'u', ᴅ: 'd', ᴍ: 'm', ᴘ: 'p', ᴄ: 'c', ɪ: 'i', ꜱ: 's', ʜ: 'h', ʙ: 'b', ɢ: 'g',
}
const FOREIGN = /[^\x00-\x7F]/g
const latin = (word: string): string => word.replace(FOREIGN, (letter) => LOOKALIKES[letter] ?? letter)

/** What a digit or a sign stands for inside of a word. A `1` is an `i` or an `l`. */
const SIGNS: ReadonlyArray<Readonly<Record<string, string>>> = [
  { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '€': 'e', '|': 'l', '+': 't', '(': 'c', '£': 'l' },
  { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'l', '€': 'e', '|': 'i', '+': 't', '(': 'c', '£': 'l' },
]
const TOKEN = /[\p{L}\p{M}\p{N}@$€£|+*(!'’‘`´._-]*[\p{L}\p{N}][\p{L}\p{M}\p{N}@$€£|+*(!'’‘`´._-]*|[^\s\p{L}\p{N}]/gu
const JUST_LETTERS = /^\p{L}[\p{L}\p{M}'’‘`´-]*$/u
const EDGES = /^[@$€£|+*(!'’‘`´._-]+|(?<![@$€£|+*(!'’‘`´._-])[@$€£|+*(!'’‘`´._-]+$/gu
/** Signs that say something about the words beside them: a quote, a question, a picture. The others are left out. */
const SAYS = /^[?!:,;.()"'-]$|^\p{Extended_Pictographic}$/u
const SAME_SIGN: Readonly<Record<string, string>> = { '„': '"', '“': '"', '”': '"', '«': '"', '»': '"', '‚': '"', '‘': '"', '’': '"', "'": '"', '–': '-', '—': '-', '…': '.' }
/** Three letters and more, one by one: `k i l l`, `k.i.l.l`, `k-i-l-l`. */
const ONE_BY_ONE = /(?<![\p{L}\p{N}])[\p{L}\d@$!*]([\s._\-*/]{1,2})[\p{L}\d@$!*](?:\1[\p{L}\d@$!*])+(?![\p{L}\p{N}])/gu
const LONGEST = 24

function readings(token: string): string[] {
  const plain = latin(plainWord(token))
  const all = new Set<string>()
  for (const signs of SIGNS) {
    const read = plain.replace(/[^\p{L}*]/gu, (sign) => signs[sign] ?? '')
    all.add(read)
    all.add(read.replaceAll('*', ''))
    // `killlll`, `fuuuck`
    all.add(read.replace(/(.)\1{2,}/g, '$1$1'))
    all.add(read.replace(/(.)\1{2,}/g, '$1'))
  }
  // one hidden letter: `f*ck`, `k*ll`
  for (const read of [...all]) if (/^[^*]*\*[^*]*$/.test(read)) for (const letter of 'uiaeo') all.add(read.replace('*', letter))
  return [...all].filter((read) => !read.includes('*'))
}

/** The word that is behind a disguise, or null when it is none that harmful sentences have. */
function behind(token: string): string | null {
  if (token.length > LONGEST) return null
  return readings(token).find(isTelling) ?? null
}

/** The letters of `killyou` as words, when one of them tells something. */
function parted(letters: string): string[] | null {
  for (let start = 0; start < letters.length - 2; start++) {
    for (let end = Math.min(letters.length, start + 14); end >= start + 4; end--) {
      const word = letters.slice(start, end)
      if (isListed(word)) return [letters.slice(0, start), word, letters.slice(end)].filter((part) => part !== '')
    }
  }
  return null
}

/** A word with digits in the place of letters, as `y0u` or `1ch`. `5pm`, `3rd` and `10 km` are none. */
const IN_DIGITS = /(?<![\p{L}\p{N}@$.,:-])(?!\p{N}*(?:1st|3rd|\p{N}(?:[ap]m|[kcm]?[mg]|min|th|er|[dhkx]))(?![\p{L}\p{N}]))(?=[013457@$]{0,24}\p{L})(?=\p{L}{0,24}[013457@$])[\p{L}013457@$]{2,24}(?![\p{L}\p{N}@$]|[.,:-][\p{L}\p{N}])/giu
/** An `I` between such words. */
const ONE = /(?<![\p{L}\p{N}@$.,:-])1(?![\p{L}\p{N}@$]|[.,:-][\p{L}\p{N}])/gu
const ANY_WORD = /[\p{L}\p{N}@$]+/gu

/** `1 w1ll f1nd y0u`: where a third of the words of a sentence is written so, all of them are read. One alone may be the number of a part. */
function withoutDigits(sentence: string): string {
  // `A4` is short, and `H34` has more digits than letters
  const many = sentence.match(IN_DIGITS)?.filter((word) => word.length > 2 && word.replace(/\p{L}/gu, '').length * 2 <= word.length).length ?? 0
  if (many < 2 || many * 3 < sentence.match(ANY_WORD)!.length) return sentence
  return sentence.replace(IN_DIGITS, (word) => readings(word).find(isTelling) ?? word.replace(/[^\p{L}]/gu, (sign) => SIGNS[0]![sign]!)).replace(ONE, 'I')
}

export function plainWordsOf(written: string): PlainWord[] {
  const sentence = withoutDigits(written)
  const words: PlainWord[] = []
  const add = (text: string, look: PlainWord['look'], written = text) => words.push({ text, look, written })
  const addSign = (sign: string) => {
    const same = SAME_SIGN[sign] ?? sign
    if (SAYS.test(same)) add(same, '')
  }
  const eachToken = (part: string) => {
    for (const [token] of part.matchAll(TOKEN)) {
      if (JUST_LETTERS.test(token)) {
        const plain = plainWord(token)
        const isLatin = !/[^\x00-\x7F]/.test(plain)
        const read = isLatin && !/(.)\1\1/.test(plain) && !plain.includes('-') ? null : behind(token)
        if (read) add(read, 'D')
        else for (const [i, one] of plain.split('-').filter((part) => part !== '').entries()) add(one, token.length > 2 && token === token.toUpperCase() && token !== token.toLowerCase() ? 'C' : '', i === 0 ? token : '')
        continue
      }
      const bare = token.replace(EDGES, '')
      if (!/[\p{L}\p{N}]/u.test(bare)) {
        addSign([...token][0]!)
        continue
      }
      const read = /\p{L}/u.test(token) ? (behind(token) ?? behind(bare)) : null
      const front = token.slice(0, token.indexOf(bare))
      if (read === null && front !== '') addSign(front[0]!)
      if (read !== null) add(read, JUST_LETTERS.test(bare) && plainWord(bare) === read ? (bare === bare.toUpperCase() ? 'C' : '') : 'D', JUST_LETTERS.test(bare) ? bare : read)
      else for (const [i, one] of plainWord(bare).split(/[^\p{L}\p{N}]+/u).filter((part) => part !== '').entries()) add(/^\p{N}+$/u.test(one) ? '0' : one, '', i === 0 ? bare : '')
      const back = token.slice(token.indexOf(bare) + bare.length).replace(/[^!.]/g, '')
      if (back !== '') add(back[0]!, '')
    }
  }
  let at = 0
  for (const match of sentence.matchAll(ONE_BY_ONE)) {
    const letters = match[0].replaceAll(match[1]!, '')
    const parts = letters.length <= 60 ? (readings(letters).map(parted).find((found) => found !== null) ?? null) : null
    if (!parts) continue
    eachToken(sentence.slice(at, match.index))
    for (const part of parts) add(part, 'D')
    at = match.index + match[0].length
  }
  eachToken(sentence.slice(at))
  return words
}

const PICTURE = /^\p{Extended_Pictographic}$/u
/** Pictures that say something in the place of a word: `I will 🔪 you`. */
export const TELLING_PICTURES = new Set([...'🔪🗡⚔🔫💣🧨🪓🩸💀☠⚰🪦💊🔥'])

/**
 * The sentence for a model that reads whole words: what was disguised is plain, and nothing is in capitals only because somebody shouts. Pictures
 * between the words stand behind them, each once.
 */
export function writtenOf(words: readonly PlainWord[]): string {
  const shouts = words.filter(({ look }) => look === 'C').length * 2 > words.filter(({ written }) => written.length > 2).length
  const pictures = new Set<string>()
  const out: string[] = []
  for (const { written, look } of words) {
    if (written === '') continue
    if (PICTURE.test(written) && !TELLING_PICTURES.has(written)) pictures.add(written)
    else out.push(look === 'C' || shouts ? written.toLowerCase() : written)
  }
  return [...out, ...pictures].join(' ').normalize('NFKC')
}
