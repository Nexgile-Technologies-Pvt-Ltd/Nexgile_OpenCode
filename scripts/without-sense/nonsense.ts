/**
 * Writes texts that nobody means anything by: fingers that run over the keys of eleven kinds of keyboards, letters by chance, words whose letters
 * were thrown into another order. The model learns from them what stands against real sentences (`train.ts`).
 */
export type Random = () => number

/** The same numbers for the same seed. */
export function randomFrom(seed: number): Random {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}
const below = (random: Random, n: number): number => Math.floor(random() * n)
const pick = <T>(random: Random, some: ArrayLike<T>): T => some[below(random, some.length)]!

/** The rows of a keyboard, as they lie. */
const KEYBOARDS: Readonly<Record<string, readonly string[]>> = {
  english: ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'],
  german: ['qwertzuiopü', 'asdfghjklöä', 'yxcvbnm'],
  french: ['azertyuiop', 'qsdfghjklm', 'wxcvbn'],
  turkish: ['qwertyuıopğü', 'asdfghjklşi', 'zxcvbnmöç'],
  nordic: ['qwertyuiopå', 'asdfghjkløæ', 'zxcvbnm'],
  russian: ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю'],
  ukrainian: ['йцукенгшщзхї', 'фівапролджє', 'ячсмитьбю'],
  greek: ['ςερτυθιοπ', 'ασδφγηξκλ', 'ζχψωβνμ'],
  arabic: ['ضصثقفغعهخحجد', 'شسيبلاتنمكط', 'ئءؤرلاىةوزظ'],
  hebrew: ['קראטוןםפ', 'שדגכעיחלךף', 'זסבהנמצתץ'],
  hindi: ['ौैाीूबहगदजड', 'ोे्िुपरकतचट', 'ॆंमनवलसय'],
}
/** Most people have one of the first ones. */
const LIKELY = ['english', 'english', 'english', 'german', 'german', 'french', 'russian', ...Object.keys(KEYBOARDS)]

/** Fingers that run over the keys: mostly to a key beside the last one, often in the middle row. */
function runOverKeys(random: Random, rows: readonly string[], length: number): string {
  let row = random() < 0.65 ? 1 : below(random, rows.length)
  let at = below(random, rows[row]!.length)
  let out = ''
  const jump = random() * 0.6
  while (out.length < length) {
    out += rows[row]![at]
    const go = random()
    if (go < jump) at = below(random, rows[row]!.length)
    else at += random() < 0.72 ? 1 : random() < 0.5 ? -1 : -2
    if (random() < 0.12) row = below(random, rows.length)
    at = ((at % rows[row]!.length) + rows[row]!.length) % rows[row]!.length
  }
  return out
}

/** Two hands: a few keys that come again and again. */
function fewKeys(random: Random, rows: readonly string[], length: number): string {
  const all = rows.join('')
  const some = Array.from({ length: 3 + below(random, 4) }, () => pick(random, all))
  return Array.from({ length }, () => pick(random, some)).join('')
}

export function shuffled(random: Random, word: string): string {
  const letters = [...word]
  for (let i = letters.length - 1; i > 0; i--) {
    const j = below(random, i + 1)
    ;[letters[i], letters[j]] = [letters[j]!, letters[i]!]
  }
  return letters.join('')
}

/** Each sign of these is a word or a syllable of its own, and in another order they are other words. */
export const WITHOUT_SPACES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u

/** How many letters a word has. */
const wordLength = (random: Random): number => 3 + below(random, 5) + (random() < 0.35 ? below(random, 9) : 0)

/** Letters of real sentences, each as often as there, by its writing system. */
export interface Letters {
  /** All letters of some thousand sentences of one language, one after the other. */
  of(random: Random): string
}

/** `keys`: fingers on a keyboard. `letters`: letters by chance. `shuffled`: real words with their letters thrown into another order. */
export type Way = 'keys' | 'letters' | 'shuffled'

export function nonsense(random: Random, letters: Letters, realWords: () => readonly string[], only?: Way): string {
  const words = random() < 0.3 ? 1 : 1 + below(random, 9)
  const way = only === 'keys' ? random() * 0.7 : only === 'letters' ? 0.7 + random() * 0.18 : only === 'shuffled' ? 1 : random()
  const rows = KEYBOARDS[pick(random, LIKELY)]!
  const one = (): string => {
    if (way < 0.5) return runOverKeys(random, rows, wordLength(random))
    if (way < 0.6) return fewKeys(random, rows, wordLength(random) + 2)
    if (way < 0.7) return Array.from({ length: wordLength(random) }, () => pick(random, rows.join(''))).join('')
    if (random() < 0.05) return Array.from({ length: wordLength(random) }, () => String.fromCharCode(0x4e00 + below(random, 0x51a5))).join('')
    const from = letters.of(random)
    return Array.from({ length: wordLength(random) }, () => pick(random, from)).join('')
  }
  let out: string[]
  if (way > 0.88) {
    // the first and the last letter in their places can still be read
    out = realWords()
      .filter((word) => word.length > 3 && !WITHOUT_SPACES.test(word))
      .slice(0, 12)
      .map((word) => shuffled(random, word))
    if (out.length === 0) out = [runOverKeys(random, rows, 8)]
  } else out = Array.from({ length: words }, one)
  // a short one alone could be somebody's name
  if (out.join('').length < 5) out.push(runOverKeys(random, rows, 7))
  const between = random() < 0.85 ? ' ' : pick(random, [';', ',', '. ', '/', '-', '  '])
  const text = out.join(between)
  const look = random()
  return look < 0.1 ? text.toUpperCase() : look < 0.2 ? text[0]!.toUpperCase() + text.slice(1) : text
}
