/**
 * Several documents as one Markdown file with a table of contents (EDT-6): the Design page's system design documents,
 * the Product page's documents, or the specs of the Specs page, to share outside the tool.
 *
 * The file is a title (`#`), a line with the date and how many documents it holds, **Contents** (a list linking each
 * document's heading, and each spec's), then each document's text with its headings shifted down: one level for a
 * document on its own (its `#` title becomes `##`), two for a document of a spec, under the spec's `##` heading.
 * A document whose text does not start with a `#` title gets one, its name. Front matter is left out (it is
 * settings, not text), and so is the empty paragraph a document may start with. What the codec does not change is
 * written as it was: a heading moved down one level is written in the canonical style (`##`), every other block byte
 * for byte.
 *
 * Links in the contents are the anchors GitHub, VS Code and most Markdown readers give headings (github-slugger's
 * rule: the heading's text in lower case, punctuation removed, spaces as `-`, and `-1`, `-2` … after a text seen
 * before), counted over every heading of the file in order, so each is unique and points at its own heading.
 *
 * Pure: the caller loads the documents (their stored Markdown, which holds the accepted text: a pending suggestion's
 * insertion is not in it) and gives the words of the title, the date line and the contents heading.
 */

import type { JSONContent } from '@tiptap/core'
import { parseSpecMarkdown, serializeSpecDoc } from './codec.ts'
import type { SpecDocumentKind } from './kinds.ts'
import { N } from './nodes.ts'

/** A document to put in the file. */
export interface CombinedDocument {
  /** Its name in the contents, and its heading when its text has no `#` title. */
  title: string
  kind: SpecDocumentKind
  markdown: string
}

/** Documents under one heading of their own (a spec and its documents). */
export interface CombinedGroup {
  title: string
  documents: readonly CombinedDocument[]
}

export interface CombineInput {
  /** The file's `#` title. */
  title: string
  /** The line under the title (the date and the count, in the caller's words); none when empty. */
  subtitle: string
  /** The contents' heading. */
  contentsHeading: string
  items: ReadonlyArray<CombinedDocument | CombinedGroup>
}

export interface CombinedFile {
  markdown: string
  /** The documents in it (a group's documents counted one by one). */
  documents: number
  /** Each entry of the contents, in order: its depth (0 or 1), name and anchor. */
  contents: { depth: number; title: string; anchor: string }[]
}

/** github-slugger's anchors: a text's slug, and `-1`, `-2` … after it for a text seen before. */
export class HeadingAnchors {
  private readonly seen = new Map<string, number>()

  next(text: string): string {
    const base = text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
      .replace(/ /g, '-')
    let anchor = base
    while (this.seen.has(anchor)) {
      const count = this.seen.get(base)! + 1
      this.seen.set(base, count)
      anchor = `${base}-${count}`
    }
    this.seen.set(anchor, 0)
    return anchor
  }
}

const isGroup = (item: CombinedDocument | CombinedGroup): item is CombinedGroup => 'documents' in item

/** A heading's text as a reader shows it: its texts, without the marks. */
function headingText(node: JSONContent): string {
  let out = ''
  const visit = (n: JSONContent) => {
    if (n.type === N.text) out += n.text ?? ''
    else if (n.type === N.hardBreak) out += ' '
    for (const child of n.content ?? []) visit(child)
  }
  visit(node)
  return out.replace(/\s+/g, ' ').trim()
}

const text = (value: string): JSONContent[] => (value ? [{ type: N.text, text: value }] : [])
const heading = (level: number, value: string): JSONContent => ({ type: N.heading, attrs: { level }, content: text(value) })

/** Every heading of a document in order (nested ones too: a reader anchors them all). */
function headingsOf(nodes: readonly JSONContent[], out: JSONContent[] = []): JSONContent[] {
  for (const node of nodes) {
    if (node.type === N.heading) out.push(node)
    else if (node.content && node.type !== N.specCodeBlock && node.type !== N.rawBlock) headingsOf(node.content, out)
  }
  return out
}

