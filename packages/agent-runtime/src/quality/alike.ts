/**
 * Reasons that say the same in other words (EVA-4): a page shows "11 answers name no date" and not eleven sentences. A program finds them by the words that they share, so the same reasons
 * make the same groups each time, and nothing is asked of a model.
 */

/** Two reasons with so much in common belong together. */
const ALIKE = 0.4
/** So many letters of a word say what it is about, in German and in English: "Datum" and "Daten" stay apart, "sentence" and "sentences" do not. */
const STEM = 7
/** A longer reason is compared by its beginning. */
const MOST_WORDS = 60

/** The words of a reason, each once. A number is a number, whichever it is. */
export function wordsOf(text: string): ReadonlySet<string> {
  const words = text.normalize('NFKC').toLowerCase().match(/\p{N}+|[\p{L}\p{M}]+/gu) ?? []
  // languages without spaces between their words: a sentence is one word there, so its signs are compared
  const parts = words.flatMap((word) => (/^\p{N}/u.test(word) ? ['0'] : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(word) ? [...word] : [[...word].slice(0, STEM).join('')]))
  return new Set(parts.slice(0, MOST_WORDS))
}

export interface Group {
  /** The place of the reason that has the most in common with the others: it speaks for them. */
  first: number
  /** The places of all of them, with that one. */
  all: number[]
}

/** The groups with two or more, the largest first, and what is like nothing else. Words that stand in nearly every reason count little. */
export function groupAlike(texts: readonly string[]): { groups: Group[]; alone: number[] } {
  const words = texts.map(wordsOf)
  const times = new Map<string, number>()
  for (const its of words) for (const word of its) times.set(word, (times.get(word) ?? 0) + 1)
  const weight = new Map([...times].map(([word, count]) => [word, Math.log(1 + texts.length / count)]))
  const weightOf = (its: Iterable<string>): number => [...its].reduce((sum, word) => sum + weight.get(word)!, 0)
  const whole = words.map(weightOf)
  const near: number[][] = texts.map(() => [])
  for (const [a, first] of words.entries()) {
    for (let b = a + 1; b < words.length; b++) {
      const second = words[b]!
      const isSame = first.size === 0 && second.size === 0
      const both = isSame ? 0 : weightOf(first.size < second.size ? [...first].filter((word) => second.has(word)) : [...second].filter((word) => first.has(word)))
      if (!isSame && both / (whole[a]! + whole[b]! - both) < ALIKE) continue
      near[a]!.push(b)
      near[b]!.push(a)
    }
  }
  const left = new Set(texts.keys())
  const groups: Group[] = []
  while (left.size > 0) {
    let best = -1
    let most: number[] = []
    for (const at of left) {
      const its = near[at]!.filter((one) => left.has(one))
      if (its.length > most.length) [best, most] = [at, its]
    }
    if (best < 0) break
    const all = [best, ...most].toSorted((a, b) => a - b)
    for (const one of all) left.delete(one)
    groups.push({ first: best, all })
  }
  return { groups, alone: [...left] }
}
