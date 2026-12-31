/**
 * The YAML that pnpm and Yarn write into their lock files: tables in tables by their indent, and nothing else that matters here. A general reader of
 * YAML takes seconds for a large one of these files.
 */
export interface Indented {
  [key: string]: string | Indented
}

const DEEPEST = 12

export function parseIndented(text: string): Indented {
  const root: Indented = Object.create(null) as Indented
  const path: Array<{ indent: number; table: Indented }> = [{ indent: -1, table: root }]
  let from = 0
  while (from < text.length) {
    const end = text.indexOf('\n', from)
    const line = text.slice(from, end < 0 ? text.length : end).replace(/\r$/, '')
    from = end < 0 ? text.length : end + 1
    const indent = line.length - line.trimStart().length
    const rest = line.slice(indent)
    if (rest === '' || rest[0] === '#' || rest === '---' || rest.startsWith('- ')) continue
    const entry = entryOf(rest)
    if (!entry) continue
    while (path.length > 1 && path.at(-1)!.indent >= indent) path.pop()
    const { table } = path.at(-1)!
    if (entry.value !== '') table[entry.key] = entry.value
    else if (path.length < DEEPEST) {
      const next = Object.create(null) as Indented
      table[entry.key] = next
      path.push({ indent, table: next })
    }
  }
  return root
}

function entryOf(rest: string): { key: string; value: string } | null {
  const quote = rest[0]
  if (quote === '"' || quote === "'") {
    const end = rest.indexOf(quote, 1)
    // `? "a long key"` over several lines is not written by these programs
    if (end < 0 || rest[end + 1] !== ':') return null
    return { key: rest.slice(1, end), value: bare(rest.slice(end + 2)) }
  }
  // A key may hold a colon (`foo@npm:1.0.0`): the one that ends it has a space or nothing behind it
  let at = rest.indexOf(':')
  while (at >= 0 && at + 1 < rest.length && rest[at + 1] !== ' ') at = rest.indexOf(':', at + 1)
  return at <= 0 ? null : { key: rest.slice(0, at), value: bare(rest.slice(at + 1)) }
}

function bare(value: string): string {
  const text = value.trim()
  const quote = text[0]
  return text.length >= 2 && (quote === '"' || quote === "'") && text.at(-1) === quote ? text.slice(1, -1) : text
}

export const tableOf = (value: string | Indented | undefined): Indented => (typeof value === 'object' ? value : {})
export const wordOf = (value: string | Indented | undefined): string | null => (typeof value === 'string' ? value : null)
