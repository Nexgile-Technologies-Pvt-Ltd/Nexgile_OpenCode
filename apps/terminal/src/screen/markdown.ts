/** An answer of the agent on a screen of cells: headings, lists, tables, code. Unfinished text (it streams) draws as far as it goes. */
import { Lexer, type Token, type Tokens } from 'marked'
import type { Style } from './colors'
import { clean, fit, hardWrap, lineWidth, pad, plain, width, wrap, type Line, type Piece } from './text'

const with_ = (style: Style | undefined, more: Style): Style => ({ ...style, ...more })
const QUIET: Style = { tone: 'quiet' }

/** `&amp;` and its like, which the lexer leaves in text */
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const unescape_ = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (whole, dec?: string, hex?: string, name?: string) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? whole
  const code = dec ? Number(dec) : parseInt(hex!, 16)
  return code > 31 && code <= 0x10ffff && !(code >= 0x7f && code < 0xa0) && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : ''
})

function inline(tokens: Token[] | undefined, style?: Style): Line {
  const out: Line = []
  const put = (text: string, one = style) => { if (text) out.push(one ? { text, style: one } : { text }) }
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'strong': out.push(...inline(token.tokens, with_(style, { bold: true }))); break
      case 'em': out.push(...inline(token.tokens, with_(style, { italic: true }))); break
      case 'del': out.push(...inline(token.tokens, with_(style, { strike: true }))); break
      case 'codespan': put((token as Tokens.Codespan).text, with_(style, { tone: 'accent' })); break
      case 'br': put('\n'); break
      case 'link': {
        const link = token as Tokens.Link
        const words = inline(link.tokens, with_(style, { underline: true }))
        out.push(...words)
        // The address stands beside the words: a terminal shows no other sign of where a link leads
        const said = plain(words)
        // A file that was just named needs no second name
        const isNamed = said === link.href || `mailto:${said}` === link.href || (!/^[a-z][a-z\d+.-]+:/i.test(link.href) && link.href.replace(/[:#]\S*$/, '').endsWith(said.replace(/[:#]\S*$/, '')))
        if (link.href && !isNamed) put(` (${link.href})`, with_(style, QUIET))
        break
      }
      case 'image': put(`${(token as Tokens.Image).text || 'Picture'} (${(token as Tokens.Image).href})`, with_(style, QUIET)); break
      case 'escape': put((token as Tokens.Escape).text); break
      case 'html': put(token.raw.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^<>]*>/gi, '')); break
      default: {
        const inner = (token as Tokens.Text).tokens
        if (inner?.length) out.push(...inline(inner, style))
        else put(unescape_((token as Tokens.Text).text ?? token.raw))
      }
    }
  }
  return out
}

/** A table with its columns side by side; where the screen is too narrow for that, each row as a small list. */
function table(token: Tokens.Table, cells: number): Line[] {
  const head = token.header.map((cell) => inline(cell.tokens, { bold: true }))
  const rows = token.rows.map((row) => row.map((cell) => inline(cell.tokens)))
  const wanted = head.map((cell, i) => Math.max(lineWidth(cell), ...rows.map((row) => lineWidth(row[i] ?? []))))
  const gaps = 3 * (head.length - 1)
  const room = cells - gaps
  const sizes = shares(wanted, room)
  if (!sizes) {
    return rows.flatMap((row, i) => [
      ...(i > 0 ? [[]] : []),
      ...row.flatMap((cell, k) => wrap([...(head[k] ?? []), { text: ': ', style: { bold: true } }, ...cell], cells, [], [{ text: '  ' }])),
    ])
  }
  const draw = (row: Line[]): Line[] => {
    const wrapped = sizes.map((size, i) => wrap(row[i] ?? [], size))
    return Array.from({ length: Math.max(...wrapped.map((cell) => cell.length)) }, (_, n) => sizes.flatMap((size, i) => {
      const text = wrapped[i]![n] ?? []
      const missing = Math.max(0, size - lineWidth(text))
      const align = token.align[i]
      const cell: Line = align === 'right' ? [{ text: ' '.repeat(missing) }, ...text] : align === 'center' ? pad([{ text: ' '.repeat(Math.floor(missing / 2)) }, ...text], size) : i === sizes.length - 1 ? text : pad(text, size)
      return i === 0 ? cell : [{ text: ' │ ', style: QUIET }, ...cell]
    }))
  }
  return [...draw(head), [{ text: sizes.map((size) => '─'.repeat(size)).join('─┼─'), style: QUIET }], ...rows.flatMap(draw)]
}

