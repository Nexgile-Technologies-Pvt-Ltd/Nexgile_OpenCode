/** Plain values out of YAML and JSON. A file is data: no tag makes an object of a class, no reference leads to another file, and nothing in it is run. */
import { LineCounter, parseDocument } from 'yaml'
import type { Left, ModelFile, PartKind, Place } from './model.ts'
import { refuse, type ReadModel } from './model.ts'

export interface Group { [name: string]: unknown }
export const groupOf = (value: unknown): Group | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Group) : null)
export const has = (value: unknown, name: string): boolean => { const group = groupOf(value); return group !== null && Object.hasOwn(group, name) && group[name] !== undefined && group[name] !== null }
export const get = (value: unknown, name: string): unknown => (has(value, name) ? (value as Group)[name] : undefined)
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
/** A text, also of a number or a yes: in YAML, `expr: 1` is a number. */
export const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint' ? String(value) : undefined)
export const filled = (value: unknown): string | undefined => { const text = textOf(value)?.trim(); return text ? text : undefined }
export const pair = <Name extends string, Value>(name: Name, value: Value | undefined): { [Key in Name]?: Value } => (value === undefined ? {} : ({ [name]: value } as { [Key in Name]: Value }))
export const textsOf = (value: unknown): string[] => listOf(value).flatMap((one) => filled(one) ?? [])

/** YAML takes a hundred times longer to read than JSON. */
export const MOST_OF_A_FILE = 8_000_000

/** The value of one file. YAML holds JSON too, but a large JSON file is read by the faster way. */
export function valueOf({ path, text }: ModelFile): { ok: true; value: unknown } | Extract<ReadModel, { ok: false }> {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  if (/^\s*[[{]/.test(clean)) { try { return { ok: true, value: JSON.parse(clean) as unknown } } catch { /* it may be YAML all the same */ } }
  if (clean.length > MOST_OF_A_FILE) return refuse('too_large', `"${path}" has ${clean.length.toLocaleString('en-US')} characters, and a YAML file has at most ${MOST_OF_A_FILE.toLocaleString('en-US')}.`, { file: path })
  const first = yamlOf(path, clean)
  if (first.ok) return first
  const indented = withIndent(clean)
  return indented === clean ? first : yamlOf(path, indented)
}

/**
 * A text in quotes may go on in the next lines, and these have to stand further to the right than its name. Many programs read a file where they do not,
 * and Snowflake publishes such ones. The spaces in front of a line are no part of the text.
 */
function withIndent(text: string): string {
  const lines = text.split('\n')
  let inside: { end: string; before: string } | null = null
  const ends = (line: string, from: number, end: string): boolean => {
    for (let at = from; at < line.length; at++) {
      if (end === '"' && line[at] === '\\') { at++; continue }
      if (line[at] !== end) continue
      if (end === "'" && line[at + 1] === end) { at++; continue }
      return true
    }
    return false
  }
  return lines.map((line) => {
    if (inside) {
      const { end, before } = inside
      if (ends(line, 0, end)) inside = null
      return line.trim() === '' || line.startsWith(before) ? line : before + line.trimStart()
    }
    const start = /^([ ]*)(?:- +)*[\w$-]{1,200}:[ ]+(["'])/.exec(line)
    if (start && !ends(line, start[0].length, start[2]!)) inside = { end: start[2]!, before: `${' '.repeat(start[0].search(/[^ -]/))} ` }
    return line
  }).join('\n')
}

function yamlOf(path: string, clean: string): { ok: true; value: unknown } | Extract<ReadModel, { ok: false }> {
  const lines = new LineCounter()
  try {
    const document = parseDocument(clean, { lineCounter: lines, uniqueKeys: false, merge: true, prettyErrors: false, logLevel: 'silent', schema: 'core', version: '1.2' })
    const [error] = document.errors
    if (error) {
      const { line, col } = lines.linePos(error.pos[0])
      return refuse('not_readable', `"${path}" cannot be read: ${error.message.split('\n')[0]!.slice(0, 200)} (line ${line}, character ${col})`, { file: path, line })
    }
    return { ok: true, value: document.toJS({ maxAliasCount: 1000 }) as unknown }
  } catch {
    return refuse('not_readable', `"${path}" cannot be read: it is too deep, or a part of it stands inside itself.`, { file: path })
  }
}

/** Every field of a group that nobody has looked at, so that a word of a newer version is said and does not vanish. */
export function unknownIn(value: unknown, known: ReadonlySet<string>, place: Place, kind: PartKind = 'other'): Left[] {
  return Object.keys(groupOf(value) ?? {}).filter((name) => !known.has(name) && !name.startsWith('x-')).map((name) => ({ kind, name: `${place.at}.${name}`, place: { file: place.file, at: `${place.at}.${name}` }, why: { code: 'unknown', name } }))
}
