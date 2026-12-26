/**
 * Office files shown inside the app (ART-02, #235): a Word document, an Excel workbook or a
 * PowerPoint deck becomes one self-contained, read-only HTML page the renderer draws in a
 * sandboxed frame with no scripts and no network.
 *
 * The conversion runs here, in-process, from the file's own XML (Office files are zip archives
 * of XML parts), so it needs nothing installed, starts no process and makes no network call.
 * It keeps what a reader needs: a document's headings, paragraphs, lists, emphasis, tables, text
 * boxes, notes and pictures; a workbook's sheets as grids with each formula's result (the last one
 * Excel computed, or worked out here when the file has none), dates and money as Excel shows them; a deck's slides in order with their titles, text, tables and
 * pictures. What it cannot draw (a chart, a diagram, a picture in Office's own format) it names.
 * Results are cached by the file's sha256.
 */

import { createHash } from 'crypto'
import { readFile, stat } from 'fs/promises'
import { unzipSync, strFromU8 } from 'fflate'
import { cellFormats, computeSheetContent, isSheetError, shownNumber, xlsxToSheetContent, type CellFormat, type CellValue, type ComputedSheet } from '@nexgile/shared/artifact-types/sheet'

export type OfficePreviewFormat = 'docx' | 'xlsx' | 'pptx'

export const OFFICE_PREVIEW_FORMATS: readonly OfficePreviewFormat[] = ['docx', 'xlsx', 'pptx']

/** Files larger than this are not converted (they open in the system app). */
export const OFFICE_PREVIEW_MAX_BYTES = 30 * 1024 * 1024
/** Rows and columns a sheet shows before "showing the first …". */
export const OFFICE_PREVIEW_MAX_ROWS = 1000
export const OFFICE_PREVIEW_MAX_COLS = 52

export type OfficePreviewErrorCode = 'unsupported' | 'too_large' | 'unreadable'

export class OfficePreviewError extends Error {
  constructor(readonly code: OfficePreviewErrorCode, message: string) {
    super(message)
    this.name = 'OfficePreviewError'
  }
}

export interface OfficePreview {
  format: OfficePreviewFormat
  /** A complete HTML document: inline styles only, a no-network policy, no scripts. */
  html: string
  /** sha256 of the file's bytes, the cache key. */
  digest: string
  /** Sheets in a workbook, slides in a deck, 1 for a document. */
  parts: number
  /** The file's size in bytes (the file card under a turn shows it, ART-44). */
  size: number
}

/** The Office format of `filePath` by its extension, or null. */
export function officePreviewFormat(filePath: string): OfficePreviewFormat | null {
  const ext = filePath.toLowerCase().split('.').pop() ?? ''
  return (OFFICE_PREVIEW_FORMATS as readonly string[]).includes(ext) ? (ext as OfficePreviewFormat) : null
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

const CACHE_LIMIT = 16
const cache = new Map<string, OfficePreview>()

function remember(preview: OfficePreview): void {
  cache.delete(preview.digest)
  cache.set(preview.digest, preview)
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
}

/** Read `filePath` and convert it, from the cache when the same bytes were converted before. */
export async function previewOfficeFile(filePath: string): Promise<OfficePreview> {
  const format = officePreviewFormat(filePath)
  if (!format) throw new OfficePreviewError('unsupported', 'Only .docx, .xlsx and .pptx files can be previewed')
  const info = await stat(filePath)
  if (info.size > OFFICE_PREVIEW_MAX_BYTES) {
    throw new OfficePreviewError('too_large', `The file is larger than ${OFFICE_PREVIEW_MAX_BYTES / (1024 * 1024)} MB`)
  }
  const bytes = new Uint8Array(await readFile(filePath))
  const digest = createHash('sha256').update(bytes).digest('hex')
  const cached = cache.get(`${format}:${digest}`)
  if (cached) return cached
  const preview = { ...convertOfficeBytes(bytes, format, fileTitle(filePath)), digest: `${format}:${digest}`, size: bytes.length }
  remember(preview)
  return preview
}

/** Convert an Office file's bytes. Throws `OfficePreviewError('unreadable')` for a file that is not one. */
export function convertOfficeBytes(
  bytes: Uint8Array,
  format: OfficePreviewFormat,
  title = '',
): Omit<OfficePreview, 'digest' | 'size'> {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new OfficePreviewError('unreadable', 'The file is not a valid Office document')
  }
  const part = (name: string): XmlNode | null => {
    const data = files[name]
    if (!data) return null
    try {
      return parseXml(strFromU8(data))
    } catch {
      return null
    }
  }
  try {
    if (format === 'docx') return { format, parts: 1, html: page(title, docxBody(part, picturesOf(files))) }
    if (format === 'xlsx') {
      const styles = files['xl/styles.xml']
      const { body, sheets } = xlsxBody(part, cellFormats(styles ? strFromU8(styles) : ''), missingResults(bytes, files))
      return { format, parts: sheets, html: page(title, body) }
    }
    const { body, slides } = pptxBody(part, picturesOf(files))
    return { format, parts: slides, html: page(title, body) }
  } catch (err) {
    if (err instanceof OfficePreviewError) throw err
    throw new OfficePreviewError('unreadable', err instanceof Error ? err.message : String(err))
  }
}

