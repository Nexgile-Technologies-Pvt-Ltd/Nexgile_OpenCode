/**
 * What an agent says is Markdown, and each chat program shows of that something else. Here is what all of them share: the words of a text without
 * its signs, where a link may lead, and a long text in pieces.
 */
import { type MarkedToken, type Token, walkTokens } from 'marked'
import { elsewhere, markdownTokens, meantMarkdown } from '@nexgile/agent-spec/text-tree'
import type { Message } from './channel.ts'

export { elsewhere }
export const tokensOf = (text: string): MarkedToken[] => markdownTokens(text) as MarkedToken[]

/**
 * An answer as its agent meant it, in Markdown by the rules: with formulas, footnotes, tags and lists that no chat program knows as words and signs that each
 * one shows. What a person or the bot itself says stays as it is.
 */
export const meant = (message: Message, isNew = false): Message => ({ ...message, text: meantMarkdown(message.text, { littleAsLetters: true }, { joinsLines: true, isNew }) })

// ── words ──────────────────────────────────────────────────────────────

export interface Run {
  text: string
  bold?: true
  italic?: true
  struck?: true
  underlined?: true
  code?: true
  /** A line of a block of code. */
  block?: true
  link?: string
}
type Look = Omit<Run, 'text'>

const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
export const readable = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return SIGNS[name.toLowerCase()]!
    const code = decimal === undefined ? Number.parseInt(hex!, 16) : Number(decimal)
    return code > 31 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : all
  })

/** Where a link may lead. Null: nowhere that somebody can open from a chat. */
export function addressIn(href: string): string | null {
  const url = URL.canParse(href) ? new URL(href) : null
  return url && ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : null
}

/** Each link and each picture of a text once, as it is written there. */
export function markdownLinks(text: string): Array<{ raw: string; href: string; words: string }> {
  const found = new Map<string, { raw: string; href: string; words: string }>()
  walkTokens(tokensOf(text), (token) => {
    if (token.type === 'link' || token.type === 'image') found.set(token.raw, { raw: token.raw, href: String(token.href), words: token.text || String(token.href) })
  })
  return [...found.values()]
}

/** One list for each line. */
export function linesOf(tokens: readonly Token[], sources: Message['sources'] = [], outer: Look = {}): Run[][] {
  let look = outer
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
  for (const [at, token] of (tokens as readonly MarkedToken[]).entries()) {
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
        else if (token.raw === '<u>' && tokens.slice(at + 1).some(({ raw }) => raw === '</u>')) look = { ...look, underlined: true }
        else if (token.raw === '</u>' && look.underlined && !outer.underlined) {
          const { underlined: _, ...rest } = look
          look = rest
        }
        else say(token.text)
        break
      default:
        if ('tokens' in token && token.tokens) within(token.tokens, {})
        else for (const [index, line] of readable('text' in token ? String(token.text) : token.raw).split(/\s*\n\s*/).entries()) {
          // a new line is a new line: `meant` has joined those that only a program broke
          if (index > 0) lines.push([])
          say(line)
        }
    }
  }
  return lines
}

export const wordsOf = (lines: readonly Run[][]): string => lines.map((line) => line.map(({ text }) => text).join('')).join('\n')

/** The numbers of the sources that a text names. */
export const namedIn = (text: string, sources: Message['sources'] = []): number[] => [...new Set([...text.matchAll(/\[(\d{1,3})\]/g)].map(([, number]) => Number(number)))].filter((number) => sources[number - 1] !== undefined).sort((a, b) => a - b)

/**
 * A text as lines, for a chat program that shows no lists and no tables: with a sign before each item, and a table row by row. A heading is bold, and
 * everything else keeps its look.
 */
