/**
 * What an agent says, as cards of Teams (CHN-2). An answer is Markdown, and a card shows of that only a little: no heading, no table and no code
 * in a text (https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-format, read on 28 December 2026). So a
 * program reads the Markdown, and makes each of its parts with an element that Teams has. Every text goes in as a plain run (`TextRun`), in which
 * no sign means anything: what somebody has typed is shown as it was typed.
 *
 * A picture of an answer is not loaded, but named with its address. Otherwise whoever brings an agent to write one hears what stands in its address.
 */
import { type MarkedToken, Marked, type Token, type Tokens } from 'marked'
import type { Button, Message } from '../channel.ts'

export type CardElement = { type: string } & Record<string, unknown>
export interface Card {
  type: 'AdaptiveCard'
  version: '1.5'
  body: CardElement[]
  actions?: object[]
  msteams?: { width: 'Full' }
}

/** Teams takes a message up to 100 KB in UTF-16, with everything around it. A part is read on a phone, so it stays far below that. */
const MOST_OF_A_PART = 24_000
/** More of them do not fit beside each other, and least of all on a phone. */
const MOST_COLUMNS = 6
/** Teams shows no more of them. */
const MOST_BUTTONS = 6
const DEEPEST_LIST = 4

const markdown = new Marked({ gfm: true, breaks: false })
const tokensOf = (text: string): MarkedToken[] => markdown.lexer(text) as MarkedToken[]

// ── words ──────────────────────────────────────────────────────────────

interface Run {
  text: string
  bold?: true
  italic?: true
  struck?: true
  code?: true
  link?: string
}
type Look = Omit<Run, 'text'>

const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
const readable = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return SIGNS[name.toLowerCase()]!
    const code = decimal === undefined ? Number.parseInt(hex!, 16) : Number(decimal)
    return code > 31 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : all
  })

