/** The words of a text in any script. Japanese, Chinese and Thai have no spaces between them: there, a dictionary of the program says where they end. */
const SEGMENTS = new Intl.Segmenter(undefined, { granularity: 'word' })
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

/** In small letters, in the order of the text. */
export function wordsOf(text: string): string[] {
  const small = text.normalize('NFKC').toLowerCase()
  if (!WITHOUT_SPACES.test(small)) return small.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  return [...SEGMENTS.segment(small)].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment)
}

/** Letters that two words have at their beginning. */
function sharedStart(a: string, b: string): number {
  let at = 0
  while (at < a.length && at < b.length && a[at] === b[at]) at++
  return at
}

/** Fewer letters at the beginning make no form of the same word. */
const START = 4
/** What a word gets and loses in its forms: "returning" and "returns", "deliveries" and "delivery", "Rechnungen" and "Rechnung". */
const ENDINGS: ReadonlySet<string> = new Set(['', ...'s es e d ed er ers ing ings y ies ied ion ions ation ations ment ments n en em r t te ten ung ungen'.split(' ')])

/** How much two words are the same: 1 for the same, less for two forms of one ("return", "returned"), 0 for others. */
export function likeness(a: string, b: string): number {
  if (a === b) return 1
  const shared = sharedStart(a, b)
  return shared >= START && (shared >= 0.6 * Math.max(a.length, b.length) + 0.75 || (ENDINGS.has(a.slice(shared)) && ENDINGS.has(b.slice(shared)))) ? 0.6 : 0
}

/**
 * The beginning that this word and each form of it have, so that an index finds them all: "retu" for "returns". Among what begins like it are
 * other words, too, and `likeness` tells them apart. The word itself when it is too short to have forms.
 */
export function startOf(word: string): string {
  if (word.length < START) return word
  let at = Math.min(word.length, Math.ceil(0.6 * word.length + 0.75))
  for (let end = START; end < at; end++) if (ENDINGS.has(word.slice(end))) at = end
  return word.slice(0, Math.max(START, at))
}

/** Finds the words of a question among others. Each word is held only to those that begin like it, so a long question costs as much as a short one. */
export class Finder {
  private readonly words: string[]
  private readonly numbers: ReadonlyMap<string, number>
  private readonly byStart = new Map<string, number[]>()

  constructor(asked: readonly string[]) {
    this.words = [...new Set(asked)]
    this.numbers = new Map(this.words.map((word, number) => [word, number]))
    for (const [number, word] of this.words.entries()) {
      if (word.length < START) continue
      const start = word.slice(0, START)
      const others = this.byStart.get(start)
      if (others) others.push(number)
      else this.byStart.set(start, [number])
    }
  }

  get size(): number {
    return this.words.length
  }

  /** How often each word of the question, or another form of it, is among these, by its number. */
  countIn(words: readonly string[]): ReadonlyMap<number, number> {
    const found = new Map<number, number>()
    const add = (number: number, much: number) => void found.set(number, (found.get(number) ?? 0) + much)
    for (const word of words) {
      const same = this.numbers.get(word)
      if (same !== undefined) add(same, 1)
      if (word.length < START) continue
      for (const number of this.byStart.get(word.slice(0, START)) ?? []) {
        if (number === same) continue
        const much = likeness(this.words[number]!, word)
        if (much > 0) add(number, much)
      }
    }
    return found
  }
}
