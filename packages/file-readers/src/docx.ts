/**
 * Word files (`.docx`) to Markdown (DRD-2). mammoth turns the document into HTML (styles to headings, numbering to
 * lists, notes, links) and `html-markdown.ts` that into Markdown with real tables. What mammoth leaves out or does not
 * mark is written into the document's XML before that:
 *
 * - **Struck-through text** (`w:strike`, `w:dstrike`, of the text itself or of its style) reads `~~text~~ (removed)`,
 *   so that a rule somebody struck through is not taken for one that holds. Each passage counts in `struck_text`;
 *   text of a tracked deletion does not, nor does underlined text.
 * - **Open tracked changes** keep both texts, marked (`docx-changes.ts`), counted in `open_changes`.
 * - **Comments** follow the paragraph they are about (`docx-comments.ts`), counted in `comments`.
 * - **Page headers, footers and watermarks** stand once at the top (`docx-pages.ts`), after the status in the file's
 *   properties (`Document status: Draft`, REG-3).
 * - **Arrows** of drawings follow the drawing (`docx-drawings.ts`, DRD-8).
 * - **Numbers** that Word works out for headings and lists (`docx-numbers.ts`, SCP-1).
 * - **Formulas, simple fields, the text of shapes** and the like, which mammoth skips (`docx-skipped.ts`).
 * - **Forms and templates**: boxes read `☒` or `☐`, and a field shows what a program wrote into the data beside the document (`docx-forms.ts`).
 * - **Whole files in the text**, such as the web page that a report program puts there for Word to take in (`docx-chunks.ts`).
 * - **Words that nobody sees**, such as white on white, are marked for the step that leaves them out (`docx-unseen.ts`, SRC-16).
 *
 * Runs in the converter's child process only. A style map that a file brings along is not used
 * (`includeEmbeddedStyleMap: false`): a file does not decide how it is read. A picture's description stays in the text,
 * with a mark that says that nobody read the picture itself (`docx-pictures.ts`).
 */
import { mayHoldSigns } from '@nexgile/agent-spec/page-looks'
import { strToU8, zipSync } from 'fflate'
import mammoth from 'mammoth'
import { type FileBytes } from './bytes.ts'
import { markChanges } from './docx-changes.ts'
import { Comments } from './docx-comments.ts'
import { placeChunks } from './docx-chunks.ts'
import { readArrows } from './docx-drawings.ts'
import { type DataParts, dataOf, fillFromData, writeChosenEntries } from './docx-forms.ts'
import { Numbers } from './docx-numbers.ts'
import { pageText, shownPages, watermarks } from './docx-pages.ts'
import { cutBody } from './docx-parts.ts'
import { renameSkipped, showSkipped } from './docx-skipped.ts'
import { WordLooks } from './docx-unseen.ts'
import { htmlToMarkdown } from './html-markdown.ts'
import { markPictures } from './docx-pictures.ts'
import { commentMark, renderMarks, STRUCK_END, STRUCK_START, withoutMarks } from './marks.ts'
import { byId, openPackage, partText, readPart, relationshipId, relationships, statusLine, type Parts, type Relationship } from './office-package.ts'
import { Pictures, type Converted } from './pictures.ts'
import { contentCharacters } from './characters.ts'
import { type ReadingNote, type ReadingNoteCode, READING_PLACES_MAX } from './notes.ts'
import type { OpenFile, ReadPart } from './parts.ts'
import { hexColour, WHITE, type Colour } from './unseen.ts'
import { allOf, hasWords, isWord, MOST_BASED_ON, onOff, runsOf, runText, textRun, wordElement } from './word-xml.ts'
import { attribute, child, children, parseXml, remove, writeXml, type XmlDocument, type XmlElement } from './xml.ts'

const struckHere = (properties: XmlElement | null): boolean | null => {
  const [one, two] = [onOff(child(properties, 'strike')), onOff(child(properties, 'dstrike'))]
  return one === null && two === null ? null : (one ?? false) || (two ?? false)
}

