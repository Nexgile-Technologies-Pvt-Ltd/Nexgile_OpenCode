import { startOf } from '@nexgile/agent-spec/cut'

/** The same order on every machine, whatever its language is. */
export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export const count = (n: number, word: string, many = `${word}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? word : many}`
/** A moment as the Runtime gives it, without the part of a second. */
export const time = (iso: string): string => iso.replace(/\.\d+Z$/, 'Z')

/** Under each other, so that an eye finds what it looks for. */
export function columns(rows: string[][]): string[] {
  const widths = (rows[0] ?? []).map((_, at) => Math.max(...rows.map((row) => row[at]!.length)))
  return rows.map((row) => row.map((cell, at) => (at === row.length - 1 ? cell : cell.padEnd(widths[at]!))).join('  ').trimEnd())
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const cut = (text: string, most: number): string => (text.length <= most ? text : `${startOf(text, most - 3).trimEnd()}...`)
const valueText = (value: unknown, most: number): string => (value === undefined ? 'nothing' : cut(JSON.stringify(value), most))

/** The words around the place where two texts part, so that one word in a long text can be found. */
function wordsAround(before: string, after: string, most: number): string {
  const [was, is] = [before.split(/(?<=\s)/), after.split(/(?<=\s)/)]
  const shorter = Math.min(was.length, is.length)
  let start = 0
  while (start < shorter && was[start] === is[start]) start++
  let end = 0
  while (end < shorter - start && was.at(-1 - end) === is.at(-1 - end)) end++
  const from = Math.max(0, start - 3)
  const side = (words: string[]): string => {
    const until = Math.min(words.length, words.length - end + 3)
    return valueText(`${from > 0 ? '... ' : ''}${words.slice(from, until).join('').trimEnd()}${until < words.length ? ' ...' : ''}`, most)
  }
  return `${side(was)} -> ${side(is)}`
}

/** What is different between two values, in one line: of two objects only the fields that differ. Each value has at most `most` characters. */
export function difference(before: unknown, after: unknown, most: number): string {
  if (isObject(before) && isObject(after)) {
    const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name]))
    return names.map((name) => `${name} ${difference(before[name], after[name], most)}`).join(', ')
  }
  if (typeof before === 'string' && typeof after === 'string' && Math.max(before.length, after.length) > 60) return wordsAround(before, after, most)
  return before === undefined && after === undefined ? '' : `${valueText(before, most)} -> ${valueText(after, most)}`
}
