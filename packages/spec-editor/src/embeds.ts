/**
 * EDT-3: an embed block, a prototype (an HTML attachment) or a video of the document, as Markdown. It is one line of
 * its own at the top level of a document: a link to the attachment followed by the marker `{embed}`,
 *
 *     [Prototype: checkout](/api/v1/orgs/<org>/attachments/<id>){embed}
 *
 * so a reader that knows nothing of embeds (the desktop app, GitHub, the grammar) shows a link and the marker as text,
 * and an export to the repository writes the link to the file it commits, `[…](assets/<id>-checkout.html){embed}`,
 * which the desktop app opens as a file (SPC-17's asset links rewrite both forms). The line reads as an embed only when
 * it is a whole paragraph: the link's text is plain (no emphasis, code or image), it has no title, its destination has
 * no space, parenthesis, angle bracket or backslash, and nothing but the marker follows it. Anything else stays a
 * paragraph, as written.
 *
 * Whether the destination may be loaded is the page's business (the web app loads only this project's attachments);
 * the codec keeps any destination and writes it back.
 */

import { parseInline, writeInline, type InlineJSON } from './inline.ts'
import { N } from './nodes.ts'

/** What follows the link. */
export const EMBED_MARKER = '{embed}'

export interface EmbedAttrs {
  /** The link's destination: an attachment's address, or an `assets/` path in a repository. */
  href: string
  /** The link's text, as plain text. */
  label: string
}

/** A destination an embed line may hold: no space or control character, parenthesis, angle bracket or backslash. */
const EMBED_HREF = /^[^\s()<>\\\u0000-\u001f\u007f]+$/

/** An embed whose link has no text: `[](href){embed}`. */
const EMPTY_LABEL = /^\[\]\(([^\s()<>\\\u0000-\u001f\u007f]+)\)\{embed\}$/

/** Whether `href` can be written as an embed's destination as it is. */
export function isEmbedHref(href: string): boolean {
  return EMBED_HREF.test(href)
}

/**
 * The embed a paragraph's text is (its first line's indentation and its last line's trailing spaces already cut), or
 * undefined when the text is anything else. Pure.
 */
export function parseEmbedLine(text: string): EmbedAttrs | undefined {
  if (!text.startsWith('[') || !text.endsWith(EMBED_MARKER) || text.includes('\n') || text.includes('\r')) return undefined
  const empty = EMPTY_LABEL.exec(text)
  if (empty) return { href: empty[1]!, label: '' }
  const nodes = parseInline(text)
  const last = nodes[nodes.length - 1]
  if (nodes.length < 2 || !last || last.type !== N.text || last.text !== EMBED_MARKER || (last.marks?.length ?? 0) > 0) return undefined
  let href: string | undefined
  let label = ''
  for (const node of nodes.slice(0, -1)) {
    const marks = node.marks ?? []
    const link = marks[0]
    if (node.type !== N.text || marks.length !== 1 || !link || link.type !== N.link) return undefined
    const attrs = (link.attrs ?? {}) as { href?: unknown; title?: unknown }
    if (typeof attrs.href !== 'string' || (attrs.title !== null && attrs.title !== undefined)) return undefined
    if (href !== undefined && attrs.href !== href) return undefined
    href = attrs.href
    label += node.text ?? ''
  }
  if (href === undefined || !EMBED_HREF.test(href)) return undefined
  // One link whose destination is written right before the marker (not an escaped marker), and not two links to the
  // same place: its text, given another destination, is still one link with the same text.
  const tail = `](${href})${EMBED_MARKER}`
  if (!text.endsWith(tail)) return undefined
  const again = parseInline(`[${text.slice(1, text.length - tail.length)}](#)`)
  const oneLink = again.every((n) => n.type === N.text && n.marks?.length === 1 && n.marks[0]!.type === N.link && (n.marks[0]!.attrs as { href?: unknown } | undefined)?.href === '#')
  if (!oneLink || again.map((n) => n.text ?? '').join('') !== label) return undefined
  return { href, label }
}

/** A destination made writable: the characters an embed's destination cannot hold, percent-encoded. */
function writableHref(href: string): string {
  return href.replace(/[\s()<>\\\u0000-\u001f\u007f]/g, (ch) => (ch.charCodeAt(0) < 0x80 ? `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(ch)))
}

/**
 * The line of an embed, in the canonical style: `[label](href){embed}`, the label escaped only where it would read
 * otherwise and kept on one line. `parseEmbedLine` reads it back as the same embed (a destination with a character it
 * cannot hold is written percent-encoded).
 */
export function embedLine(attrs: { href?: unknown; label?: unknown }): string {
  const href = writableHref(typeof attrs.href === 'string' ? attrs.href : '')
  // one line, without the spaces at its edges a reader would move outside the link
  const label = (typeof attrs.label === 'string' ? attrs.label : '').replace(/[\r\n]+/g, ' ').trim()
  if (!label || !href) return `[${label ? label.replace(/[\\[\]`*_~]/g, (c) => '\\' + c) : ''}](${href})${EMBED_MARKER}`
  const link: InlineJSON[] = [{ type: N.text, text: label, marks: [{ type: N.link, attrs: { href, title: null } }] }]
  return writeInline(link, { eol: '\n', singleLine: true }) + EMBED_MARKER
}
