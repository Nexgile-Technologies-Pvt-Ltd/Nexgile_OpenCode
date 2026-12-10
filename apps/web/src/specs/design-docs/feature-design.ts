/**
 * The feature design helpers on a spec's design document (SPC-09 step 8), on the editor's state:
 *
 * - "Add low-level sections" inserts the `##` headings of the low-level template (`buildDesignTemplate(name,
 *   'low-level')`) that the document does not have, in the template's order, at its end (each with an empty line to
 *   write in), as one transaction: one change, or one suggestion in Suggesting.
 * - "Affects": a link to a system design document goes at the end of the `## Affects` section, which is added at the
 *   end of the document when there is none (one suggestion in Suggesting, too).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import { SUGGEST_TRACKED_META } from '../suggestions/suggest-plugin'
import { missingLowLevelHeadings } from './links-model'

export const AFFECTS = 'Affects'

interface TopHeading {
  text: string
  level: number
  /** The position before the heading. */
  pos: number
  /** The position after its section (before the next heading of its level or above, or the document's end). */
  end: number
}

/** The document's `#` and `##` headings with their sections. */
export function topHeadings(doc: ProseMirrorNode): TopHeading[] {
  const found: Array<{ text: string; level: number; pos: number }> = []
  doc.forEach((node, offset) => {
    if (node.type.name === N.heading && Number(node.attrs.level) <= 2) found.push({ text: node.textContent.trim(), level: Number(node.attrs.level), pos: offset })
  })
  return found.map((h, i) => {
    const next = found.slice(i + 1).find(n => n.level <= h.level)
    return { ...h, end: next ? next.pos : doc.content.size }
  })
}

const norm = (s: string) => s.trim().toLowerCase()

/** The `##` heading texts of the document. */
export function sectionNames(doc: ProseMirrorNode): string[] {
  return topHeadings(doc).filter(h => h.level === 2).map(h => h.text)
}

/**
 * The transaction that adds the missing low-level headings, or null when none is missing. With `suggestionId`
 * (Suggesting) the new blocks are one whole-block suggestion (`suggestion: insert:<id>`, as SAG-01's are) and the
 * transaction is marked as already tracked, so Suggesting's writer passes it through as it is.
 */
export function addLowLevelSections(state: EditorState, opts: { suggestionId?: string } = {}): Transaction | null {
  const { schema, doc } = state
  const heading = schema.nodes[N.heading]
  const paragraph = schema.nodes[N.paragraph]
  if (!heading || !paragraph) return null
  const missing = missingLowLevelHeadings(sectionNames(doc))
  if (missing.length === 0) return null
  const blocks: ProseMirrorNode[] = []
  for (const name of missing) {
    const suggestion = opts.suggestionId ? { suggestion: `insert:${opts.suggestionId}` } : {}
    blocks.push(heading.create({ level: 2, ...suggestion }, schema.text(name)), paragraph.create(suggestion))
  }
  // after everything the document has: the low-level detail follows what is written
  const tr = state.tr.insert(doc.content.size, blocks)
  if (opts.suggestionId) tr.setMeta(SUGGEST_TRACKED_META, true)
  return tr.scrollIntoView()
}

/**
 * The transaction that adds a link to `href` (text `text`) at the end of the Affects section. With `suggestionId`
 * (Suggesting) the new line, and the heading when there was none, are one whole-block suggestion, as above.
 */
export function addAffectsLink(state: EditorState, href: string, text: string, opts: { suggestionId?: string } = {}): Transaction | null {
  const { schema, doc } = state
  const heading = schema.nodes[N.heading]
  const paragraph = schema.nodes[N.paragraph]
  const link = schema.marks[N.link]
  if (!heading || !paragraph || !link) return null
  const suggestion = opts.suggestionId ? { suggestion: `insert:${opts.suggestionId}` } : {}
  const line = paragraph.create(suggestion, schema.text(text, [link.create({ href, title: null })]))
  const affects = topHeadings(doc).find(h => h.level === 2 && norm(h.text) === norm(AFFECTS))
  const tr = state.tr
  if (affects) tr.insert(affects.end, line)
  else tr.insert(doc.content.size, [heading.create({ level: 2, ...suggestion }, schema.text(AFFECTS)), line])
  if (opts.suggestionId) tr.setMeta(SUGGEST_TRACKED_META, true)
  return tr.scrollIntoView()
}
