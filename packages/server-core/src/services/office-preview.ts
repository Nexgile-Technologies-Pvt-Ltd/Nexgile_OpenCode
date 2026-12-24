/**
 * Office files shown inside the app (ART-02, #235): a Word document, an Excel workbook or a
 * PowerPoint deck becomes one self-contained, read-only HTML page the renderer draws in a
 * sandboxed frame with no scripts and no network.
 *
 * The conversion runs here, in-process, from the file's own XML (Office files are zip archives
 * of XML parts), so it needs nothing installed, starts no process and makes no network call.
 * It keeps what a reader needs: a document's headings, paragraphs, lists, emphasis and tables;
 * a workbook's sheets as grids with each formula's last computed value, dates and money as Excel
 * shows them; a deck's slides in order with their titles, text and tables. Results are cached by
 * the file's sha256.
 */

import { createHash } from 'crypto'
import { readFile, stat } from 'fs/promises'
import { unzipSync, strFromU8 } from 'fflate'
import { cellFormats, shownNumber, type CellFormat } from '@nexgile/shared/artifact-types/sheet'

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
    if (format === 'docx') return { format, parts: 1, html: page(title, docxBody(part)) }
    if (format === 'xlsx') {
      const styles = files['xl/styles.xml']
      const { body, sheets } = xlsxBody(part, cellFormats(styles ? strFromU8(styles) : ''))
      return { format, parts: sheets, html: page(title, body) }
    }
    const { body, slides } = pptxBody(part)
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
table { border-collapse: collapse; margin: 0 0 1em; font-size: 14px; }
th, td { border: 1px solid #d0d7de; padding: 4px 8px; vertical-align: top; text-align: left; }
th { background: #f6f8fa; font-weight: 600; }
.sheet { margin-bottom: 32px; overflow-x: auto; }
.sheet table { font-variant-numeric: tabular-nums; }
.sheet th.rh, .sheet th.ch { color: #57606a; font-weight: 500; text-align: center; min-width: 36px; }
.sheet td.n { text-align: right; }
.note { color: #57606a; font-size: 13px; }
.deck { display: flex; flex-direction: column; gap: 24px; }
.slide { position: relative; aspect-ratio: 16 / 9; width: 100%; border: 1px solid #d0d7de; border-radius: 8px; padding: 5% 6%; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.slide h2 { margin-top: 0; font-size: 1.6em; }
.slide .num { position: absolute; right: 14px; bottom: 10px; color: #57606a; font-size: 12px; }
.slide p { margin: 0 0 0.4em; }
.empty { color: #57606a; font-style: italic; }
`

function page(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${OFFICE_PREVIEW_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`
}

// ---------------------------------------------------------------------------
// Word (.docx)
// ---------------------------------------------------------------------------

function docxBody(part: (name: string) => XmlNode | null): string {
  const doc = part('word/document.xml')
  const body = path(doc, 'w:document', 'w:body')
  if (!body) throw new OfficePreviewError('unreadable', 'The document has no body')
  const styleNames = new Map<string, string>()
  for (const style of descendants(part('word/styles.xml'), 'w:style')) {
    const id = style.attrs['w:styleId']
    const name = child(style, 'w:name')?.attrs['w:val']
    if (id && name) styleNames.set(id, name.toLowerCase())
  }
  const out: string[] = []
  let list: string[] = []
  const flushList = () => {
    if (list.length) out.push(`<ul>${list.join('')}</ul>`)
    list = []
  }
  for (const block of body.children) {
    if (block.name === 'w:p') {
      const { tag, html, isList } = docxParagraph(block, styleNames)
      if (isList) {
        list.push(`<li>${html}</li>`)
        continue
      }
      flushList()
      if (html || tag !== 'p') out.push(`<${tag}>${html}</${tag}>`)
    } else if (block.name === 'w:tbl') {
      flushList()
      out.push(docxTable(block, styleNames))
    }
  }
  flushList()
  return out.length ? out.join('\n') : '<p class="empty">This document is empty.</p>'
}

function docxParagraph(p: XmlNode, styleNames: Map<string, string>): { tag: string; html: string; isList: boolean } {
  const pPr = child(p, 'w:pPr')
  const styleId = child(pPr, 'w:pStyle')?.attrs['w:val'] ?? ''
  const styleName = styleNames.get(styleId) ?? styleId.toLowerCase()
  let tag = 'p'
  const heading = /^heading\s*([1-6])$/.exec(styleName)
  if (heading) tag = `h${heading[1]}`
  else if (styleName === 'title') tag = 'h1'
  else if (styleName === 'subtitle') tag = 'h2'
  const isList = Boolean(child(pPr, 'w:numPr')) || /^list (bullet|number|paragraph)/.test(styleName)
  return { tag, html: docxRuns(p), isList: isList && tag === 'p' }
}

function docxRuns(node: XmlNode): string {
  let html = ''
  for (const c of node.children) {
    if (c.name === 'w:r') {
      const rPr = child(c, 'w:rPr')
      let text = ''
      for (const piece of c.children) {
        if (piece.name === 'w:t') text += escapeHtml(piece.text)
        else if (piece.name === 'w:tab') text += '&emsp;'
        else if (piece.name === 'w:br' || piece.name === 'w:cr') text += '<br>'
      }
      if (!text) continue
      const on = (name: string) => {
        const flag = child(rPr, name)
        return Boolean(flag) && flag!.attrs['w:val'] !== '0' && flag!.attrs['w:val'] !== 'false'
      }
      if (on('w:b')) text = `<strong>${text}</strong>`
      if (on('w:i')) text = `<em>${text}</em>`
      if (child(rPr, 'w:u') && child(rPr, 'w:u')!.attrs['w:val'] !== 'none') text = `<u>${text}</u>`
      if (on('w:strike')) text = `<s>${text}</s>`
      html += text
    } else if (c.name === 'w:hyperlink' || c.name === 'w:ins' || c.name === 'w:smartTag' || c.name === 'w:sdt' || c.name === 'w:sdtContent' || c.name === 'w:fldSimple') {
      html += docxRuns(c)
    }
  }
  return html
}

function docxTable(tbl: XmlNode, styleNames: Map<string, string>): string {
  const rows = children(tbl, 'w:tr').map((tr, rowIndex) => {
    const cells = children(tr, 'w:tc').map(tc => {
      const span = Number(path(tc, 'w:tcPr', 'w:gridSpan')?.attrs['w:val'] ?? '1')
      const inner = children(tc, 'w:p').map(p => docxParagraph(p, styleNames).html).filter(Boolean).join('<br>')
      const cellTag = rowIndex === 0 && path(tr, 'w:trPr', 'w:tblHeader') ? 'th' : 'td'
      return `<${cellTag}${span > 1 ? ` colspan="${span}"` : ''}>${inner}</${cellTag}>`
    })
    return `<tr>${cells.join('')}</tr>`
  })
  return `<table>${rows.join('')}</table>`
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

function xlsxBody(part: (name: string) => XmlNode | null, formats: readonly CellFormat[]): { body: string; sheets: number } {
  const workbook = part('xl/workbook.xml')
  const sheetNodes = descendants(workbook, 'sheet')
  if (!workbook || sheetNodes.length === 0) throw new OfficePreviewError('unreadable', 'The workbook has no sheets')
  const rels = relationships(part, 'xl/_rels/workbook.xml.rels', 'xl')
  const shared = descendants(part('xl/sharedStrings.xml'), 'si').map(si => descendants(si, 't').map(t => t.text).join(''))
  const since1904 = /^(1|true)$/.test(descendants(workbook, 'workbookPr')[0]?.attrs.date1904 ?? '')

  const sections = sheetNodes.map((sheet, index) => {
    const name = sheet.attrs.name ?? `Sheet ${index + 1}`
    const target = rels.get(sheet.attrs['r:id'] ?? '') ?? `xl/worksheets/sheet${index + 1}.xml`
    const data = path(part(target), 'worksheet', 'sheetData')
    const grid = new Map<number, Map<number, { text: string; numeric: boolean }>>()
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
        const cell = xlsxCellText(c, shared, formats, since1904)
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
    // A sheet that Excel hides is shown here, and says so, as the text the agent gets does
    const hidden = /hidden$/i.test(sheet.attrs.state ?? '') ? ' <small class="note">(hidden sheet)</small>' : ''
    return `<section class="sheet"><h2>${escapeHtml(name)}${hidden}</h2>${table}${note}</section>`
  })
  return { body: sections.join('\n'), sheets: sheetNodes.length }
}

function xlsxCellText(c: XmlNode, shared: string[], formats: readonly CellFormat[], since1904: boolean): { text: string; numeric: boolean } {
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
        // A formula with no computed value: show the formula itself
        const f = child(c, 'f')?.text
        return { text: f ? `=${f}` : '', numeric: false }
      }
      const n = Number(v)
      return { text: Number.isFinite(n) ? shownNumber(n, formats[Number(c.attrs.s ?? 0)], since1904).text : v, numeric: true }
    }
  }
}

// ---------------------------------------------------------------------------
// PowerPoint (.pptx)
// ---------------------------------------------------------------------------

function pptxBody(part: (name: string) => XmlNode | null): { body: string; slides: number } {
  const presentation = part('ppt/presentation.xml')
  const ids = descendants(presentation, 'p:sldId')
  if (!presentation) throw new OfficePreviewError('unreadable', 'The deck has no presentation part')
  const rels = relationships(part, 'ppt/_rels/presentation.xml.rels', 'ppt')
  const slides = ids.map((id, index) => {
    const target = rels.get(id.attrs['r:id'] ?? '') ?? `ppt/slides/slide${index + 1}.xml`
    const tree = path(part(target), 'p:sld', 'p:cSld', 'p:spTree')
    let title = ''
    const blocks: string[] = []
    for (const shape of descendants(tree, 'p:sp')) {
      const ph = path(shape, 'p:nvSpPr', 'p:nvPr', 'p:ph')
      const phType = ph?.attrs.type ?? ''
      const paragraphs = descendants(child(shape, 'p:txBody'), 'a:p')
        .map(p => descendants(p, 'a:t').map(t => escapeHtml(t.text)).join(''))
        .filter(Boolean)
      if (paragraphs.length === 0) continue
      if (!title && (phType === 'title' || phType === 'ctrTitle')) {
        title = paragraphs.join(' ')
        continue
      }
      blocks.push(paragraphs.length > 1 || phType === 'body' || phType === ''
        ? `<ul>${paragraphs.map(p => `<li>${p}</li>`).join('')}</ul>`
        : `<p>${paragraphs[0]}</p>`)
    }
    for (const tbl of descendants(tree, 'a:tbl')) {
      const rows = children(tbl, 'a:tr').map(tr =>
        `<tr>${children(tr, 'a:tc').map(tc => `<td>${descendants(tc, 'a:t').map(t => escapeHtml(t.text)).join('')}</td>`).join('')}</tr>`)
      blocks.push(`<table>${rows.join('')}</table>`)
    }
    const n = index + 1
    return `<section class="slide" aria-label="Slide ${n}">${title ? `<h2>${title}</h2>` : ''}${blocks.join('')}${!title && blocks.length === 0 ? '<p class="empty">This slide has no text.</p>' : ''}<span class="num">${n}</span></section>`
  })
  const body = slides.length ? `<div class="deck">${slides.join('\n')}</div>` : '<p class="empty">This deck has no slides.</p>'
  return { body, slides: slides.length }
}
