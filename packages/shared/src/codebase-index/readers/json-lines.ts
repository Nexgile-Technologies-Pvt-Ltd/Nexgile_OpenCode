/**
 * A JSON file as a tree that knows the line of each value, for a reader whose hits open the file (notebook.ts). What a
 * reader does not ask for is stepped over and never kept: the outputs of a notebook can hold a customer's data.
 *
 * Browser-safe and free of Node imports.
 */

export type JsonNode =
  | { kind: 'object'; line: number; end: number; fields: Map<string, JsonNode> }
  | { kind: 'array'; line: number; end: number; items: JsonNode[] }
  | { kind: 'string'; line: number; end: number; text: string }
  /** A number, `true`, `false`, `null`, or what was stepped over. */
  | { kind: 'other'; line: number; end: number }

/** Values inside each other; a file with more is not read. */
const DEPTH_MAX = 200

/** The tree of `text`; null when it is no JSON. `leaves`: the fields whose values are not kept. */
export function readJson(text: string, leaves: ReadonlySet<string>): JsonNode | null {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0
  try {
    JSON.parse(start ? text.slice(1) : text)
  } catch {
    return null
  }
  let at = start
  let line = 1
  const space = () => {
    for (; at < text.length; at++) {
      const c = text[at]
      if (c === '\n') line++
      else if (c !== ' ' && c !== '\t' && c !== '\r') return
    }
  }
  /** Steps over a string; the place of its closing quote. A string of JSON has no line break in it. */
  const string = (): number => {
    let end = at
    for (;;) {
      end = text.indexOf('"', end + 1)
      let before = end - 1
      while (text[before] === '\\') before--
      if ((end - before) % 2 === 1) return end
    }
  }
  const value = (keep: boolean, depth: number): JsonNode => {
    space()
    const from = line
    const c = text[at]
    if (depth > DEPTH_MAX) throw new RangeError('too deep')
    if (c === '"') {
      const end = string()
      const raw = text.slice(at, end + 1)
      at = end + 1
      return keep ? { kind: 'string', line: from, end: from, text: JSON.parse(raw) as string } : { kind: 'other', line: from, end: from }
    }
    if (c === '[' || c === '{') {
      const close = c === '[' ? ']' : '}'
      const items: JsonNode[] = []
      const fields = new Map<string, JsonNode>()
      at++
      for (;;) {
        space()
        if (text[at] === close) break
        if (text[at] === ',') {
          at++
          continue
        }
        if (c === '[') {
          const item = value(keep, depth + 1)
          if (keep) items.push(item)
          continue
        }
        const end = string()
        const name = keep ? (JSON.parse(text.slice(at, end + 1)) as string) : ''
        at = end + 1
        space()
        at++ // the colon
        const field = value(keep && !leaves.has(name), depth + 1)
        if (keep) fields.set(name, field)
      }
      at++
      if (!keep) return { kind: 'other', line: from, end: line }
      return c === '[' ? { kind: 'array', line: from, end: line, items } : { kind: 'object', line: from, end: line, fields }
    }
    while (at < text.length && !/[\s,\]}]/.test(text[at]!)) at++
    return { kind: 'other', line: from, end: from }
  }
  try {
    return value(true, 0)
  } catch {
    return null
  }
}

export const fieldOf = (of: JsonNode | undefined, ...path: string[]): JsonNode | undefined => {
  let at = of
  for (const name of path) at = at?.kind === 'object' ? at.fields.get(name) : undefined
  return at
}
export const itemsOf = (of: JsonNode | undefined): JsonNode[] => (of?.kind === 'array' ? of.items : [])
export const stringOf = (of: JsonNode | undefined): string => (of?.kind === 'string' ? of.text : '')
