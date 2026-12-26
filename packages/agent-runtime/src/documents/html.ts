/**
 * From HTML to text: headings, paragraphs, lists and the rows of tables. What a browser does not show is left out, because a person who
 * checks the document would not see it either: an agent must not read a hidden instruction.
 */
import { Parser } from 'htmlparser2'
import { Blocks, struck, type Converted } from './blocks.ts'
import { Tables } from './tables.ts'

const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'head', 'select', 'iframe', 'object', 'canvas'])
/** Elements that run on in the middle of a line. Every other one begins a new one. */
const IN_LINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i', 'img', 'ins', 'kbd', 'label', 'mark', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt', 'u', 'var', 'wbr'])
const STRUCK = new Set(['s', 'strike', 'del'])
const SECTIONS = new Set(['thead', 'tbody', 'tfoot'])
/** Over how many rows or columns a cell lies. */
const numberOf = (written: string | undefined): number => Math.max(1, Number.parseInt(written ?? '1', 10) || 1)
const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|font-size\s*:\s*0(?:[a-z%]*)?\s*(?:;|$|!)|opacity\s*:\s*0(?:\.0+)?\s*(?:;|$|!))/i

export function addHtml(html: string, blocks: Blocks): void {
  let text = ''
  let level: number | undefined
  /** How many of the open elements hide what is in them; each open element says whether it is one. */
  let hidden = 0
  const open: boolean[] = []
  let preformatted = 0
  let quoted = 0
  let struckOut = 0
  const tables = new Tables(blocks)

  const flush = () => {
    tables.add({ text, ...(level === undefined ? {} : { level }), ...(quoted > 0 ? { isQuoted: true } : {}) })
    text = ''
  }
  const parser = new Parser({
    onopentag(name, attributes) {
      const isHidden = SKIPPED.has(name) || 'hidden' in attributes || HIDDEN.test(attributes.style ?? '')
      open.push(isHidden)
      if (isHidden) hidden++
      if (hidden > 0) return
      if (name === 'br') text += '\n'
      else if (name === 'img' && attributes.alt) text += ` [picture: ${attributes.alt}] `
      else if (!IN_LINE.has(name)) flush()
      if (name === 'table') tables.openTable()
      else if (SECTIONS.has(name)) tables.openSection(name === 'thead')
      else if (name === 'tr') tables.openRow()
      else if (name === 'td' || name === 'th') tables.openCell({ across: numberOf(attributes.colspan), down: attributes.rowspan?.trim() === '0' ? Infinity : numberOf(attributes.rowspan), isName: name === 'th' })
      if (name === 'li') text += '- '
      if (name === 'blockquote') quoted++
      if (name === 'pre') preformatted++
      if (STRUCK.has(name)) struckOut++
      const heading = /^h([1-6])$/.exec(name)
      if (heading) level = Number(heading[1])
    },
    ontext(part) {
      if (hidden > 0) return
      const words = preformatted > 0 ? part : part.replace(/\s+/g, ' ')
      text += struckOut > 0 ? struck(words) : words
    },
    onclosetag(name) {
      const wasHidden = open.pop()
      if (hidden === 0) {
        if (!IN_LINE.has(name) && name !== 'br') flush()
        if (name === 'td' || name === 'th') tables.closeCell()
        else if (name === 'tr') tables.closeRow()
        else if (name === 'table') tables.closeTable()
        else if (SECTIONS.has(name)) tables.openSection()
        if (name === 'blockquote') quoted--
        if (name === 'pre') preformatted--
        if (STRUCK.has(name)) struckOut--
        if (/^h[1-6]$/.test(name)) level = undefined
      }
      if (wasHidden) hidden--
    },
  })
  parser.write(html)
  parser.end()
  flush()
}

export function convertHtml(html: string): Converted {
  const blocks = new Blocks()
  addHtml(html, blocks)
  return blocks.result()
}
