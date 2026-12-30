/** The pieces of a document that the reports about the ready sets are printed from: `pdfOf` takes what the editor of the documents writes. */
import { N } from '@nexgile/spec-editor'
import type { JSONContent } from '@tiptap/core'

export type Line = readonly JSONContent[]
export const text = (value: string, ...marks: JSONContent[]): JSONContent => ({ type: N.text, text: value, ...(marks.length > 0 && { marks: marks as { type: string }[] }) })
export const bold = (value: string): JSONContent => text(value, { type: N.bold })
export const code = (value: string): JSONContent => text(value, { type: N.code })
export const link = (value: string, href: string): JSONContent => text(value, { type: N.link, attrs: { href } })
/** The editor takes no text without a letter. */
const inline = (line: Line): JSONContent[] => line.filter(({ type, text: words }) => type !== N.text || words !== '')
const lines = (all: readonly Line[]): JSONContent[] => all.filter((line) => inline(line).length > 0).flatMap((line, at) => [...(at === 0 ? [] : [{ type: N.hardBreak }]), ...inline(line)])
/** What a person wrote, with their own line breaks. */
export const typed = (words: string): Line[] => words.split(/\r\n|\r|\n/).map((line) => [text(line.trim())])
export const heading = (level: number, words: string): JSONContent => ({ type: N.heading, attrs: { level }, content: [text(words)] })
export const paragraph = (...all: Line[]): JSONContent => ({ type: N.paragraph, content: lines(all) })
export const table = (head: readonly string[], rows: ReadonlyArray<ReadonlyArray<readonly Line[]>>): JSONContent => ({
  type: N.specTable,
  content: [
    { type: N.specTableRow, content: head.map((words) => ({ type: N.specTableHeader, content: [text(words)] })) },
    ...rows.map((cells) => ({ type: N.specTableRow, content: cells.map((cell) => ({ type: N.specTableCell, content: lines(cell) })) })),
  ],
})
