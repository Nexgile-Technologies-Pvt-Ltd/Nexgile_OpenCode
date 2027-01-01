/**
 * Makes a Word file (SGN-3). The `docx` library makes the package: its properties, settings and comments. The parts that
 * grow with the documents, or that come from an organisation's template, are written here: the body (`word-body.ts`), the
 * styles, the lists, the header and the footer. The body goes into the zip one document at a time.
 *
 * What a file has:
 * - a title, lines with the project, the version, the state and the date, and the contents: a field of Word with an entry
 *   for every heading, each linked to it. The page numbers are worked out by `docx/layout`, which lays the pages out as
 *   Word does. Where it cannot measure the text exactly (kerned text, headings in a font it has no widths of), they are
 *   worked out nearly. They are left out of a very long file, and of a file of more than a few pages whose text has a font
 *   without known widths, until a person updates the contents in Word;
 * - each document with its headings as headings; in a set each starts on a page of its own;
 * - a file of one page (`head.isOnePage`) has no contents, and type as small as it takes by the same layout;
 * - the header with the title, the version and the state, the footer with the label and the page: or the template's, in
 *   which `{{title}}`, `{{project}}`, `{{version}}`, `{{state}}`, `{{date}}` and `{{label}}` are filled in;
 * - properties by which a returned file is recognised: `nexgile.document.<n>` holds a document's id and its revision.
 */
import { Document, Packer, Paragraph, patchDocument, TextRun, type PatchedTemplate, type TemplatePageNumberEstimator } from 'docx'
import { estimatePageNumbers, estimatePageNumbersWith } from 'docx/layout'
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate, zipSync } from 'fflate'
import type { TreeBlock } from '@nexgile/spec-editor'
import type { DocFileHead } from './content.ts'
import { appendixHeadings, hasTitle, headingsOf, levelShift, shiftOf, type FileHeading, type FileItem } from './items.ts'
import { compactStyles, levelUnderTitle, NotOnePage, onePageOf, onOnePage, underTitle } from './one-page.ts'
import { A4, textWidthOf } from './page-layout.ts'
import { WordBody, wordTime, type WordComment } from './word-body.ts'
import { WordLists } from './word-lists.ts'
import { builtInStyles, contentsStyle, headingStyle, stylesOfTemplate, type StyleKey, type WordStyles } from './word-styles.ts'
import { filledTemplate, MEDIA_TYPES, type Edge } from './word-template.ts'
import type { Picture } from './pictures.ts'
import { documentProperty } from './word-package.ts'
import { isRightToLeft } from './scripts.ts'
import { xmlText } from './xml-text.ts'

export interface WordResult {
  bytes: Uint8Array
  headings: number
  comments: number
}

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
function contentsXml(heading: string, entries: readonly FileHeading[], styles: WordStyles, textWidth: number, pages: readonly string[] | null): string {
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
async function packageOf(head: DocFileHead, items: readonly FileItem[], comments: readonly WordComment[], evenAndOdd: boolean): Promise<Record<string, Uint8Array>> {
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
  const parts = unzipSync(await Packer.toBuffer(document))
  if (head.madeAt !== undefined) {
    const at = wordTime(head.madeAt)
    parts['docProps/core.xml'] = strToU8(strFromU8(parts['docProps/core.xml']!).replace(/(<dcterms:(created|modified)\b[^>]*>)[^<]*/g, `$1${at}`))
  }
  return parts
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
  private readonly mtime: Date | undefined

  constructor(madeAt?: string) {
    // a zip has the time of a clock on the wall: UTC's, wherever the service runs
    const at = madeAt === undefined ? null : new Date(madeAt)
    if (at) this.mtime = new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds())
  }

  private part(path: string, level: 1 | 6): ZipDeflate {
    const part = new ZipDeflate(path, { level })
    if (this.mtime) part.mtime = this.mtime
    this.zip.add(part)
    return part
  }

  /** A part whose text comes in pieces: call it with each, then with null. */
  text(path: string): (piece: string | null) => void {
    const part = this.part(path, 6)
    return (piece) => part.push(piece === null ? new Uint8Array(0) : strToU8(piece), piece === null)
  }

  /** LibreOffice opens no stream with parts that are not packed, so a picture is packed again, with little effort. */
  file(path: string, bytes: Uint8Array): void {
    this.part(path, path.startsWith('word/media/') ? 1 : 6).push(bytes, true)
  }

  end(): Uint8Array {
    this.zip.end()
    if (this.failed) throw this.failed
    return Buffer.concat(this.chunks)
  }
}

