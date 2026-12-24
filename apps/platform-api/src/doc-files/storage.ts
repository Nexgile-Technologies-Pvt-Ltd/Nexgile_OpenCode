/**
 * A document as a page of Confluence (SRC-17): its body in storage format, from the same tree of blocks as the Word file and
 * the PDF (SGN-3), and the pictures that go with it as attached files.
 *
 * - The page says first what it is (`banner`): published, which version, approved when and by how many, not to be edited here.
 * - A link to another document that is published too names its page by title, and Confluence follows it when the page is
 *   renamed; any other leads to the web app. A link inside the document leads to an anchor that is put into the heading.
 * - A Mermaid diagram is a picture with its source as text for those who cannot see it; one that cannot be drawn is its source.
 * - A task list is a list with signs: a box of Confluence could be ticked there, and nothing would come of it here.
 * - A picture is named by what is in it, so one that did not change is not sent again, and an older version of the page keeps its own.
 * - Everything a document says is text: it is escaped here, and no element or macro of Confluence comes from it.
 */
import { createHash } from 'node:crypto'
import type { TreeBlock, TreeInline } from '@nexgile/spec-editor'
import type { DocFileWords, PageBanner } from './content.ts'
import { designRows } from './design-rows.ts'
import { headingAnchors, linkTarget, type DocumentParts } from './items.ts'

/** The width of a page of Confluence as it comes, in pixels: a wider picture is shown smaller, and opens in its own size. */
const PAGE_WIDTH = 760

/** The languages that the code macro of Cloud and of Data Center both know, by the names people write. Another one is shown without colours: Data Center shows an error in its place. */
const CODE_LANGUAGES: Readonly<Record<string, string>> = {
  bash: 'bash', sh: 'bash', shell: 'bash', csharp: 'c#', cs: 'c#', 'c#': 'c#', cpp: 'cpp', 'c++': 'cpp', css: 'css', diff: 'diff', groovy: 'groovy', html: 'xml', java: 'java', javascript: 'js', js: 'js',
  jsx: 'js', json: 'js', perl: 'perl', php: 'php', powershell: 'powershell', ps1: 'powershell', python: 'py', py: 'py', ruby: 'ruby', rb: 'ruby', scala: 'scala', sql: 'sql', vb: 'vb', xml: 'xml', svg: 'xml', yaml: 'yml', yml: 'yml',
}

/** A file that a page shows. */
export interface PageFile {
  name: string
  type: 'image/png' | 'image/jpeg'
  bytes: Uint8Array
}
export interface StoragePage {
  storage: string
  files: PageFile[]
}

