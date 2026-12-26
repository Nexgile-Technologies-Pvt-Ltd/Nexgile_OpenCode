/**
 * A node's canonical form and its hash (`srcHash`): the node's type, its own attributes (defaults
 * filled in, the source attributes left out) and its content (inline content normalized as the
 * Markdown holds it). Two nodes with the same form are written alike, and any change the
 * Markdown can show changes the form, so the hash tells whether `src` still holds the node.
 */

import type { JSONContent } from '@tiptap/core'
import { specHash } from './hash.ts'
import { attrsKey, inlineForm } from './inline.ts'
import { N, NODE_ATTRS } from './nodes.ts'
import { isPendingBlock } from './tables.ts'

/** Nodes whose content is inline (text, images, hard breaks). */
export const INLINE_CONTENT: ReadonlySet<string> = new Set([N.paragraph, N.heading, N.specTaskItem, N.specListLine, N.specTableHeader, N.specTableCell])

/** Nodes whose content is plain text, kept as typed. */
export const TEXT_CONTENT: ReadonlySet<string> = new Set([N.specCodeBlock, N.rawBlock, N.frontMatter])

/** The text of a text-content node. */
export function plainTextOf(node: JSONContent): string {
  let text = ''
  for (const child of node.content ?? []) if (child.type === N.text) text += child.text ?? ''
  return text
}

/** Hashes already computed during one parse or serialization (the JSON objects are its own). */
export type FormCache = Map<JSONContent, string>

/**
 * A node's canonical form: its type, its attributes and its content, where a container's content is
 * its children's hashes (so each text is hashed once, however deep it sits).
 */
export function nodeForm(node: JSONContent, cache?: FormCache): string {
  const type = node.type ?? ''
  let form = type + attrsKey(NODE_ATTRS[type], node.attrs as Record<string, unknown> | undefined)
  if (INLINE_CONTENT.has(type)) form += '{' + inlineForm(node.content ?? []) + '}'
  else if (TEXT_CONTENT.has(type)) {
    const text = plainTextOf(node)
    form += `${text.length}:${text}`
  } else if (node.content?.length) {
    // a row that a suggestion adds is not in the text yet (`tableLines`), so the table is still the one that was read
    const children = node.type === N.specTable ? node.content.filter((row) => !isPendingBlock(row)) : node.content
    form += '['
    for (let k = 0; k < children.length; k++) form += (k ? ',' : '') + nodeHash(children[k]!, cache)
    form += ']'
  }
  return form
}

/** The hash a node's `srcHash` is compared with. `context` adds what the node's source depends on outside it (a list item's marker). */
export function nodeHash(node: JSONContent, cache?: FormCache, context = ''): string {
  if (context) return specHash(context + nodeForm(node, cache))
  const cached = cache?.get(node)
  if (cached !== undefined) return cached
  const hash = specHash(nodeForm(node, cache))
  cache?.set(node, hash)
  return hash
}

/** What a top-level list item's source depends on: the list's kind, marker and first number. */
export function listItemContext(list: JSONContent): string {
  const attrs = (list.attrs ?? {}) as Record<string, unknown>
  return list.type === N.orderedList
    ? `ol|${String(attrs.delimiter ?? '.')}|${String(attrs.start ?? 1)}|`
    : `ul|${String(attrs.marker ?? '-')}|`
}
