/**
 * Whole files in the text of a Word file (`w:altChunk`). A program that makes reports puts a web page or another document there, and Word takes it into the text when somebody opens the
 * file and saves it. Until then the text has nothing but the place, and with some programs the whole document is such a page.
 */
import { decodeText } from './encoding.ts'
import { fileKind } from './file-kind.ts'
import { convertHtml } from './html.ts'
import { withoutMarks } from './marks.ts'
import type { ReadingNote } from './notes.ts'
import { byId, relationshipId, type Relationship } from './office-package.ts'
import type { Converted } from './pictures.ts'
import { pageOfArchive } from './web-archive.ts'
import { allOf, textRun, wordElement } from './word-xml.ts'
import { remove, type XmlDocument } from './xml.ts'

interface Chunks {
  related: readonly Relationship[]
  /** A part of the file, whatever it holds. */
  part: (path: string, max: number) => Uint8Array | null
  /** The mark for a text that stands in a paragraph of its own. */
  beside: (text: string) => string
  convertDocx: (bytes: Uint8Array, isInside: boolean) => Promise<Converted>
  /** This document stands in another one: one in it is left out. */
  isInside: boolean
}

const MOST_BYTES = 64 * 1024 * 1024
type Read = Pick<Converted, 'markdown' | 'notes'>

/** Puts the text of each one in its place, and answers what there is to say of them. */
export async function placeChunks(document: XmlDocument, { related, part, beside, convertDocx, isInside }: Chunks): Promise<ReadingNote[]> {
  const inFile = byId(related.filter((r) => !r.external))
  const notes: ReadingNote[] = []
  for (const chunk of allOf(document, 'altChunk')) {
    const path = inFile.get(relationshipId(chunk))?.target
    const read = path === undefined ? null : await textOf(path, part(path, MOST_BYTES), isInside ? null : convertDocx).catch(() => null)
    if (read) {
      const paragraph = wordElement(chunk, 'p')
      if (read.markdown.trim() !== '') paragraph.appendChild(textRun(chunk, beside(read.markdown.trim())))
      chunk.parentNode!.insertBefore(paragraph, chunk)
      notes.push(...read.notes)
    } else notes.push({ code: 'attachments_left_out', count: 1, places: path === undefined ? [] : [path.slice(path.lastIndexOf('/') + 1)] })
    remove(chunk)
  }
  return notes
}

async function textOf(path: string, bytes: Uint8Array | null, convertDocx: Chunks['convertDocx'] | null): Promise<Read | null> {
  if (!bytes) return null
  const kind = fileKind(bytes)
  if (kind === 'docx') {
    if (!convertDocx) return null
    const { markdown, notes } = await convertDocx(bytes, true)
    // their numbers are those of the other document
    return { markdown: markdown.replace(/\[Picture \d+: /g, '[Picture: '), notes }
  }
  if (kind === 'web-archive') return convertHtml(decodeText(await pageOfArchive(bytes), { isPage: true }).text)
  if (kind === 'html' || /\.x?html?$/i.test(path)) return convertHtml(decodeText(bytes, { isPage: true }).text)
  return (kind === null || kind === 'table-text') && /\.(?:txt|text|csv)$/i.test(path) ? { markdown: withoutMarks(decodeText(bytes).text), notes: [] } : null
}
