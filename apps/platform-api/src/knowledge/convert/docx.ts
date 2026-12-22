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
 * - **Page headers, footers and watermarks** stand once at the top (`docx-pages.ts`).
 *
 * Runs in the converter's child process only. A style map that a file brings along is not used
 * (`includeEmbeddedStyleMap: false`): a file does not decide how it is read. Pictures are not unpacked; a picture's
 * description stays in the text.
 */
import { strToU8, zipSync } from 'fflate'
import mammoth from 'mammoth'
import type { KnowledgeReadingNote, KnowledgeReadingNoteCode } from '@nexgile/platform-client/schemas/specs-knowledge'
import { markChanges } from './docx-changes.ts'
import { Comments } from './docx-comments.ts'
import { pageText, shownPages, watermarks } from './docx-pages.ts'
import { htmlToMarkdown } from './html-markdown.ts'
import { renderMarks, STRUCK_END, STRUCK_START, withoutMarks } from './marks.ts'
import { openPackage, partText, relationships, type Parts, type Relationship } from './office-package.ts'
import { allOf, hasWords, isWord, onOff, relationshipId, runsOf, runText, textRun, wordElement } from './word-xml.ts'
import { attribute, child, children, descendants, parseXml, remove, writeXml, type XmlDocument, type XmlElement } from './xml.ts'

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
    for (let at = id; at && !seen.has(at); at = known.get(at)?.basedOn ?? '') {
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
  for (const link of allOf(document, 'hyperlink')) {
    const id = relationshipId(link)
    if (!id || related.some((r) => r.id === id)) continue
    while (link.firstChild) link.parentNode!.insertBefore(link.firstChild, link)
    remove(link)
  }
}

/** Word writes a drawing twice, for newer and older readers; mammoth reads the older one (`mc:Fallback`), so the other goes. */
function dropNewerCopies(document: XmlDocument): void {
  for (const el of descendants(document)) if (el.localName === 'AlternateContent' && child(el, 'Fallback')) for (const choice of children(el)) if (choice.localName === 'Choice') remove(choice)
}

class WordFile {
  readonly #related: Relationship[]
  readonly main: string

  constructor(readonly parts: Parts) {
    this.main = relationships(parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target ?? 'word/document.xml'
    if (!Object.hasOwn(parts, this.main)) throw new Error('the file holds no document')
    this.#related = relationships(parts, this.main)
  }

  related = (path: string): Relationship[] => (path === this.main ? this.#related : relationships(this.parts, path))
  /** The parts of a kind that the document refers to and the file holds. */
  pathsOf = (kind: string): string[] => this.#related.filter((r) => r.kind === kind && !r.external && Object.hasOwn(this.parts, r.target)).map((r) => r.target)
  pathOf = (id: string): string | null => this.#related.find((r) => r.id === id && !r.external && Object.hasOwn(this.parts, r.target))?.target ?? null
  read = (path: string): XmlDocument => parseXml(withoutMarks(partText(this.parts, path)!))
  /** The one part of a kind, such as the styles. */
  readKind = (kind: string): XmlDocument | null => {
    const [path] = this.pathsOf(kind)
    return path === undefined ? null : this.read(path)
  }
}

/** The file's text as Markdown, and the notes of what it holds beside plain text. */
export async function convertDocx(bytes: Uint8Array): Promise<{ markdown: string; notes: KnowledgeReadingNote[] }> {
  const file = new WordFile(openPackage(bytes))
  const styles = strikingStyles(file.readKind('styles'))
  const comments = new Comments(file.readKind('comments'), file.readKind('commentsExtended'))
  const found: Record<'struck_text' | 'open_changes' | 'comments', number> = { struck_text: 0, open_changes: 0, comments: 0 }
  const prepare = (path: string): XmlDocument => {
    const document = file.read(path)
    dropNewerCopies(document)
    const { changes, gone } = markChanges(document)
    found.open_changes += changes
    found.struck_text += markStruck(document, styles, gone)
    return document
  }

  const top = new Set<string>()
  const pages = new Set<string>()
  for (const { kind, id } of shownPages(file.read(file.main), file.readKind('settings'))) {
    const path = file.pathOf(id)
    if (path === null || pages.has(path)) continue
    pages.add(path)
    const page = prepare(path)
    const text = pageText(page)
    if (text) top.add(`Page ${kind}: ${text}`)
    for (const words of watermarks(page)) top.add(`Page watermark: ${words}`)
  }

  for (const path of [file.main, ...file.pathsOf('footnotes'), ...file.pathsOf('endnotes')]) {
    const document = prepare(path)
    dropDeadLinks(document, file.related(path))
    fillSkippedColumns(document)
    comments.mark(document)
    file.parts[path] = strToU8(writeXml(document))
  }
  const { value: html } = await mammoth.convertToHtml(
    { buffer: Buffer.from(zipSync(file.parts, { level: 0 })) },
    { includeEmbeddedStyleMap: false, externalFileAccess: false, convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) },
  )
  const markdown = [...top, htmlToMarkdown(html), ...comments.rest()].filter((part) => part !== '').join('\n\n')
  found.comments = comments.texts.length
  return {
    markdown: renderMarks(markdown, comments.texts),
    notes: Object.entries(found).flatMap(([code, count]) => (count > 0 ? [{ code: code as KnowledgeReadingNoteCode, count, places: [] }] : [])),
  }
}
