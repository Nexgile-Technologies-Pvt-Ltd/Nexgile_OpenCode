/**
 * The text of a PowerPoint shape as HTML (DRD-7), for `html-markdown.ts`: paragraphs, lists with their levels, links,
 * raised numbers, and struck-through text and words that nobody sees (`pptx-unseen.ts`) between the marks of `marks.ts`. Letters that are signs in their
 * font, such as the "ü" of Wingdings, are the signs.
 */
import { isAnswer, isSignFont, signsIn } from '@nexgile/agent-spec/page-looks'
import { STRUCK_END, STRUCK_START } from './marks.ts'
import { formulaText } from './office-math.ts'
import { asUnseen } from './unseen.ts'
import { attribute, child, children, descendants, type XmlElement } from './xml.ts'

export const escapeHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** The children, with what newer versions of PowerPoint write in place of the element that stands for them (`mc:AlternateContent`). */
export const shownChildren = (node: XmlElement | null): XmlElement[] =>
  children(node).flatMap((el) => (el.localName === 'AlternateContent' ? children(child(el, 'Choice') ?? child(el, 'Fallback')) : [el]))

/** Which words of a shape nobody sees. */
export interface TextLook {
  /** `styles`: what is set for the letters of the run's paragraph (`a:defRPr`), the nearest first. */
  isUnseen: (run: XmlElement, styles: Array<XmlElement | null>) => boolean
  inCell: (table: XmlElement, cell: XmlElement) => TextLook
}

export interface TextContext {
  /** Without one, all words are seen, as those of a comment. */
  look?: TextLook
  /** The address of a link's relationship outside the file, or null. */
  address: (link: XmlElement) => string | null
  /** Called for each struck-through passage. */
  onStruck: () => void
  /** Where the bullets of a level are set, the nearest first: `a:lstStyle` or the master's `p:bodyStyle`. */
  styles: Array<XmlElement | null>
}

const isStruck = (run: XmlElement) => ['sngStrike', 'dblStrike'].includes(attribute(child(run, 'rPr'), 'strike'))

/** The number of the slide and the date of today: PowerPoint fills them in. */
const isFilledIn = (run: XmlElement) => run.localName === 'fld' && /^(slidenum|datetime)/.test(attribute(run, 'type'))

/** The formulas of an `a14:m`. */
const formulas = (el: XmlElement): string =>
  descendants(el, (e) => e.localName !== 'oMath')
    .flatMap((e) => (e.localName === 'oMath' ? [formulaText(e)] : []))
    .join('; ')

const plainText = (text: string) => escapeHtml(text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' '))

/** What a person sees of a run. `a:sym` is the font of those letters alone that have the number of a sign, `a:latin` that of all. */
function wordsOf(run: XmlElement, styles: Array<XmlElement | null>): string {
  const text = child(run, 't')?.textContent ?? ''
  const font = (kind: 'latin' | 'sym'): string => [child(run, 'rPr'), ...styles].map((letters) => attribute(child(letters, kind), 'typeface')).find((name) => name !== '') ?? ''
  const [all, some] = [font('latin'), font('sym')]
  return isSignFont(all) || !isSignFont(some) ? signsIn(all, text) : signsIn(some, text, true)
}

function runHtml(run: XmlElement, { address, look }: TextContext, styles: Array<XmlElement | null>): string {
  const properties = child(run, 'rPr')
  const said = plainText(wordsOf(run, styles))
  if (said === '') return ''
  const text = said.trim() !== '' && look?.isUnseen(run, styles) ? asUnseen(said) : said
  const raised = Number(attribute(properties, 'baseline')) > 0 ? `<sup>${text}</sup>` : text
  const link = child(properties, 'hlinkClick')
  const href = link && address(link)
  return href ? `<a href="${escapeHtml(href)}">${raised}</a>` : raised
}

/** What styles set for the letters of a paragraph's level. */
const lettersOf = (paragraph: XmlElement, styles: Array<XmlElement | null>) => styles.map((style) => child(child(style, `lvl${levelOf(paragraph) + 1}pPr`), 'defRPr'))

function paragraphHtml(paragraph: XmlElement, context: TextContext, styles: Array<XmlElement | null>): string {
  const letters = lettersOf(paragraph, styles)
  let html = ''
  let struck = false
  const strike = (now: boolean) => {
    if (now !== struck) html += now ? STRUCK_START : STRUCK_END
    if (now && !struck) context.onStruck()
    struck = now
  }
  for (const part of shownChildren(paragraph)) {
    if (part.localName === 'br') html += '<br>'
    else if (part.localName === 'm') html += plainText(formulas(part))
    else if ((part.localName === 'r' || part.localName === 'fld') && !isFilledIn(part)) {
      const text = runHtml(part, context, letters)
      if (text.trim() !== '') strike(isStruck(part))
      html += text
    }
  }
  strike(false)
  return html.replace(/^(?:\s|<br>)+|(?<!\s|<br>)(?:\s|<br>)+$/g, '')
}

