/**
 * The Markdown of a comment, read without React: what `markdown.tsx` draws. The agent's answers (`agent/chat/answer.ts`), the notes of a
 * package and a paste into a field of Markdown (`editor/page-markdown.ts`) read it too.
 */
import { isSafeHref } from '@nexgile/spec-editor/links'
import { CODE_REFERENCE_PATTERN, codeReferenceTarget } from '@nexgile/spec-model/code-reference'
import { WIDE_MARKS } from '@nexgile/shared/utils/written-address'
import { shortText } from '../../short-text'
import { isListLine, listFrom, tableFrom, type LineList, type LineTable } from './line-blocks'

export type CommentInline =
  | { type: 'text'; text: string }
  /** `parts`: what the text is made of, when it holds more than words (`**\`npm test\` first**`). */
  | { type: 'strong'; text: string; parts?: CommentInline[] }
  | { type: 'em'; text: string; parts?: CommentInline[] }
  | { type: 'strike'; text: string; parts?: CommentInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string | null }
  | { type: 'image'; alt: string }
  | { type: 'mention'; name: string; userId: string }
  | { type: 'break' }

export type CommentBlock = { type: 'paragraph'; content: CommentInline[] } | { type: 'heading'; level: number; content: CommentInline[] } | { type: 'quote'; blocks: CommentBlock[] } | LineList<CommentInline> | LineTable<CommentInline> | { type: 'code'; text: string; isDiagram: boolean }

// a link's target may hold one level of parentheses (`javascript:alert(1)` is read whole, then refused); bold may hold italics
// (`**Section 5 (*Shops*)**`) and italics bold; a star with a space behind it is a star (`5 * 3 * 2`)
const INLINE = /@\[([^\]\n]{1,200})\]\(user:([0-9a-f-]{36})\)|!\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)|\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))*)\)|\*\*((?:[^*\n]|\*[^*\n]+\*)+?)\*\*|`([^`\n]+)`|\*(?![\s*])((?:[^*\n]|\*\*[^*\n]+\*\*)+?)(?<!\s)\*(?!\*)|\\([!-/:-@[-`{-~])/g
/** The same, a document's reference to code as two groups, struck words, and an address as people paste it (`<https://…>` too, as a mail writes it). */
const PARTS = new RegExp(`${INLINE.source}|${CODE_REFERENCE_PATTERN.source}|~~(?!\\s)([^~\\n]+?)(?<!\\s)~~|<([hH]ttps?:\\/\\/[^\\s<>]+)>|(?<![\\w/])([hH]ttps?:\\/\\/[^\\s<>"\`\\u0000${WIDE_MARKS}]+)`, 'g')
const ONE_REFERENCE = new RegExp(`^\\s*${CODE_REFERENCE_PATTERN.source}\\s*$`)

/** What a reference to code says: its repository, where it names one, with its path, and its lines (`src/pay.ts:10-20`). */
function placeOfCode(target: string): string {
  const { repository, path, lineFrom, lineTo } = codeReferenceTarget(target)
  const place = [repository, path.replace(/^\/+|\/+$/g, '')].filter(Boolean).join('/') || target
  return `${place}${lineFrom === null ? '' : `:${lineFrom}${lineTo === null ? '' : `-${lineTo}`}`}`
}
/**
 * An address written from a file of the repository (`../../src/a.ts`, `design-api.md`), as in a document: a comment and an answer
 * are in no file, so this site would only answer "Page not found" (#1728). It is shown beside the words.
 */
