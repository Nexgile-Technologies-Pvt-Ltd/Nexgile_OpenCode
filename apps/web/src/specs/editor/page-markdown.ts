/**
 * What another program puts on the clipboard, as the Markdown that a field takes: a comment, the parts of a work item, a bug, a test case, a
 * question to the agent. A browser pastes only the plain text into such a field, and there a link is its words without its address, a table is
 * words with tabs between them, and the bullets of a word processor are characters. The page is put right as for a document
 * (`pasted-page.ts`, `pasted-html.ts`), and written with what `CommentMarkdown` draws: headings, lists with boxes, tables, quotes, code,
 * links, bold, italic and struck words. Where the page has nothing of that, its plain text is taken, with its lines read as in a document.
 */
import { parseCommentInline, type CommentInline } from '../comments/read-markdown'
import { codeFromClipboard, type ClipboardLike } from './pasted-code'
import { readablePaste } from './pasted-html'
import { readableLines } from './pasted-lines'
import { tidyPage } from './pasted-page'

/**
 * - `markdown`: a field whose text is drawn as Markdown.
 * - `question`: what a person asks the agent. It is shown as it was typed, so bold and italic words come without their signs.
 * - `lines`: a field where each line is one of its own (the acceptance lines of an item): no bullets, no headings.
 */
export type FieldKind = 'markdown' | 'question' | 'lines'

interface Format {
  strong: boolean
  em: boolean
  strike: boolean
  code: boolean
  href: string | null
}
interface Run extends Format {
  text: string
}
interface Block {
  text: string
  /** A line of a mail or a chat, which are the page's `<div>`s: the next one follows it without an empty line. */
  isLine: boolean
}

const PLAIN: Format = { strong: false, em: false, strike: false, code: false, href: null }
const BREAK = '\n'
const BLOCKS = 'address, article, aside, blockquote, dd, details, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, ul'
const isBlock = (element: Element): boolean => element.matches(BLOCKS)
const NOTHING_TO_READ = new Set(['STYLE', 'SCRIPT', 'TITLE', 'META', 'LINK', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'IMG', 'PICTURE', 'SVG', 'svg', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'COL', 'COLGROUP'])

const styleOf = (element: Element): string => (element.getAttribute('style') ?? '').toLowerCase()

/** The format of the text in `element`: its tag's, or what its own style says instead. */
function formatOf(element: Element, around: Format): Format {
  const now = { ...around }
  const tag = element.tagName
  if (tag === 'B' || tag === 'STRONG') now.strong = true
  if (tag === 'I' || tag === 'EM' || tag === 'CITE') now.em = true
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') now.strike = true
  if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'TT') now.code = true
  if (tag === 'A') {
    const href = (element.getAttribute('href') ?? '').trim()
    if (/^(?:https?|mailto):/i.test(href)) now.href = href
  }
  const style = styleOf(element)
  const weight = /(?:^|[;\s])font-weight\s*:\s*(\w+)/.exec(style)?.[1]
  if (weight) now.strong = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600
  const slant = /(?:^|[;\s])font-style\s*:\s*(\w+)/.exec(style)?.[1]
  if (slant) now.em = slant === 'italic' || slant === 'oblique'
  if (/(?:^|[;\s])text-decoration(?:-line)?\s*:[^;]*line-through/.test(style)) now.strike = true
  return now
}

/** The words in `node`, with their formats; what is a block of its own in it stands apart from what is around it. */
function runsOf(node: Node, format: Format, leaveOut: (element: Element) => boolean = () => false): Run[] {
  const runs: Run[] = []
  for (const child of node.childNodes) {
    if (child.nodeType === 3) {
      const keeps = /white-space(?:-collapse)?\s*:\s*(?:pre|break-spaces|preserve)/.test(child.parentElement ? styleOf(child.parentElement) : '')
      const text = (child.nodeValue ?? '').replace(/\r\n?/g, '\n')
      runs.push({ ...format, text: keeps ? text : text.replace(/\n/g, ' ') })
    } else if (child.nodeType === 1) {
      const element = child as Element
      if (NOTHING_TO_READ.has(element.tagName) || leaveOut(element)) continue
      if (element.tagName === 'BR') runs.push({ ...PLAIN, text: BREAK })
      else {
        const inner = runsOf(element, formatOf(element, format), leaveOut)
        if (isBlock(element)) runs.push({ ...PLAIN, text: ' ' }, ...inner, { ...PLAIN, text: ' ' })
        else runs.push(...inner)
      }
    }
  }
  return runs
}