// XML 1.0 has no way to write most control characters, a lone half of a pair, or U+FFFE and U+FFFF
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
const plain = (text: string) => text.replace(NOT_XML, '')
const escaped = (text: string) => plain(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const attribute = (text: string) => escaped(text).replaceAll('"', '&quot;').replace(/\s+/g, ' ')
/** `]]>` ends a CDATA part, so it is cut in two. */
const cdata = (text: string) => `<![CDATA[${plain(text).replaceAll(']]>', ']]]]><![CDATA[>')}]]>`

const parameter = (name: string, value: string) => `<ac:parameter ac:name="${name}">${escaped(value)}</ac:parameter>`
const codeMacro = (text: string, language: string | null) => {
  const known = CODE_LANGUAGES[language?.trim().toLowerCase() ?? '']
  return `<ac:structured-macro ac:name="code">${known ? parameter('language', known) : ''}<ac:plain-text-body>${cdata(text)}</ac:plain-text-body></ac:structured-macro>`
}
const paragraph = (text: string, look = '') => `<p${look}>${text}</p>`
/** `content` is storage format already. */
const pageLink = (title: string, content: string) => `<ac:link><ri:page ri:content-title="${attribute(title)}"/><ac:link-body>${content}</ac:link-body></ac:link>`

export function bannerStorage({ text, notice, link }: PageBanner): string {
  const back = `<a href="${attribute(link.href)}">${escaped(link.text)}</a>`
  const macro = (name: string, body: string) => `<ac:structured-macro ac:name="${name}"><ac:rich-text-body>${body}</ac:rich-text-body></ac:structured-macro>`
  return `${macro('info', paragraph(`${escaped(text)} ${back}`))}${notice === null ? '' : macro('note', paragraph(`<strong>${escaped(notice)}</strong>`))}`
}

type TaskLines = Extract<TreeBlock, { type: 'tasks' }>['lines']

/** The number a list of lines starts with, when each line is numbered and each number follows the one before (`3.`, `4.`). */
function firstNumber(lines: TaskLines): number | null {
  const numbers = lines.map((l) => (l.type === 'line' && l.mark !== null && /^\d+\.$/.test(l.mark) ? Number.parseInt(l.mark, 10) : Number.NaN))
  return numbers.every((n, i) => n === numbers[0]! + i) ? numbers[0]! : null
}

class StorageWriter {
  readonly files = new Map<string, PageFile>()
  private readonly anchors: string[]
  /** The headings that a link of the document leads to. */
  private readonly wanted: ReadonlySet<string>
  private heading = 0

  constructor(
    private readonly words: DocFileWords,
    private readonly parts: DocumentParts,
    /** The published documents by id: the titles of their pages. */
    private readonly pages: ReadonlyMap<string, string>,
    blocks: readonly TreeBlock[],
  ) {
    this.anchors = headingAnchors(blocks)
    this.wanted = new Set(anchorsLinked(blocks, parts.links))
  }

  blocks = (blocks: readonly TreeBlock[]): string => blocks.map((b) => this.block(b)).join('')

  private block(b: TreeBlock): string {
    switch (b.type) {
      case 'heading': {
        const anchor = this.anchors[this.heading++]
        const mark = anchor !== undefined && this.wanted.has(anchor) ? `<ac:structured-macro ac:name="anchor"><ac:parameter ac:name="">${escaped(anchor)}</ac:parameter></ac:structured-macro>` : ''
        return `<h${b.level}>${mark}${this.inline(b.inline)}</h${b.level}>`
      }
      case 'paragraph':
        return paragraph(this.inline(b.inline))
      case 'quote':
        return `<blockquote>${this.blocks(b.blocks)}</blockquote>`
      case 'list': {
        const items = b.items.map((item) => `<li>${item.length === 0 ? '<p></p>' : this.blocks(item)}</li>`).join('')
        return b.ordered ? `<ol${b.start === 1 ? '' : ` start="${b.start}"`}>${items}</ol>` : `<ul>${items}</ul>`
      }
      case 'tasks':
        return this.tasks(b.lines)
      case 'rule':
        return '<hr/>'
      case 'code':
        return codeMacro(b.text, b.language)
      case 'raw':
        return codeMacro(b.text, null)
      case 'diagram': {
        const drawn = this.parts.diagrams.get(b.text)
        if (!drawn) return codeMacro(b.text, null)
        const alt = `${this.words.diagram}: ${b.text.length > 1500 ? `${b.text.slice(0, 1500)}…` : b.text}`
        return paragraph(this.image('diagram', drawn, 'png', alt))
      }
      case 'design': {
        if (!b.parsed.ok) return codeMacro(b.text, null)
        const { head, rows } = designRows(b.parsed.block, this.words)
        const cell = (text: string) => text.split('\n').map((line) => paragraph(escaped(line))).join('')
        return this.table([{ header: true, cells: head.map(cell) }, ...rows.map((row) => ({ header: false, cells: row.map(cell) }))])
      }
      case 'embed': {
        const word = this.parts.videos.has(b.href) ? this.words.video : this.words.prototype
        return paragraph(`<em>${escaped(b.label.toLowerCase().startsWith(word.toLowerCase()) ? b.label : `${word}: ${b.label}`)}</em>`)
      }
      case 'table':
        return this.table(b.rows.map((row) => ({ header: row.header, cells: row.cells.map((c) => paragraph(this.inline(c.inline), c.align && c.align !== 'left' ? ` style="text-align: ${c.align};"` : '')) })))
    }
  }

  private table(rows: ReadonlyArray<{ header: boolean; cells: readonly string[] }>): string {
    const cells = ({ header, cells }: (typeof rows)[number]) => cells.map((c) => (header ? `<th>${c}</th>` : `<td>${c}</td>`)).join('')
    return `<table><tbody>${rows.map((row) => `<tr>${cells(row)}</tr>`).join('')}</tbody></table>`
  }

  /** Lines indented under others as lists in lists, and lines numbered one after another as a numbered list. */
  private tasks(lines: TaskLines): string {
    const items: { line: TaskLines[number]; under: TaskLines[number][] }[] = []
    let top = Number.POSITIVE_INFINITY
    for (const line of lines) {
      const last = items.at(-1)
      if (last && line.depth > top) last.under.push(line)
      else items.push({ line, under: [] })
      top = Math.min(top, line.depth)
    }
    if (items.length === 0) return ''
    const start = firstNumber(items.map((i) => i.line))
    const inside = items.map(({ line, under }) => {
      // a line without a bullet of its own goes on with the item above it (`_Quality target: Answer time_`)
      const own = under.findIndex((l) => !(l.type === 'meta' && !l.bullet))
      const rest = own < 0 ? under.length : own
      return `<li>${[line, ...under.slice(0, rest)].map((l) => this.taskLine(l, start !== null)).join('')}${this.tasks(under.slice(rest))}</li>`
    })
    return start === null ? `<ul>${inside.join('')}</ul>` : `<ol${start === 1 ? '' : ` start="${start}"`}>${inside.join('')}</ol>`
  }

  /** `numbered`: its list writes the number. */
  private taskLine(line: TaskLines[number], numbered = false): string {
    if (line.type === 'code') return this.block(line.block)
    if (line.type === 'meta') return paragraph(`<em>${escaped(`${line.key}: ${line.value}`)}</em>`)
    // a list has its own bullets; a number is what other texts name the line by
    if (line.type === 'line') return paragraph(`${!numbered && line.mark !== null && /^\d/.test(line.mark) ? `${line.mark} ` : ''}${this.inline(line.inline)}`)
    const after = [{ open: '', queued: this.words.taskQueued, doing: this.words.taskDoing, done: '' }[line.state], line.optional ? this.words.taskOptional : ''].filter(Boolean)
    return paragraph(`${line.state === 'done' ? '☒' : '☐'} ${line.id ? `<strong>${escaped(line.id)}</strong> ` : ''}${this.inline(line.inline)}${after.length > 0 ? ` <em>(${escaped(after.join(', '))})</em>` : ''}`)
  }

  private inline = (items: readonly TreeInline[]): string => items.map((item) => this.one(item)).join('')

  private one(item: TreeInline): string {
    if (item.type === 'break') return '<br/>'
    let content = item.type === 'picture' ? this.picture(item) : item.code ? `<code>${escaped(item.text)}</code>` : escaped(item.text)
    if (item.type === 'text') {
      if (item.highlight) content = `<span style="background-color: rgb(255,240,179);">${content}</span>`
      if (item.strike) content = `<del>${content}</del>`
      if (item.italic) content = `<em>${content}</em>`
      if (item.bold) content = `<strong>${content}</strong>`
    }
    const to = item.href === undefined ? null : linkTarget(item.href, this.parts.links)
    if (to === null) return content
    if ('address' in to) return `<a href="${attribute(to.address)}">${content}</a>`
    if ('anchor' in to) return this.anchors.includes(to.anchor) ? `<ac:link ac:anchor="${attribute(to.anchor)}"><ac:link-body>${content}</ac:link-body></ac:link>` : content
    const title = this.pages.get(to.document)
    return title === undefined ? content : pageLink(title, content)
  }

  private picture(item: Extract<TreeInline, { type: 'picture' }>): string {
    const picture = this.parts.pictures.get(item.src)
    const name = item.alt || item.title || this.words.picture
    return picture ? this.image('picture', picture, picture.extension, name) : `<em>${escaped(this.words.pictureMissing.replaceAll('{{name}}', () => name))}</em>`
  }

  private image(kind: 'picture' | 'diagram', { bytes, width }: { bytes: Uint8Array; width: number }, extension: 'png' | 'jpeg', alt: string): string {
    const name = `${kind}-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${extension}`
    if (!this.files.has(name)) this.files.set(name, { name, type: `image/${extension}`, bytes })
    return `<ac:image ac:alt="${attribute(alt)}" ac:width="${Math.max(1, Math.round(Math.min(width, PAGE_WIDTH)))}"><ri:attachment ri:filename="${attribute(name)}"/></ac:image>`
  }
}

/** The anchors inside the document that its links lead to. */
function anchorsLinked(blocks: readonly TreeBlock[], links: DocumentParts['links']): string[] {
  const of = (inline: readonly TreeInline[]) =>
    inline.flatMap((i) => {
      const to = 'href' in i && i.href !== undefined ? linkTarget(i.href, links) : null
      return to && 'anchor' in to ? [to.anchor] : []
    })
  return blocks.flatMap((b): string[] => {
    if (b.type === 'quote') return anchorsLinked(b.blocks, links)
    if (b.type === 'list') return b.items.flatMap((item) => anchorsLinked(item, links))
    if (b.type === 'table') return b.rows.flatMap((row) => row.cells.flatMap((cell) => of(cell.inline)))
    if (b.type === 'tasks') return b.lines.flatMap((line) => ('inline' in line ? of(line.inline) : []))
    return 'inline' in b ? of(b.inline) : []
  })
}

/** The page of a spec: what it is, and a table of its documents, each with a link to its page. */
export function indexStorage(banner: PageBanner, head: readonly string[], rows: ReadonlyArray<{ title: string; name: string; cells: readonly string[] }>): string {
  const row = (tag: 'th' | 'td', cells: readonly string[]) => `<tr>${cells.map((c) => `<${tag}>${paragraph(c)}</${tag}>`).join('')}</tr>`
  const lines = rows.map((r) => row('td', [pageLink(r.title, escaped(r.name)), ...r.cells.map(escaped)]))
  return `${bannerStorage(banner)}<table><tbody>${row('th', head.map(escaped))}${lines.join('')}</tbody></table>`
}

export interface PageParts {
  words: DocFileWords
  parts: DocumentParts
  pages: ReadonlyMap<string, string>
  banner: PageBanner
}

export function storagePage(blocks: readonly TreeBlock[], { words, parts, pages, banner }: PageParts): StoragePage {
  const writer = new StorageWriter(words, parts, pages, blocks)
  const body = writer.blocks(blocks)
  return { storage: `${bannerStorage(banner)}${body}`, files: [...writer.files.values()] }
}
