/**
 * Two ways to write one word, as one. A customer "Müller" is "Mueller" in a system that knows no umlauts, "MULLER" in one that takes the dots away, and "Παπαδόπουλος" is
 * "Papadopoulos" where somebody typed it with Latin letters. Pure.
 */

const WRITTEN_OUT: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', æ: 'ae', ø: 'oe', œ: 'oe', þ: 'th', ð: 'd', đ: 'd', ł: 'l', ı: 'i', ħ: 'h', ŋ: 'n' }
/** Where somebody has left the dots away. What has no dots is written out here too. */
const WITHOUT_DOTS: Readonly<Record<string, string>> = { ...WRITTEN_OUT, ä: 'a', ö: 'o', ü: 'u', ø: 'o' }

/** As passports write them (ELOT 743 for Greek, ICAO 9303 for the others), two letters that are one sound first. */
const GREEK: ReadonlyArray<readonly [RegExp, string]> = [[/ου/g, 'ou'], [/αυ(?=[θκξπστφχψ]|$)/g, 'af'], [/αυ/g, 'av'], [/ευ(?=[θκξπστφχψ]|$)/g, 'ef'], [/ευ/g, 'ev'], [/γγ/g, 'ng'], [/γξ/g, 'nx'], [/γχ/g, 'nch'], [/(?<!\p{L})μπ/gu, 'b']]
const ONE_LETTER: Readonly<Record<string, string>> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'i', і: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
}
/** One letter of Arabic in the forms that are typed for each other, without the signs for vowels. */
const ARABIC: Readonly<Record<string, string>> = { أ: 'ا', إ: 'ا', آ: 'ا', ٱ: 'ا', ى: 'ي', ئ: 'ي', ؤ: 'و', ة: 'ه', ک: 'ك', ی: 'ي', ـ: '' }

const SPECIAL = new RegExp(`[${Object.keys(WRITTEN_OUT).join('')}]`, 'gu')
const OTHER_SCRIPT = /[\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}]/u
const ONLY_LATIN = /^[a-z0-9 ]*$/

/** Digits of any script as 0 to 9. */
const digitsOf = (text: string): string => text.replace(/[^\P{Nd}0-9]/gu, (sign) => {
  // the digits of a script stand beside each other, and its zero is the one whose ten followers are digits too
  const code = sign.codePointAt(0)!
  let zero = code
  while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--
  return String((code - zero) % 10)
})

function letters(text: string, special: Readonly<Record<string, string>>): string {
  // marks on Greek and Cyrillic letters are gone first, so that a pair of letters is found in spite of its accent. The two dots that part them stay a sign
  let plain = text.replace(SPECIAL, (letter) => special[letter]!).normalize('NFD').replace(/\p{M}+/gu, '')
  if (!OTHER_SCRIPT.test(plain)) return plain
  for (const [pair, latin] of GREEK) plain = plain.replace(pair, latin)
  return plain.replace(/[\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}]/gu, (letter) => ONE_LETTER[letter] ?? ARABIC[letter] ?? letter)
}

/** Small letters, one form for each sign, digits as 0 to 9. What was cut in pieces by the system before stays as it is. */
export const even = (text: string): string => digitsOf(text.normalize('NFKC').toLowerCase().normalize('NFC'))

/** An even word with umlauts written out, without accents, in Latin letters where there is a rule for its script. */
export const written = (word: string): string => (ONLY_LATIN.test(word) ? word : letters(word, WRITTEN_OUT))
/** The same where somebody has left the dots away: "müller" as "muller". */
export const bare = (word: string): string => (ONLY_LATIN.test(word) ? word : letters(word, WITHOUT_DOTS))

/** A word in both ways. They are the same for most. */
export interface Word {
  written: string
  bare: string
  /** It goes on: "Masch." with its full stop, or the last word of a name that did not fit into its field. */
  isCut?: true
}
const KEPT_WORDS = 50_000
const known = new Map<string, Word>()
/** Names repeat, so what was worked out for one is kept for the next, in this process alone. */
export function wordOf(text: string): Word {
  const before = known.get(text)
  if (before) return before
  const word = { written: written(text), bare: bare(text) }
  if (known.size >= KEPT_WORDS) known.clear()
  known.set(text, word)
  return word
}
/** "Gebäude" is "gebaeude" here and "gebaude" there. Short names stay apart: "Bauer" and "Baur" are two. */
const withoutSigns = (word: string): string => word.replace(/([aou])e/g, '$1')
export const isSameWord = (a: Word, b: Word): boolean => a.written === b.written || a.bare === b.bare
  || (Math.abs(a.written.length - b.written.length) <= 2 && Math.min(a.written.length, b.written.length) >= 6 && a.written.length !== b.written.length && withoutSigns(a.written) === withoutSigns(b.written))

/** How many letters have to be changed, put in, taken out or swapped with their neighbour. Above `most` it is `most + 1`. */
export function lettersApart(a: string, b: string, most: number): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > most) return most + 1
  let [twoBefore, before, now] = [new Array<number>(b.length + 1).fill(0), Array.from({ length: b.length + 1 }, (_, at) => at), new Array<number>(b.length + 1).fill(0)]
  for (let i = 1; i <= a.length; i++) {
    now[0] = i
    let least = i
    for (let j = 1; j <= b.length; j++) {
      const same = a.charCodeAt(i - 1) === b.charCodeAt(j - 1)
      let steps = Math.min(before[j]! + 1, now[j - 1]! + 1, before[j - 1]! + (same ? 0 : 1))
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) steps = Math.min(steps, twoBefore[j - 2]! + 1)
      now[j] = steps
      if (steps < least) least = steps
    }
    if (least > most) return most + 1
    ;[twoBefore, before, now] = [before, now, twoBefore]
  }
  return Math.min(before[b.length]!, most + 1)
}

/** Words that differ by a slip of the hand: one letter of four to seven, two of eight and more. Shorter ones are other words, and so are two numbers. */
export function isSlip(a: string, b: string): boolean {
  const length = Math.min(a.length, b.length)
  if (length < 4 || /\d/.test(a) || /\d/.test(b)) return false
  return lettersApart(a, b, length < 8 ? 1 : 2) <= (length < 8 ? 1 : 2)
}
