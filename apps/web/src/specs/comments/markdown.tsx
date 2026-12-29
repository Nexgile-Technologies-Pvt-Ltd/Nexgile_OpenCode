/**
 * A comment body as React elements (SPC-05 step 6). The body is Markdown, read with a small reader of its own and
 * drawn as elements, never as HTML: raw HTML (`<script>`, `<img onerror=…>`) shows as the text it is.
 *
 * What it reads: paragraphs and line breaks, `#` headings, `>` quotes, `-` and `1.` lists with lists in them, an item's box (`- [ ]`, `- [x]`), tables, a backslash that takes a sign as it is (`\\<`),
 * fenced code blocks, `` `code` `` (in the words of a link too), `**bold**`, `*italic*`, links `[text](href)` (a link only when SPC-15's `isSafeHref` allows its target: otherwise the text
 * alone; the address of a file, `../../src/a.ts`, stands beside it as text), images `![alt](src)` (never drawn: their alt text, as attachments are SPC-17's) and mentions
 * `@[Name](user:<id>)` (the name, marked as a mention). A document's reference to code, `#[[file:src/a.ts]]`, is a link in a document only:
 * agents write it in answers and comments too, and there the path stands as code, also when it is in backticks.
 */
import type { ReactNode } from 'react'
import { isSafeHref } from '@nexgile/spec-editor/links'
import { CODE_REFERENCE_PATTERN, codeReferenceTarget } from '@nexgile/spec-model/code-reference'
import { CodeText, Diagram } from '../design-docs/Diagram'
import { useNewScreens } from '../hooks/useNewScreens'
import { langOf } from '../text-lang'
import { isListLine, listFrom, tableFrom, type ItemBox, type LineList, type LineTable } from './line-blocks'

export type CommentInline =
  | { type: 'text'; text: string }
  /** `parts`: what the text is made of, when it holds more than words (`**\`npm test\` first**`). */
  | { type: 'strong'; text: string; parts?: CommentInline[] }
  | { type: 'em'; text: string; parts?: CommentInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string | null }
  | { type: 'image'; alt: string }
  | { type: 'mention'; name: string; userId: string }
  | { type: 'break' }

export type CommentBlock = { type: 'paragraph'; content: CommentInline[] } | { type: 'heading'; level: number; content: CommentInline[] } | { type: 'quote'; blocks: CommentBlock[] } | LineList<CommentInline> | LineTable<CommentInline> | { type: 'code'; text: string; isDiagram: boolean }

// a link's target may hold one level of parentheses (`javascript:alert(1)` is read whole, then refused); bold may hold italics
// (`**Section 5 (*Shops*)**`) and italics bold; a star with a space behind it is a star (`5 * 3 * 2`)
const INLINE = /@\[([^\]\n]{1,200})\]\(user:([0-9a-f-]{36})\)|!\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)|\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))*)\)|\*\*((?:[^*\n]|\*[^*\n]+\*)+?)\*\*|`([^`\n]+)`|\*(?![\s*])((?:[^*\n]|\*\*[^*\n]+\*\*)+?)(?<!\s)\*(?!\*)|\\([!-/:-@[-`{-~])/g
/** The same, and a document's reference to code as the last two groups. */
const PARTS = new RegExp(`${INLINE.source}|${CODE_REFERENCE_PATTERN.source}`, 'g')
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

/** A bold or italic part, with the code, links and italics inside it. */
export function emphasisOf(type: 'strong' | 'em', text: string): Extract<CommentInline, { type: 'strong' | 'em' }> {
  const parts = parseCommentInline(text)
  return parts.every((p) => p.type === 'text') ? { type, text: parts.map((p) => (p.type === 'text' ? p.text : '')).join('') } : { type, text, parts }
}

export function parseCommentInline(text: string): CommentInline[] {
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
      if (safe && !here && m[6] !== words) push(` (${m[6]})`)
    }
    else if (m[7] !== undefined) out.push(emphasisOf('strong', m[7]))
    else if (m[8] !== undefined) {
      const reference = ONE_REFERENCE.exec(m[8])
      out.push({ type: 'code', text: reference ? placeOfCode(reference[2]!) : m[8] })
    }
    else if (m[9] !== undefined) out.push(emphasisOf('em', m[9]))
    else if (m[10] !== undefined) push(m[10])
    else out.push({ type: 'code', text: placeOfCode(m[12]!) })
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

const CODE_CLASS = 'rounded bg-foreground/[0.06] px-1 font-mono text-[0.9em]'

