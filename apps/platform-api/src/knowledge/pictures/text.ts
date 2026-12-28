/** The confirmed descriptions of a file's pictures in its text (DRD-8): `[Picture 2: not read]` gives way to the words. */
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import { pictureNote, pictureWords, UNREAD_PICTURES, type FilePicture } from '@nexgile/file-readers/pictures'

export interface ConfirmedDescription {
  text: string
  /** The agent described the picture and a person confirmed or corrected that; else a person wrote it. */
  byAgent: boolean
}

/** One line, as it may stand in a table or a list, whose end nothing in it can fake. */
const inText = (text: string): string => text.replace(/\s+/g, ' ').replaceAll('[', '(').replaceAll(']', ')').replaceAll('|', '/').trim()

export function describedWords(number: number, { text, byAgent }: ConfirmedDescription): string {
  return `[Picture ${number}, ${byAgent ? 'described by the agent, confirmed by a person' : 'described by a person'}: ${inText(text)}]`
}

/** The text and its report with what was confirmed, and the keys of the pictures that are described in it now. */
export function withDescriptions(
  read: { markdown: string; report: readonly KnowledgeReadingNote[]; pictures?: readonly FilePicture[] },
  confirmed: ReadonlyMap<string, ConfirmedDescription>,
): { markdown: string; report: KnowledgeReadingNote[]; keys: string[] } {
  const pictures = read.pictures ?? []
  const described = pictures.filter((p) => confirmed.has(p.key))
  if (described.length === 0) return { markdown: read.markdown, report: [...read.report], keys: [] }
  let [text, from] = ['', 0]
  for (const { key, number, at } of described) {
    text += read.markdown.slice(from, at) + describedWords(number, confirmed.get(key)!)
    from = at + pictureWords(number).length
  }
  const report = read.report.flatMap((note) => {
    if (note.code === 'no_text') return []
    if (note.code !== 'pictures') return [note]
    const count = note.count - described.length
    return count > 0 ? [pictureNote(count, pictures.filter((p) => !confirmed.has(p.key)))] : []
  })
  return { markdown: text + read.markdown.slice(from), report, keys: described.map((p) => p.key) }
}

/** The same for the pages of a file with scans, which are kept as the converter wrote them (DRD-5). */
export function describePages<P extends { text: string }>(pages: readonly P[], pictures: ReadonlyArray<Pick<FilePicture, 'key' | 'number'>>, confirmed: ReadonlyMap<string, ConfirmedDescription>): P[] {
  const words = new Map(pictures.flatMap(({ key, number }) => (confirmed.has(key) ? [[pictureWords(number), describedWords(number, confirmed.get(key)!)] as const] : [])))
  if (words.size === 0) return [...pages]
  return pages.map((page) => ({ ...page, text: page.text.replace(UNREAD_PICTURES, (mark) => words.get(mark) ?? mark) }))
}
