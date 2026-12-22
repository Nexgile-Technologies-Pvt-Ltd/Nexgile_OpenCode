/**
 * Word files (`.docx`) to Markdown (DRD-2). mammoth turns the document into HTML (styles to headings, numbering to
 * lists, notes, links) and `html-markdown.ts` that into Markdown with real tables. What mammoth leaves out or does not
 * mark is written into the document's XML before that:
 *
 * - **Struck-through text** (`w:strike`, `w:dstrike`, of the text itself or of its style) reads `~~text~~ (removed)`,
 *   so that a rule somebody struck through is not taken for one that holds. Each passage counts in `struck_text`;
 *   text of a tracked deletion does not, nor does underlined text.
 *
 * Runs in the converter's child process only. A style map that a file brings along is not used
 * (`includeEmbeddedStyleMap: false`): a file does not decide how it is read. Pictures are not unpacked; a picture's
 * description stays in the text.
 */
import { strToU8, zipSync } from 'fflate'
import mammoth from 'mammoth'
import type { KnowledgeReadingNote } from '@nexgile/platform-client/schemas/specs-knowledge'
import { htmlToMarkdown } from './html-markdown.ts'
import { renderMarks, STRUCK_END, STRUCK_START, withoutMarks } from './marks.ts'
import { openPackage, partText, relationships, type Parts, type Relationship } from './office-package.ts'
import { attribute, child, children, descendants, parseXml, remove, writeXml, type XmlDocument, type XmlElement } from './xml.ts'

/** The two spellings of WordprocessingML's namespace (transitional and strict files). */
const WORD = new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'])
const isWord = (el: XmlElement, name: string) => el.localName === name && WORD.has(el.namespaceURI ?? '')

/** `w:strike` and its like: there without a value, or with one that is not "off". */
function onOff(el: XmlElement | null): boolean | null {
  if (!el) return null
  return !['0', 'false', 'off'].includes(attribute(el, 'val'))
}

const struckHere = (properties: XmlElement | null): boolean | null => {
  const [one, two] = [onOff(child(properties, 'strike')), onOff(child(properties, 'dstrike'))]
  return one === null && two === null ? null : (one ?? false) || (two ?? false)
}