/** Whether a style strikes its text through, by the style's id, with what it is based on. */
function strikingStyles(styles: XmlDocument | null): (id: string) => boolean {
  const known = new Map<string, { struck: boolean | null; basedOn: string }>()
  for (const style of children(styles?.documentElement)) {
    const id = attribute(style, 'styleId')
    if (isWord(style, 'style') && id && !known.has(id)) known.set(id, { struck: struckHere(child(style, 'rPr')), basedOn: attribute(child(style, 'basedOn'), 'val') })
  }
  return (id) => {
    const seen = new Set<string>()
    for (let at = id; at && !seen.has(at) && seen.size < MOST_BASED_ON; at = known.get(at)?.basedOn ?? '') {
      seen.add(at)
      const struck = known.get(at)?.struck
      if (struck !== null && struck !== undefined) return struck
    }
    return false
  }
}

/** Puts the marks around each struck passage; how many there are. `gone` holds the runs of deleted and moved text. */
function markStruck(document: XmlDocument, styleStrikes: (id: string) => boolean, gone: Set<XmlElement>): number {
  let passages = 0
  for (const paragraph of allOf(document, 'p')) {
    const paragraphStrikes = styleStrikes(attribute(child(child(paragraph, 'pPr'), 'pStyle'), 'val'))
    const isStruck = (run: XmlElement): boolean => {
      const properties = child(run, 'rPr')
      // "on" in both the paragraph's and the text's style is "off" (ECMA-376, 17.7.3)
      return struckHere(properties) ?? styleStrikes(attribute(child(properties, 'rStyle'), 'val')) !== paragraphStrikes
    }
    let passage: XmlElement[] = []
    const close = () => {
      const [first, last] = [passage[0], passage.at(-1)]
      passage = []
      if (!first || !last) return
      first.parentNode!.insertBefore(textRun(first, STRUCK_START), first)
      last.parentNode!.insertBefore(textRun(last, STRUCK_END), last.nextSibling)
      passages += 1
    }
    for (const run of runsOf(paragraph)) {
      if (gone.has(run) || !hasWords(runText(run))) continue
      if (isStruck(run)) passage.push(run)
      else close()
    }
    close()
  }
  return passages
}

/** A row that starts after the table's first column (`w:gridBefore`) gets an empty cell for each column it leaves out. */
function fillSkippedColumns(document: XmlDocument): void {
  for (const row of allOf(document, 'tr')) {
    const skipped = Number(attribute(child(child(row, 'trPr'), 'gridBefore'), 'val') || '0')
    const first = child(row, 'tc')
    if (!first || !Number.isInteger(skipped)) continue
    for (let i = 0; i < Math.min(skipped, 62); i++) {
      const cell = wordElement(first, 'tc')
      cell.appendChild(wordElement(first, 'p'))
      row.insertBefore(cell, first)
    }
  }
}

/** A link whose address the file does not hold is text; mammoth would refuse the whole file for it. */
function dropDeadLinks(document: XmlDocument, related: readonly Relationship[]): void {
  const named = byId(related)
  for (const link of allOf(document, 'hyperlink')) {
    const id = relationshipId(link)
    if (!id || named.has(id)) continue
    while (link.firstChild) link.parentNode!.insertBefore(link.firstChild, link)
    remove(link)
  }
}

class WordFile {
  readonly #related: Relationship[]
  readonly main: string