/** Above this many characters of its XML, a file's page numbers are left for Word: laying it out takes seconds and much memory. */
const LAID_OUT_CHARS = 6_000_000

/** On more pages than this with text whose widths are not known, the numbers would be more than about one page off. */
const MOST_UNKNOWN_PAGES = 5

/**
 * The page each entry of the contents is on, as far as it can be worked out. The layout stops at the first text that it
 * cannot measure exactly, which is the first line with the template of a current Word: its text is kerned, and its
 * headings are in Aptos Display. Then the pages are worked out once more without the kerning, which moves hardly a line,
 * and with the headings in the font of the text. A contents without any number is of less use than one where a number
 * may be one off, which Word corrects with F9. Where the text itself has an unknown font, or letters whose widths are
 * not known in theirs, only a short file gets numbers.
 */
async function pagesOf(file: Uint8Array, entries: number): Promise<string[]> {
  const exact = await laidOutPages(file, entries, estimatePageNumbers)
  if (exact.every((n) => n !== '')) return exact
  let unknown = 0
  const near = estimatePageNumbersWith({ guess: true })
  const pages = await laidOutPages(plainlySet(file), entries, (laidOut: PatchedTemplate) => {
    const found = near(laidOut)
    unknown = new Set(found.guesses?.map((guess) => guess.page)).size
    return found
  })
  return unknown > MOST_UNKNOWN_PAGES ? exact.map(() => '') : pages
}

/** A copy of the file to measure: its text not kerned and without ligatures, its headings in the font of the text. */
function plainlySet(file: Uint8Array): Uint8Array {
  const parts = unzipSync(file)
  const whole = strFromU8(parts['word/styles.xml']!).replace(/<w:kern\b[^>]*\/>|<w14:ligatures\b[^>]*\/>/g, '')
  const STYLE = /<w:style\b[^>]*>(?:(?!<\/w:style>)[\s\S])*<\/w:style>/g
  const idOf = (style: string) => /^[^>]*\sw:styleId="([^"]*)"/.exec(style)?.[1] ?? ''
  const isOfText = (style: string) => /^[^>]*\sw:default="(?:1|true|on)"/.test(style)
  const styles = new Map([...whole.matchAll(STYLE)].map(([style]) => [idOf(style), style]))
  const ofHeadings = new Set<string>()
  for (const [id, style] of styles) {
    if (!/<w:name w:val="(?:title|subtitle|toc heading|heading \d)"/i.test(style)) continue
    // a heading often has its font from the style that it is based on
    for (let at: string | undefined = id; at !== undefined && !ofHeadings.has(at); ) {
      const one = styles.get(at)
      if (one === undefined || isOfText(one)) break
      ofHeadings.add(at)
      at = /<w:basedOn w:val="([^"]*)"/.exec(one)?.[1]
    }
  }
  const xml = whole.replace(STYLE, (style) => (ofHeadings.has(idOf(style)) ? style.replace(/<w:rFonts\b[^>]*\/>/g, '') : style))
  return zipSync({ ...parts, 'word/styles.xml': strToU8(xml) }, { level: 0 })
}

async function laidOutPages(file: Uint8Array, entries: number, pageNumbers: TemplatePageNumberEstimator): Promise<string[]> {
  const none = Array.from({ length: entries }, () => '')
  try {
    const laidOut = await patchDocument({ outputType: 'uint8array', data: file, patches: {}, pageNumbers })
    const xml = strFromU8(unzipSync(laidOut, { filter: (f) => f.name === 'word/document.xml' })['word/document.xml']!)
    const shown = [...xml.matchAll(/PAGEREF _Toc[^<]*<\/w:instrText>[\s\S]*?<\/w:p>/g)].map((m) => /<w:t\b[^>]*>(\d+)<\/w:t>/.exec(m[0])?.[1] ?? '')
    return shown.length === entries ? shown : none
  } catch {
    return none
  }
}

/** A line of no height that says how many pages the file has. */
const PAGE_COUNT = `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr>${field('NUMPAGES', '')}</w:p>`

