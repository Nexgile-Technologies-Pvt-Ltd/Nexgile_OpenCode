/**
 * Gives every heading an id from its text, so a contents list can link to it and a
 * `[see](#risks)` link inside the document can reach it (ART-17, #250).
 *
 * The ids are GitHub's: lower case, punctuation dropped, spaces as hyphens, a repeat
 * numbered `-1`, `-2` …, then `prefix` in front so they never collide with the app's
 * own ids. `extractDocContents` (artifacts/renderers/doc-contents.ts) walks the same
 * tree with the same slugger, so the list and the page always agree.
 */
import type { Heading, Root } from 'mdast'
import { toString } from 'mdast-util-to-string'
import { visit } from 'unist-util-visit'

export interface HeadingIdOptions {
  /** Put before every id, e.g. `doc-`. */
  prefix?: string
}

/** GitHub's heading slug, without numbering repeats. */
export function headingSlug(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, '')
    .replace(/\s/g, '-')
  return slug || 'section'
}

/** Numbers repeats as GitHub does (github-slugger): `intro`, `intro-1`, `intro-2`. One per document. */
export function createHeadingSlugger(): (text: string) => string {
  const occurrences = new Map<string, number>()
  return (text: string) => {
    const original = headingSlug(text)
    let slug = original
    while (occurrences.has(slug)) {
      const n = (occurrences.get(original) ?? 0) + 1
      occurrences.set(original, n)
      slug = `${original}-${n}`
    }
    occurrences.set(slug, 0)
    return slug
  }
}

/** The ids of a tree's headings, in document order. */
export function headingIdsOf(tree: Root, prefix = ''): Array<{ node: Heading; id: string }> {
  const slug = createHeadingSlugger()
  const out: Array<{ node: Heading; id: string }> = []
  visit(tree, 'heading', (node: Heading) => {
    out.push({ node, id: `${prefix}${slug(toString(node))}` })
  })
  return out
}

export default function remarkHeadingIds(options: HeadingIdOptions = {}) {
  return (tree: Root) => {
    for (const { node, id } of headingIdsOf(tree, options.prefix ?? '')) {
      const data = (node.data ??= {})
      data.hProperties = { ...(data.hProperties ?? {}), id }
    }
  }
}
