/**
 * Makes a Word file (SGN-3). The `docx` library makes the package: its properties, settings and comments. The parts that
 * grow with the documents, or that come from an organisation's template, are written here: the body (`word-body.ts`), the
 * styles, the lists, the header and the footer. The body goes into the zip one document at a time.
 *
 * What a file has:
 * - a title, lines with the project, the version, the state and the date, and the contents: a field of Word with an entry
 *   for every heading, each linked to it. The page numbers are worked out by `docx/layout`, which lays the pages out as
 *   Word does; where it cannot (a font it has no widths of, a character it does not know, a very long file) they are left
 *   out, and Word writes them when a person updates the contents;
 * - each document with its headings as headings; in a set each starts on a page of its own;
 * - the header with the title, the version and the state, the footer with the label and the page: or the template's, in
 *   which `{{title}}`, `{{project}}`, `{{version}}`, `{{state}}`, `{{date}}` and `{{label}}` are filled in;
 * - properties by which a returned file is recognised: `nexgile.document.<n>` holds a document's id and its revision.
 */
import { Document, Packer, Paragraph, patchDocument, PatchType, TextRun } from 'docx'
import { estimatePageNumbers } from 'docx/layout'
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate } from 'fflate'
import { headingsOfTree, inlineText, type TreeBlock } from '@nexgile/spec-editor'
import type { DocFileHead, DocFileItem } from './content.ts'
import { A4, WordBody, type WordComment, type WordDocumentInput } from './word-body.ts'
import { WordLists } from './word-lists.ts'
import { builtInStyles, contentsStyle, stylesOfTemplate, type WordStyles } from './word-styles.ts'
import { MEDIA_TYPES, readTemplate, type Edge, type WordTemplate } from './word-template.ts'
import type { Picture } from './pictures.ts'
import { isRightToLeft } from './scripts.ts'
import { xmlText } from './xml-text.ts'

/** The property that names a document of the file, by its number from 1. */
export const documentProperty = (n: number) => `nexgile.document.${n}`

/** A document of the file (`DocFileItem`), with how to read it. */
export interface WordItem extends Pick<DocFileItem, 'id' | 'group' | 'title' | 'revision' | 'line'> {
  /** Its blocks: read once for the contents and once for the text, so the file never holds every document. */
  blocks: () => Promise<readonly TreeBlock[]>
  /** What goes with them. */
  parts: (blocks: readonly TreeBlock[]) => Promise<Pick<WordDocumentInput, 'comments' | 'changes' | 'pictures' | 'diagrams' | 'links' | 'videos'>>
}

export interface WordResult {
  bytes: Uint8Array
  headings: number
  comments: number
}

interface Entry {
  level: number
  text: string
}

/** Whether a document begins with its own title, so it needs none added. */
const hasTitle = (blocks: readonly TreeBlock[]) => blocks[0]?.type === 'heading' && blocks[0].level === 1 && inlineText(blocks[0].inline).trim() !== ''

const xmlDeclaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NAMESPACES = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'

/** Relationships of a part, each address or file once. */
class Relationships {
  private readonly ids = new Map<string, string>()
  private readonly rows: string[] = []

  constructor(private readonly prefix: string) {}

  add(type: string, target: string, external = false): string {
    const key = `${type} ${target}`
    const known = this.ids.get(key)
    if (known) return known
    const id = `${this.prefix}${this.rows.length + 1}`
    this.ids.set(key, id)
    this.rows.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${xmlText(target)}"${external ? ' TargetMode="External"' : ''}/>`)
    return id
  }

  xml = () => this.rows.join('')
}

/** The template's header and footer with this file's words in them. */
async function filledTemplate(head: DocFileHead, stored: Uint8Array): Promise<WordTemplate> {
  const values = { title: head.title, project: head.project, version: head.version, state: head.state, date: head.date, label: head.label ?? '' }
  const file = await patchDocument({
    outputType: 'uint8array',
    data: stored,
    patches: Object.fromEntries(Object.entries(values).map(([name, text]) => [name, { type: PatchType.PARAGRAPH, children: [new TextRun(text)] }])),
    keepOriginalStyles: true,
    trimPlaceholders: true,
  })
  return readTemplate(file)
}