export function flatOf(text: string, sources: Message['sources'] = []): Run[][] {
  const plain = (words: string): Run[][] => words.split('\n').map((line) => (line === '' ? [] : [{ text: line }]))
  const after = (sign: string, lines: Run[][]): Run[][] => lines.map((line, i) => (i === 0 ? [{ text: sign }, ...line] : line.length === 0 ? line : [{ text: '  ' }, ...line]))
  /** Two parts with nothing between them when they stand in an item, and with an empty line otherwise. */
  const said = (tokens: readonly MarkedToken[], between: Run[][]): Run[][] => tokens.flatMap((token): Run[][][] => {
    switch (token.type) {
      case 'space': case 'def': case 'hr': case 'checkbox': return []
      case 'code': return [token.text.split('\n').map((line) => [{ text: line, code: true, block: true }])]
      case 'blockquote': return [said(token.tokens as MarkedToken[], between)]
      case 'list': return [token.items.flatMap(({ tokens, task, checked }, i) => after(`${token.ordered ? `${Number(token.start || 1) + i}.` : '•'} ${task ? (checked ? '☑ ' : '☐ ') : ''}`, said(tokens as MarkedToken[], [])))]
      case 'table': return [[token.header, ...token.rows].map((row) => row.flatMap(({ tokens }, i) => [...(i > 0 ? [{ text: ' | ' }] : []), ...linesOf(tokens, sources).filter((line) => line.length > 0).flatMap((line, n) => [...(n > 0 ? [{ text: line[0]!.text.startsWith('•') ? ' ' : ' · ' }] : []), ...line])]))]
      case 'html': return [plain(readable(token.text.trim()))]
      default: return [linesOf('tokens' in token && token.tokens ? token.tokens : [token], sources, token.type === 'heading' ? { bold: true } : {})]
    }
  }).filter((lines) => lines.some((line) => line.length > 0)).flatMap((lines, i) => (i > 0 ? [...between, ...lines] : lines))
  return said(tokensOf(text), [[]])
}

/** The words alone: for a sentence of the bot itself, for what a phone says about a new message, and when Teams does not take a card. */
export const plainText = (text: string): string => wordsOf(flatOf(text))

// ── a long one ─────────────────────────────────────────────────────────

/** What one message of a chat program takes of a text. */
export interface Room {
  most: number
  /** How much of it a part of the text needs. */
  sizeOf(text: string): number
}

/** The Markdown in pieces of which each fits into a message, cut where a new thought begins. */
export function piecesOf(text: string, { most, sizeOf }: Room): string[] {
  if (sizeOf(text) <= most) return [text]
  const tokens = tokensOf(text)
  // what stands for an address anywhere stands for it in each piece
  const known = tokens.filter(({ type }) => type === 'def').map(({ raw }) => raw.trim()).join('\n')
  const pieces: string[] = []
  /** What the next piece holds so far, and a heading that stands at the end of it. */
  let [now, heading, size] = ['', '', 0]
  const put = (raw: string, isHeading = false): void => {
    const more = sizeOf(raw)
    if (now !== '' && size + more > most) {
      pieces.push(now)
      // a heading goes with what stands below it
      ;[now, size] = ['', heading === '' ? 0 : sizeOf(heading)]
    }
    if (isHeading) heading += raw
    else [now, heading] = [now + heading + raw, '']
    size += more
  }
  for (const token of tokens) {
    if (token.type === 'def') continue
    if (sizeOf(token.raw) <= most) put(token.raw, token.type === 'heading')
    else for (const raw of brokenUp(token, (part) => part.length <= most && sizeOf(part) <= most)) put(raw)
  }
  if ((now + heading).trim() !== '') pieces.push(now + heading)
  return pieces.map((piece) => (known === '' ? piece.trim() : `${piece.trim()}\n\n${known}`))
}

/** A long message as several with these texts: each says which one it is and names its own sources, and the buttons stand below the last. */
export function inPieces(message: Message, pieces: readonly string[]): Message[] {
  const { text: _text, agent, sources, buttons, ...rest } = message
  if (pieces.length === 1) return [message]
  return pieces.map((text, i) => ({
    ...rest, text, ...(agent !== undefined && { agent: `${agent} (${i + 1}/${pieces.length})` }), ...(sources && namedIn(text, sources).length > 0 && { sources }), ...(buttons && i === pieces.length - 1 && { buttons }),
  }))
}

/** One part of a text that is too large for a message. */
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