  constructor(readonly parts: Parts) {
    this.main = relationships(parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target ?? 'word/document.xml'
    if (!Object.hasOwn(parts, this.main)) throw new Error('the file holds no document')
    this.#related = relationships(parts, this.main)
  }

  text = (path: string): string => withoutMarks(partText(this.parts, path)!)
  related = (path: string): Relationship[] => (path === this.main ? this.#related : relationships(this.parts, path))
  /** The parts of a kind that the document refers to and the file holds. */
  pathsOf = (kind: string): string[] => this.#related.filter((r) => r.kind === kind && !r.external && Object.hasOwn(this.parts, r.target)).map((r) => r.target)
  pathOf = (id: string): string | null => this.#related.find((r) => r.id === id && !r.external && Object.hasOwn(this.parts, r.target))?.target ?? null
  read = (path: string): XmlDocument => parseXml(this.text(path))
  /** The one part of a kind, such as the styles. */
  readKind = (kind: string): XmlDocument | null => {
    const [path] = this.pathsOf(kind)
    return path === undefined ? null : this.read(path)
  }
}

/** The ids of the styles of the document's top headings. */
function topHeadings(styles: XmlDocument | null): Set<string> {
  const isTop = (style: XmlElement) => /^(?:heading 1|title)$/i.test(attribute(child(style, 'name'), 'val'))
  return new Set(children(styles?.documentElement).filter((el) => isWord(el, 'style') && isTop(el)).map((el) => attribute(el, 'styleId')))
}

/** The colour of the pages, which stands before the body. */
function pageColour(document: string): Colour | null {
  const [start] = document.split(/<(?:\w+:)?body\b/, 1)
  return hexColour(/<(?:\w+:)?background\b[^>]*?\bcolor=["']([0-9a-f]{6})["']/i.exec(start!)?.[1] ?? '')
}

/** Of the notes at the foot of the pages or the end, those that `body` refers to: a part of a long file has its own. */
function onlyReferred(notes: XmlDocument, body: string): void {
  const ids = new Set([...body.matchAll(/<(?:\w+:)?(?:foot|end)noteReference\b[^>]*?\bid=["']([^"']*)["']/g)].map((m) => m[1]!))
  for (const note of children(notes.documentElement)) if (!ids.has(attribute(note, 'id'))) remove(note)
}

/**
 * The file as one part, or cut at its top headings (`docx-parts.ts`) when its text takes more than twice `size` characters
 * of XML (DRD-12). Page headers and footers stand at the top of the first part, and a comment that belongs to no place at
 * the end of the last one. `isInside`: it stands in the text of another one.
 */
export function openDocx(bytes: FileBytes, size = Infinity, isInside = false): OpenFile {
  const file = new WordFile(openPackage(bytes))
  const status = statusLine(bytes)
  const document = file.text(file.main)
  const styles = file.readKind('styles')
  const strikes = strikingStyles(styles)
  const looks = new WordLooks(styles, pageColour(document) ?? WHITE)
  const tops = topHeadings(styles)
  const cut = document.length > 2 * size ? cutBody(document, (style) => tops.has(style), size) : null
  const bodies = cut?.parts ?? [document]
  let data: DataParts | null = null

  async function* parts(from: number): AsyncGenerator<ReadPart | null> {
    /** What stands beside the file's own text: its comments, and what the arrows of its drawings say. */
    const beside: string[] = []
    const comments = new Comments(file.readKind('comments'), file.readKind('commentsExtended'), beside)
    for (const body of bodies.slice(0, from - 1)) comments.pass(body)
    const numbers = new Numbers(file.readKind('numbering'), styles)
    for (let i = from - 1; i < bodies.length; i++) {
      try {
        yield await convertBody(i, comments, numbers, beside)
      } catch (err) {
        if (bodies.length === 1) throw err
        yield null
      }
    }
  }

  async function convertBody(index: number, comments: Comments, numbers: Numbers, beside: string[]): Promise<ReadPart> {
    numbers.passTo(index, (at) => {
      const passed = parseXml(bodies[at]!)
      showSkipped(passed)
      markChanges(passed)
      return passed
    })
    const pictures = new Pictures()
    const commentsBefore = comments.count
    const found: Record<'struck_text' | 'open_changes' | 'comments', number> = { struck_text: 0, open_changes: 0, comments: 0 }
    /** `text`: that of the part. What no word of it speaks of is not looked for: each look goes through the whole document. */
    const prepare = (document: XmlDocument, text: string): XmlDocument => {
      const arrows = readArrows(document)
      showSkipped(document)
      if (text.includes('ddList')) writeChosenEntries(document)
      if (text.includes('dataBinding')) fillFromData(document, () => (data ??= dataOf(file.parts, file.main)))
      for (const { paragraph, text } of arrows) {
        // the words of the boxes follow their paragraph, the arrows follow them
        const last = allOf(paragraph, 'txbxContent').at(-1)
        const place = (last && allOf(last, 'p').at(-1)) ?? paragraph
        place.appendChild(textRun(paragraph, commentMark(beside.push(text) - 1)))
      }
      const { changes, gone } = markChanges(document)
      found.open_changes += changes
      found.struck_text += markStruck(document, strikes, gone)
      looks.markUnseen(document, looks.hasSigns || mayHoldSigns(text))
      return document
    }

    const top = new Set<string>()
    const pages = new Set<string>()
    for (const { kind, id } of index === 0 ? shownPages(parseXml(cut?.sections ?? document), file.readKind('settings')) : []) {
      const path = file.pathOf(id)
      if (path === null || pages.has(path)) continue
      pages.add(path)
      const source = file.text(path)
      const page = prepare(parseXml(source), source)
      const text = pageText(page)
      if (text) top.add(`Page ${kind}: ${text}`)
      for (const words of watermarks(page)) top.add(`Page watermark: ${words}`)
    }

    const body = bodies[index]!
    const prepared: Parts = {}
    const inText: ReadingNote[] = []
    for (const path of [file.main, ...file.pathsOf('footnotes'), ...file.pathsOf('endnotes')]) {
      const source = path === file.main ? body : file.text(path)
      const read = parseXml(source)
      if (cut && path !== file.main) onlyReferred(read, body)
      const part = (name: string, max: number) => readPart(bytes, name, max)
      const mark = (text: string) => commentMark(beside.push(text) - 1)
      if (source.includes('altChunk')) inText.push(...(await placeChunks(read, { related: file.related(path), part, beside: mark, convertDocx, isInside })))
      prepare(read, source)
      if (path === file.main) numbers.write(read)
      markPictures(read, { pictures, related: file.related(path), part, beside: mark })
      dropDeadLinks(read, file.related(path))
      renameSkipped(read)
      fillSkippedColumns(read)
      comments.mark(read)
      prepared[path] = strToU8(writeXml(read))
    }
    const { value: html } = await mammoth.convertToHtml(
      { buffer: Buffer.from(zipSync({ ...file.parts, ...prepared }, { level: 0 })) },
      { includeEmbeddedStyleMap: false, externalFileAccess: false, convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) },
    )
    const rest = index === bodies.length - 1 ? comments.rest() : []
    const said = index === 0 ? status : []
    const text = [...said, ...top, htmlToMarkdown(html), ...rest].filter((part) => part !== '').join('\n\n')
    found.comments = comments.count - commentsBefore
    const { markdown, ...placed } = pictures.place(`${index > 0 && text !== '' ? '\n\n' : ''}${renderMarks(text, beside)}`)
    const notes = Object.entries(found).flatMap(([code, count]): ReadingNote[] => (count > 0 ? [{ code: code as ReadingNoteCode, count, places: [] }] : []))
    return { ...placed, markdown, notes: counted([...notes, ...placed.notes, ...inText]), characters: contentCharacters(said.length > 0 ? markdown.slice(said[0]!.length) : markdown, 'text/markdown') }
  }
  return { total: bodies.length, parts }
}

/** Those of the files in the text belong to the document's own. */
function counted(notes: readonly ReadingNote[]): ReadingNote[] {
  const all = new Map<string, ReadingNote>()
  for (const { code, count, places } of notes) {
    const same = all.get(code)
    all.set(code, { code, count: (same?.count ?? 0) + count, places: [...(same?.places ?? []), ...places].slice(0, READING_PLACES_MAX) })
  }
  return [...all.values()]
}

/** The file's text as Markdown, and the notes of what it holds beside plain text. */
export async function convertDocx(bytes: FileBytes, isInside = false): Promise<Converted> {
  for await (const read of openDocx(bytes, Infinity, isInside).parts(1)) if (read) return read
  throw new Error('the file holds no document')
}