const run = (text: string) => `<w:r>${isRightToLeft(text) ? '<w:rPr><w:rtl/></w:rPr>' : ''}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`
const field = (instruction: string, shown: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${shown}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`

/** The header and the footer of a file whose template has none, or that has no template. */
function builtInEdge(kind: 'header' | 'footer', head: DocFileHead, styles: WordStyles, textWidth: number): Edge {
  const tag = kind === 'header' ? 'hdr' : 'ftr'
  const [left, right] =
    kind === 'header'
      ? [run(head.title), run([head.version, head.state].filter(Boolean).join(' · '))]
      : [run(head.label ?? head.project), head.words.page.split(/(\{\{pages?\}\})/).map((part) => (part === '{{page}}' ? field('PAGE', '1') : part === '{{pages}}' ? field('NUMPAGES', '1') : part ? run(part) : '')).join('')]
  return {
    kind,
    type: 'default',
    relationships: [],
    xml:
      `${xmlDeclaration}<w:${tag} ${NAMESPACES}><w:p><w:pPr><w:pStyle w:val="${styles.ids[kind]}"/><w:tabs><w:tab w:val="right" w:pos="${textWidth}"/></w:tabs></w:pPr>` +
      `${left}<w:r><w:tab/></w:r>${right}</w:p></w:${tag}>`,
  }
}

/**
 * The contents: Word's own field, with an entry for every heading, so it is complete before Word updates it. `pages` are
 * their page numbers as far as they are known; null writes the entries without a place for one.
 */
function contentsXml(heading: string, entries: readonly Entry[], styles: WordStyles, textWidth: number, pages: readonly string[] | null): string {
  const deepest = Math.min(9, Math.max(1, ...entries.map((e) => e.level)))
  const begin = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-${deepest}" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`
  const lines = entries.map((e, i) => {
    const rightToLeft = isRightToLeft(e.text)
    return (
      `<w:p><w:pPr><w:pStyle w:val="${xmlText(styles.ids[contentsStyle(e.level)])}"/><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${textWidth}"/></w:tabs>${rightToLeft ? '<w:bidi/>' : ''}</w:pPr>${i === 0 ? begin : ''}` +
      `<w:hyperlink w:anchor="${WordBody.headingBookmark(i + 1)}" w:history="1">${run(e.text)}${pages ? `<w:r><w:tab/></w:r>${field(`PAGEREF ${WordBody.headingBookmark(i + 1)} \\h`, pages[i] ?? '')}` : ''}</w:hyperlink></w:p>`
    )
  })
  return (
    `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>` +
    `<w:p><w:pPr><w:pStyle w:val="${xmlText(styles.ids.contentsHeading)}"/></w:pPr>${run(heading)}</w:p>${lines.join('')}` +
    `<w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:sdtContent></w:sdt>`
  )
}

