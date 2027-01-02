/**
 * Texts, presentations and drawings of LibreOffice and its relatives (OpenDocument 1.4: `.odt`, `.odp`, `.odg` and their templates) as a page, which `convertHtml` writes
 * as Markdown: headings, paragraphs, lists, tables, notes, comments, and of a presentation each slide with what the speaker wrote. Words that somebody has struck out are
 * marked, and those that were deleted under change tracking are left out. Nothing here runs LibreOffice. A spreadsheet (`.ods`) is not read here.
 */
import type { FileBytes } from './bytes.ts'
import { FileLocked } from './locked.ts'
import { decoderOf, OFFICE_XML_MAX_BYTES, readPart } from './office-package.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement, type XmlNode } from './xml.ts'

const TEXT = 3
const CDATA = 4
/** A sheet that is merged over a whole table says so many columns. */
const MOST_SPAN = 1_000
/** Nobody writes lists and boxes so deep into each other. */
const DEEPEST = 200

interface Look {
  isBold: boolean
  isStruck: boolean
  isHidden: boolean
}
type Looks = ReadonlyMap<string, Look>

/** The page, or null when the file is no OpenDocument file that holds text. Throws `FileLocked` for one with a password. */
export function pageOfOpenDocument(bytes: FileBytes): string | null {
  const manifest = part(bytes, 'META-INF/manifest.xml')
  if (manifest !== null && /<(?:\w+:)?encryption-data\b/.test(manifest)) throw new FileLocked('needs_password')
  const content = part(bytes, 'content.xml')
  if (content === null) return null
  const root = parseXml(content).documentElement
  const styles = part(bytes, 'styles.xml')
  const looks = new Map([...(styles === null ? [] : looksIn(parseXml(styles).documentElement)), ...looksIn(root)])
  const body = children(child(root, 'body'))[0]
  if (!body) return null
  const page = new Page(looks)
  if (body.localName === 'text') return page.blocks(body)
  if (body.localName !== 'presentation' && body.localName !== 'drawing') return null
  const word = body.localName === 'presentation' ? 'Slide' : 'Page'
  return children(body)
    .filter((el) => el.localName === 'page')
    .map((el, i) => page.slide(el, `${word} ${i + 1}`))
    .join('\n')
}

function part(bytes: FileBytes, path: string): string | null {
  const read = readPart(bytes, path, OFFICE_XML_MAX_BYTES)
  return read && decoderOf(read).decode(read)
}

/** How the words of each style look; a style takes from its parent what it does not say. */
function looksIn(root: XmlElement): Array<[string, Look]> {
  const styles = children(root)
    .filter((el) => el.localName === 'automatic-styles' || el.localName === 'styles')
    .flatMap(children)
    .filter((el) => el.localName === 'style')
  const known = new Map(styles.map((el) => [attribute(el, 'name'), el]))
  const said = (el: XmlElement | undefined, name: string, depth = 0): string => {
    if (!el || depth > 20) return ''
    const properties = child(el, 'text-properties')
    // `fo:font-weight` and `style:text-line-through-style` stand in different namespaces
    const value = properties ? valueOf(properties, name) : ''
    return value || said(known.get(attribute(el, 'parent-style-name')), name, depth + 1)
  }
  return styles.map((el) => {
    const line = said(el, 'text-line-through-style') || said(el, 'text-line-through-type')
    return [attribute(el, 'name'), { isBold: /^(?:bold|[6-9]00)$/.test(said(el, 'font-weight')), isStruck: line !== '' && line !== 'none', isHidden: said(el, 'display') === 'none' }]
  })
}

/** An attribute by the last part of its name, whatever short name its namespace has in this file. */
function valueOf(el: XmlElement, name: string): string {
  for (const prefix of ['fo', 'style', 'text', 'svg', 'xlink', 'draw', 'presentation', 'table', 'office']) {
    const value = el.getAttribute(`${prefix}:${name}`)
    if (value) return value
  }
  return attribute(el, name)
}

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const isEmpty = (html: string): boolean => html.replace(/<[^>]*>|&nbsp;/g, '').trim() === ''
const span = (el: XmlElement, name: string): number => Math.min(MOST_SPAN, Math.max(1, Math.trunc(Number(valueOf(el, name))) || 1))

class Page {
  #depth = 0
  constructor(private readonly looks: Looks) {}

  slide(el: XmlElement, title: string): string {
    const notes = child(el, 'notes')
    const spoken = notes ? this.blocks(notes) : ''
    return [`<h2>${title}</h2>`, this.blocks(el), isEmpty(spoken) ? '' : `<p>Speaker notes:</p>${spoken}`].filter((text) => text !== '').join('\n')
  }

