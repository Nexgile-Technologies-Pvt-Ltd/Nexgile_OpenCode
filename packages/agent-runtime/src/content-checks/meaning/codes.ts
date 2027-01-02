/**
 * Numbers that a program has made: the id of a run, a commit, the digest of a file. They say nothing about anybody, but the small models read them in pieces, and
 * `22c` at the end of one looks like the number of a house. One id of sixty lost its end to "[address 1 …]", and a start whose case has its id as the key was refused.
 *
 * Only what has no letter behind F counts as one. In the keys of other systems (`01ARZ3NDEKTSV4RRFFQ69G5FAV`) any word can stand, and there a find stays.
 */
import { type LabelledValue, labelledIn } from './labels.ts'

/** A UUID; or so many digits and letters without a break, in which they take turns at least twice: `9bd9823fcb`, but not `ada1985`. */
const CODE = /(?<![\p{L}\p{N}])(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}|(?=\d+[a-f]+\d|[a-f]+\d+[a-f])[0-9a-f]{7,128}|(?=\d+[A-F]+\d|[A-F]+\d+[A-F])[0-9A-F]{7,128})(?![\p{L}\p{N}])/gu

interface Place {
  start: number
  end: number
}

/** The finds without those inside of a code. What begins or ends in one loses that piece. A whole code stays found where a word says whose it is: `user: 01a2…`. */
export function outsideCodes<Find extends Place>(text: string, found: readonly Find[]): Find[] {
  if (found.length === 0) return []
  const codes = [...text.matchAll(CODE)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
  if (codes.length === 0) return [...found]
  let labels: LabelledValue[] | undefined
  const isLabelled = ({ start, end }: Place) => (labels ??= [...labelledIn(text)]).some((one) => one.start <= start && end <= one.end)
  return found.flatMap((find) => {
    // the first and the last one that it touches
    const first = codes[howMany(codes, ({ end }) => end <= find.start)]
    if (!first || first.start >= find.end) return [find]
    const last = codes[howMany(codes, ({ start }) => start < find.end) - 1]!
    if (first.start <= find.start && first.end >= find.end) return first.start === find.start && first.end === find.end && isLabelled(find) ? [find] : []
    const start = first.start <= find.start ? first.end : find.start
    const end = last.end >= find.end ? last.start : find.end
    // not the space or the dash between it and the code
    const before = /^[^\p{L}\p{N}]*/u.exec(text.slice(start, end))![0].length
    const words = text.slice(start + before, end).replace(/[^\p{L}\p{N}.)]+$/u, '')
    return words === '' ? [] : [{ ...find, start: start + before, end: start + before + words.length }]
  })
}

/** How many at the beginning are so. They are in the order of the text, and a long one has many. */
function howMany(codes: readonly Place[], isSo: (code: Place) => boolean): number {
  let [low, high] = [0, codes.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (isSo(codes[middle]!)) low = middle + 1
    else high = middle
  }
  return low
}
