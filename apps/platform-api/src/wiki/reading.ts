/**
 * What a model gets to see of a file: its lines with their numbers, of a long file the beginning and the places where something is
 * defined. It can only name lines that it saw (`isShown`). Keys and passwords are taken out before the text leaves this program,
 * line by line, so that the numbers stay right.
 */
import { extractSymbols } from '@nexgile/shared/codebase-index/symbols'
import { credentialLines, HIDDEN_SECRET_LINE, namedPasswordLines } from '@nexgile/shared/artifacts/secret-patterns'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { isIn, linesOf, type LineRange } from './lines.ts'

export interface ReadFile {
  path: string
  sha: string
  lines: string[]
}

const LINE_MAX_CHARS = 400
/** Of a long file: so many lines from its beginning, and so many from each place where something is defined. */
const HEAD_LINES = 60
const PLACE_LINES = 14

/** Whether a sentence says something that looks like a password, a key or a token. */
export const saysSecret = (words: string): boolean => credentialLines(words).length > 0 || namedPasswordLines([words]).length > 0 || redactSecretsInText(words) !== words

/** The same lines without what looks like a secret; as many as before. */
export function withoutSecrets(lines: readonly string[]): string[] {
  const hidden = new Set(namedPasswordLines(lines))
  for (const { from, to } of credentialLines(lines.join('\n'))) for (let line = from; line <= to; line++) hidden.add(line)
  const rest = lines.map((line, i) => (hidden.has(i + 1) ? HIDDEN_SECRET_LINE : line))
  const whole = redactSecretsInText(rest.join('\n')).split('\n')
  // what goes over several lines would move the numbers of the lines after it
  return whole.length === rest.length ? whole : rest.map((line) => redactSecretsInText(line).replace(/\n/g, ' '))
}

export const readFile = (path: string, sha: string, text: string): ReadFile => ({ path, sha, lines: linesOf(text) })

export interface Excerpt {
  path: string
  /** With numbers in front, as the model gets it. */
  text: string
  /** What of the file is in it. */
  shown: Array<{ from: number; to: number }>
}

const shorter = (line: string): string => (line.length <= LINE_MAX_CHARS ? line : `${line.slice(0, LINE_MAX_CHARS).replace(/[\uD800-\uDBFF]$/, '')} …`)

/** As much of a file as `maxChars` takes; `wanted`: lines that must be in it before others. */
export function excerptOf(file: ReadFile, maxChars: number, wanted: ReadonlyArray<{ from: number; to: number }> = []): Excerpt {
  const lines = withoutSecrets(file.lines).map(shorter)
  const costOf = (i: number) => lines[i]!.length + String(i + 1).length + 3
  const total = lines.reduce((sum, _, i) => sum + costOf(i), 0)
  const isIncluded = new Uint8Array(lines.length)
  let room = maxChars
  const take = (from: number, to: number): boolean => {
    for (let i = Math.max(0, from - 1); i < Math.min(lines.length, to); i++) {
      if (isIncluded[i]) continue
      const cost = costOf(i)
      if (cost > room) return false
      isIncluded[i] = 1
      room -= cost
    }
    return true
  }
  if (total <= maxChars) isIncluded.fill(1)
  else {
    for (const { from, to } of wanted) take(from - 3, to + 6)
    take(1, HEAD_LINES)
    const places = extractSymbols(file.path, file.lines).map((symbol) => symbol.line)
    // the first lines of everything that is defined, and then more of each while there is room
    for (const size of [2, PLACE_LINES, PLACE_LINES * 4]) if (!places.every((line) => take(line, line + size - 1))) break
    take(1, lines.length)
  }
  const shown: Excerpt['shown'] = []
  const text: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!isIncluded[i]) continue
    const last = shown.at(-1)
    if (last && last.to === i) last.to = i + 1
    else {
      if (i > (last?.to ?? 0)) text.push(`… lines ${(last?.to ?? 0) + 1} to ${i} are not shown`)
      shown.push({ from: i + 1, to: i + 1 })
    }
    text.push(`${i + 1}: ${lines[i]}`)
  }
  const end = shown.at(-1)?.to ?? 0
  if (end < lines.length) text.push(`… lines ${end + 1} to ${lines.length} are not shown`)
  return { path: file.path, text: text.join('\n'), shown }
}

/** Whether the model saw all of the lines, and they are lines of the file that say something. */
export function isShown(range: LineRange, file: ReadFile | undefined, excerpt: Excerpt | undefined): boolean {
  return file !== undefined && excerpt !== undefined && isIn(file.lines, range) && excerpt.shown.some((part) => part.from <= range.from && part.to >= range.to)
}

/** Lines of a file with their numbers, as a model gets them. */
export function numbered(lines: readonly string[], { from, to }: Pick<LineRange, 'from' | 'to'>): string {
  return lines.slice(from - 1, to).map((line, i) => `${from + i}: ${shorter(line)}`).join('\n')
}

/** As much of each file as `maxChars` for all of them takes: a small one whole, and what it leaves goes to the longer ones. */
export function excerptsOf(files: readonly ReadFile[], maxChars: number, wanted: ReadonlyMap<string, ReadonlyArray<{ from: number; to: number }>> = new Map()): Excerpt[] {
  const sizes = files.map((file) => file.lines.reduce((sum, line) => sum + Math.min(line.length, LINE_MAX_CHARS) + 10, 0))
  const room = new Map<number, number>()
  let left = maxChars
  const order = files.map((_, i) => i).sort((a, b) => sizes[a]! - sizes[b]!)
  order.forEach((i, done) => {
    const share = Math.min(sizes[i]!, Math.floor(left / (order.length - done)))
    room.set(i, share)
    left -= share
  })
  return files.map((file, i) => excerptOf(file, room.get(i)!, wanted.get(file.path))).filter((excerpt) => excerpt.shown.length > 0)
}
