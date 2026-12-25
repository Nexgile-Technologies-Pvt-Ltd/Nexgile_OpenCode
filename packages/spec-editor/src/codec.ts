/**
 * The spec Markdown codec: Markdown to the editor's document and back, byte for byte for every part
 * the document did not change (README, "The lossless rule").
 */

import type { JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { BOM, type BlockSpan, frontMatterEnd, parseBlocks, rememberSource } from './blocks.ts'
import { type FormCache, listItemContext, nodeHash } from './fingerprint.ts'
import { writtenLanguage } from '@nexgile/spec-model/ears-languages'
import { assertSpecDocSize, documentByteLimit, kindHasFrontMatter, kindHasLanguageOnly, kindIsSource, type SpecDocumentKind } from './kinds.ts'
import { type Line, splitLines } from './lines.ts'
import { END_OF_DOCUMENT, N } from './nodes.ts'
import { serializeDocument, serializeDocumentLines } from './serialize.ts'
import { isSourceDoc, parseSourceText, sourceLines, sourceMetaOf, writeSourceText } from './source-text.ts'

export interface SpecDocMeta {
  kind: SpecDocumentKind
  /** The line ending of new and edited text: the first one the text had (`\n` when it had none). */
  eol: '\n' | '\r\n'
  /** Whether the text ended with a line ending. */
  finalNewline: boolean
}


/** The editor's document for a spec document's Markdown, or for an API contract's text. Throws `SpecDocTooLarge` over 512 KB (a contract: 2 MB). */
export function parseSpecMarkdown(markdown: string, kind: SpecDocumentKind): { doc: JSONContent; meta: SpecDocMeta } {
  if (kindIsSource(kind)) {
    assertSpecDocSize(markdown, documentByteLimit(kind))
    const doc = parseSourceText(markdown)
    return { doc, meta: { kind, ...sourceMetaOf(doc) } }
  }
  assertSpecDocSize(markdown)
  const bom = markdown.startsWith(BOM) ? 1 : 0
  const lines = splitLines(markdown, bom)
  const texts = lines.map((line) => line.text)
  const blocks: SourcedBlock[] = []

  let from = 0
  const frontEnd = kindHasFrontMatter(kind) && (!kindHasLanguageOnly(kind) || writtenLanguage(markdown) !== null) ? frontMatterEnd(texts) : -1
  if (frontEnd > 0) {
    const text = texts.slice(1, frontEnd).join('\n')
    blocks.push({
      node: { type: N.frontMatter, ...(text ? { content: [{ type: N.text, text }] } : {}) },
      start: 0,
      end: lines[frontEnd]!.end,
    })
    from = frontEnd + 1
  }
  const spans = parseBlocks(from ? texts.slice(from) : texts, { depth: 0, top: true })
  for (const span of spans) blocks.push(sourced(markdown, span, lines, from))

  // What comes before the first block (a byte-order mark, blank lines) is an empty paragraph's source.
  if (blocks[0]?.node.type !== N.frontMatter && (blocks.length === 0 || blocks[0]!.start > 0)) {
    blocks.unshift({ node: { type: N.paragraph }, start: 0, end: bom, src: markdown.slice(0, bom) })
  }

  const content: JSONContent[] = blocks.map((block, k) => {
    const next = blocks[k + 1]
    const node = block.node
    const src = block.src ?? markdown.slice(block.start, block.end)
    const gap = markdown.slice(block.end, next ? next.start : markdown.length)
    setSource(node, src, gap)
    return node
  })
  // Hashes last: a node's hash reads its content, and `srcNext` the next node's hash.
  stampHashes(content, '')
  // The serializer need not check again that these sources read as their blocks.
  for (const node of content) {
    if (node.type === N.frontMatter || (node.type === N.paragraph && !node.content?.length)) continue
    rememberSource(String(node.attrs!.srcHash), String(node.attrs!.src))
  }
  if (content.length === 1 && content[0]!.type === N.frontMatter) content.push({ type: N.paragraph })

  const firstEol = lines.find((line) => line.eol)?.eol
  return {
    doc: { type: N.doc, content },
    meta: { kind, eol: firstEol === '\r\n' ? '\r\n' : '\n', finalNewline: markdown.endsWith('\n') },
  }
}

interface SourcedBlock {
  node: JSONContent
  /** Offsets of the block's text in the whole Markdown. */
  start: number
  end: number
  /** Set when the source is not the slice `[start, end)` (the leading empty paragraph). */
  src?: string
}

/** A parsed block with its offsets; the source of its children (list items, task lines) set on them. */
function sourced(markdown: string, span: BlockSpan, lines: readonly Line[], offset: number): SourcedBlock {
  const parts = span.parts
  if (parts) {
    ;(span.node.content ?? []).forEach((child, k) => {
      const part = parts[k]!
      const end = lines[part.last + offset]!.end
      const next = parts[k + 1]
      const gap = next ? markdown.slice(end, lines[next.first + offset]!.start) : null
      setSource(child, markdown.slice(lines[part.first + offset]!.start, end), gap)
    })
  }
  return { node: span.node, start: lines[span.first + offset]!.start, end: lines[span.last + offset]!.end }
}

function setSource(node: JSONContent, src: string, gap: string | null): void {
  node.attrs = { ...(node.attrs ?? {}), src, gap }
}

/** `srcHash` on every sourced node, `srcNext` from its next sibling. */
function stampHashes(nodes: JSONContent[], context: string, cache: FormCache = new Map()): void {
  const hashes = nodes.map((node) => {
    if (node.type === N.specTaskList) stampHashes(node.content ?? [], '', cache)
    if (node.type === N.bulletList || node.type === N.orderedList) {
      // Items of a top-level list: their hash depends on the list's marker too.
      if (node.content?.some((item) => item.attrs && 'src' in item.attrs)) stampHashes(node.content ?? [], listItemContext(node), cache)
    }
    return nodeHash(node, cache, context)
  })
  nodes.forEach((node, k) => {
    if (!node.attrs || !('src' in node.attrs)) return
    node.attrs.srcHash = hashes[k]
    node.attrs.srcNext = k + 1 < nodes.length ? hashes[k + 1] : END_OF_DOCUMENT
  })
}

/** The Markdown of a document. `meta` gives the line ending and final newline of new text; without it they are read from the document. */
export function serializeSpecDoc(doc: JSONContent | ProseMirrorNode, meta?: Partial<SpecDocMeta>): string {
  const json = isProseMirrorNode(doc) ? (doc.toJSON() as JSONContent) : doc
  if (isSourceDoc(json)) return writeSourceText(json)
  const derived = meta?.eol !== undefined && meta.finalNewline !== undefined ? undefined : specDocMetaOf(json)
  return serializeDocument(json, { eol: meta?.eol ?? derived!.eol, finalNewline: meta?.finalNewline ?? derived!.finalNewline })
}

/** What `serializeSpecDocWithLines` answers. */
export interface SerializedLines {
  markdown: string
  blockLines: number[]
  taskLines?: ReadonlyMap<number, readonly number[]>
}

/**
 * The Markdown of a document, and the line (0-based) each top-level block starts on in it, by the block's index in
 * the document (-1 for an empty paragraph, which writes no text). The checks (SPC-08) read findings by line and place
 * each on its block with these lines. `taskLines` holds, by the index of a task list, the line each of its lines
 * starts on: a task, its `_Requirements:_` line and its notes are lines of one block. It is left out without a task list.
 */
export function serializeSpecDocWithLines(doc: JSONContent | ProseMirrorNode, meta?: Partial<SpecDocMeta>): SerializedLines {
  const json = isProseMirrorNode(doc) ? (doc.toJSON() as JSONContent) : doc
  if (isSourceDoc(json)) return { markdown: writeSourceText(json), blockLines: [0] }
  const derived = meta?.eol !== undefined && meta.finalNewline !== undefined ? undefined : specDocMetaOf(json)
  const { markdown, lines } = serializeDocumentLines(json, { eol: meta?.eol ?? derived!.eol, finalNewline: meta?.finalNewline ?? derived!.finalNewline })
  const blocks = json.content ?? []
  const taskLines = new Map<number, number[]>()
  blocks.forEach((block, index) => {
    if (block.type === N.specTaskList) taskLines.set(index, (block.content ?? []).map((child) => lines.get(child) ?? -1))
  })
  return { markdown, blockLines: blocks.map((block) => lines.get(block) ?? -1), ...(taskLines.size > 0 ? { taskLines } : {}) }
}

function isProseMirrorNode(doc: unknown): doc is ProseMirrorNode {
  return typeof (doc as ProseMirrorNode).toJSON === 'function' && typeof (doc as ProseMirrorNode).nodeSize === 'number'
}

/**
 * The line ending and final newline a document's sources show: the first line ending of any block's
 * source or gap, and whether the block that was last ended with one. A document that went through
 * the CRDT keeps no other record of them.
 */
export function specDocMetaOf(doc: JSONContent): { eol: '\n' | '\r\n'; finalNewline: boolean } {
  if (isSourceDoc(doc)) return sourceMetaOf(doc)
  let eol: '\n' | '\r\n' | undefined
  let finalNewline: boolean | undefined
  const visit = (node: JSONContent) => {
    const attrs = node.attrs as Record<string, unknown> | undefined
    if (attrs) {
      for (const text of [attrs.gap, attrs.src]) {
        if (eol === undefined && typeof text === 'string') {
          const at = text.indexOf('\n')
          if (at !== -1) eol = at > 0 && text[at - 1] === '\r' ? '\r\n' : '\n'
        }
      }
      if (finalNewline === undefined && attrs.srcNext === END_OF_DOCUMENT && typeof attrs.gap === 'string' && node.type !== N.specTaskItem) {
        finalNewline = attrs.gap.endsWith('\n')
      }
    }
    if (eol === undefined || finalNewline === undefined) for (const child of node.content ?? []) visit(child)
  }
  for (const block of doc.content ?? []) {
    visit(block)
    if (eol !== undefined && finalNewline !== undefined) break
  }
  return { eol: eol ?? '\n', finalNewline: finalNewline ?? true }
}

/** Parse and serialize: equal to the input for every document the codec holds losslessly. */
export function roundTrip(markdown: string, kind: SpecDocumentKind): string {
  const { doc, meta } = parseSpecMarkdown(markdown, kind)
  return serializeSpecDoc(doc, meta)
}

/**
 * The top-level blocks byte for byte, each with the text after it up to the next block; joined they equal the input.
 * A contract's blocks are its lines.
 */
export function splitSpecBlocks(markdown: string, kind: SpecDocumentKind = 'requirements'): string[] {
  if (kindIsSource(kind)) return sourceLines(markdown)
  const { doc } = parseSpecMarkdown(markdown, kind)
  return (doc.content ?? [])
    .filter((block) => block.attrs && typeof block.attrs.src === 'string')
    .map((block) => String(block.attrs!.src) + String(block.attrs!.gap ?? ''))
}
