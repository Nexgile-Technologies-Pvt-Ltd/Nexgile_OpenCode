/**
 * What a doc artifact's chrome and contents list read from its Markdown (ART-17, #250):
 * the title (a leading `# ` heading), the one-line summary under it, and the headings
 * with the ids `remarkHeadingIds` gives them. Pure: the gallery card (ART-28) reads the
 * same title and summary.
 */
import type { Paragraph, Root } from 'mdast'
import { toString } from 'mdast-util-to-string'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { MARKDOWN_MATH_OPTIONS } from '../../markdown/math-options'
import remarkCjkFriendly from '../../markdown/remarkCjkFriendly'
import { headingIdsOf } from '../../markdown/remarkHeadingIds'

/** Every heading id of a doc starts with this, so none collides with the app's own ids. */
export const DOC_HEADING_PREFIX = 'doc-'

export interface DocHeading {
  depth: number
  text: string
  id: string
}

export interface DocContents {
  /** The leading level-1 heading's text, when the doc starts with one. */
  title?: string
  /** The first paragraph after the title, flattened to text. */
  summary?: string
  /** The Markdown after the title: what the page draws under its own header. */
  body: string
  /** The body's headings (levels 2 and 3 for the list; all levels get ids). */
  headings: DocHeading[]
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkCjkFriendly).use(remarkMath, MARKDOWN_MATH_OPTIONS)

function parse(markdown: string): Root {
  return parser.runSync(parser.parse(markdown)) as Root
}

/** Splits off a leading `# Title` and reads the body's headings. */
export function extractDocContents(markdown: string): DocContents {
  const tree = parse(markdown)
  const first = tree.children.find(node => node.type !== 'html' && node.type !== 'yaml')
  let title: string | undefined
  let body = markdown
  if (first?.type === 'heading' && first.depth === 1 && first.position?.end.offset != null) {
    title = toString(first).trim() || undefined
    body = markdown.slice(first.position.end.offset).replace(/^\s*\n/, '')
  }
  const bodyTree = title === undefined ? tree : parse(body)
  const lead = bodyTree.children[0]
  const summary = lead?.type === 'paragraph' ? toString(lead as Paragraph).replace(/\s+/g, ' ').trim() || undefined : undefined
  const headings = headingIdsOf(bodyTree, DOC_HEADING_PREFIX).map(({ node, id }) => ({
    depth: node.depth,
    text: toString(node).trim(),
    id,
  }))
  return { title, summary, body, headings }
}

/** The headings a contents list shows: levels 2 and 3, or level 1 when the body has no level 2. */
export function contentsEntries(headings: readonly DocHeading[]): DocHeading[] {
  const hasTwo = headings.some(h => h.depth === 2)
  const top = hasTwo ? 2 : Math.min(...headings.map(h => h.depth), 6)
  return headings.filter(h => h.depth >= top && h.depth <= top + 1 && h.text)
}
