/**
 * DPH-7: the links of a text that goes to another file (join.ts). `[the next one](../orders/requirements.md)` is written from the folder of its
 * own spec, so in the page of a feature the same words would lead nowhere. A link to the text itself goes along with the headings, which have other
 * names there. Links to anything else, code, pictures and references (`#[[file:…]]`, which are written from the root) stay as they are.
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { movedDestination, OWN_REPOSITORY, pathIn, rewriteLinks } from '../design-docs/moved-links.ts'

export interface TextMove {
  /** The file of the text, and the one it goes to. */
  from: string
  to: string
  /** Texts that are in another file now, by their file of before: this one, and those that went with it. */
  moved?: ReadonlyMap<string, { path: string; headings: Readonly<Record<string, string>> }>
}

const fragmentOf = (href: string): string => {
  const at = href.indexOf('#')
  return at < 0 ? '' : href.slice(at + 1)
}

export function withLinksFrom(markdown: string, kind: SpecDocumentKind, move: TextMove): string {
  if (!markdown.includes('](')) return markdown
  return rewriteLinks(markdown, kind, {
    reference: () => null,
    link({ label, href, angle, space, title }) {
      const isHere = href.startsWith('#')
      const path = isHere ? move.from : pathIn(OWN_REPOSITORY, { href: href.trim(), referencePath: null }, move.from)
      if (!path) return null
      const now = move.moved?.get(path)
      const heading = now?.headings[fragmentOf(href)]
      const target = heading === undefined ? href : `${href.slice(0, href.indexOf('#'))}#${heading}`
      const next = isHere || now?.path === move.to ? (fragmentOf(target) ? `#${fragmentOf(target)}` : target) : movedDestination(target, now?.path ?? path, move.to, angle)
      return next === href ? null : { text: `[${label}](${space}${angle ? `<${next}>` : next}${title})`, path }
    },
  }).markdown
}
