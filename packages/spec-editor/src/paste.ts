/**
 * Markdown that someone pastes as plain text, read as the editor's blocks (EDT-5): headings, lists, task lines,
 * fences, quotes, tables (kept as raw blocks, as the codec keeps them) and inline formatting become what the same
 * Markdown is in a document. The blocks carry no sources (`SOURCE_ATTRS`): they are new text, written in the
 * canonical style, so a paste never brings a `src` or `gap` the editor does not show. A link whose href `isSafeHref`
 * refuses (`javascript:` …) is pasted as its text, as a pasted HTML link is.
 */

import type { JSONContent } from '@tiptap/core'
import { parseSpecMarkdown } from './codec.ts'
import { isSafeHref } from './links.ts'
import { N, SOURCE_ATTRS } from './nodes.ts'

/** A whole-block suggestion is the server's to set (SPC-04), never a paste's. */
const NOT_PASTED_ATTRS: readonly string[] = [...SOURCE_ATTRS, 'suggestion']

/**
 * The blocks of pasted Markdown, in order. Front matter is not read (a paste lands inside a document, where none can
 * stand), and the empty paragraph the codec puts before leading blank lines is left out. Throws `SpecDocTooLarge`
 * over 512 KB, like the codec: the paste guard refuses such a paste first.
 */
export function blocksOfPastedMarkdown(markdown: string): JSONContent[] {
  // `design` has no front matter: a `---` block at the start is a rule and what follows it, as in any document body.
  const { doc } = parseSpecMarkdown(markdown.replace(/\r\n?/g, '\n'), 'design')
  const blocks = (doc.content ?? []).filter((block) => !(block.type === N.paragraph && !block.content?.length))
  return blocks.map(withoutSources)
}

function withoutSources(node: JSONContent): JSONContent {
  const out: JSONContent = { ...node }
  if (node.attrs) {
    const attrs: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node.attrs)) if (!NOT_PASTED_ATTRS.includes(key)) attrs[key] = value
    out.attrs = attrs
  }
  if (node.marks) {
    const marks = node.marks.filter((mark) => mark.type !== N.link || isSafeHref(String(mark.attrs?.href ?? '')))
    if (marks.length) out.marks = marks
    else delete out.marks
  }
  if (node.content) out.content = node.content.map(withoutSources)
  return out
}