/** How many pages a file with a `PAGE_COUNT` has. Of a font that the layout has no widths of it takes those of one like it. */
async function pageCount(file: Uint8Array): Promise<number> {
  const laidOut = await patchDocument({ outputType: 'uint8array', data: file, patches: {}, pageNumbers: estimatePageNumbersWith({ guess: true }) })
  const xml = strFromU8(unzipSync(laidOut, { filter: (f) => f.name === 'word/document.xml' })['word/document.xml']!)
  const shown = /NUMPAGES[^<]*<\/w:instrText>[\s\S]*?<w:t\b[^>]*>(\d+)<\/w:t>[\s\S]*?<\/w:p>/.exec(xml)?.[1]
  if (shown === undefined) throw new Error('the pages of the Word file cannot be counted')
  return Number(shown)
}

/** Makes the file; `items` are read one after the other. */
export async function makeWord(head: DocFileHead, items: readonly FileItem[], template: Uint8Array | null): Promise<WordResult> {
  const own = template ? await filledTemplate(head, template) : null
  const styles = own?.stylesXml ? stylesOfTemplate(own.stylesXml, own.styles) : builtInStyles(head.language)
  const page = head.isOnePage ? onePageOf(own?.page ?? A4, head.paper) : (own?.page ?? A4)
  const textWidth = textWidthOf(page)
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
  const entries: FileHeading[] = []
  const only = items.length === 1 ? await items[0]!.blocks().then((blocks) => (head.isOnePage ? underTitle(head, blocks) : blocks)) : null
  const shift = head.isOnePage && only ? levelUnderTitle(only) : levelShift(items)
  for (const item of items) entries.push(...headingsOf(item, only ?? (await item.blocks()), shift))
  entries.push(...appendixHeadings(head))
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
  const contents = (pages: readonly string[] | null) => (entries.length > 0 && !head.isOnePage ? contentsXml(head.words.contents, entries, styles, textWidth, pages) : '')

  // a file of a usual length is held until its page numbers are known; a longer one is packed as it is written
  let held: string[] = []
  let size = 0
  let long: { zip: PackageWriter; push: (piece: string | null) => void } | null = null
  const write = (xml: string) => {
    if (long) return long.push(xml)
    held.push(xml)
    size += xml.length
    if (size <= LAID_OUT_CHARS) return
    if (head.isOnePage) throw new NotOnePage()
    const zip = new PackageWriter(head.madeAt)
    long = { zip, push: zip.text('word/document.xml') }
    for (const piece of [begin, contents(null), ...held]) long.push(piece)
    held = []
  }
  for (const [i, item] of items.entries()) {
    const blocks = only ?? (await item.blocks())
    const document = await item.parts(blocks)
    const deep = shiftOf(item, shift)
    // the first of what stands above a document begins its page
    let begins = i > 0 || !head.isOnePage
    const above = (text: string, style: StyleKey) => {
      write(body.plain(text, style, { pageBreakBefore: begins }))
      begins = false
    }
    for (const chapter of item.chapters ?? []) {
      above(chapter.text, headingStyle(chapter.level))
      if (chapter.about !== null) above(chapter.about, 'normal')
    }
    if (item.group !== null) above(item.group, headingStyle(deep))
    // a document without any block still takes the comments on it
    const shown: readonly TreeBlock[] = blocks.length === 0 && document.comments.length > 0 ? [{ type: 'paragraph', place: 0, inline: [] }] : blocks
    write(body.write({ ...document, id: item.id, blocks: shown, index: i + 1, shift: deep }, { title: head.isOnePage || hasTitle(blocks) ? null : item.title, line: item.line, pageBreakBefore: begins }))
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
  const whole = (above: string) => {
    const zip = new PackageWriter(head.madeAt)
    const push = zip.text('word/document.xml')
    for (const piece of [begin, above, ...held, null]) push(piece)
    return finish(zip)
  }
  let bytes: Uint8Array
  // (a function sets `long`, which the compiler does not see)
  const stream = long as { zip: PackageWriter; push: (piece: string | null) => void } | null
  if (stream) {
    stream.push(null)
    bytes = finish(stream.zip)
  } else if (head.isOnePage) {
    bytes = await onOnePage(async (scale) => {
      parts['word/styles.xml'] = strToU8(compactStyles(styles.xml, scale))
      return { pages: await pageCount(whole(PAGE_COUNT)), file: whole('') }
    })
  } else {
    const blank = whole(contents([]))
    const pages = entries.length > 0 ? await pagesOf(blank, entries.length) : []
    bytes = pages.some((n) => n !== '') ? whole(contents(pages)) : blank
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
