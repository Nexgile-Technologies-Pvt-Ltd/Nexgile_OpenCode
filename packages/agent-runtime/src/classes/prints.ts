/**
 * Whether a text holds a part of another one, without keeping either (GRD-3): of every run of 12 words a number is made, and of each 5 runs beside each other the one
 * with the smallest number stands for them ("winnowing", Schleimer, Wilkerson and Aiken, 2003). So 16 words in a row that stand in both are always found, wherever the
 * lines break and whatever stands around them. Who has the key makes a digest of what stays, and only that is kept.
 */
const WORDS = 12
const BESIDE = 5
/** So many of one text at most, which are those of about 50,000 words. */
export const MOST_PRINTS = 20_000

const wordsOf = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** The runs of words that stand for these texts. A text with fewer than 12 words has none: such a sentence stands everywhere. */
export function printsOf(texts: Iterable<string>): string[] {
  const chosen = new Set<string>()
  for (const text of texts) {
    const words = wordsOf(text)
    const count = words.length - WORDS + 1
    if (count <= 0) continue
    const runs = Array.from({ length: count }, (_, at) => words.slice(at, at + WORDS).join(' '))
    const numbers = runs.map((run) => Bun.hash.wyhash(run))
    for (let from = 0; from === 0 || from + BESIDE <= count; from++) {
      let least = from
      // of two equal ones the last, as the next window has it too
      for (let at = from + 1; at < Math.min(from + BESIDE, count); at++) if (numbers[at]! <= numbers[least]!) least = at
      chosen.add(runs[least]!)
      if (chosen.size >= MOST_PRINTS) return [...chosen]
    }
  }
  return [...chosen]
}

/** Every text in a value, wherever it stands. */
export function* textsIn(value: unknown): Generator<string> {
  const open: unknown[] = [value]
  for (let i = 0; i < open.length; i++) {
    const one = open[i]
    if (typeof one === 'string') yield one
    else if (Array.isArray(one)) for (const entry of one as unknown[]) open.push(entry)
    else if (typeof one === 'object' && one !== null) for (const entry of Object.values(one)) open.push(entry)
  }
}
