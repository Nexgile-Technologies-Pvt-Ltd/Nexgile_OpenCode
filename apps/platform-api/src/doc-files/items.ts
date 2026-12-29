/** A document of a file as the Word file and the PDF read it (SGN-3), and the headings of both. */
import { HeadingAnchors, headingsOfTree, inlineText, isSafeHref, type TreeBlock, type TreeInline } from '@nexgile/spec-editor'
import type { DocFileChanges, DocFileComment, DocFileHead, DocFileItem } from './content.ts'
import type { Diagram } from './diagrams.ts'
import type { Picture } from './pictures.ts'

/** What goes with a document's blocks. */
export interface DocumentParts {
  comments: readonly DocFileComment[]
  changes: DocFileChanges | null
  pictures: ReadonlyMap<string, Picture>
  diagrams: ReadonlyMap<string, Diagram>
  links: Readonly<Record<string, string>>
  /** Which of its embeds are videos, by address; the others are prototypes. */
  videos: ReadonlySet<string>
}

/** A document of the file (`DocFileItem`), with how to read it. */
export interface FileItem extends Pick<DocFileItem, 'id' | 'group' | 'chapters' | 'shift' | 'title' | 'revision' | 'line'> {
  /** Its blocks: read once for the contents and once for the text, so the file never holds every document. */
  blocks: () => Promise<readonly TreeBlock[]>
  parts: (blocks: readonly TreeBlock[]) => Promise<DocumentParts>
}

/** Whether a document begins with its own title, so it needs none added. */
export const hasTitle = (blocks: readonly TreeBlock[]) => blocks[0]?.type === 'heading' && blocks[0].level === 1 && inlineText(blocks[0].inline).trim() !== ''

/** How many levels the documents' headings move down: the specs of a set are headings of their own. */
export const levelShift = (items: readonly Pick<FileItem, 'group'>[]) => (items.some((item) => item.group !== null) ? 1 : 0)

/** The same for one document: in a specification with folders it says so itself, else it is `shift` of the whole file. */
export const shiftOf = (item: Pick<FileItem, 'shift'>, shift: number) => item.shift ?? shift

export interface FileHeading {
  level: number
  text: string
}

/** The headings a document has in the file, with those the file adds before it. */
export function headingsOf(item: Pick<FileItem, 'group' | 'chapters' | 'shift' | 'title'>, blocks: readonly TreeBlock[], ofFile: number): FileHeading[] {
  const shift = shiftOf(item, ofFile)
  return [
    ...(item.chapters ?? []).map(({ level, text }) => ({ level, text })),
    // a spec stands right above its documents
    ...(item.group === null ? [] : [{ level: shift, text: item.group }]),
    ...(hasTitle(blocks) ? [] : [{ level: 1 + shift, text: item.title }]),
    ...headingsOfTree(blocks).map((h) => ({ level: h.level + shift, text: inlineText(h.inline).replace(/\s+/g, ' ').trim() })),
  ]
}

export const appendixHeadings = (head: Pick<DocFileHead, 'appendices'>): FileHeading[] =>
  head.appendices.flatMap((a) => [{ level: 1, text: a.title }, ...a.groups.flatMap((g) => (g.title === null ? [] : [{ level: 2, text: g.title }]))])

/** The anchor a link names each of a document's headings with, in their order (`headingsOfTree`). */
export function headingAnchors(blocks: readonly TreeBlock[]): string[] {
  const slugs = new HeadingAnchors()
  return headingsOfTree(blocks).map((h) => slugs.next(inlineText(h.inline)))
}

/** Where a link inside a document leads: to a heading's anchor, to a document of the file, to an address, or nowhere. */
export function linkTarget(href: string, links: Readonly<Record<string, string>>): { anchor: string } | { document: string } | { address: string } | null {
  if (href.startsWith('#')) return { anchor: decoded(href.slice(1)).toLowerCase() }
  const known = Object.hasOwn(links, href) ? links[href]! : href
  if (known.startsWith('document:')) return { document: known.slice('document:'.length) }
  return /^(?:https?|mailto):/i.test(known) && isSafeHref(known) ? { address: known } : null
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The place of a text block that the file adds and the document does not have. */
export const NO_PLACE = -1

/** The place of every text block of a tree, in reading order. */
export function placesOf(blocks: readonly TreeBlock[]): number[] {
  return blocks.flatMap((b): number[] => {
    if (b.type === 'quote') return placesOf(b.blocks)
    if (b.type === 'list') return b.items.flatMap(placesOf)
    if (b.type === 'tasks') return b.lines.flatMap((line) => (line.type === 'code' ? placesOf([line.block]) : [line.place]))
    if (b.type === 'table') return b.rows.flatMap((row) => row.cells.map((cell) => cell.place))
    return [b.place]
  })
}

/** Every word of a tree, to find out which language its East Asian text is in. */
export function textOfTree(blocks: readonly TreeBlock[]): string {
  let out = ''
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') {
      for (const [key, inside] of Object.entries(value)) {
        if (typeof inside === 'string') {
          if (key === 'text' || key === 'label' || key === 'value') out += `${inside}\n`
        } else visit(inside)
      }
    }
  }
  visit(blocks)
  return out
}

/** The pieces of a text block, cut at `points` (as the editor counts: a character is 1, and so is a picture), each with where it begins. */
export function cutInline(inline: readonly TreeInline[], points: readonly number[]): { at: number; item: TreeInline }[] {
  const out: { at: number; item: TreeInline }[] = []
  let at = 0
  for (const item of inline) {
    const length = item.type === 'text' ? item.text.length : 1
    const cuts = item.type === 'text' ? [...new Set(points.filter((p) => p > at && p < at + length).map((p) => p - at))].sort((a, b) => a - b) : []
    let from = 0
    for (const to of [...cuts, length]) {
      out.push({ at: at + from, item: item.type === 'text' ? { ...item, text: item.text.slice(from, to) } : item })
      from = to
    }
    at += length
  }
  return out
}