function fileTitle(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? ''
}

// ---------------------------------------------------------------------------
// A small XML reader (Office parts are well-formed XML)
// ---------------------------------------------------------------------------

export interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  /** Text directly inside this element (concatenated). */
  text: string
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[body] ?? whole
  })
}

export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<![^>]*>/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = tag.exec(xml))) {
    const top = stack[stack.length - 1]!
    if (match.index > last) top.text += decodeEntities(xml.slice(last, match.index))
    last = tag.lastIndex
    if (match[5] !== undefined) {
      top.text += match[5]
      continue
    }
    if (!match[2]) continue
    if (match[1]) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs: Record<string, string> = {}
    const attrRe = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
    let a: RegExpExecArray | null
    while ((a = attrRe.exec(match[3] ?? ''))) attrs[a[1]!] = decodeEntities(a[2] ?? a[3] ?? '')
    const node: XmlNode = { name: match[2], attrs, children: [], text: '' }
    top.children.push(node)
    if (!match[4]) stack.push(node)
  }
  return root
}

function child(node: XmlNode | null | undefined, name: string): XmlNode | undefined {
  return node?.children.find(c => c.name === name)
}

function children(node: XmlNode | null | undefined, name: string): XmlNode[] {
  return node?.children.filter(c => c.name === name) ?? []
}

/** Every descendant named `name`, in document order. */
function descendants(node: XmlNode | null | undefined, name: string, out: XmlNode[] = []): XmlNode[] {
  if (!node) return out
  for (const c of node.children) {
    if (c.name === name) out.push(c)
    descendants(c, name, out)
  }
  return out
}

