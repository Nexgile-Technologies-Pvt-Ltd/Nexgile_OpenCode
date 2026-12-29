/**
 * The words of two readings of the same page, made into one list. The engine is often sure of what is wrong, such as "28,240.76" for "29,240.76".
 * But it is wrong in another way when the letters have another size. So a word counts as sure only when both readings say the same.
 */

/** A word where one reading found it, in the dots of the level picture. */
export interface FoundWord {
  text: string
  x: number
  y: number
  w: number
  h: number
  /** 0 to 100, as the engine says it. */
  certainty: number
  /** The block and the line of the layout that it belongs to, both from 0 on. */
  block: number
  line: number
}

export interface PageWord extends FoundWord {
  /** Both readings found it, and both are certain enough. */
  isSure: boolean
  /** Only the second reading found it, which does not know the layout. */
  isLate: boolean
}

const WORD_LEVEL = '5'

/** From the table of the engine: a line for each word with block, paragraph, line, word, left, top, width, height, certainty and text. */
export function wordsOfTable(table: string, scale: number, from: { x: number; y: number }): FoundWord[] {
  const words: FoundWord[] = []
  const lines = new Map<string, number>()
  for (const row of table.split('\n')) {
    const [level, , block, paragraph, line, , x, y, w, h, certainty, ...text] = row.split('\t')
    const said = text.join(' ').trim()
    if (level !== WORD_LEVEL || said === '') continue
    const key = `${block} ${paragraph} ${line}`
    if (!lines.has(key)) lines.set(key, lines.size)
    words.push({ text: said.toWellFormed(), x: from.x + Number(x) / scale, y: from.y + Number(y) / scale, w: Number(w) / scale, h: Number(h) / scale, certainty: Number(certainty), block: Number(block), line: lines.get(key)! })
  }
  return words
}

/** Below that, one reading alone says it is a guess. */
const LEAST = 60
/** A number has no spelling that would show a mistake. */
const LEAST_OF_NUMBER = 75
/** What is less certain than that and stands in one reading alone is a speck, a border or the wood of the table. */
const NOISE = 45

/**
 * What both readings get wrong in the same way: a letter that looks like a digit ("DEO4", "DES6" for "DE06"), a comma with a speck above
 * it, and two letters for an umlaut ("fiir").
 */
