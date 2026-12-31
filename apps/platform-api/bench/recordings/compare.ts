/** What was said beside what was written down: the share of the words, and of the time, that is right (README.md). */

/** One turn of a recording that `speak.ts` made. */
export interface Said {
  who: number
  /** In seconds. */
  start: number
  end: number
  text: string
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** `1,250` as it is said. Whether somebody writes a number as digits or as words is not a mistake. */
export function inWords(n: number): string {
  if (n < 20) return ONES[n]!
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${inWords(n % 100)}` : ''}`
  return `${inWords(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${inWords(n % 1000)}` : ''}`
}

/** The words alone, without capitals and punctuation. */
export const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[€$]\s?([\d,.]*\d)/g, '$1 euros')
    .replace(/\d{1,3}(?:,\d{3})+|\d+/g, (digits) => ` ${inWords(Number(digits.replaceAll(',', '')))} `)
    .replace(/[’']/g, "'")
    .match(/[\p{L}']+/gu) ?? []

export interface RightWords {
  said: number
  /** 1 without a mistake. A word that nobody said counts as a mistake too, so that it can be less than 0. */
  right: number
  other: number
  missing: number
  added: number
}

const [RIGHT, OTHER, MISSING, ADDED] = [0, 1, 2, 3]

/**
 * The fewest changes that make one text of the other, word by word. Three hours are 40,000 words beside 40,000: only the way is kept for each pair,
 * in one byte, and the costs of two rows.
 */
export function rightWords(saidText: string, writtenText: string): RightWords {
  const said = wordsOf(saidText)
  const written = wordsOf(writtenText)
  const wide = written.length + 1
  const ways = new Uint8Array((said.length + 1) * wide).fill(ADDED, 1, wide)
  let above = Uint32Array.from({ length: wide }, (_, j) => j)
  let here = new Uint32Array(wide)
  for (let i = 1; i <= said.length; i++) {
    here[0] = i
    ways[i * wide] = MISSING
    for (let j = 1; j < wide; j++) {
      const isRight = said[i - 1] === written[j - 1]
      const [both, up, left] = [above[j - 1]! + (isRight ? 0 : 1), above[j]! + 1, here[j - 1]! + 1]
      here[j] = Math.min(both, up, left)
      ways[i * wide + j] = here[j] === both ? (isRight ? RIGHT : OTHER) : here[j] === up ? MISSING : ADDED
    }
    ;[above, here] = [here, above]
  }
  const count = [0, 0, 0, 0]
  for (let [i, j] = [said.length, written.length]; i > 0 || j > 0; ) {
    const way = ways[i * wide + j]!
    count[way]!++
    if (way !== ADDED) i--
    if (way !== MISSING) j--
  }
  const [, other, missing, added] = count as [number, number, number, number]
  return { said: said.length, right: said.length === 0 ? 1 : 1 - (other + missing + added) / said.length, other, missing, added }
}

/** The share of the time in which somebody spoke that is written down with them. A written speaker is the person who spoke most of their time. */
export function rightSpeakers(said: readonly Said[], written: ReadonlyArray<{ start: number; end: number; who: string }>): number {
  const shared = new Map<string, Map<number, number>>()
  for (const line of written)
    for (const turn of said) {
      const both = Math.min(line.end, turn.end) - Math.max(line.start, turn.start)
      if (both <= 0) continue
      const of = shared.get(line.who) ?? new Map<number, number>()
      shared.set(line.who, of.set(turn.who, (of.get(turn.who) ?? 0) + both))
    }
  const right = [...shared.values()].reduce((sum, of) => sum + Math.max(...of.values()), 0)
  return right / said.reduce((sum, turn) => sum + turn.end - turn.start, 0)
}