/** The words of a link, with the names of code in them. */
const linkWords = (text: string): ReactNode => text.split(/`([^`]+)`/).map((part, i) => (i % 2 === 1 ? <code key={i} className={CODE_CLASS}>{part}</code> : part))

function Inline({ parts, mentionLabel, mayFollow }: { parts: CommentInline[]; mentionLabel: (name: string) => string; mayFollow?: (href: string) => boolean }): ReactNode {
  return parts.map((p, i) => {
    switch (p.type) {
      case 'text':
        return <span key={i}>{p.text}</span>
      case 'strong':
        return <strong key={i}>{p.parts ? <Inline parts={p.parts} mentionLabel={mentionLabel} mayFollow={mayFollow} /> : p.text}</strong>
      case 'em':
        return <em key={i}>{p.parts ? <Inline parts={p.parts} mentionLabel={mentionLabel} mayFollow={mayFollow} /> : p.text}</em>
      case 'code':
        return (
          <code key={i} className={CODE_CLASS}>
            {p.text}
          </code>
        )
      case 'link':
        return p.href && (mayFollow?.(p.href) ?? true) ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline underline-offset-2">
            {linkWords(p.text)}
          </a>
        ) : (
          <span key={i} data-comment-unsafe-link="">
            {linkWords(p.text)}
          </span>
        )
      case 'image':
        return p.alt ? (
          <span key={i} className="text-foreground/70" data-comment-image="">
            {p.alt}
          </span>
        ) : null
      case 'mention':
        return (
          <span key={i} className="rounded bg-accent/10 px-0.5 font-medium" data-comment-mention={p.userId} title={mentionLabel(p.name)}>
            @{p.name}
          </span>
        )
      case 'break':
        return <br key={i} />
    }
  })
}

/**
 * An item of a list, its words behind its box when it has one (the box takes the place of the dot, not of a number). The
 * box says what the text says and takes no click: the text is changed where it is written.
 */
export function ListItem({ box, ordered, words, children }: { box: ItemBox; ordered: boolean; words: ReactNode; children?: ReactNode }) {
  if (box === null)
    return (
      <li>
        {words}
        {children}
      </li>
    )
  return (
    <li className={ordered ? undefined : '-ml-4 list-none'}>
      <label>
        <input type="checkbox" checked={box} disabled className="mr-1.5 align-middle" />
        {words}
      </label>
      {children}
    </li>
  )
}

/** WRK-5: a ```mermaid block is drawn with the new screens, and stays text without them. */
function DiagramBlock({ text }: { text: string }) {
  return useNewScreens() ? <Diagram source={text} /> : <CodeText text={text} />
}

type DrawnLinks = { mentionLabel: (name: string) => string; mayFollow?: (href: string) => boolean }

/** A list, each item with the list nested under it, further in at each level. */
function List({ list, depth, ...links }: { list: LineList<CommentInline>; depth: number } & DrawnLinks) {
  const Tag = list.ordered ? 'ol' : 'ul'
  return (
    <Tag className={`${list.ordered ? 'list-decimal' : depth % 2 === 1 ? 'list-disc' : 'list-[circle]'} pl-4`}>
      {list.items.map((item, j) => (
        <ListItem key={j} box={item.box} ordered={list.ordered} words={<Inline parts={item.content} {...links} />}>
          {item.list && <List list={item.list} depth={depth + 1} {...links} />}
        </ListItem>
      ))}
    </Tag>
  )
}

function Blocks({ blocks, ...links }: { blocks: CommentBlock[] } & DrawnLinks): ReactNode {
  return blocks.map((b, i) => {
    switch (b.type) {
      case 'paragraph':
        return (
          <p key={i}>
            <Inline parts={b.content} {...links} />
          </p>
        )
      case 'heading':
        return (
          <p key={i} className="font-semibold" role="heading" aria-level={Math.min(6, b.level + 3)}>
            <Inline parts={b.content} {...links} />
          </p>
        )
      case 'quote':
        return (
          <blockquote key={i} className="flex flex-col gap-1.5 border-l-2 border-border pl-3">
            <Blocks blocks={b.blocks} {...links} />
          </blockquote>
        )
      case 'code':
        return b.isDiagram ? <DiagramBlock key={i} text={b.text} /> : <CodeText key={i} text={b.text} />
      case 'list':
        return <List key={i} list={b} depth={1} {...links} />
      case 'table':
        return (
          // wider than its place: the table scrolls, not the page, and with the keyboard too
          <div key={i} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} data-comment-table="">
            <table className="border-collapse text-start">
              <thead>
                <tr>
                  {b.head.map((cell, j) => (
                    <th key={j} scope="col" className="border border-border px-2 py-1 text-start font-semibold">
                      <Inline parts={cell} {...links} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, j) => (
                      <td key={j} className="border border-border px-2 py-1 align-top">
                        <Inline parts={cell} {...links} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
    }
  })
}

/** A comment body, drawn. A link `mayFollow` refuses is text (SGN-2.2: a guest's, `editor/guest-links.ts`). */
export function CommentMarkdown({ body, ...links }: { body: string } & DrawnLinks) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 break-words text-label-sm" lang={langOf(body)} data-comment-body="">
      <Blocks blocks={parseCommentMarkdown(body)} {...links} />
    </div>
  )
}