interface PreparedDocument {
  blocks: JSONContent[]
  /** The document's own heading: its `#` title moved down, or the one added for it. */
  heading: JSONContent
}

/** A document's blocks with its headings `shift` levels down (at most `######`), and its heading. */
function prepare(doc: CombinedDocument, shift: number): PreparedDocument {
  const { doc: parsed } = parseSpecMarkdown(doc.markdown.replace(/\r\n?/g, '\n'), doc.kind)
  // front matter is settings, not text; an empty paragraph (the codec's, for blank lines before the first block) has none
  const blocks = (parsed.content ?? []).filter((block) => block.type !== N.frontMatter && !(block.type === N.paragraph && !block.content?.length))
  for (const node of headingsOf(blocks)) {
    const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1) + shift)
    // a heading moved down is written `##`: the setext form has two levels only
    if (level !== node.attrs?.level) node.attrs = { ...node.attrs, level, setext: false }
  }
  const first = blocks[0]
  if (first?.type === N.heading && first.attrs?.level === 1 + shift && headingText(first)) return { blocks, heading: first }
  const added = heading(1 + shift, doc.title)
  return { blocks: [added, ...blocks], heading: added }
}

/** The documents as one Markdown file with a table of contents (see the file's comment). */
export function combineDocuments(input: CombineInput): CombinedFile {
  const anchors = new HeadingAnchors()
  anchors.next(input.title)
  // no documents: no contents heading either (the line under the title says there are none)
  const anyItems = input.items.length > 0
  if (anyItems) anchors.next(input.contentsHeading)

  const contents: CombinedFile['contents'] = []
  const bodies: JSONContent[][] = []
  let documents = 0
  for (const item of input.items) {
    if (isGroup(item)) {
      const groupHeading = heading(2, item.title)
      contents.push({ depth: 0, title: item.title, anchor: anchors.next(headingText(groupHeading)) })
      bodies.push([groupHeading])
      for (const doc of item.documents) {
        const prepared = prepare(doc, 2)
        contents.push({ depth: 1, title: doc.title, anchor: anchors.next(headingText(prepared.heading)) })
        for (const other of headingsOf(prepared.blocks)) if (other !== prepared.heading) anchors.next(headingText(other))
        bodies.push(prepared.blocks)
        documents++
      }
      continue
    }
    const prepared = prepare(item, 1)
    contents.push({ depth: 0, title: item.title, anchor: anchors.next(headingText(prepared.heading)) })
    for (const other of headingsOf(prepared.blocks)) if (other !== prepared.heading) anchors.next(headingText(other))
    bodies.push(prepared.blocks)
    documents++
  }

  const entry = (e: (typeof contents)[number]): JSONContent => ({
    type: N.listItem,
    content: [{ type: N.paragraph, content: [{ type: N.text, text: e.title || e.anchor, marks: [{ type: N.link, attrs: { href: `#${e.anchor}`, title: null } }] }] }],
  })
  const list: JSONContent[] = []
  for (const e of contents) {
    if (e.depth === 0 || list.length === 0) {
      list.push(entry(e))
      continue
    }
    const parent = list[list.length - 1]!
    const nested = parent.content!.find((c) => c.type === N.bulletList)
    if (nested) nested.content!.push(entry(e))
    else parent.content!.push({ type: N.bulletList, content: [entry(e)] })
  }

  const head: JSONContent[] = [heading(1, input.title)]
  if (input.subtitle) head.push({ type: N.paragraph, content: [{ type: N.text, text: input.subtitle, marks: [{ type: N.italic }] }] })
  if (anyItems) head.push(heading(2, input.contentsHeading), { type: N.bulletList, content: list })

  const write = (blocks: JSONContent[]) => serializeSpecDoc({ type: N.doc, content: blocks }, { eol: '\n', finalNewline: true })
  const parts = [write(head), ...bodies.filter((b) => b.length).map(write)]
  return { markdown: parts.join('\n'), documents, contents }
}