const FROM_A_FILE = /^(?![a-z][a-z0-9+.-]*:|[/#])/i
/** The words of a link that are bold, italic or code as a whole: `[**the rules**](…)`. */
const WHOLE_STYLED = /^(\*\*|\*|`)([^*`]+)\1$/

/**
 * A sign written by its name or number, as Markdown reads it outside code: a model writes `Notices &lt;b&gt;` for
 * words that stand in a title as they are. It becomes a text, never HTML; a control character stays as it is typed.
 */
const ENTITY = /&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' } as const

export function readEntities(text: string): string {
  return text.replace(ENTITY, (typed: string, name?: keyof typeof NAMED, decimal?: string, hex?: string) => {
    if (name) return NAMED[name]
    const code = decimal ? parseInt(decimal, 10) : parseInt(hex!, 16)
    const drawn = code >= 0x20 && !(code >= 0x7f && code < 0xa0) && !(code >= 0xd800 && code < 0xe000) && code <= 0x10ffff
    return drawn ? String.fromCodePoint(code) : typed
  })
}

/** The address without the signs of the sentence it stands in: `(see https://a.test/x).` A bracket that the address opens itself is its own. */
export function addressIn(typed: string): string {
  const count = (sign: string) => typed.split(sign).length - 1
  const left = { ')': count(')') - count('('), ']': count(']') - count('[') }
  let end = typed.length
  for (; end > 0; end -= 1) {
    const sign = typed[end - 1]!
    if ((sign === ')' || sign === ']') && left[sign] > 0) left[sign] -= 1
    else if (!'.,;:!?\'’»*_'.includes(sign)) break
  }
  return typed.slice(0, end)
}

/** A bold, italic or struck part, with the code, links and italics inside it. */
export function emphasisOf(type: 'strong' | 'em' | 'strike', text: string, files: FileLinks = 'address'): Extract<CommentInline, { type: 'strong' | 'em' | 'strike' }> {
  const parts = parseCommentInline(text, files)
  return parts.every((p) => p.type === 'text') ? { type, text: parts.map((p) => (p.type === 'text' ? p.text : '')).join('') } : { type, text, parts }
}

/** Whether the address of a file (`../specs/basket/design.md`) stands behind the words of its link, or the words stand alone. */
export type FileLinks = 'address' | 'words'

export function parseCommentInline(text: string, files: FileLinks = 'address'): CommentInline[] {
  const out: CommentInline[] = []
  const push = (s: string) => {
    const lines = s.split('\n')
    lines.forEach((line, i) => {
      if (i > 0) out.push({ type: 'break' })
      const last = out.at(-1)
      if (line === '') return
      // words beside a sign that was taken as it is are one text
      if (last?.type === 'text') last.text += line
      else out.push({ type: 'text', text: line })
    })
  }
  let at = 0
  for (const m of text.matchAll(PARTS)) {
    if (m.index! > at) push(readEntities(text.slice(at, m.index)))
    if (m[1] !== undefined) out.push({ type: 'mention', name: m[1], userId: m[2]! })
    else if (m[3] !== undefined) out.push({ type: 'image', alt: m[3] })
    else if (m[5] !== undefined) {
      const words = readEntities(m[5].replace(WHOLE_STYLED, '$2'))
      const safe = isSafeHref(m[6]!) && m[6] !== ''
      const here = safe && !FROM_A_FILE.test(m[6]!)
      out.push({ type: 'link', text: words, href: here ? m[6]! : null })
      if (safe && !here && m[6] !== words && files === 'address') push(` (${m[6]})`)
    }
    else if (m[7] !== undefined) out.push(emphasisOf('strong', m[7], files))
    else if (m[8] !== undefined) {
      const reference = ONE_REFERENCE.exec(m[8])
      out.push({ type: 'code', text: reference ? placeOfCode(reference[2]!) : m[8] })
    }
    else if (m[9] !== undefined) out.push(emphasisOf('em', m[9], files))
    else if (m[10] !== undefined) push(m[10])
    else if (m[12] !== undefined) out.push({ type: 'code', text: placeOfCode(m[12]) })
    else if (m[13] !== undefined) out.push(emphasisOf('strike', m[13], files))
    else {
      const address = m[14] ?? addressIn(m[15]!)
      out.push({ type: 'link', text: address, href: isSafeHref(address) ? address : null })
      if (m[15] !== undefined) {
        at = m.index! + address.length
        push(readEntities(m[15].slice(address.length)))
      }
    }
    at = m.index! + m[0].length
  }
  if (at < text.length) push(readEntities(text.slice(at)))
  return out
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const QUOTED = /^\s{0,3}>\s?(.*)$/

/** A quote in a quote in a quote; the signs of a deeper one are text. */
const MAX_QUOTES = 3

export function parseCommentMarkdown(body: string, quotes = 0): CommentBlock[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  const blocks: CommentBlock[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', content: parseCommentInline(paragraph.join('\n')) })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = /^\s{0,3}```\s*(\S*)/.exec(line)
    if (fence) {
      flush()
      const code: string[] = []
      i++
      while (i < lines.length && !/^\s{0,3}```\s*$/.test(lines[i]!)) code.push(lines[i++]!)
      blocks.push({ type: 'code', text: code.join('\n'), isDiagram: fence[1]!.toLowerCase() === 'mermaid' })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      blocks.push({ type: 'heading', level: heading[1]!.length, content: parseCommentInline(heading[2]!) })
      continue
    }
    if (quotes < MAX_QUOTES && QUOTED.test(line)) {
      flush()
      const quoted: string[] = []
      let j = i
      for (let m = QUOTED.exec(line); m; m = QUOTED.exec(lines[++j] ?? '')) quoted.push(m[1]!)
      i = j - 1
      blocks.push({ type: 'quote', blocks: parseCommentMarkdown(quoted.join('\n'), quotes + 1) })
      continue
    }
    const table = tableFrom(lines, i, parseCommentInline)
    if (table) {
      flush()
      blocks.push(table.table)
      i = table.next - 1
      continue
    }
    if (isListLine(line)) {
      flush()
      const { list, next } = listFrom(lines, i, parseCommentInline)
      blocks.push(list)
      i = next - 1
      continue
    }
    if (line.trim() === '') flush()
    else paragraph.push(line)
  }
  flush()
  return blocks
}

/** A body as one line of plain text (mentions as names, no Markdown), for the list. */
export function plainSnippet(body: string, max = 140): string {
  const text = parseCommentInline(body)
    .map((p) => (p.type === 'mention' ? `@${p.name}` : p.type === 'break' ? ' ' : p.type === 'image' ? p.alt : p.text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  return shortText(text, max)
}