const visible = (parts: readonly CommentInline[]): string => parts.map((part) => (part.type === 'break' ? '\n' : part.type === 'image' ? part.alt : part.type === 'mention' ? `@${part.name}` : 'parts' in part && part.parts ? visible(part.parts) : part.text)).join('')
const isAsWritten = (text: string): boolean => {
  const parts = parseCommentInline(text)
  return visible(parts) === text && parts.every((part) => part.type === 'text' || part.type === 'break' || (part.type === 'link' && part.text === part.href))
}

const bare = (text: string): string => text.replace(/[\s\u00a0]+/g, '')
/** Which formats are written: all of them, only that words are struck, or none; and whether each sign of the text gets a backslash. */
interface Signs {
  formats: 'all' | 'struck' | 'none'
  isEscaped?: boolean
}
const WAYS: readonly Signs[] = [{ formats: 'all' }, { formats: 'all', isEscaped: true }, { formats: 'struck' }, { formats: 'struck', isEscaped: true }, { formats: 'none' }, { formats: 'none', isEscaped: true }]

const ADDRESS = /(https?:\/\/[^\s<>"`]+)/i
/** Text that is drawn as it stands: a sign that would mean something has a backslash, an address has none. */
const escaped = (text: string, always = false): string => (!always && isAsWritten(text) ? text : text.split(ADDRESS).map((part, i) => (i % 2 === 1 ? part : part.replace(/[\\`*[\]]|~(?=~)|&(?=#?\w+;)|<(?=https?:)/gi, '\\$&'))).join(''))

/** `words` between `sign`s, the spaces at their ends outside; without the signs where they would not be read. */
function styled(words: string, sign: string, said: string): string {
  const [, before = '', inner = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(words) ?? []
  const written = `${sign}${inner}${sign}`
  return inner !== '' && visible(parseCommentInline(written)) === said.trim() ? `${before}${written}${after}` : words
}

/** The address as a link holds it: no space, and no bracket that would end it. */
const addressOf = (href: string): string => encodeURI(decodedSpaces(href)).replace(/%25(?=[0-9a-f]{2})/gi, '%').replace(/\(/g, '%28').replace(/\)/g, '%29')
const decodedSpaces = (href: string): string => href.replace(/\s+/g, ' ')

class Writer {
  /** Whether anything was written that the plain text does not say. */
  hasForm = false
  constructor(private readonly kind: FieldKind) {}

  /** One line of text, or several with a break between them. */
  line(runs: readonly Run[], { isPlain = false, isOneLine = false } = {}): string {
    const same = (a: Run, b: Run) => a.strong === b.strong && a.em === b.em && a.strike === b.strike && a.code === b.code && a.href === b.href
    const joined: Run[] = []
    for (const run of runs) {
      const next = { ...(run.code && !run.href ? { ...PLAIN, code: true } : run), text: run.text.replace(/[\t \u00a0\u2002-\u200a\u202f]+/g, ' ').replace(/[\u200b\u2060\ufeff\u00ad]/g, '') }
      if (isOneLine) next.text = next.text.replace(/\s+/g, ' ')
      const last = joined.at(-1)
      // spaces that stand at two sides of a tag are one
      if (/[ \n]$/.test(last?.text ?? '\n')) next.text = next.text.replace(/^ +/, '')
      if (next.text === '') continue
      if (last && (same(last, next) || (next.text.trim() === '' && !last.href && !last.code && last.text !== BREAK && !next.text.includes(BREAK)))) last.text += next.text
      else joined.push(next)
    }
    const written = (signs: Signs) => joined.map((run) => run.text.split(BREAK).map((text) => this.piece({ ...run, text }, signs)).join(BREAK)).join('')
    const said = bare(joined.map((run) => (run.href ? visible(parseCommentInline(this.link(run.text, run.href))) : run.text)).join(''))
    // signs of two formats that touch each other can read as something else: then the words count, and last of all that they are struck
    const ways = WAYS.filter((way) => way.formats !== 'all' || !(isPlain || this.kind === 'question'))
    let text = ''
    for (const way of ways) {
      text = written(way)
      if (bare(visible(parseCommentInline(text))) === said) break
    }
    return text
      .split(BREAK)
      .map((text) => text.trim())
      .join(BREAK)
      .replace(/\n{2,}/g, '\n\n')
      .trim()
  }

  private piece(run: Run, signs: Signs): string {
    if (run.text.trim() === '') return run.text
    if (run.href) return this.link(run.text, run.href)
    if (run.code) {
      const [, before = '', words = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text) ?? []
      if (words.includes('`')) return escaped(run.text, signs.isEscaped)
      if (this.kind !== 'question') this.hasForm = true
      return `${before}\`${words}\`${after}`
    }
    let text = escaped(run.text, signs.isEscaped)
    if (run.strike && signs.formats !== 'none') {
      const struck = styled(text, '~~', run.text)
      this.hasForm ||= struck !== text
      text = struck
    }
    if (signs.formats !== 'all') return text
    for (const sign of [run.em && '*', run.strong && '**']) {
      if (!sign) continue
      const next = styled(text, sign, run.text)
      this.hasForm ||= next !== text
      text = next
    }
    return text
  }

  private link(text: string, href: string): string {
    const [, before = '', words = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? []
    const address = href.replace(/^mailto:/i, '').replace(/\?.*$/, '')
    if (words === href || (/^mailto:/i.test(href) && words.toLowerCase() === address.toLowerCase())) return text
    // the address as people write it (`example.com/a`): it is taken whole, or nobody could follow it
    const isItself = [href, href.replace(/\/$/, ''), href.replace(/^https?:\/\//i, ''), href.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '')].includes(words)
    this.hasForm = true
    if (isItself) return `${before}${href}${after}`
    return `${before}[${words.replace(/[[\]]/g, (sign) => (sign === '[' ? '(' : ')')).replace(/\s*\n\s*/g, ' ')}](${addressOf(href)})${after}`
  }

  blocks(container: Node, format: Format): Block[] {
    const out: Block[] = []
    let line: Run[] = []
    const isLine = container.nodeType === 1 && (container as Element).tagName === 'DIV'
    const end = () => {
      if (line.length === 0) return
      const text = this.line(line)
      const isEmptyLine = text === '' && line.some((run) => run.text === BREAK)
      line = []
      if (text !== '' || isEmptyLine) out.push({ text, isLine })
    }
    for (const child of container.childNodes) {
      if (child.nodeType === 3) {
        line.push(...runsOf({ childNodes: [child] } as unknown as Node, format))
        continue
      }
      if (child.nodeType !== 1) continue
      const element = child as Element
      const tag = element.tagName
      if (NOTHING_TO_READ.has(tag)) continue
      if (tag === 'BR') line.push({ ...PLAIN, text: BREAK })
      else if (!isBlock(element) && !element.querySelector(BLOCKS)) line.push(...runsOf(element, formatOf(element, format)))
      else {
        end()
        out.push(...this.block(element, formatOf(element, format)))
      }
    }
    end()
    return out
  }

  private block(element: Element, format: Format): Block[] {
    const tag = element.tagName
    const whole = (text: string): Block[] => (text === '' ? [] : [{ text, isLine: false }])
    if (/^H[1-6]$/.test(tag) && !element.querySelector('table, ul, ol, pre')) {
      const words = this.line(runsOf(element, PLAIN), { isPlain: true, isOneLine: true })
      if (words === '') return []
      this.hasForm = true
      return whole(`${'#'.repeat(Number(tag[1]))} ${words.replace(/(^|\s)(#+)$/, '$1\\$2')}`)
    }
    if (tag === 'UL' || tag === 'OL') return this.list(element, format)
    if (tag === 'TABLE') return this.table(element)
    if (tag === 'PRE') {
      const code = codeOf(element)
      if (code.trim() === '') return []
      this.hasForm = true
      const language = /\b(?:language|lang)-([\w+#.-]{1,32})/.exec(`${element.className} ${element.firstElementChild?.className ?? ''}`)?.[1] ?? ''
      return whole(`\`\`\`${language}\n${code}\n\`\`\``)
    }
    if (tag === 'BLOCKQUOTE') {
      const text = together(this.blocks(element, format))
      if (text === '') return []
      this.hasForm = true
      return whole(text.split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n'))
    }
    return this.blocks(element, format)
  }

  private table(element: Element): Block[] {
    const rows = [...element.querySelectorAll('tr')].filter((row) => row.closest('table') === element).map((row) => [...row.children].filter((cell) => /^T[DH]$/.test(cell.tagName)))
    const written = rows.map((cells, row) => cells.map((cell) => this.line(runsOf(cell, formatOf(cell, PLAIN)), { isPlain: row === 0, isOneLine: true }).replace(/\|/g, '\\|')))
    const width = Math.max(0, ...written.map((cells) => cells.length))
    const said = written.filter((cells) => cells.some((cell) => cell !== ''))
    if (width === 0 || said.length === 0) return []
    this.hasForm = true
    if (width === 1) return said.map(([cell]) => ({ text: cell!, isLine: false }))
    const lines = said.map((cells) => `| ${Array.from({ length: width }, (_, column) => cells[column] ?? '').join(' | ')} |`)
    lines.splice(1, 0, `|${' --- |'.repeat(width)}`)
    return [{ text: lines.join('\n'), isLine: false }]
  }

  private list(element: Element, format: Format): Block[] {
    const out: Block[] = []
    let lines: string[] = []
    const end = () => {
      if (lines.length > 0) out.push({ text: lines.join('\n'), isLine: false })
      lines = []
    }
    const walk = (list: Element, indent: string, around: Format) => {
      const isNumbered = list.tagName === 'OL'
      let number = Number.parseInt(list.getAttribute('start') ?? '1', 10) || 1
      let inner = `${indent}  `
      for (const child of list.children) {
        // a list right in a list, as some programs write it, belongs to the item before it
        if (/^[UO]L$/.test(child.tagName)) {
          walk(child, inner, around)
          continue
        }
        const now = formatOf(child, around)
        const sign = isNumbered ? `${Number.parseInt(child.getAttribute('value') ?? '', 10) || number}.` : '-'
        const words = this.line(runsOf(child, now, (part) => /^(?:UL|OL|TABLE|PRE)$/.test(part.tagName)), { isOneLine: true })
        if (words !== '') lines.push(`${indent}${sign} ${words}`)
        number += 1
        inner = words === '' ? indent : `${indent}${' '.repeat(sign.length + 1)}`
        // in the order in which they stand; a table or a block of code cannot stand in a line, so the list goes on after it
        for (const part of child.querySelectorAll('ul, ol, table, pre')) {
          if (part.parentElement?.closest('ul, ol, table, pre, li') !== child) continue
          if (part.tagName === 'UL' || part.tagName === 'OL') walk(part, inner, now)
          else {
            end()
            out.push(...this.block(part, now))
          }
        }
      }
    }
    walk(element, '', format)
    end()
    if (out.length > 0) this.hasForm = true
    return out
  }
}

/** The lines of a block of code, also of one whose lines are elements or end with `<br>`. */
function codeOf(element: Element): string {
  const copy = element.cloneNode(true) as Element
  for (const end of copy.querySelectorAll('br')) end.replaceWith('\n')
  for (const button of copy.querySelectorAll('button')) button.remove()
  for (const line of copy.querySelectorAll('div, p')) if (line.nextSibling) line.append('\n')
  return copy.textContent.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/^\n|\s+$/g, '')
}

function together(blocks: readonly Block[]): string {
  let text = ''
  for (const [i, block] of blocks.entries()) text += i === 0 ? block.text : `${blocks[i - 1]!.isLine && block.isLine ? '\n' : '\n\n'}${block.text}`
  return text.replace(/\n{3,}/g, '\n\n').trim()
}

/** The Markdown of a copied page, or null when its plain text says the same. `leftOut`: the page hides some of its text. */
export function markdownOfPage(html: string, kind: FieldKind): string | null {
  if (!html.trim() || typeof DOMParser === 'undefined') return null
  const page = tidyPage(html)
  // a page of its own that runs nothing and fetches nothing
  const { body } = new DOMParser().parseFromString(readablePaste(page.html), 'text/html')
  const writer = new Writer(kind)
  const text = together(writer.blocks(body, PLAIN))
  return text !== '' && (writer.hasForm || page.leftOut) ? text : null
}

const TABLE_RULE = /^\|(?:\s*:?-+:?\s*\|)+$/
/** Each point, paragraph and row as a line of its own, without its bullet, number, box or bars. */
const asLines = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !TABLE_RULE.test(line) && !/^```/.test(line))
    .map((line) => (/^\|.*\|$/.test(line) ? line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim()).filter(Boolean).join(' | ') : line.replace(/^(?:#{1,6}|[-*+]|\(?\d{1,3}[.)]|>)\s+(?=\S)/, '').replace(/^\[[ xX]\]\s+(?=\S)/, '')))
    .join('\n')

/** What a paste puts in a field that takes Markdown. */
export function textForMarkdown(clipboard: ClipboardLike, kind: FieldKind): string {
  const plain = clipboard.getData('text/plain')
  const code = codeFromClipboard(clipboard)
  if (code) {
    if (kind === 'lines' || !code.code.includes('\n') || code.language === 'markdown' || (code.language === '' && clipboard.types.includes('vscode-editor-data'))) return plain
    return `\`\`\`${code.language}\n${code.code}\n\`\`\`\n`
  }
  const text = (clipboard.types.includes('text/html') ? markdownOfPage(clipboard.getData('text/html'), kind) : null) ?? readableLines(plain)
  return kind === 'lines' && text.includes('\n') ? asLines(text) : text
}