/** Whether a style strikes its text through, by the style's id, with what it is based on. */
function strikingStyles(styles: string | null): (id: string) => boolean {
  if (styles === null) return () => false
  const known = new Map<string, { struck: boolean | null; basedOn: string }>()
  for (const style of children(parseXml(styles).documentElement)) {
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

/** Runs whose text is not the paragraph's own: a tracked deletion or the old place of moved text, a tick box. */
const isApart = (el: XmlElement) => isWord(el, 'del') || isWord(el, 'moveFrom') || (isWord(el, 'sdt') && child(child(el, 'sdtPr'), 'checkbox') !== null)

/** The runs of a paragraph in order, those inside links and content controls too; not the ones of a text box in it. */
const runsOf = (paragraph: XmlElement): XmlElement[] => descendants(paragraph, (el) => !isWord(el, 'r') && !isWord(el, 'p') && !isWord(el, 'tbl') && !isApart(el)).filter((el) => isWord(el, 'r'))

const runText = (run: XmlElement): string =>
  children(run)
    .filter((el) => isWord(el, 't'))
    .map((el) => el.textContent ?? '')
    .join('')

/** A run that holds `text` alone, without any formatting, beside `run`. */
function addRun(run: XmlElement, text: string, where: 'before' | 'after'): void {
  const prefix = run.tagName.includes(':') ? `${run.tagName.split(':')[0]}:` : ''
  const document = run.ownerDocument
  const added = document.createElementNS(run.namespaceURI, `${prefix}r`)
  const holder = document.createElementNS(run.namespaceURI, `${prefix}t`)
  holder.appendChild(document.createTextNode(text))
  added.appendChild(holder)
  run.parentNode!.insertBefore(added, where === 'before' ? run : run.nextSibling)
}

/** Puts the marks around each struck passage; how many there are. */
function markStruck(document: XmlDocument, styleStrikes: (id: string) => boolean): number {
  let passages = 0
  for (const paragraph of descendants(document).filter((el) => isWord(el, 'p'))) {
    const paragraphStrikes = styleStrikes(attribute(child(child(paragraph, 'pPr'), 'pStyle'), 'val'))
    const isStruck = (run: XmlElement): boolean => {
      const properties = child(run, 'rPr')
      // "on" in both the paragraph's and the text's style is "off" (ECMA-376, 17.7.3)
      return struckHere(properties) ?? styleStrikes(attribute(child(properties, 'rStyle'), 'val')) !== paragraphStrikes
    }
    let passage: { first: XmlElement; last: XmlElement } | null = null
    const close = () => {
      if (!passage) return
      addRun(passage.first, STRUCK_START, 'before')
      addRun(passage.last, STRUCK_END, 'after')
      passages += 1
      passage = null
    }
    for (const run of runsOf(paragraph)) {
      // a space or a sign alone neither begins nor ends a passage
      if (!/[\p{L}\p{N}]/u.test(runText(run))) continue
      if (!isStruck(run)) close()
      else if (passage) passage = { first: (passage as { first: XmlElement }).first, last: run }
      else passage = { first: run, last: run }
    }
    close()
  }
  return passages
}

/** A row that starts after the table's first column (`w:gridBefore`) gets an empty cell for the columns it leaves out. */
function fillSkippedColumns(document: XmlDocument): void {
  for (const row of descendants(document).filter((el) => isWord(el, 'tr'))) {
    const skipped = Number(attribute(child(child(row, 'trPr'), 'gridBefore'), 'val') || '0')
    const first = child(row, 'tc')
    if (!first || !Number.isInteger(skipped) || skipped < 1) continue
    const prefix = first.tagName.includes(':') ? `${first.tagName.split(':')[0]}:` : ''
    for (let i = 0; i < Math.min(skipped, 62); i++) {
      const cell = row.ownerDocument.createElementNS(first.namespaceURI, `${prefix}tc`)
      cell.appendChild(row.ownerDocument.createElementNS(first.namespaceURI, `${prefix}p`))
      row.insertBefore(cell, first)
    }
  }
}

/** A link whose address the file does not hold is text; mammoth would refuse the whole file for it. */
function dropDeadLinks(document: XmlDocument, related: readonly Relationship[]): void {
  for (const link of descendants(document).filter((el) => isWord(el, 'hyperlink'))) {
    const id = link.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || link.getAttributeNS('http://purl.oclc.org/ooxml/officeDocument/relationships', 'id')
    if (!id || related.some((r) => r.id === id)) continue
    while (link.firstChild) link.parentNode!.insertBefore(link.firstChild, link)
    remove(link)
  }
}

/** Word writes a drawing twice, for newer and older readers; mammoth reads the older one (`mc:Fallback`), so the other goes. */
function dropNewerCopies(document: XmlDocument): void {
  for (const el of descendants(document)) if (el.localName === 'AlternateContent' && child(el, 'Fallback')) for (const choice of children(el)) if (choice.localName === 'Choice') remove(choice)
}

interface WordFile {
  parts: Parts
  /** The document's own part, `word/document.xml` as a rule. */
  main: string
  related: Relationship[]
}

function openWordFile(bytes: Uint8Array): WordFile {
  const parts = openPackage(bytes)
  const main = relationships(parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target ?? 'word/document.xml'
  if (!Object.hasOwn(parts, main)) throw new Error('the file holds no document')
  return { parts, main, related: relationships(parts, main) }
}

const partsOfKind = (file: WordFile, kind: string) => file.related.filter((r) => r.kind === kind && !r.external && Object.hasOwn(file.parts, r.target)).map((r) => r.target)

/** The file's text as Markdown, and the notes of what it holds beside plain text. */
export async function convertDocx(bytes: Uint8Array): Promise<{ markdown: string; notes: KnowledgeReadingNote[] }> {
  const file = openWordFile(bytes)
  const styles = strikingStyles(partText(file.parts, partsOfKind(file, 'styles')[0] ?? ''))
  let struck = 0
  for (const path of [file.main, ...partsOfKind(file, 'footnotes'), ...partsOfKind(file, 'endnotes')]) {
    const document = parseXml(withoutMarks(partText(file.parts, path)!))
    dropNewerCopies(document)
    dropDeadLinks(document, path === file.main ? file.related : relationships(file.parts, path))
    fillSkippedColumns(document)
    struck += markStruck(document, styles)
    file.parts[path] = strToU8(writeXml(document))
  }
  const { value: html } = await mammoth.convertToHtml(
    { buffer: Buffer.from(zipSync(file.parts, { level: 0 })) },
    { includeEmbeddedStyleMap: false, externalFileAccess: false, convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) },
  )
  const notes: KnowledgeReadingNote[] = []
  if (struck > 0) notes.push({ code: 'struck_text', count: struck, places: [] })
  return { markdown: renderMarks(htmlToMarkdown(html)), notes }
}
