/**
 * A flowchart, class diagram or table diagram written the one way `beautiful-mermaid` reads (#1116).
 *
 * Mermaid takes `A-->B`, `A--yes-->B`, `起点 --> 終点`, `src/main.py --> db`, `A ----> B` and a label that comes after the
 * first use of its node. The renderer reads letters, digits, `_` and `-` for a node, so it drew one box named "A--" for the
 * first, and left out whatever followed what it did not know, without a word. Here each statement is read as Mermaid reads
 * it and written with spaces, plain links and names the renderer knows; what this does not know either stays as written.
 */

/** Mermaid's node name: letters of any script, digits and a few signs; a `-` or `=` that starts a link is none of it. */
const NODE_ID = /^(?:[\p{L}\p{M}\p{N}_./#$%+*?!'\\]|-(?![->.])|=(?!=))+/u
const PLAIN_ID = /^[\w-]+$/
/** A whole link: `-->`, `---`, `---->`, `--x`, `-.->`, `==>`, with `<`, `x` or `o` at its start for both ends. */
const LINK = /^(<|[xo](?=--|==|-\.))?(--+[-xo>]|-\.+-[xo>]?|==+[=xo>])/
/** A link that is open for its text: `-- yes -->`, `-. maybe .->`, `== sure ==>`. */
const OPEN_LINK = /^(<|[xo](?=--|==|-\.))?(--|-\.|==)\s*/
const CLOSED_BY: Record<string, RegExp> = { '--': /--+[-xo>]/, '-.': /\.-[xo>]?/, '==': /==+[=xo>]/ }
/** What opens a shape and what may close it, the longest first. */
const SHAPES: Array<[open: string, close: string[]]> = [
  ['(((', [')))']], ['([', ['])']], ['((', ['))']], ['[[', [']]']], ['[(', [')]']], ['[/', ['/]', '\\]']], ['[\\', ['\\]', '/]']],
  ['{{', ['}}']], ['[', [']']], ['(', [')']], ['{', ['}']], ['>', [']']],
]
/** Statements that name no nodes, or none this has to change. */
const OTHER_STATEMENT = /^(?:%%|end$|(?:direction|classDef|linkStyle)\b)/
/** What a press on a node does, and the words for a screen reader: neither is drawn, and the renderer takes them for boxes. */
const NOT_DRAWN = /^(?:click\s+[^\s<=.-]|acc(?:Title|Descr)\s*[:{])/

type Part = { node: string; shape: string; after: string } | { text: string } | { apart: true }

/** The shape with its label right behind a node's name (`[Phone]`, `{"a } b"}`), or `''`. */
function shapeAt(text: string): string {
  for (const [open, closes] of SHAPES) {
    if (!text.startsWith(open)) continue
    const quoted = text.slice(open.length).match(/^\s*"[^"]*"\s*/)?.[0].length ?? 0
    const from = open.length + quoted
    const ends = closes.map(close => text.indexOf(close, from)).filter(at => at >= 0)
    if (ends.length > 0) return text.slice(0, Math.min(...ends) + closes[0]!.length)
  }
  return ''
}

function plainLink(start: string | undefined, link: string, label: string | undefined): string {
  const ends = /[xo>]$/.test(link)
  const line = link.includes('.') ? (ends ? '-.->' : '-.-') : link.startsWith('=') ? (ends ? '==>' : '===') : ends ? '-->' : '---'
  return `${start ? '<' : ''}${line}${label === undefined ? '' : `|${label.replaceAll('|', '/')}|`}`
}

/** The text on an open link, the link's end and what follows it; `null` when nothing ends it. */
function textOnLink(text: string, open: string): { label: string; end: string; rest: string } | null {
  const quoted = text.match(/^"[^"]*"/)?.[0].length ?? 0
  const end = text.slice(quoted).match(CLOSED_BY[open]!)
  if (!end) return null
  const at = quoted + end.index!
  let to = at
  // `-..->` in two halves: the dots belong to the link
  if (open === '-.') while (text[to - 1] === '.') to--
  return { label: text.slice(0, to).trim(), end: end[0], rest: text.slice(at + end[0].length) }
}

/** One statement as nodes and the links between them; what cannot be read is the last part, as written. */
function readStatement(statement: string): Part[] {
  const parts: Part[] = []
  let rest = statement.trim()
  while (rest !== '') {
    const id = rest.match(NODE_ID)?.[0]
    if (id === undefined) return [...parts, { text: rest }]
    rest = rest.slice(id.length)
    const shape = shapeAt(rest)
    rest = rest.slice(shape.length)
    const after = rest.match(/^:::[A-Za-z_](?:\w|-(?![->.]))*/)?.[0] ?? ''
    rest = rest.slice(after.length).trimStart()
    parts.push({ node: id, shape, after })
    if (rest === '') return parts

    if (rest.startsWith('&')) {
      parts.push({ text: '&' })
      rest = rest.slice(1).trimStart()
      continue
    }
    const apart = rest.match(/^~~~+\s*/)
    if (apart) {
      parts.push({ apart: true })
      rest = rest.slice(apart[0].length)
      continue
    }
    const link = rest.match(LINK)
    if (link) {
      const label = rest.slice(link[0].length).match(/^\s*\|([^|]*)\|/)
      parts.push({ text: plainLink(link[1], link[2]!, label?.[1]) })
      rest = rest.slice(link[0].length + (label?.[0].length ?? 0)).trimStart()
      continue
    }
    const open = rest.match(OPEN_LINK)
    const closed = open && textOnLink(rest.slice(open[0].length), open[2]!)
    if (!open || !closed || closed.label === '') return [...parts, { text: rest }]
    parts.push({ text: plainLink(open[1], closed.end, closed.label) })
    rest = closed.rest.trimStart()
  }
  return parts
}

/** The lines without the statements that are not drawn. A description may go over several lines, between braces. */
function drawnStatements(lines: string[]): string[] {
  let isInside = false
  return lines.filter(line => {
    const statement = line.trim()
    if (isInside) {
      isInside = !statement.includes('}')
      return false
    }
    if (!NOT_DRAWN.test(statement)) return true
    isInside = /^accDescr\s*\{[^}]*$/.test(statement)
    return false
  })
}

/** What a line says about nodes, or null for a line that names none, or in another way. */
const partsOf = (line: string): Part[] | null => (OTHER_STATEMENT.test(line.trim()) || /^\s*(?:subgraph|class|style)\s/.test(line) ? null : readStatement(line))

/**
 * The first statement of a flowchart that cannot be read to its end (`A[Basket --> B`, `A -->`), or null. The renderer leaves out what
 * it does not know without a word, so the page has to say it.
 */
export function unreadStatement([, ...statements]: string[]): string | null {
  return drawnStatements(statements).find(line => {
    const last = partsOf(line)?.at(-1)
    return last !== undefined && 'text' in last
  })?.trim() ?? null
}

/** The statements of a flowchart (its first line included), one on each line, as the renderer reads them. */
export function plainFlowchart(lines: string[]): string[] {
  const [head = '', ...rest] = lines
  const statements = drawnStatements(rest)
  const read = statements.map(partsOf)

  // Mermaid takes a node's label wherever it stands, the last one if there are several; the renderer only at the first use
  const shapes = new Map<string, string>()
  const ids = new Set<string>()
  for (const part of read.flatMap(parts => parts ?? [])) {
    if (!('node' in part)) continue
    ids.add(part.node)
    if (part.shape !== '') shapes.set(part.node, part.shape)
  }
  const names = new Map<string, string>()
  const nameOf = (id: string): string => {
    if (PLAIN_ID.test(id)) return id
    let name = names.get(id)
    for (let n = names.size + 1; name === undefined; n++) if (!ids.has(`node${n}`)) name = `node${n}`
    names.set(id, name)
    ids.add(name)
    return name
  }

  const seen = new Set<string>()
  const write = (part: Part): string => {
    if (!('node' in part)) return 'text' in part ? part.text : ''
    const first = !seen.has(part.node)
    seen.add(part.node)
    const shape = first ? shapes.get(part.node) ?? (PLAIN_ID.test(part.node) ? '' : `[${part.node}]`) : part.shape
    return `${nameOf(part.node)}${shape}${part.after}`
  }
  const written = statements.flatMap((line, i) => {
    const indent = line.match(/^\s*/)![0]
    const parts = read[i]
    if (parts) {
      const apart: string[][] = [[]]
      for (const part of parts) if ('apart' in part) apart.push([]); else apart.at(-1)!.push(write(part))
      return apart.map(words => indent + words.join(' '))
    }
    const group = line.match(/^\s*subgraph\s+([^\s[]+)\s*(\[.+\])?\s*$/)
    if (group && !/^["\w-]/.test(group[1]!)) return [`${indent}subgraph ${nameOf(group[1]!)} ${group[2] ?? `[${group[1]}]`}`]
    const named = line.match(/^\s*(class|style)\s+([^\s,]+(?:\s*,\s*[^\s,]+)*)\s+(\S.*)$/)
    if (named) return [`${indent}${named[1]} ${named[2]!.split(',').map(id => nameOf(id.trim())).join(',')} ${named[3]}`]
    return [line]
  })
  // `flowchart` alone goes from the top down
  return [/^\s*(?:graph|flowchart)\s*$/i.test(head) ? `${head.trimEnd()} TD` : head, ...written]
}

const CLASS_LINE = /^(\s*)([^\s"<>*.:|]+?)(\s*"[^"]*"\s*|\s*)(<\|--|<\|\.\.|<--|<\.\.|\*--|--\|>|--\*|-->|\.\.\|>|\.\.>|--)(\s*"[^"]*"\s*|\s*)([^\s"<>*.:|]+)\s*(:.*)?$/

/** `Animal<|--Duck` as `Animal <|-- Duck`: the renderer wants a space on each side. */
export function plainClassDiagram(lines: string[]): string[] {
  return lines.map(line => {
    const m = line.match(CLASS_LINE)
    if (!m) return line
    return m[1] + [m[2], m[3]!.trim(), m[4], m[5]!.trim(), m[6], m[7]].filter(Boolean).join(' ')
  })
}

/** `CUSTOMER||--o{ORDER : places` as `CUSTOMER ||--o{ ORDER : places`. */
export function plainEntityDiagram(lines: string[]): string[] {
  return lines.map(line => line.replace(/^(\s*[^\s|}]+)\s*([|}][|o](?:--|\.\.)[|o][|{])\s*(?=\S)/, '$1 $2 '))
}