/** Where a link may lead. Null: nowhere that somebody can open from a chat. */
function addressIn(href: string): string | null {
  const url = URL.canParse(href) ? new URL(href) : null
  return url && ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : null
}
/** A link that shows another address than the one it opens says where it leads. */
function elsewhere(text: string, address: string): string | null {
  const shown = /^\s*(?:https?:\/\/)?((?:[\p{L}\d-]+\.)+[\p{L}]{2,})(?:[/?#:].*)?\s*$/iu.exec(text)?.[1]?.toLowerCase()
  const host = new URL(address).hostname
  return shown !== undefined && host !== '' && shown !== host && `www.${shown}` !== host && shown !== `www.${host}` ? host : null
}

/** One list for each line. */
function linesOf(tokens: readonly Token[], sources: Message['sources'] = [], look: Look = {}): Run[][] {
  const lines: Run[][] = [[]]
  const add = (run: Run): void => {
    if (run.text !== '') lines.at(-1)!.push(run)
  }
  /** `[2]` leads to the second source. */
  const say = (text: string): void => {
    let at = 0
    for (const sign of look.link === undefined ? text.matchAll(/\[(\d{1,3})\]/g) : []) {
      const link = addressIn(sources[Number(sign[1]) - 1]?.link ?? '')
      if (link === null) continue
      add({ ...look, text: text.slice(at, sign.index) })
      add({ ...look, text: sign[0], link })
      at = sign.index + sign[0].length
    }
    add({ ...look, text: text.slice(at) })
  }
  const within = (inner: readonly Token[], more: Look): void => {
    const [first, ...rest] = linesOf(inner, sources, { ...look, ...more })
    lines.at(-1)!.push(...first!)
    lines.push(...rest)
  }
  for (const token of tokens as readonly MarkedToken[]) {
    switch (token.type) {
      case 'strong': within(token.tokens, { bold: true }); break
      case 'em': within(token.tokens, { italic: true }); break
      case 'del': within(token.tokens, { struck: true }); break
      case 'codespan': add({ ...look, text: token.text, code: true }); break
      case 'br': lines.push([]); break
      case 'escape': say(token.text); break
      case 'link': {
        const link = addressIn(token.href)
        if (link === null) within(token.tokens, {})
        else {
          within(token.tokens, { link })
          const host = elsewhere(token.text, link)
          if (host !== null) add({ ...look, text: ` (${host})` })
        }
        break
      }
      case 'image': {
        const link = addressIn(token.href)
        add({ ...look, text: token.text || (link === null ? '' : new URL(link).hostname), ...(link !== null && { link }) })
        break
      }
      case 'html':
        if (/^<br\s*\/?>$/i.test(token.text.trim())) lines.push([])
        else say(token.text)
        break
      default:
        if ('tokens' in token && token.tokens) within(token.tokens, {})
        else say(readable('text' in token ? String(token.text) : token.raw).replace(/\s*\n\s*/g, ' '))
    }
  }
  return lines
}

const wordsOf = (lines: readonly Run[][]): string => lines.map((line) => line.map(({ text }) => text).join('')).join('\n')

const inline = ({ text, bold, italic, struck, code, link }: Run, more: Record<string, unknown>): object => ({
  type: 'TextRun', text, ...(bold && { weight: 'Bolder' }), ...(italic && { italic: true }), ...(struck && { strikethrough: true }), ...(code && { fontType: 'Monospace' }),
  ...(link !== undefined && { color: 'Accent', selectAction: { type: 'Action.OpenUrl', url: link } }), ...more,
})
/** An element for each line: a line that ends within a run is not shown everywhere. */
const textOf = (lines: readonly Run[][], more: Record<string, unknown> = {}, runs: Record<string, unknown> = {}): CardElement[] =>
  lines.filter((line) => line.length > 0).map((line, i) => ({ type: 'RichTextBlock', inlines: line.map((run) => inline(run, runs)), ...(i > 0 && { spacing: 'None' }), ...more }))

// ── parts of a text ────────────────────────────────────────────────────

/** A text block reads some Markdown. One of these signs in it would not be shown. */
const HAS_SIGNS = /[*_[\]\\`<>~#&]|^\s*(?:\d+[.)]|[-+])\s/
const SIZES = ['Large', 'Medium', 'Default'] as const

function heading(lines: readonly Run[][], depth: number): CardElement[] {
  const text = wordsOf(lines)
  const size = SIZES[Math.min(depth, SIZES.length) - 1]!
  // only a text block can be a heading for a screen reader
  if (!HAS_SIGNS.test(text) && !lines.flat().some(({ link }) => link !== undefined)) return [{ type: 'TextBlock', text, size, weight: 'Bolder', style: 'heading', wrap: true, spacing: 'Medium' }]
  return textOf(lines, { spacing: 'Medium' }, { size, weight: 'Bolder' })
}

/** The spaces in front stay: without them, some languages say something else. */
const codeLine = (line: string): string => line.replaceAll('\t', '    ').replace(/^ +/, (spaces) => '\u00a0'.repeat(spaces.length)) || '\u00a0'

function code(text: string): CardElement {
  return { type: 'Container', style: 'emphasis', items: text.split('\n').map((line, i) => ({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text: codeLine(line), fontType: 'Monospace', size: 'Small' }], ...(i > 0 && { spacing: 'None' }) })) }
}

function table({ header, rows, align }: Tokens.Table, sources: Message['sources']): CardElement[] {
  const side = (i: number): Record<string, unknown> => (align[i] === 'right' ? { horizontalAlignment: 'Right' } : align[i] === 'center' ? { horizontalAlignment: 'Center' } : {})
  const heads = header.map(({ tokens }) => linesOf(tokens, sources))
  if (header.length > MOST_COLUMNS) {
    // a block for each row, with the name of the column before each value
    return rows.map((row) => ({
      type: 'Container', separator: true, spacing: 'Small',
      items: row.flatMap(({ tokens }, i) => {
        const [first = [], ...rest] = linesOf(tokens, sources)
        const name = wordsOf(heads[i] ?? [])
        return textOf([[...(name === '' ? [] : [{ text: `${name}: `, bold: true as const }]), ...first], ...rest], { spacing: 'None' })
      }),
    }))
  }
  const cell = (lines: readonly Run[][], i: number, runs = {}): CardElement => ({ type: 'TableCell', items: lines.flat().length === 0 ? textOf([[{ text: '\u00a0' }]]) : textOf(lines, side(i), runs) })
  return [{
    type: 'Table', columns: header.map(() => ({ width: 1 })),
    rows: [{ type: 'TableRow', style: 'emphasis', cells: heads.map((lines, i) => cell(lines, i, { weight: 'Bolder' })) }, ...rows.map((row) => ({ type: 'TableRow', cells: row.map(({ tokens }, i) => cell(linesOf(tokens, sources), i)) }))],
  }]
}

function list({ items, ordered, start }: Tokens.List, sources: Message['sources'], depth: number): CardElement[] {
  return items.flatMap(({ tokens, task, checked }, i): CardElement[] => {
    const sign = `${ordered ? `${Number(start || 1) + i}.` : depth % 2 === 0 ? '•' : '◦'}${task ? (checked ? ' ☑' : ' ☐') : ''}`
    const inner = elementsOf(tokens as MarkedToken[], sources, depth + 1)
    const items = inner.length === 0 ? textOf([[{ text: '\u00a0' }]]) : inner
    if (depth >= DEEPEST_LIST) return [...textOf([[{ text: sign }]]), ...items]
    return [{ type: 'ColumnSet', spacing: 'Small', columns: [{ type: 'Column', width: 'auto', items: textOf([[{ text: sign }]]) }, { type: 'Column', width: 'stretch', spacing: 'Small', items }] }]
  })
}

function elementsOf(tokens: readonly MarkedToken[], sources: Message['sources'], depth = 0): CardElement[] {
  /** A line across stands above what comes next. */
  let isBelowLine = false
  return tokens.flatMap((token): CardElement[] => {
    if (token.type === 'hr') isBelowLine = true
    const [first, ...rest] = elementsOfOne(token, sources, depth)
    if (first === undefined) return []
    const all = isBelowLine ? [{ ...first, separator: true, spacing: 'Medium' }, ...rest] : [first, ...rest]
    isBelowLine = false
    return all
  })
}

function elementsOfOne(token: MarkedToken, sources: Message['sources'], depth: number): CardElement[] {
  switch (token.type) {
    case 'space': case 'def': case 'hr': case 'checkbox': return []
    case 'heading': return heading(linesOf(token.tokens, sources), token.depth)
    case 'code': return [code(token.text)]
    case 'table': return table(token, sources)
    case 'list': return list(token, sources, depth)
    case 'blockquote': return [{ type: 'Container', style: 'emphasis', items: elementsOf(token.tokens as MarkedToken[], sources, depth) }]
    // it is shown as it was written
    case 'html': return textOf(token.text.trim().split('\n').map((text) => [{ text: readable(text) }]))
    default: return textOf(linesOf('tokens' in token && token.tokens ? token.tokens : [token], sources))
  }
}

// ── a message ──────────────────────────────────────────────────────────

const action = (button: Button): object => ('link' in button ? { type: 'Action.OpenUrl', title: button.label, url: button.link } : { type: 'Action.Submit', title: button.label, data: { choice: button.choice } })

/** The numbers of the sources that a text names. */
export const namedIn = (text: string, sources: Message['sources'] = []): number[] => [...new Set([...text.matchAll(/\[(\d{1,3})\]/g)].map(([, number]) => Number(number)))].filter((number) => sources[number - 1] !== undefined).sort((a, b) => a - b)

/** `1 Invoice inv-1001 · 2 Refund rules, page 3`. A text that names none of them rests on all of them. */
function listed(text: string, sources: NonNullable<Message['sources']>): CardElement[] {
  const named = namedIn(text, sources)
  const shown = named.length > 0 ? named : sources.map((_, i) => i + 1)
  const inlines = shown.flatMap((number, i) => {
    const { title, link } = sources[number - 1]!
    const address = addressIn(link ?? '')
    return [...(i > 0 ? [inline({ text: '  ·  ' }, { size: 'Small', isSubtle: true })] : []), inline({ text: `${number} ${title}`, ...(address !== null && { link: address }) }, { size: 'Small', ...(address === null && { isSubtle: true }) })]
  })
  return inlines.length === 0 ? [] : [{ type: 'RichTextBlock', separator: true, spacing: 'Medium', inlines }]
}

export function cardOf({ text, agent, sources = [], buttons = [] }: Message): Card {
  const tokens = tokensOf(text)
  const body = [...(agent === undefined ? [] : heading([[{ text: agent }]], 2)), ...elementsOf(tokens, sources), ...listed(text, sources)]
  const isWide = tokens.some(({ type }) => type === 'table' || type === 'code')
  return { type: 'AdaptiveCard', version: '1.5', body, ...(buttons.length > 0 && { actions: buttons.slice(0, MOST_BUTTONS).map(action) }), ...(isWide && { msteams: { width: 'Full' } }) }
}

/** The words alone: for a sentence of the bot itself, for what a phone says about a new message, and when Teams does not take a card. */
export function plainText(text: string): string {
  const said = (tokens: readonly MarkedToken[]): string[] => tokens.flatMap((token): string[] => {
    switch (token.type) {
      case 'space': case 'def': case 'hr': case 'checkbox': return []
      case 'code': return [token.text]
      case 'blockquote': return said(token.tokens as MarkedToken[])
      case 'list': return [token.items.map(({ tokens, task, checked }, i) => `${token.ordered ? `${Number(token.start || 1) + i}.` : '•'} ${task ? (checked ? '☑ ' : '☐ ') : ''}${said(tokens as MarkedToken[]).join('\n').replaceAll('\n', '\n  ')}`).join('\n')]
      case 'table': return [[token.header, ...token.rows].map((row) => row.map(({ tokens }) => wordsOf(linesOf(tokens)).replaceAll('\n', ' ')).join(' | ')).join('\n')]
      case 'html': return [readable(token.text.trim())]
      default: return [wordsOf(linesOf('tokens' in token && token.tokens ? token.tokens : [token]))]
    }
  })
  return said(tokensOf(text)).join('\n\n')
}

// ── a long one ─────────────────────────────────────────────────────────

const sizeOf = (text: string, sources: Message['sources']): number => JSON.stringify(elementsOf(tokensOf(text), sources)).length

/** The Markdown in pieces of which each fits into a card, cut where a new thought begins. */
export function piecesOf(text: string, sources: Message['sources'], most = MOST_OF_A_PART): string[] {
  if (sizeOf(text, sources) <= most) return [text]
  const tokens = tokensOf(text)
  // what stands for an address anywhere stands for it in each piece
  const known = tokens.filter(({ type }) => type === 'def').map(({ raw }) => raw.trim()).join('\n')
  const pieces: string[] = []
  /** What the next piece holds so far, and a heading that stands at the end of it. */
  let [now, heading, size] = ['', '', 0]
  const put = (raw: string, isHeading = false): void => {
    const more = sizeOf(raw, sources)
    if (now !== '' && size + more > most) {
      pieces.push(now)
      // a heading goes with what stands below it
      ;[now, size] = ['', heading === '' ? 0 : sizeOf(heading, sources)]
    }
    if (isHeading) heading += raw
    else [now, heading] = [now + heading + raw, '']
    size += more
  }
  for (const token of tokens) {
    if (token.type === 'def') continue
    if (sizeOf(token.raw, sources) <= most) put(token.raw, token.type === 'heading')
    else for (const raw of brokenUp(token, (part) => part.length <= most && sizeOf(part, sources) <= most)) put(raw)
  }
  if ((now + heading).trim() !== '') pieces.push(now + heading)
  return pieces.map((piece) => (known === '' ? piece.trim() : `${piece.trim()}\n\n${known}`))
}

/** One part of a text that is too large for a card. */
function brokenUp(token: MarkedToken, fits: (raw: string) => boolean): string[] {
  /** As many at a time as fit. `whole` makes a text of some of them. */
  const inGroups = (all: readonly string[], whole: (some: readonly string[]) => string): string[] => {
    if (all.length > 1 && !fits(whole(all))) {
      const middle = Math.ceil(all.length / 2)
      return [...inGroups(all.slice(0, middle), whole), ...inGroups(all.slice(middle), whole)]
    }
    return all.length === 1 && !fits(whole(all)) ? cut(all[0]!, (part) => fits(whole([part]))).map((part) => whole([part])) : [whole(all)]
  }
  switch (token.type) {
    case 'code': {
      const fence = '`'.repeat(Math.max(3, ...[...token.text.matchAll(/`+/g)].map(([marks]) => marks.length + 1)))
      return inGroups(token.text.split('\n'), (lines) => `${fence}\n${lines.join('\n')}\n${fence}\n\n`)
    }
    case 'table': {
      const [head = '', line = '', ...rows] = token.raw.trimEnd().split('\n')
      return inGroups(rows, (some) => `${head}\n${line}\n${some.join('\n')}\n\n`)
    }
    case 'list': {
      const first = Number(token.start || 1)
      // each item says its own number, because only the first one of a list is read
      const items = token.items.map(({ raw }, i) => (token.ordered ? raw.replace(/^(\s*)\d+/, `$1${first + i}`) : raw).trimEnd())
      return inGroups(items, (some) => `${some.join('\n')}\n\n`)
    }
    default: return inGroups([token.raw.trimEnd()], ([text]) => `${text}\n\n`)
  }
}

/** A text without a place to cut it: between two sentences or words when there are some, and never within a letter. */
function cut(text: string, fits: (part: string) => boolean): string[] {
  const parts: string[] = []
  let rest = [...text]
  let length = rest.length
  while (rest.length > 0 && !fits(rest.join(''))) {
    // the next part is about as long as the one before
    length = Math.min(rest.length, length * 2)
    while (length > 1 && !fits(rest.slice(0, length).join(''))) length = Math.ceil(length / 2)
    const start = rest.slice(0, length).join('')
    const at = Math.max(start.lastIndexOf('. ') + 1, start.lastIndexOf('\n'))
    const end = at > start.length / 2 ? at : start.lastIndexOf(' ') > start.length / 2 ? start.lastIndexOf(' ') : start.length
    parts.push(start.slice(0, end))
    rest = [...start.slice(end), ...rest.slice(length)]
  }
  return [...parts, rest.join('')].map((part) => part.trim()).filter((part) => part !== '')
}
