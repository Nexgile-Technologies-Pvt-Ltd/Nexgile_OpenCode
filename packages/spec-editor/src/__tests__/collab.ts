/**
 * Test helpers for the D5 adapter: the ProseMirror document a Yjs document holds, two documents
 * kept in sync, a headless TipTap editor bound to a Yjs document the way y-tiptap's sync plugin
 * binds it, the Yjs types of a fragment, and spec documents of a given size.
 */

import { Editor } from '@tiptap/core'
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { initProseMirrorDoc, updateYFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { SPEC_COLLAB_FIELD } from '../collab/adapter.ts'
import { utf8Length, type SpecDocumentKind } from '../kinds.ts'
import { specEditorExtensions, specSchema } from '../schema.ts'
import { corpusFiles } from './corpus.ts'

/** The ProseMirror document a Yjs document holds, read with the kind's schema. */
export function pmOf(doc: Y.Doc, kind: SpecDocumentKind): ProseMirrorNode {
  return specSchema(kind).nodeFromJSON(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(SPEC_COLLAB_FIELD)))
}

/** The text between two positions, with a line ending between blocks (what an anchor's quote holds). */
export function textAt(doc: Y.Doc, kind: SpecDocumentKind, range: { from: number; to: number }): string {
  return pmOf(doc, kind).textBetween(range.from, range.to, '\n', '￼')
}

/** Sends every update of each document to the other (origin `'peer'`), as a sync service would. */
export function syncDocs(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a), 'peer')
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b), 'peer')
  a.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'peer') Y.applyUpdate(b, update, 'peer')
  })
  b.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'peer') Y.applyUpdate(a, update, 'peer')
  })
}

/** Every update a document emits from now on, with its origin. */
export function recordUpdates(doc: Y.Doc): { update: Uint8Array; origin: unknown }[] {
  const out: { update: Uint8Array; origin: unknown }[] = []
  doc.on('update', (update: Uint8Array, origin: unknown) => out.push({ update, origin }))
  return out
}

/** Every element and text of a fragment, depth first. */
export function yTypesOf(type: Y.XmlFragment | Y.XmlElement, out: (Y.XmlElement | Y.XmlText)[] = []): (Y.XmlElement | Y.XmlText)[] {
  for (const child of type.toArray()) {
    if (child instanceof Y.XmlElement) {
      out.push(child)
      yTypesOf(child, out)
    } else if (child instanceof Y.XmlText) out.push(child)
  }
  return out
}

export interface BoundEditor {
  editor: Editor
  /** The content errors the editor raised (`enableContentCheck: true`). */
  errors: Error[]
  destroy(): void
}

/**
 * A headless TipTap editor on the kind's extensions with `enableContentCheck: true`, loaded from the
 * Yjs document, as the browser's sync plugin binds one (SPC-03 binds it with
 * `Collaboration.configure({ field: SPEC_COLLAB_FIELD })`): every change of the editor is written
 * back with y-tiptap's `updateYFragment` inside `doc.transact(…, 'editor')`, and every other change
 * of the document is rendered into the editor (checked first, as Collaboration's content check does).
 */
export function bindEditor(doc: Y.Doc, kind: SpecDocumentKind): BoundEditor {
  const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
  const errors: Error[] = []
  const editor = new Editor({
    extensions: specEditorExtensions(kind),
    enableContentCheck: true,
    content: yXmlFragmentToProsemirrorJSON(fragment),
    onContentError: ({ error }) => errors.push(error),
  })
  let meta = initProseMirrorDoc(fragment, editor.schema).meta
  let rendering = false
  /** The document's content into the editor, with the nodes the mapping knows, so unchanged ones are kept. */
  const render = () => {
    try {
      editor.schema.nodeFromJSON(yXmlFragmentToProsemirrorJSON(fragment)).check()
    } catch (error) {
      errors.push(error as Error)
      return
    }
    const fresh = initProseMirrorDoc(fragment, editor.schema)
    meta = fresh.meta
    rendering = true
    try {
      editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, fresh.doc.content).setMeta('addToHistory', false))
    } finally {
      rendering = false
    }
  }
  render()
  editor.on('transaction', ({ transaction }) => {
    if (transaction.docChanged && !rendering) doc.transact(() => updateYFragment(doc, fragment, editor.state.doc, meta), 'editor')
  })
  const onTransaction = (transaction: Y.Transaction) => {
    if (transaction.origin !== 'editor' && transaction.changed.size > 0) render()
  }
  doc.on('afterTransaction', onTransaction)
  return {
    editor,
    errors,
    destroy: () => {
      doc.off('afterTransaction', onTransaction)
      editor.destroy()
    },
  }
}

/** Whether text can be typed into a node. */
export function acceptsText(node: ProseMirrorNode): boolean {
  return node.isTextblock && node.type.validContent(Fragment.from(node.type.schema.text('x')))
}

/** The positions inside the blocks that accept text, where typing is possible. */
export function textPositions(pm: ProseMirrorNode): number[] {
  const out: number[] = []
  pm.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (acceptsText(node)) for (let p = pos + 1; p <= pos + node.nodeSize - 1; p++) out.push(p)
    return false
  })
  return out
}

/**
 * A spec document of exactly `bytes` UTF-8 bytes in the corpus's style: the corpus's requirements,
 * design, bugfix and tasks files with LF endings, joined and repeated, cut at a blank line and
 * filled up with one last paragraph of words.
 */
export function sizedSpec(bytes: number): string {
  const parts = corpusFiles()
    .filter((file) => ['requirements', 'design', 'bugfix', 'tasks'].includes(file.kind))
    .filter((file) => !file.markdown.includes('\r') && !file.markdown.startsWith('﻿') && file.markdown.endsWith('\n'))
    .filter((file) => (file.markdown.match(/^ {0,3}(```|~~~)/gm)?.length ?? 0) % 2 === 0)
    .map((file) => file.markdown.trimEnd() + '\n')
  let markdown = ''
  for (let round = 0; utf8Length(markdown) < bytes; round++) {
    for (const part of parts) {
      const next = markdown + (markdown ? '\n' : '') + part
      if (utf8Length(next) + 64 > bytes) {
        const words = 'Fill words for the size of the document. '
        let fill = '\n'
        while (utf8Length(markdown + fill + words) + 1 <= bytes) fill += words
        markdown += fill.trimEnd() + '\n'
        const left = bytes - utf8Length(markdown)
        if (left > 0) markdown += 'x'.repeat(left - 1) + '\n'
        return markdown
      }
      markdown = next
    }
  }
  return markdown
}