/** The package without its body: the library's, with the comments and the properties. */
async function packageOf(head: DocFileHead, items: readonly WordItem[], comments: readonly WordComment[], evenAndOdd: boolean): Promise<Record<string, Uint8Array>> {
  const document = new Document({
    title: head.title,
    subject: head.project,
    creator: 'Nexgile',
    lastModifiedBy: 'Nexgile',
    customProperties: items.map((item, i) => ({ name: documentProperty(i + 1), value: `${item.id} revision=${item.revision}` })),
    evenAndOddHeaderAndFooters: evenAndOdd,
    ...(comments.length > 0
      ? {
          comments: {
            children: comments.map((c) => ({
              id: c.id,
              author: c.author,
              initials: initials(c.author),
              date: new Date(c.at),
              ...(c.parent === null ? {} : { parentId: c.parent }),
              children: c.text.split(/\r?\n/).map((line) => new Paragraph({ children: [new TextRun({ text: line, ...(isRightToLeft(line) ? { rightToLeft: true } : {}) })], ...(isRightToLeft(line) ? { bidirectional: true } : {}) })),
            })),
          },
        }
      : {}),
    sections: [{ children: [] }],
  })
  return unzipSync(await Packer.toBuffer(document))
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((word) => [...word][0] ?? '')
    .join('')
    .slice(0, 4)
    .toUpperCase()

/** A zip that is written part by part. */
class PackageWriter {
  private readonly chunks: Uint8Array[] = []
  private failed: Error | null = null
  private readonly zip = new Zip((err, chunk) => {
    if (err) this.failed = err
    else this.chunks.push(chunk)
  })

  /** A part whose text comes in pieces: call it with each, then with null. */
  text(path: string): (piece: string | null) => void {
    const part = new ZipDeflate(path, { level: 6 })
    this.zip.add(part)
    return (piece) => part.push(piece === null ? new Uint8Array(0) : strToU8(piece), piece === null)
  }

  /** LibreOffice opens no stream with parts that are not packed, so a picture is packed again, with little effort. */
  file(path: string, bytes: Uint8Array): void {
    const part = new ZipDeflate(path, { level: path.startsWith('word/media/') ? 1 : 6 })
    this.zip.add(part)
    part.push(bytes, true)
  }

  end(): Uint8Array {
    this.zip.end()
    if (this.failed) throw this.failed
    return Buffer.concat(this.chunks)
  }
}

/** Above this many characters of its XML, a file's page numbers are left for Word: laying it out takes seconds and much memory. */
const LAID_OUT_CHARS = 6_000_000

/** The page each entry of the contents is on, as far as it can be worked out. */
async function pagesOf(file: Uint8Array, entries: number): Promise<string[]> {
  const none = Array.from({ length: entries }, () => '')
  try {
    const laidOut = await patchDocument({ outputType: 'uint8array', data: file, patches: {}, pageNumbers: estimatePageNumbers })
    const xml = strFromU8(unzipSync(laidOut, { filter: (f) => f.name === 'word/document.xml' })['word/document.xml']!)
    const shown = [...xml.matchAll(/PAGEREF _Toc[^<]*<\/w:instrText>[\s\S]*?<\/w:p>/g)].map((m) => /<w:t\b[^>]*>(\d+)<\/w:t>/.exec(m[0])?.[1] ?? '')
    return shown.length === entries ? shown : none
  } catch {
    return none
  }
}

/** Makes the file; `items` are read one after the other. */
export async function makeWord(head: DocFileHead, items: readonly WordItem[], template: Uint8Array | null): Promise<WordResult> {
  const own = template ? await filledTemplate(head, template) : null
  const styles = own?.stylesXml ? stylesOfTemplate(own.stylesXml, own.styles) : builtInStyles(head.language)
  const page = own?.page ?? A4
  const textWidth = page.width - page.margins.left - page.margins.right - page.margins.gutter
  const lists = new WordLists(own?.lists)
  const links = new Relationships('nxLink')

  const pictures = new Map<string, { path: string; bytes: Uint8Array }>()
  const addPicture = (picture: Pick<Picture, 'bytes' | 'extension'>): string => {
    const hash = Bun.hash(picture.bytes).toString(36)
    const known = pictures.get(hash) ?? { path: `media/picture${pictures.size + 1}.${picture.extension}`, bytes: picture.bytes }
    pictures.set(hash, known)
    return links.add('image', known.path)
  }
  const body = new WordBody({ ids: styles.ids, page, words: head.words, lists, link: (href) => links.add('hyperlink', href, true), picture: addPicture })

  // what stands above the documents needs every heading: they are read once for that
  const entries: Entry[] = []
  const shift = items.some((item) => item.group !== null) ? 1 : 0
  const only = items.length === 1 ? await items[0]!.blocks() : null
  for (const item of items) {
    const blocks = only ?? (await item.blocks())
    if (item.group !== null) entries.push({ level: 1, text: item.group })
    if (!hasTitle(blocks)) entries.push({ level: 1 + shift, text: item.title })
    for (const h of headingsOfTree(blocks)) entries.push({ level: h.level + shift, text: inlineText(h.inline).replace(/\s+/g, ' ').trim() })
  }
  for (const appendix of head.appendices) {
    entries.push({ level: 1, text: appendix.title })
    for (const group of appendix.groups) if (group.title !== null) entries.push({ level: 2, text: group.title })
  }
  body.knowDocuments(items.map((item) => item.id))

  // the header and the footer: the template's own, or ours where it has none
  const edges = [...(own?.edges ?? [])]
  for (const kind of ['header', 'footer'] as const) if (!edges.some((e) => e.kind === kind)) edges.push(builtInEdge(kind, head, styles, textWidth))
  const edgeFiles = edges.map((edge) => ({ edge, path: `nexgile-${edge.kind}-${edge.type}.xml` }))
  body.firstSection = {
    // Word wants the headers before the footers
    references: ['header', 'footer'].flatMap((kind) => edgeFiles.filter(({ edge }) => edge.kind === kind).map(({ edge, path }) => `<w:${kind}Reference w:type="${edge.type}" r:id="${links.add(kind, path)}"/>`)).join(''),
    firstPage: own?.firstPage ?? false,
  }

  const begin = xmlDeclaration + DOCUMENT_START + body.plain(head.title, 'title') + head.subtitles.map((line) => body.plain(line, 'subtitle')).join('')
  const contents = (pages: readonly string[] | null) => (entries.length > 0 ? contentsXml(head.words.contents, entries, styles, textWidth, pages) : '')

  // a file of a usual length is held until its page numbers are known; a longer one is packed as it is written
  let held: string[] = []
  let size = 0
  let long: { zip: PackageWriter; push: (piece: string | null) => void } | null = null
  const write = (xml: string) => {
    if (long) return long.push(xml)
    held.push(xml)
    size += xml.length
    if (size <= LAID_OUT_CHARS) return
    const zip = new PackageWriter()
    long = { zip, push: zip.text('word/document.xml') }
    for (const piece of [begin, contents(null), ...held]) long.push(piece)
    held = []
  }
  for (const [i, item] of items.entries()) {
    const blocks = only ?? (await item.blocks())
    const document = await item.parts(blocks)
    if (item.group !== null) write(body.plain(item.group, 'heading1', { pageBreakBefore: true }))
    // a document without any block still takes the comments on it
    const shown: readonly TreeBlock[] = blocks.length === 0 && document.comments.length > 0 ? [{ type: 'paragraph', place: 0, inline: [] }] : blocks
    write(body.write({ ...document, id: item.id, blocks: shown, index: i + 1, shift }, { title: hasTitle(blocks) ? null : item.title, line: item.line, pageBreakBefore: item.group === null && !items[i - 1]?.group }))
  }
  for (const appendix of head.appendices) write(body.appendix(appendix.title, appendix.groups))
  write(`${body.lastSection()}</w:body></w:document>`)

  const parts = await packageOf(head, items, body.allComments, own?.evenAndOdd ?? false)
  delete parts['word/document.xml']
  parts['word/styles.xml'] = strToU8(styles.xml)
  parts['word/numbering.xml'] = strToU8(lists.xml())
  if (own?.theme) parts['word/theme/theme1.xml'] = strToU8(own.theme)
  for (const { edge, path } of edgeFiles) {
    parts[`word/${path}`] = strToU8(edge.xml)
    if (edge.relationships.length > 0) {
      const rows = edge.relationships.map((r) => `<Relationship Id="${xmlText(r.id)}" Type="${REL}/${r.kind}" Target="${xmlText(r.external ? r.target : r.target.replace(/^word\//, ''))}"${r.external ? ' TargetMode="External"' : ''}/>`)
      parts[`word/_rels/${path}.rels`] = strToU8(`${xmlDeclaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.join('')}</Relationships>`)
    }
  }
  for (const [path, bytes] of Object.entries(own?.media ?? {})) parts[path] = bytes
  for (const { path, bytes } of pictures.values()) parts[`word/${path}`] = bytes
  parts['word/_rels/document.xml.rels'] = withRows(parts['word/_rels/document.xml.rels']!, '</Relationships>', links.xml())
  const types = strFromU8(parts['[Content_Types].xml']!)
  const extensions = new Set(Object.keys(parts).flatMap((path) => (path.startsWith('word/media/') ? [path.split('.').at(-1)!] : [])))
  const missing = [...extensions].filter((e) => !new RegExp(`Extension="${e}"`, 'i').test(types)).map((e) => `<Default ContentType="${MEDIA_TYPES[e]}" Extension="${e}"/>`)
  parts['[Content_Types].xml'] = withRows(
    strToU8(types.replace(/(<Types\b[^>]*>)/, `$1${missing.join('')}`)),
    '</Types>',
    edgeFiles.map(({ edge, path }) => `<Override ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${edge.kind}+xml" PartName="/word/${path}"/>`).join(''),
  )

  const finish = (zip: PackageWriter) => {
    for (const [path, bytes] of Object.entries(parts)) zip.file(path, bytes)
    return zip.end()
  }
  const whole = (pages: readonly string[]) => {
    const zip = new PackageWriter()
    const push = zip.text('word/document.xml')
    for (const piece of [begin, contents(pages), ...held, null]) push(piece)
    return finish(zip)
  }
  let bytes: Uint8Array
  // (a function sets `long`, which the compiler does not see)
  const stream = long as { zip: PackageWriter; push: (piece: string | null) => void } | null
  if (stream) {
    stream.push(null)
    bytes = finish(stream.zip)
  } else {
    const blank = whole([])
    const pages = entries.length > 0 ? await pagesOf(blank, entries.length) : []
    bytes = pages.some((n) => n !== '') ? whole(pages) : blank
  }
  return { bytes, headings: entries.length, comments: body.allComments.length }
}

function withRows(part: Uint8Array, end: string, rows: string): Uint8Array {
  const text = strFromU8(part)
  const at = text.lastIndexOf(end)
  // the library writes an empty list as one tag that closes itself
  return strToU8(at >= 0 ? text.slice(0, at) + rows + text.slice(at) : text.replace(/\/>\s*$/, `>${rows}${end}`))
}

const DOCUMENT_START =
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>'