export interface Item {
  level: number
  /** Null for a bullet. */
  number: number | null
  html: string
}

const levelOf = (paragraph: XmlElement) => Number(attribute(child(paragraph, 'pPr'), 'lvl')) || 0

/** Whether a paragraph is an item of a list, from its own settings or the nearest style that says so. `sign`: a bullet that says yes or no. */
function itemOf(paragraph: XmlElement, styles: Array<XmlElement | null>): { number: number | null; sign?: string } | null {
  const all = [child(paragraph, 'pPr'), ...styles.map((style) => child(style, `lvl${levelOf(paragraph) + 1}pPr`))]
  for (const settings of all) {
    for (const el of children(settings)) {
      if (el.localName === 'buNone') return null
      if (el.localName === 'buChar') {
        const font = all.map((one) => attribute(child(one, 'buFont'), 'typeface')).find((name) => name !== '') ?? ''
        const sign = signsIn(font, attribute(el, 'char'))
        return { number: null, ...(isAnswer(sign) && { sign }) }
      }
      if (el.localName === 'buBlip') return { number: null }
      if (el.localName === 'buAutoNum') return { number: Number(attribute(el, 'startAt')) || 1 }
    }
  }
  return null
}

/** Items as nested lists; one that starts deeper than the item before it by more than a level goes one level down. */
export function listHtml(items: Item[]): string {
  let html = ''
  for (let i = 0; i < items.length; ) {
    const { level, number } = items[i]!
    const tag = number === null ? 'ul' : 'ol'
    html += number === null ? '<ul>' : `<ol start="${number}">`
    while (i < items.length && items[i]!.level <= level && (items[i]!.number === null) === (number === null)) {
      const below = i + 1
      let end = below
      while (end < items.length && items[end]!.level > level) end += 1
      html += `<li>${items[i]!.html}${end > below ? listHtml(items.slice(below, end)) : ''}</li>`
      i = end
    }
    html += `</${tag}>`
  }
  return html
}

/** The paragraphs of a text body (`p:txBody`, `a:txBody`), empty ones left out. */
export function bodyHtml(body: XmlElement | null, context: TextContext): string {
  let html = ''
  let items: Item[] = []
  const styles = [child(body, 'lstStyle'), ...context.styles]
  const closeList = () => {
    if (items.length > 0) html += listHtml(items)
    items = []
  }
  for (const paragraph of children(body).filter((el) => el.localName === 'p')) {
    const text = paragraphHtml(paragraph, context, styles)
    if (text === '') continue
    const item = itemOf(paragraph, styles)
    if (item) items.push({ level: levelOf(paragraph), number: item.number, html: item.sign ? `${item.sign} ${text}` : text })
    else {
      closeList()
      html += `<p>${text}</p>`
    }
  }
  closeList()
  return html
}

/** All text of a body as one line of plain text, without what PowerPoint fills in. */
export const bodyLine = (body: XmlElement | null, look?: TextLook): string =>
  children(body)
    .filter((el) => el.localName === 'p')
    .map((paragraph) =>
      shownChildren(paragraph)
        .map((part) => {
          if (part.localName === 'br') return ' '
          const styles = lettersOf(paragraph, [child(body, 'lstStyle')])
          const text = isFilledIn(part) ? '' : wordsOf(part, styles)
          return text.trim() !== '' && look?.isUnseen(part, styles) ? asUnseen(text) : text
        })
        .join('')
        .replace(/[\s\u0000-\u001f]+/g, ' ')
        .trim(),
    )
    .filter((line) => line !== '')
    .join(' / ')

/** A table; a merged cell stands once, with the rows and columns it covers. */
export function tableHtml(table: XmlElement, context: TextContext): string {
  const isCovered = (cell: XmlElement) => ['hMerge', 'vMerge'].some((name) => ['1', 'true'].includes(attribute(cell, name)))
  const rows = children(table)
    .filter((el) => el.localName === 'tr')
    .map((row) => children(row).filter((el) => el.localName === 'tc' && !isCovered(el)))
  const span = (cell: XmlElement, name: string) => Math.max(1, Number(attribute(cell, name)) || 1)
  const cellHtml = (cell: XmlElement, r: number) => {
    // a row whose cells are all covered is no row
    const down = rows.slice(r, r + span(cell, 'rowSpan')).filter((row) => row.length > 0).length
    return `<td colspan="${span(cell, 'gridSpan')}" rowspan="${down}">${bodyHtml(child(cell, 'txBody'), { ...context, look: context.look?.inCell(table, cell) })}</td>`
  }
  return `<table>${rows.map((row, r) => (row.length > 0 ? `<tr>${row.map((cell) => cellHtml(cell, r)).join('')}</tr>` : '')).join('')}</table>`
}
