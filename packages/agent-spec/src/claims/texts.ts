/** The texts of an answer in which sentences can stand, and the answer without some of its sentences. */
import type { DataSchema, Json } from '../schema/index.ts'
import { factsIn } from './facts.ts'
import type { Stretch } from './sentences.ts'

/** One text of an answer. `field`: where it stands in the output, such as `letter` or `points.2`. Empty: the output is the text. */
export interface AnswerText {
  field: string
  text: string
}
export interface StretchOfField extends Stretch {
  field: string
}

/** One word is no sentence, such as `complaint` in a field that names a kind. A number or a code is something that can be wrong. */
const saysSomething = (text: string): boolean => /\s/u.test(text.trim()) || factsIn(text, { hasNames: false }).length > 0

/** `schema`: what the package says about the output. A choice, a day, an amount and a number are no texts. Without it, each text counts. */
export function textsIn(output: Json, schema?: DataSchema): AnswerText[] {
  const texts: AnswerText[] = []
  const look = (value: Json, of: DataSchema | undefined, way: readonly string[]): void => {
    if (typeof value === 'string') {
      if ((of === undefined || (of.type === 'string' && of.enum === undefined && of.format === undefined)) && saysSomething(value)) texts.push({ field: way.join('.'), text: value })
    } else if (Array.isArray(value)) for (const [at, one] of value.entries()) look(one, of?.type === 'array' ? of.items : undefined, [...way, String(at + 1)])
    else if (value !== null && typeof value === 'object') for (const [name, one] of Object.entries(value)) look(one as Json, of?.type === 'object' ? of.properties[name] : undefined, [...way, name])
  }
  look(output, schema, [])
  return texts
}

/** Takes these sentences out. A line, and a text of a list, that is empty then goes too. */
export function withoutSentences(output: Json, out: readonly StretchOfField[]): Json {
  const look = (value: Json, way: readonly string[]): Json => {
    if (typeof value === 'string') {
      const own = out.filter(({ field }) => field === way.join('.'))
      return own.length === 0 ? value : without(value, own)
    }
    if (Array.isArray(value)) return value.map((one, at) => [one, look(one, [...way, String(at + 1)])] as const).flatMap(([before, now]) => (typeof now === 'string' && now.trim() === '' && now !== before ? [] : [now]))
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, look(one as Json, [...way, name])]))
    return value
  }
  return look(output, [])
}

const ONLY_SIGNS = /^[\s\p{P}\p{S}]*(?:\d{1,3}[.)][\s\p{P}\p{S}]*)?$/u

function without(text: string, out: readonly Stretch[]): string {
  const lines: string[] = []
  let at = 0
  for (const line of text.split('\n')) {
    const [start, end] = [at, at + line.length]
    at = end + 1
    const own = out.filter((one) => one.start < end && one.end > start).sort((a, b) => a.start - b.start)
    if (own.length === 0) {
      lines.push(line)
      continue
    }
    let rest = ''
    let from = start
    for (const one of own) {
      const piece = text.slice(from, Math.max(from, one.start))
      // the space before a sentence goes with it, unless it stands at the beginning
      rest += rest === '' && /^\s*$/u.test(piece) ? piece : piece.trimEnd()
      from = Math.max(from, Math.min(end, one.end))
    }
    const last = text.slice(from, end)
    rest += /^\s*$/u.test(rest) ? last.trimStart() : last.trimEnd()
    if (!ONLY_SIGNS.test(rest)) lines.push(evenAgain(line, rest))
  }
  return withoutEmptyTables(lines).join('\n').replace(/\n(?:[ \t]*\n){2,}/gu, '\n\n').replace(/^\s*\n/u, '').trimEnd()
}

/** `**One. Two.**` without the second one has a sign too many. */
function evenAgain(before: string, rest: string): string {
  for (const sign of ['**', '__', '~~', '`']) {
    const often = (text: string): number => text.split(sign).length - 1
    if (often(before) % 2 !== 0 || often(rest) % 2 === 0) continue
    const at = rest.lastIndexOf(sign)
    rest = rest.slice(0, at) + rest.slice(at + sign.length)
  }
  return rest
}

const UNDER_HEAD = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+(?:\|[ \t]*)?$/u
/** The names of columns with no row below them. */
const withoutEmptyTables = (lines: readonly string[]): string[] =>
  lines.filter((_, at) => {
    const under = UNDER_HEAD.test(lines[at] ?? '') ? at : UNDER_HEAD.test(lines[at + 1] ?? '') && lines[at]!.includes('|') ? at + 1 : null
    return under === null || (lines[under + 1] ?? '').includes('|')
  })