function path(node: XmlNode | null | undefined, ...names: string[]): XmlNode | undefined {
  let current: XmlNode | undefined = node ?? undefined
  for (const name of names) current = child(current, name)
  return current
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** No network, no scripts, inline styles only. */
export const OFFICE_PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:"

const STYLE = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 32px 40px 48px; background: #fff; color: #1f2328; font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
main { max-width: 820px; margin: 0 auto; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.4em 0 0.5em; font-weight: 600; }
h1 { font-size: 1.8em; } h2 { font-size: 1.4em; } h3 { font-size: 1.2em; } h4, h5, h6 { font-size: 1em; }
p { margin: 0 0 0.8em; }
ul, ol { margin: 0 0 0.8em; padding-left: 1.6em; }
li > ul, li > ol { margin-bottom: 0; }
img { max-width: 100%; height: auto; vertical-align: middle; }
hr { border: 0; border-top: 1px solid #d0d7de; margin: 24px 0 12px; }
.box { border: 1px solid #d0d7de; border-radius: 4px; padding: 8px 12px; margin: 0 0 0.8em; }
.box > :last-child { margin-bottom: 0; }
table { border-collapse: collapse; margin: 0 0 1em; font-size: 14px; }
th, td { border: 1px solid #d0d7de; padding: 4px 8px; vertical-align: top; text-align: left; }
th { background: #f6f8fa; font-weight: 600; }
.sheet { margin-bottom: 32px; overflow-x: auto; }
.sheet table { font-variant-numeric: tabular-nums; }
.sheet th.rh, .sheet th.ch { color: #57606a; font-weight: 500; text-align: center; min-width: 36px; }
.sheet td.n { text-align: right; white-space: nowrap; }
.note { color: #57606a; font-size: 13px; }
.deck { display: flex; flex-direction: column; gap: 24px; }
.slide { position: relative; aspect-ratio: 16 / 9; width: 100%; border: 1px solid #d0d7de; border-radius: 8px; padding: 5% 6%; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.slide h2 { margin-top: 0; font-size: 1.6em; }
.slide .num { position: absolute; right: 14px; bottom: 10px; color: #57606a; font-size: 12px; }
.slide p { margin: 0 0 0.4em; }
.slide img { max-height: 360px; margin: 0 12px 0.4em 0; }
.empty { color: #57606a; font-style: italic; }
`

function page(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${OFFICE_PREVIEW_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`
}

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** What a browser draws; Office's own drawing formats (EMF, WMF) are named instead. */
const PICTURE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
}

/** All pictures of one preview together: the page goes to the reader as one message. */
export const OFFICE_PREVIEW_MAX_PICTURE_BYTES = 6 * 1024 * 1024

const leftOut = (what: string) => `<span class="note">[${what} that this preview does not show]</span>`

interface Pictures {
  /** The picture a drawing names, by its part's relationships. */
  show(rels: ReadonlyMap<string, string>, id: string | undefined, description: string): string
}

function picturesOf(files: Record<string, Uint8Array>): Pictures {
  let left = OFFICE_PREVIEW_MAX_PICTURE_BYTES
  return {
    show(rels, id, description) {
      const name = rels.get(id ?? '') ?? ''
      const data = files[name]
      const type = PICTURE_TYPES[name.toLowerCase().split('.').pop() ?? '']
      if (!data || !type || data.length > left) return leftOut(description ? `A picture (${escapeHtml(description)})` : 'A picture')
      left -= data.length
      return `<img src="data:${type};base64,${Buffer.from(data).toString('base64')}" alt="${escapeHtml(description)}">`
    },
  }
}

/** What a drawing holds besides pictures and text: named, so that nobody takes the preview for the whole file. */
function chartsIn(node: XmlNode): string {
  const charts = descendants(node, 'c:chart').length + descendants(node, 'cx:chart').length
  const diagrams = descendants(node, 'dgm:relIds').length
  return leftOut('A chart').repeat(charts) + leftOut('A diagram').repeat(diagrams)
}

// ---------------------------------------------------------------------------
// Word (.docx)
// ---------------------------------------------------------------------------

/** What the document's body needs from its other parts. */
interface WordFile {
  styleNames: Map<string, string>
  /** The list a style puts its paragraphs in (List Bullet, List Number). */
  styleLists: Map<string, ListPlace>
  /** Numbering id → its levels. */
  lists: Map<string, Map<number, ListLevel>>
  /** The last number given, by numbering id and level: a list goes on after a paragraph between its lines. */
  counted: Map<string, number[]>
  picture(id: string | undefined, description: string): string
  /** The numbers of the notes met so far, by their part and id. */
  notes: Map<string, number>
}

interface ListPlace { numId: string; level: number }
interface ListLevel { format: string; start: number }
interface ListItem { level: number; format: string; number: number; html: string }

/** The kinds of number HTML can count with; any other one is shown as 1, 2, 3. */
const NUMBER_TYPES: Record<string, string> = { lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' }

/** Elements that only wrap content: a content control (Word's cover pages and tables of contents), a tracked insertion. */
const WORD_WRAPPERS = new Set(['w:hyperlink', 'w:ins', 'w:moveTo', 'w:smartTag', 'w:sdt', 'w:sdtContent', 'w:fldSimple', 'w:customXml', 'w:dir', 'w:bdo'])

const listPlace = (pPr: XmlNode | undefined): ListPlace | undefined => {
  const numId = path(pPr, 'w:numPr', 'w:numId')?.attrs['w:val']
  return numId === undefined ? undefined : { numId, level: Number(path(pPr, 'w:numPr', 'w:ilvl')?.attrs['w:val'] ?? 0) }
}

function docxBody(part: (name: string) => XmlNode | null, pictures: Pictures): string {
  const doc = part('word/document.xml')
  const body = path(doc, 'w:document', 'w:body')
  if (!body) throw new OfficePreviewError('unreadable', 'The document has no body')
  const rels = relationships(part, 'word/_rels/document.xml.rels', 'word')
  const word: WordFile = {
    styleNames: new Map(), styleLists: new Map(), lists: wordLists(part('word/numbering.xml')), counted: new Map(), notes: new Map(),
    picture: (id, description) => pictures.show(rels, id, description),
  }
  for (const style of descendants(part('word/styles.xml'), 'w:style')) {
    const id = style.attrs['w:styleId']
    const name = child(style, 'w:name')?.attrs['w:val']
    if (id && name) word.styleNames.set(id, name.toLowerCase())
    const list = listPlace(child(style, 'w:pPr'))
    if (id && list) word.styleLists.set(id, list)
  }
  const html = docxBlocks(body, word)
  return html ? html + docxNotes(part, word) : '<p class="empty">This document is empty.</p>'
}

function wordLists(numbering: XmlNode | null): Map<string, Map<number, ListLevel>> {
  const kinds = new Map(descendants(numbering, 'w:abstractNum').map(kind => [
    kind.attrs['w:abstractNumId'] ?? '',
    new Map(children(kind, 'w:lvl').map(level => [Number(level.attrs['w:ilvl'] ?? 0), {
      format: child(level, 'w:numFmt')?.attrs['w:val'] ?? 'decimal',
      start: Number(child(level, 'w:start')?.attrs['w:val'] ?? 1),
    }])),
  ]))
  return new Map(descendants(numbering, 'w:num').map(num => {
    const levels = new Map(kinds.get(child(num, 'w:abstractNumId')?.attrs['w:val'] ?? ''))
    // "Restart numbering" in Word: a list of the same kind that counts from a number of its own
    for (const own of children(num, 'w:lvlOverride')) {
      const [at, start] = [Number(own.attrs['w:ilvl'] ?? 0), child(own, 'w:startOverride')?.attrs['w:val']]
      const level = levels.get(at)
      if (level && start !== undefined) levels.set(at, { ...level, start: Number(start) })
    }
    return [num.attrs['w:numId'] ?? '', levels] as const
  }))
}

/** The paragraphs and tables under `node`, in order, also those in a wrapper. */
function wordBlocks(node: XmlNode): XmlNode[] {
  return node.children.flatMap(c => c.name === 'w:p' || c.name === 'w:tbl' ? [c] : WORD_WRAPPERS.has(c.name) ? wordBlocks(c) : [])
}

function docxBlocks(node: XmlNode, word: WordFile): string {
  const out: string[] = []
  let items: ListItem[] = []
  const flushList = () => {
    if (items.length) out.push(listHtml(items))
    items = []
  }
  for (const block of wordBlocks(node)) {
    if (block.name === 'w:tbl') {
      flushList()
      out.push(docxTable(block, word))
      continue
    }
    const { tag, html, boxes, item } = docxParagraph(block, word)
    if (item) {
      items.push({ ...item, html: html + boxes })
      continue
    }
    if (!html && !boxes && tag === 'p') continue
    flushList()
    if (html || tag !== 'p') out.push(`<${tag}>${html}</${tag}>`)
    if (boxes) out.push(boxes)
  }
  flushList()
  return out.join('\n')
}

/** Lines of a list, each deeper level inside the line above it. */
function listHtml(items: readonly ListItem[]): string {
  let at = 0
  const list = (): string => {
    const { level, format, number } = items[at]!
    let lines = ''
    while (at < items.length && items[at]!.level === level && items[at]!.format === format) {
      let line = items[at++]!.html
      while (at < items.length && items[at]!.level > level) line += list()
      lines += `<li>${line}</li>`
    }
    if (format === 'bullet') return `<ul>${lines}</ul>`
    const type = NUMBER_TYPES[format]
    return `<ol${type ? ` type="${type}"` : ''}${number === 1 ? '' : ` start="${number}"`}>${lines}</ol>`
  }
  let html = ''
  while (at < items.length) html += list()
  return html
}

function docxParagraph(p: XmlNode, word: WordFile): { tag: string; html: string; boxes: string; item?: Omit<ListItem, 'html'> } {
  const pPr = child(p, 'w:pPr')
  const styleId = child(pPr, 'w:pStyle')?.attrs['w:val'] ?? ''
  const styleName = word.styleNames.get(styleId) ?? styleId.toLowerCase()
  let tag = 'p'
  const heading = /^heading\s*([1-6])$/.exec(styleName)
  if (heading) tag = `h${heading[1]}`
  else if (styleName === 'title') tag = 'h1'
  else if (styleName === 'subtitle') tag = 'h2'
  const boxes: string[] = []
  const html = docxRuns(p, word, boxes)
  const item = tag === 'p' ? listItem(listPlace(pPr) ?? word.styleLists.get(styleId), styleName, word) : undefined
  return { tag, html, boxes: boxes.join(''), ...(item ? { item } : {}) }
}

/** Where a paragraph stands in its list, or undefined for one in none. */
function listItem(place: ListPlace | undefined, styleName: string, word: WordFile): Omit<ListItem, 'html'> | undefined {
  // Numbering id 0 takes a paragraph out of the list its style puts it in
  if (place?.numId === '0') return undefined
  const [, byName, depth] = /^list (bullet|number)(?: ([2-9]))?/.exec(styleName) ?? []
  if (!place && !byName) return undefined
  const { numId, level } = place ?? { numId: styleName, level: 0 }
  const { format, start } = word.lists.get(numId)?.get(level) ?? { format: byName === 'number' ? 'decimal' : 'bullet', start: 1 }
  if (format === 'none') return undefined
  const counted = word.counted.get(numId) ?? []
  const number = counted[level] === undefined ? start : counted[level]! + 1
  // A line begins the levels under it anew
  word.counted.set(numId, [...counted.slice(0, level), number])
  // "List Bullet 2" is a list of its own with one level, which Word draws inside the line above it
  return { level: level || Number(depth ?? 1) - 1, format, number }
}

/** The text of a paragraph's runs. The text boxes in it go to `boxes`: they are paragraphs of their own. */
function docxRuns(node: XmlNode, word: WordFile, boxes: string[]): string {
  let html = ''
  for (const c of node.children) {
    if (c.name === 'w:r') html += docxRun(c, word, boxes)
    else if (c.name === 'm:oMath' || c.name === 'm:oMathPara') html += escapeHtml(descendants(c, 'm:t').map(t => t.text).join(''))
    else if (WORD_WRAPPERS.has(c.name)) html += docxRuns(c, word, boxes)
  }
  return html
}

function docxRun(run: XmlNode, word: WordFile, boxes: string[]): string {
  const rPr = child(run, 'w:rPr')
  let text = ''
  let drawn = ''
  for (const written of run.children) {
    // The same drawing twice, for newer and for older versions of Word: the first is taken
    const piece = written.name === 'mc:AlternateContent' ? (child(written, 'mc:Choice') ?? child(written, 'mc:Fallback'))?.children[0] : written
    if (!piece) continue
    if (piece.name === 'w:t') text += escapeHtml(piece.text)
    else if (piece.name === 'w:tab') text += '&emsp;'
    else if (piece.name === 'w:noBreakHyphen') text += '&#8209;'
    // The preview has no pages, so the end of one is no empty line
    else if ((piece.name === 'w:br' && piece.attrs['w:type'] !== 'page') || piece.name === 'w:cr') text += '<br>'
    else if (piece.name === 'w:footnoteReference' || piece.name === 'w:endnoteReference') {
      const key = `${piece.name === 'w:footnoteReference' ? 'footnote' : 'endnote'} ${piece.attrs['w:id'] ?? ''}`
      if (!word.notes.has(key)) word.notes.set(key, word.notes.size + 1)
      text += `<sup>${word.notes.get(key)}</sup>`
    } else if (piece.name === 'w:drawing' || piece.name === 'w:pict' || piece.name === 'w:object') drawn += docxDrawing(piece, word, boxes)
  }
  if (!text) return drawn
  const on = (name: string) => {
    const flag = child(rPr, name)
    return Boolean(flag) && flag!.attrs['w:val'] !== '0' && flag!.attrs['w:val'] !== 'false'
  }
  if (on('w:b')) text = `<strong>${text}</strong>`
  if (on('w:i')) text = `<em>${text}</em>`
  if (child(rPr, 'w:u') && child(rPr, 'w:u')!.attrs['w:val'] !== 'none') text = `<u>${text}</u>`
  if (on('w:strike')) text = `<s>${text}</s>`
  return text + drawn
}

/** A drawing: its pictures (in the line), and the text of its boxes and shapes (after the paragraph). */
function docxDrawing(drawing: XmlNode, word: WordFile, boxes: string[]): string {
  const description = descendants(drawing, 'wp:docPr')[0]?.attrs.descr ?? ''
  let html = ''
  const walk = (node: XmlNode) => {
    for (const c of node.children) {
      if (c.name === 'w:txbxContent') {
        const inner = docxBlocks(c, word)
        if (inner) boxes.push(`<div class="box">${inner}</div>`)
      } else if (c.name === 'a:blip') html += word.picture(c.attrs['r:embed'] ?? c.attrs['r:link'], description)
      else if (c.name === 'v:imagedata') html += word.picture(c.attrs['r:id'], c.attrs['o:title'] ?? '')
      else if (c.name === 'mc:AlternateContent') {
        const taken = child(c, 'mc:Choice') ?? child(c, 'mc:Fallback')
        if (taken) walk(taken)
      } else walk(c)
    }
  }
  walk(drawing)
  return html + chartsIn(drawing)
}

/** The footnotes and endnotes the text refers to, in the order of their numbers. */
function docxNotes(part: (name: string) => XmlNode | null, word: WordFile): string {
  if (word.notes.size === 0) return ''
  const texts = new Map<string, XmlNode>(['footnote', 'endnote'].flatMap(kind =>
    descendants(part(`word/${kind}s.xml`), `w:${kind}`).map(note => [`${kind} ${note.attrs['w:id'] ?? ''}`, note] as const)))
  // A note's own pictures and notes are not looked up: their ids belong to its part
  const own: WordFile = { ...word, notes: new Map(), picture: () => leftOut('A picture') }
  const lines = [...word.notes.keys()].map(key => {
    const note = texts.get(key)
    return `<li>${note ? wordBlocks(note).map(p => p.name === 'w:p' ? docxRuns(p, own, []) : docxTable(p, own)).filter(Boolean).join('<br>') : ''}</li>`
  })
  return `\n<hr><ol class="note">${lines.join('')}</ol>`
}

function docxTable(tbl: XmlNode, word: WordFile): string {
  const rows = children(tbl, 'w:tr').map(tr => {
    const heads = Boolean(path(tr, 'w:trPr', 'w:tblHeader'))
    const cells = tr.children.flatMap(c => c.name === 'w:sdt' ? children(child(c, 'w:sdtContent'), 'w:tc') : c.name === 'w:tc' ? [c] : []).map(tc => {
      const span = Number(path(tc, 'w:tcPr', 'w:gridSpan')?.attrs['w:val'] ?? '1')
      const cellTag = heads ? 'th' : 'td'
      return `<${cellTag}${span > 1 ? ` colspan="${span}"` : ''}>${docxCell(tc, word)}</${cellTag}>`
    })
    return `<tr>${cells.join('')}</tr>`
  })
  return `<table>${rows.join('')}</table>`
}

/** A cell's content: lines of text as they are, anything more (a list, a box, a table) as in the body. */
function docxCell(tc: XmlNode, word: WordFile): string {
  const html = docxBlocks(tc, word)
  const lines = html.split('\n')
  return lines.every(line => /^<p>.*<\/p>$/.test(line)) ? lines.map(line => line.slice(3, -4)).join('<br>') : html
}

// ---------------------------------------------------------------------------
// Excel (.xlsx)
// ---------------------------------------------------------------------------

/** Read an OPC relationships part into id → target (resolved against `baseDir`). */
function relationships(part: (name: string) => XmlNode | null, relsPath: string, baseDir: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const rel of descendants(part(relsPath), 'Relationship')) {
    const id = rel.attrs.Id
    const target = rel.attrs.Target
    if (!id || !target) continue
    map.set(id, resolvePart(baseDir, target))
  }
  return map
}

function resolvePart(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = `${baseDir}/${target}`.split('/')
  const out: string[] = []
  for (const p of parts) {
    if (!p || p === '.') continue
    if (p === '..') out.pop()
    else out.push(p)
  }
  return out.join('/')
}

export function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref.toUpperCase())?.[0] ?? 'A'
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

export function columnName(index: number): string {
  let n = index + 1
  let name = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

/** Above this many cells or formulas a workbook's missing results are not computed: a preview answers at once. */
const COMPUTED_MAX_CELLS = 50_000
const COMPUTED_MAX_FORMULAS = 5_000

/**
 * The results a workbook lacks, by sheet name: a program that writes a workbook without calculating it (openpyxl, the
 * agent's own tool) leaves them out, and Excel works them out when it opens the file. The preview does the same.
 * Undefined when every formula has its result, and for a workbook that is too large or cannot be read as cells.
 */
function missingResults(bytes: Uint8Array, files: Record<string, Uint8Array>): Map<string, ComputedSheet> | undefined {
  const lacks = Object.entries(files).some(([name, data]) =>
    /^xl\/worksheets\/[^/]+\.xml$/.test(name) && /<\/f>\s*(?:<\/c>|<v\s*\/>|<v>\s*<\/v>)/.test(strFromU8(data)))
  if (!lacks) return undefined
  try {
    const { content } = xlsxToSheetContent(bytes)
    const cells = content.sheets.flatMap(sheet => Object.values(sheet.cells))
    if (cells.length > COMPUTED_MAX_CELLS || cells.filter(cell => cell.f !== undefined).length > COMPUTED_MAX_FORMULAS) return undefined
    return computeSheetContent(content)
  } catch {
    return undefined
  }
}

function xlsxBody(part: (name: string) => XmlNode | null, formats: readonly CellFormat[], results: Map<string, ComputedSheet> | undefined): { body: string; sheets: number } {
  const workbook = part('xl/workbook.xml')
  const sheetNodes = descendants(workbook, 'sheet')
  if (!workbook || sheetNodes.length === 0) throw new OfficePreviewError('unreadable', 'The workbook has no sheets')
  const rels = relationships(part, 'xl/_rels/workbook.xml.rels', 'xl')
  const shared = descendants(part('xl/sharedStrings.xml'), 'si').map(si => descendants(si, 't').map(t => t.text).join(''))
  const since1904 = /^(1|true)$/.test(descendants(workbook, 'workbookPr')[0]?.attrs.date1904 ?? '')

  const sections = sheetNodes.map((sheet, index) => {
    const name = sheet.attrs.name ?? `Sheet ${index + 1}`
    const target = rels.get(sheet.attrs['r:id'] ?? '') ?? `xl/worksheets/sheet${index + 1}.xml`
    const worksheet = child(part(target), 'worksheet')
    const data = child(worksheet, 'sheetData')
    const grid = new Map<number, Map<number, { text: string; numeric: boolean }>>()
    const computed = results?.get(name)
    let maxRow = -1
    let maxCol = -1
    let truncated = false
    for (const row of children(data, 'row')) {
      const r = Number(row.attrs.r ?? '0') - 1
      if (r < 0) continue
      if (r >= OFFICE_PREVIEW_MAX_ROWS) { truncated = true; continue }
      let nextCol = 0
      for (const c of children(row, 'c')) {
        const col = c.attrs.r ? columnIndex(c.attrs.r) : nextCol
        nextCol = col + 1
        if (col >= OFFICE_PREVIEW_MAX_COLS) { truncated = true; continue }
        const cell = xlsxCellText(c, shared, formats, since1904, computed?.get(`${columnName(col)}${r + 1}`))
        if (cell.text === '') continue
        if (!grid.has(r)) grid.set(r, new Map())
        grid.get(r)!.set(col, cell)
        maxRow = Math.max(maxRow, r)
        maxCol = Math.max(maxCol, col)
      }
    }
    let table: string
    if (maxRow < 0) {
      table = '<p class="empty">This sheet is empty.</p>'
    } else {
      const head = `<tr><th class="ch"></th>${Array.from({ length: maxCol + 1 }, (_, c) => `<th class="ch" scope="col">${columnName(c)}</th>`).join('')}</tr>`
      const rows: string[] = []
      for (let r = 0; r <= maxRow; r++) {
        const cells = grid.get(r)
        const tds = Array.from({ length: maxCol + 1 }, (_, c) => {
          const cell = cells?.get(c)
          return cell ? `<td${cell.numeric ? ' class="n"' : ''}>${escapeHtml(cell.text)}</td>` : '<td></td>'
        })
        rows.push(`<tr><th class="rh" scope="row">${r + 1}</th>${tds.join('')}</tr>`)
      }
      table = `<table aria-label="${escapeHtml(name)}">${head}${rows.join('')}</table>`
    }
    const note = truncated
      ? `<p class="note">Showing the first ${OFFICE_PREVIEW_MAX_ROWS} rows and ${OFFICE_PREVIEW_MAX_COLS} columns.</p>`
      : ''
    const drawn = child(worksheet, 'drawing') ? '<p class="note">This sheet also has pictures or charts, which this preview does not show.</p>' : ''
    // A sheet that Excel hides is shown here, and says so, as the text the agent gets does
    const hidden = /hidden$/i.test(sheet.attrs.state ?? '') ? ' <small class="note">(hidden sheet)</small>' : ''
    return `<section class="sheet"><h2>${escapeHtml(name)}${hidden}</h2>${table}${note}${drawn}</section>`
  })
  return { body: sections.join('\n'), sheets: sheetNodes.length }
}

function xlsxCellText(c: XmlNode, shared: string[], formats: readonly CellFormat[], since1904: boolean, result: CellValue | undefined): { text: string; numeric: boolean } {
  const type = c.attrs.t ?? 'n'
  const v = child(c, 'v')?.text ?? ''
  switch (type) {
    case 's':
      return { text: shared[Number(v)] ?? '', numeric: false }
    case 'inlineStr':
      return { text: descendants(child(c, 'is'), 't').map(t => t.text).join(''), numeric: false }
    case 'b':
      return { text: v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : v, numeric: false }
    case 'str':
    case 'e':
      return { text: v, numeric: false }
    default: {
      if (v === '') {
        const f = child(c, 'f')?.text
        if (!f) return { text: '', numeric: false }
        // No result, or one of a function that is not known here: the formula itself
        if (result === undefined || isSheetError(result)) return { text: `=${f}`, numeric: false }
        if (typeof result === 'string') return { text: result, numeric: false }
        if (typeof result === 'boolean') return { text: result ? 'TRUE' : 'FALSE', numeric: false }
        return { text: shownNumber(result ?? 0, formats[Number(c.attrs.s ?? 0)], since1904).text, numeric: true }
      }
      const n = Number(v)
      return { text: Number.isFinite(n) ? shownNumber(n, formats[Number(c.attrs.s ?? 0)], since1904).text : v, numeric: true }
    }
  }
}

// ---------------------------------------------------------------------------
// PowerPoint (.pptx)
// ---------------------------------------------------------------------------

function pptxBody(part: (name: string) => XmlNode | null, pictures: Pictures): { body: string; slides: number } {
  const presentation = part('ppt/presentation.xml')
  const ids = descendants(presentation, 'p:sldId')
  if (!presentation) throw new OfficePreviewError('unreadable', 'The deck has no presentation part')
  const rels = relationships(part, 'ppt/_rels/presentation.xml.rels', 'ppt')
  const slides = ids.map((id, index) => {
    const target = rels.get(id.attrs['r:id'] ?? '') ?? `ppt/slides/slide${index + 1}.xml`
    const tree = path(part(target), 'p:sld', 'p:cSld', 'p:spTree')
    const slash = target.lastIndexOf('/')
    const slideRels = relationships(part, `${target.slice(0, slash)}/_rels/${target.slice(slash + 1)}.rels`, target.slice(0, slash))
    let title = ''
    const blocks: string[] = []
    const shape = (node: XmlNode) => {
      const ph = path(node, 'p:nvSpPr', 'p:nvPr', 'p:ph')
      const phType = ph?.attrs.type ?? ''
      // Taken from the slide's master, the same on each: its number, date and footer
      if (phType === 'sldNum' || phType === 'dt' || phType === 'ftr') return
      const paragraphs = descendants(child(node, 'p:txBody'), 'a:p')
        .map(p => descendants(p, 'a:t').map(t => escapeHtml(t.text)).join(''))
        .filter(Boolean)
      if (paragraphs.length === 0) return
      if (!title && (phType === 'title' || phType === 'ctrTitle')) {
        title = paragraphs.join(' ')
        return
      }
      blocks.push(paragraphs.length > 1 || phType === 'body' || phType === ''
        ? `<ul>${paragraphs.map(p => `<li>${p}</li>`).join('')}</ul>`
        : `<p>${paragraphs[0]}</p>`)
    }
    // Groups hold shapes too
    const walk = (node: XmlNode | undefined) => {
      for (const c of node?.children ?? []) {
        if (c.name === 'p:sp') shape(c)
        else if (c.name === 'p:pic') blocks.push(pictures.show(slideRels, path(c, 'p:blipFill', 'a:blip')?.attrs['r:embed'], path(c, 'p:nvPicPr', 'p:cNvPr')?.attrs.descr ?? ''))
        else if (c.name === 'p:graphicFrame') {
          for (const tbl of descendants(c, 'a:tbl')) {
            const rows = children(tbl, 'a:tr').map(tr =>
              `<tr>${children(tr, 'a:tc').map(tc => `<td>${descendants(tc, 'a:t').map(t => escapeHtml(t.text)).join('')}</td>`).join('')}</tr>`)
            blocks.push(`<table>${rows.join('')}</table>`)
          }
          blocks.push(chartsIn(c))
        } else if (c.name === 'mc:AlternateContent') walk(child(c, 'mc:Choice') ?? child(c, 'mc:Fallback'))
        else if (c.name === 'p:grpSp') walk(c)
      }
    }
    walk(tree)
    const n = index + 1
    return `<section class="slide" aria-label="Slide ${n}">${title ? `<h2>${title}</h2>` : ''}${blocks.join('')}${!title && blocks.join('') === '' ? '<p class="empty">This slide has no text.</p>' : ''}<span class="num">${n}</span></section>`
  })
  const body = slides.length ? `<div class="deck">${slides.join('\n')}</div>` : '<p class="empty">This deck has no slides.</p>'
  return { body, slides: slides.length }
}