const isMixedUp = (text: string): boolean => /[OoIl]\d|\d[OoIl](?!\p{L})|\d[SB]\d|ii|^\p{Lu}{2}(?:[OISB]\d|\d[OISB])$|\d;\d/u.test(text)
const hasDigit = (text: string): boolean => /\p{N}/u.test(text)
const leastFor = (text: string): number => (hasDigit(text) || !hasSign(text) ? LEAST_OF_NUMBER : LEAST)
const hasSign = (text: string): boolean => /[\p{L}\p{N}%€$£]/u.test(text)
/** A dash stands for "none", and "&", "+", "/" and a dot of a list stand between words. A drop on a number looks like another sign, such as "=". */
const isUsualSign = (text: string): boolean => /^[-–—−&+/•·:|]+$/u.test(text)
/** Without the marks around a word, which are small and get lost: `"14.` and `14`. Inside of a word they count (`1.450`), and so do a minus and a brace. */
const core = (text: string): string => text.replace(hasDigit(text) ? /^[^\p{L}\p{N}(+–−-]+|[^\p{L}\p{N})%–−-]+$/gu : /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
/** A quotation mark, a dash or a dot before a word that only one of the readings saw is a speck. */
const withoutSpeck = (text: string, other: string): string => (text.length > other.length && text.endsWith(other) ? other : text)

const middle = ({ y, h }: FoundWord): number => y + h / 2
function overlaps(a: FoundWord, b: FoundWord): boolean {
  const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  return across > 0.3 * Math.min(a.w, b.w) && Math.abs(middle(a) - middle(b)) < 0.6 * Math.max(a.h, b.h)
}

/** What the other reading has in the place of this word, and whether it is the same. */
function sameIn(word: FoundWord, others: readonly FoundWord[]): { is: boolean; there: FoundWord[] } {
  const there = others.filter((other) => overlaps(word, other)).sort((a, b) => a.x - b.x)
  const own = core(word.text)
  // the box of a word can reach over the next one
  const same = there.find(({ text }) => own !== '' && core(text) === own)
  if (same) return { is: true, there: [same] }
  const joined = there.map(({ text }) => text).join('')
  if (there.length > 0 && (own === core(joined) || word.text === joined)) return { is: true, there }
  // one reading has put two words together
  return { is: there.length === 1 && !hasDigit(own) && own.length >= 3 && there[0]!.w > word.w * 1.2 && there[0]!.text.includes(own), there }
}

/** One of the readings can see only a part of a word: whoever looks once more has to look at all of it. */
function around(words: readonly FoundWord[]): { x: number; y: number; w: number; h: number } {
  const [x, y] = [Math.min(...words.map((word) => word.x)), Math.min(...words.map((word) => word.y))]
  return { x, y, w: Math.max(...words.map((word) => word.x + word.w)) - x, h: Math.max(...words.map((word) => word.y + word.h)) - y }
}

/** Words that were not sure were looked at once more in two sizes, one line by itself. Null when that did not help. */
export function settledWords(words: readonly PageWord[], inSmallSize: readonly FoundWord[], inLargeSize: readonly FoundWord[]): PageWord[] | null {
  const [small, large] = [inSmallSize, inLargeSize].map((found) => found.filter(({ text }) => hasSign(text))) as [FoundWord[], FoundWord[]]
  const textOf = (found: readonly FoundWord[]): string => found.map(({ text }) => core(text)).join(' ')
  const [before, now] = [textOf(words), textOf(large)]
  const lessThanBefore = now.length < before.length && before.includes(now)
  if (now === '' || now !== textOf(small) || lessThanBefore) return null
  const [{ block, line }] = words as [PageWord]
  return large.map((word, i) => {
    const certainty = Math.max(word.certainty, small[i]!.certainty)
    return { ...word, block, line, certainty, isSure: certainty >= leastFor(word.text) && !isMixedUp(word.text), isLate: false }
  })
}

/** The box of a word can be too narrow: the "5" beside "5m" is in it already. */
const isPartOf = (word: FoundWord, other: FoundWord): boolean =>
  Math.abs(middle(word) - middle(other)) < 0.6 * other.h && ((other.text.startsWith(word.text) && Math.abs(other.x - word.x - word.w) < other.h) || (other.text.endsWith(word.text) && Math.abs(word.x - other.x - other.w) < other.h))

/**
 * Words where both readings of the page saw nothing: the place was looked at in two sizes, one line by itself. What only one of the looks says, or both
 * in another way, is there and not sure.
 */
export function lateWords(words: readonly PageWord[], inSmallSize: readonly FoundWord[], inLargeSize: readonly FoundWord[]): PageWord[] {
  const [small, large] = [inSmallSize, inLargeSize].map((found) => found.filter((word) => hasSign(word.text) && !words.some((other) => overlaps(word, other) || isPartOf(word, other)))) as [FoundWord[], FoundWord[]]
  const [block, line] = [Math.max(-1, ...words.map((word) => word.block)) + 1, Math.max(-1, ...words.map((word) => word.line)) + 1]
  const isSame = small.length === large.length && small.every(({ text }, i) => core(text) === core(large[i]!.text))
  return (large.length > 0 ? large : small).flatMap((word, i) => {
    const certainty = isSame ? Math.max(word.certainty, small[i]!.certainty) : Math.min(word.certainty, LEAST - 1)
    // a small picture looks like some letter, but seldom like a digit, and a digit counts
    if (!hasDigit(word.text) && certainty < LEAST_OF_NUMBER) return []
    return [{ ...word, block, line, certainty, isSure: isSame && certainty >= leastFor(word.text) && !isMixedUp(word.text), isLate: true }]
  })
}

/** `first` is the reading that knows the layout, `second` the one that looks for words anywhere. */
export function agreedWords(first: readonly FoundWord[], second: readonly FoundWord[]): PageWord[] {
  const words: PageWord[] = []
  const taken = new Set<FoundWord>()
  for (const word of first) {
    const { is, there } = sameIn(word, second)
    const certainties = [word, ...there].map(({ certainty }) => certainty)
    const best = there.length === 1 ? there[0]! : null
    if (is) {
      const certainty = Math.max(...certainties)
      const text = withoutSpeck(word.text, there.map((other) => other.text).join(''))
      if (hasSign(word.text) || certainty >= LEAST) words.push({ ...word, text, certainty, isSure: Math.min(...certainties) >= LEAST / 2 && certainty >= leastFor(word.text) && !isMixedUp(word.text) && (hasSign(word.text) || isUsualSign(word.text)), isLate: false })
    } else if (best && taken.has(best)) {
      // two pieces of one word: the whole of it is there already
    } else if (best && best.certainty > word.certainty + 10 && hasSign(best.text)) {
      taken.add(best)
      words.push({ ...best, ...around([word, best]), block: word.block, line: word.line, isSure: false, isLate: false })
    } else if (hasSign(word.text) && (there.length > 0 || word.certainty >= NOISE)) words.push({ ...word, isSure: false, isLate: false })
  }
  const [blocks, lines] = [Math.max(-1, ...first.map(({ block }) => block)) + 1, Math.max(-1, ...first.map(({ line }) => line)) + 1]
  for (const word of second) {
    const least = word.text.length < 3 && !hasDigit(word.text) ? LEAST_OF_NUMBER : NOISE
    if (!hasSign(word.text) || word.certainty < least || words.some((other) => overlaps(word, other))) continue
    words.push({ ...word, block: blocks + word.block, line: lines + word.line, isSure: false, isLate: true })
  }
  return words
}