  /** What stands below each other in `node`. */
  blocks(node: XmlNode): string {
    if (this.#depth > DEEPEST) throw new Error('the file is nested too deep')
    this.#depth++
    try {
      return children(node)
        .map((el) => this.#block(el))
        .filter((text) => text !== '')
        .join('\n')
    } finally {
      this.#depth--
    }
  }

  #block(el: XmlElement): string {
    switch (el.localName) {
      case 'h': {
        const level = Math.min(6, Math.max(1, Math.trunc(Number(valueOf(el, 'outline-level'))) || 1))
        return this.#line(el, `h${level}`)
      }
      case 'p':
        return this.#line(el, 'p')
      case 'list': {
        const items = children(el).filter((item) => item.localName === 'list-item' || item.localName === 'list-header')
        return items.length > 0 ? `<ul>${items.map((item) => `<li>${this.blocks(item)}</li>`).join('')}</ul>` : ''
      }
      case 'table':
        return this.#table(el)
      // what was deleted stands there, and the notes of a slide are read after it
      case 'tracked-changes':
      case 'notes':
      case 'forms':
      case 'sequence-decls':
      case 'variable-decls':
      case 'user-field-decls':
      case 'title':
      case 'desc':
      case 'event-listeners':
        return ''
      case 'image':
      case 'plugin':
      case 'object':
      case 'object-ole':
        return ''
      case 'frame':
        // the number of the slide, and what stands on each of them
        return /^(?:page-number|footer|header|date-time)$/.test(valueOf(el, 'class')) ? '' : this.#frame(el)
      case 'annotation': {
        const said = this.#comment(el, [])
        return said && `<p>${said}</p>`
      }
      default:
        // sections, lists of contents, text boxes, groups and shapes: what matters is in them
        return this.blocks(el)
    }
  }

  /** A box with text or a table, or a picture, which is its description. */
  #frame(el: XmlElement): string {
    const inside = this.blocks(el)
    const described = [child(el, 'title'), child(el, 'desc')].map((said) => said?.textContent?.trim() ?? '').filter((said) => said !== '')
    return inside || (described.length > 0 ? `<p>${escaped(`(Picture: ${described.join('. ')})`)}</p>` : '')
  }

  #line(el: XmlElement, tag: string): string {
    const after: string[] = []
    const words = this.#words(el, after)
    const look = this.looks.get(valueOf(el, 'style-name'))
    const shown = look?.isHidden ? '' : look?.isStruck ? `<s>${words}</s>` : words
    return [isEmpty(shown) ? '' : `<${tag}>${shown}</${tag}>`, ...after].filter((text) => text !== '').join('\n')
  }

  /** The words of a line. Tables and boxes that hang on it stand `after` it. */
  #words(node: XmlNode, after: string[]): string {
    if (this.#depth > DEEPEST) throw new Error('the file is nested too deep')
    this.#depth++
    try {
      let out = ''
      for (let at = node.firstChild; at; at = at.nextSibling) {
        if (at.nodeType === TEXT || at.nodeType === CDATA) out += escaped((at.textContent ?? '').replace(/\s+/g, ' '))
        else if (at.localName !== null) out += this.#inLine(at as XmlElement, after)
      }
      return out
    } finally {
      this.#depth--
    }
  }

  #inLine(el: XmlElement, after: string[]): string {
    switch (el.localName) {
      case 's':
        return '&nbsp;'.repeat(Math.min(200, Math.max(1, Number(valueOf(el, 'c')) || 1)))
      case 'tab':
        return ' '
      case 'line-break':
        return '<br>'
      case 'note': {
        const words = descendants(child(el, 'note-body') ?? el, (inner) => inner.localName !== 'p').filter((inner) => inner.localName === 'p')
        const said = words.map((line) => this.#words(line, after)).join(' ').trim()
        return said ? ` (Note: ${said})` : ''
      }
      case 'annotation': {
        const said = this.#comment(el, after)
        return said && ` ${said} `
      }
      case 'a': {
        const words = this.#words(el, after)
        const address = valueOf(el, 'href')
        return /^(?:https?|mailto):/i.test(address) ? `<a href="${escaped(address)}">${words}</a>` : words
      }
      case 'span': {
        const words = this.#words(el, after)
        const look = this.looks.get(valueOf(el, 'style-name'))
        if (look?.isHidden) return ''
        const bold = look?.isBold && !isEmpty(words) ? `<strong>${words}</strong>` : words
        return look?.isStruck ? `<s>${bold}</s>` : bold
      }
      case 'frame':
      case 'custom-shape':
      case 'g':
      case 'table': {
        const block = el.localName === 'table' ? this.#table(el) : this.#frame(el)
        if (block !== '') after.push(block)
        return ''
      }
      case 'annotation-end':
      case 'tracked-changes':
        return ''
      default:
        // fields, marks of a place, links to another page of the text: their words
        return this.#words(el, after)
    }
  }

  #comment(el: XmlElement, after: string[]): string {
    const said = children(el).filter((line) => line.localName === 'p' || line.localName === 'list').map((line) => this.#words(line, after)).join(' ').trim()
    const by = child(el, 'creator')?.textContent?.trim()
    return said && `(Comment${by ? ` by ${escaped(by)}` : ''}: ${said})`
  }

  #table(el: XmlElement): string {
    const rows: string[] = []
    const collect = (node: XmlElement) => {
      for (const row of children(node)) {
        if (row.localName === 'table-row') rows.push(this.#row(row))
        else if (row.localName === 'table-header-rows' || row.localName === 'table-rows' || row.localName === 'table-row-group') collect(row)
      }
    }
    collect(el)
    return rows.length > 0 ? `<table>${rows.join('')}</table>` : ''
  }

  #row(el: XmlElement): string {
    const cells = children(el).filter((cell) => cell.localName === 'table-cell')
    return `<tr>${cells.map((cell) => `<td colspan="${span(cell, 'number-columns-spanned')}" rowspan="${span(cell, 'number-rows-spanned')}">${this.blocks(cell)}</td>`).join('')}</tr>`
  }
}
