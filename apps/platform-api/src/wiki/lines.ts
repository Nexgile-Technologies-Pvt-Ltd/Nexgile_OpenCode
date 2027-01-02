/**
 * The lines behind a sentence of a repository's wiki (docs/cloud/repository-wiki.md): how they are named in a text, what is kept
 * of them, and where they are after a push.
 *
 * In a text they stand as `[[src/pay.ts:18-44]]`, several as `[[src/pay.ts:18-44, src/order.ts:9]]`. Kept are the file, the
 * first and the last line, the blob they were read in and a fingerprint, never the code itself. The fingerprint has two parts, of
 * the first line and of all of them, so that lines which moved are found in a long file without reading each place of it whole.
 *
 * Pure: no host and no database.
 */
import { createHash } from 'node:crypto'

/** Of one range. A longer one shows nothing in particular. */
export const RANGE_MAX_LINES = 150
const PATH_MAX_CHARS = 1_000

export interface LineRange {
  path: string
  from: number
  to: number
}

export interface KeptLines extends LineRange {
  /** The Git blob that the lines were read in. */
  blob: string
  print: string
}

/** Between brackets; a path can have brackets of its own (`app/[id]/page.tsx`), so it ends at a number with the closing ones. */
export const LINES_RE = /\[\[([^\n]{1,2000}?(?::|#)L?\d{1,7}(?:\s*[-–—]\s*L?\d{1,7})?)\]\]/g
/** What stands in such brackets without a line: it shows nothing. */
export const NO_LINES_RE = /\[\[[^\][\n]{1,1000}\]\]/g

const ONE = /^(.+?)(?::|#)L?(\d{1,7})(?:\s*[-–—]\s*L?(\d{1,7}))?$/
const MORE_OF_THE_SAME = /^L?(\d{1,7})(?:\s*[-–—]\s*L?(\d{1,7}))?$/

const rangeOf = (path: string, from: string, to: string | undefined): LineRange | null => {
  const first = Number(from)
  const last = to === undefined ? first : Number(to)
  if (first < 1 || path.length > PATH_MAX_CHARS) return null
  return { path, from: Math.min(first, last) || 1, to: Math.max(first, last) }
}

/** The ranges that one pair of brackets names, `inner` without the brackets. What cannot be read is left out. */
export function rangesIn(inner: string): LineRange[] {
  const out: LineRange[] = []
  // a path may have a comma in it
  let before = ''
  for (const part of inner.split(/(?<!\s)\s*[,;]\s*(?!\s)(?=[^,;]*(?::|#)L?\d|L?\d)/)) {
    const text = `${before}${part}`.trim().replace(/^`|`$/g, '').replace(/^\.?\//, '')
    const one = ONE.exec(text)
    const more = one ? null : MORE_OF_THE_SAME.exec(text)
    const last = out.at(-1)
    const range = one ? rangeOf(one[1]!.trim().replace(/`$/, ''), one[2]!, one[3]) : more && last ? rangeOf(last.path, more[1]!, more[2]) : null
    if (range) out.push(range)
    before = one || more ? '' : `${before}${part}, `
  }
  return out
}

export const nameOfRange = ({ path, from, to }: LineRange): string => `${path}:${from}${to > from ? `-${to}` : ''}`
/** Several ranges, as they stand in a text. */
export const namedInText = (ranges: readonly LineRange[]): string => (ranges.length === 0 ? '' : `[[${ranges.map(nameOfRange).join(', ')}]]`)
export const isSameRange = (a: LineRange, b: LineRange): boolean => a.path === b.path && a.from === b.from && a.to === b.to

/** The lines of a file; a line break at its end begins no new one. */
export function linesOf(text: string): string[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

const digest = (text: string, chars: number): string => createHash('sha256').update(text, 'utf8').digest('base64url').slice(0, chars)
/** Spaces at the end of a line are no change. */
const bare = (line: string): string => line.trimEnd()

const ofFirst = (line: string): string => digest(bare(line), 6)
const firsts = new WeakMap<readonly string[], readonly string[]>()
/** The first part of the fingerprint, for each line of a file; made once for each reading of it. */
function firstsOf(lines: readonly string[]): readonly string[] {
  const known = firsts.get(lines)
  if (known) return known
  const all = lines.map(ofFirst)
  firsts.set(lines, all)
  return all
}
const ofAll = (lines: readonly string[], from: number, to: number): string => digest(lines.slice(from - 1, to).map(bare).join('\n'), 22)

export const printOf = (lines: readonly string[], { from, to }: Pick<LineRange, 'from' | 'to'>): string => `${ofFirst(lines[from - 1] ?? '')}.${ofAll(lines, from, to)}`

/** Whether a range is one of the file, and not only empty lines. */
export function isIn(lines: readonly string[], { from, to }: Pick<LineRange, 'from' | 'to'>): boolean {
  return from >= 1 && to >= from && to <= lines.length && to - from < RANGE_MAX_LINES && lines.slice(from - 1, to).some((line) => line.trim() !== '')
}

/**
 * Where the lines are in the file as it is now: at their place, or at the nearest other one that has the same text; null when no
 * place has it any more.
 */
export function placeOf(kept: Pick<KeptLines, 'from' | 'to' | 'print'>, lines: readonly string[]): { from: number; to: number } | null {
  const size = kept.to - kept.from
  const [first] = kept.print.split('.')
  const every = firstsOf(lines)
  const holds = (from: number) => from >= 1 && from + size <= lines.length && every[from - 1] === first && printOf(lines, { from, to: from + size }) === kept.print
  if (holds(kept.from)) return { from: kept.from, to: kept.to }
  for (let away = 1; away < lines.length; away++) {
    for (const from of [kept.from - away, kept.from + away]) if (holds(from)) return { from, to: from + size }
  }
  return null
}

/** Puts new ranges where the old ones stand in a text; a range that `now` does not name stays. */
export function withMovedLines(text: string, now: (range: LineRange) => LineRange | null): string {
  return text.replace(LINES_RE, (whole, inner: string) => {
    const ranges = rangesIn(inner)
    if (ranges.length === 0) return whole
    const moved = ranges.map((range) => now(range) ?? range)
    return moved.every((range, i) => isSameRange(range, ranges[i]!)) ? whole : namedInText(moved)
  })
}