/** How wide each column is: what it wants while there is room, else the widest give way first. Null when a column would get too narrow. */
export function shares(wanted: number[], room: number): number[] | null {
  const LEAST = 8
  const sizes = wanted.map((size) => Math.max(1, size))
  if (sizes.reduce((sum, size) => sum + Math.min(size, LEAST), 0) > room) return null
  let over = sizes.reduce((sum, size) => sum + size, 0) - room
  while (over > 0) {
    const most = Math.max(...sizes)
    const widest = sizes.filter((size) => size === most).length
    const next = Math.max(LEAST, ...sizes.filter((size) => size < most))
    const step = Math.max(1, Math.min(most - next, Math.ceil(over / widest)))
    for (let i = 0; i < sizes.length && over > 0; i++) if (sizes[i] === most) { const cut = Math.min(step, over); sizes[i]! -= cut; over -= cut }
  }
  return sizes
}

function list(token: Tokens.List, cells: number, depth: number): Line[] {
  const start = typeof token.start === 'number' ? token.start : 1
  const size = token.ordered ? String(start + token.items.length - 1).length + 2 : 2
  return token.items.flatMap((item, i) => {
    const sign = item.task ? `${item.checked ? '✓' : '○'} ` : token.ordered ? `${start + i}. `.padStart(size) : `${depth % 2 ? '◦' : '•'} `
    const inner = blocks(item.tokens.filter((one) => one.type !== 'checkbox'), Math.max(10, cells - width(sign)), depth + 1, !item.loose)
    return (inner.length ? inner : [[]]).map((line, n): Line => [{ text: n === 0 ? sign : ' '.repeat(width(sign)), ...(n === 0 ? { style: QUIET } : {}) }, ...line])
  })
}

function blocks(tokens: Token[], cells: number, depth: number, isTight = false): Line[] {
  const out: Line[] = []
  let isFirst = true
  for (const token of tokens) {
    if (token.type === 'space' || token.type === 'def') continue
    const lines = block(token, cells, depth)
    if (!lines.length) continue
    if (!isFirst && !isTight) out.push([])
    out.push(...lines)
    isFirst = false
  }
  return out
}

function block(token: Token, cells: number, depth: number): Line[] {
  switch (token.type) {
    case 'heading': return wrap(inline(token.tokens, (token as Tokens.Heading).depth <= 2 ? { bold: true, underline: true } : { bold: true }), cells)
    case 'code': return (token as Tokens.Code).text.split('\n').flatMap((text) => hardWrap(text, Math.max(10, cells - 2), { tone: 'accent' }).map((line): Line => [{ text: '  ' }, ...line]))
    case 'blockquote': return blocks(token.tokens ?? [], Math.max(10, cells - 2), depth).map((line) => [{ text: '│ ', style: QUIET }, ...line])
    case 'list': return list(token as Tokens.List, cells, depth)
    case 'table': return table(token as Tokens.Table, cells)
    case 'hr': return [[{ text: '─'.repeat(Math.min(cells, 40)), style: QUIET }]]
    case 'html': {
      const text = token.raw.replace(/<!--[^]*?(?:-->|$)/g, '').replace(/<\/?[a-z][^<>]*>/gi, '').trim()
      return text ? wrap([{ text }], cells) : []
    }
    default: {
      const inside = (token as Tokens.Generic).tokens
      const inner: Line = inside ? inline(inside) : [{ text: unescape_((token as Tokens.Text).text ?? token.raw) }]
      // A single end of a line in the text is one on the screen, as in the app
      return wrap(inner, cells)
    }
  }
}

const lexer = { gfm: true, breaks: true }

export function markdown(source: string, cells: number): Line[] {
  const text = clean(source).trimEnd()
  if (!text) return []
  try {
    return blocks(Lexer.lex(text, lexer), Math.max(10, cells), 0)
  } catch {
    // Whatever the lexer does not take is still an answer
    return wrap([{ text }], cells)
  }
}

/** The same without a screen of cells: for `--plain`, which a screen reader reads. */
export function markdownText(source: string): string {
  return markdown(source, 10_000).map(plain).join('\n')
}

export const heading = (text: string, cells: number): Piece => ({ text: fit(text, cells), style: { bold: true } })
