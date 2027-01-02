/**
 * A document that one person writes and nobody else is in: a template as the page it makes (DPH-2), and a page of the agent before it is
 * taken over (BIG-2). It has the schema of the documents and their lossless Markdown, an undo of its own, and no comments, suggestions,
 * checks or uploads.
 */
import { Extension, type AnyExtension, type JSONContent } from '@tiptap/core'
import { history, redo, undo } from '@tiptap/pm/history'
import type { MouseEvent } from 'react'
import { parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { copiesOut } from './copy-out'
import { pasteGuardPlugin } from './extensions'
import type { Translate } from './nodes/SpecTaskItemView'
import { pastedHtmlPlugin, smartPastePlugin } from './smart-paste'

const OwnUndo = Extension.create({
  name: 'ownUndo',
  addProseMirrorPlugins: () => [history()],
  addKeyboardShortcuts() {
    const run = (step: typeof undo) => () => this.editor.isEditable && step(this.editor.state, this.editor.view.dispatch)
    return { 'Mod-z': run(undo), 'Mod-y': run(redo), 'Shift-Mod-z': run(redo) }
  },
})

/** Pictures stay out (there is no place to upload them to), and Markdown from another editor comes in as a page. */
const OwnPaste = Extension.create<{ kind: SpecDocumentKind }>({
  name: 'ownPaste',
  addOptions: () => ({ kind: 'feature' }),
  addProseMirrorPlugins() {
    return [pastedHtmlPlugin(() => undefined), pasteGuardPlugin(undefined, this.options.kind), smartPastePlugin()]
  },
})

/** What such a page needs beside the extensions of its kind. */
export const aloneExtensions = (kind: SpecDocumentKind, t: Translate): AnyExtension[] => [OwnUndo, OwnPaste.configure({ kind }), copiesOut(t)]

/** The page of a text, or null when the schema of its kind cannot hold it. */
export function pageOf(markdown: string, kind: SpecDocumentKind): JSONContent | null {
  try {
    return parseSpecMarkdown(markdown, kind).doc
  } catch {
    return null
  }
}

/** A press on a link leads nowhere: its address is one of the page that will be made. */
export function stayHere(event: MouseEvent): void {
  if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault()
}

/** The page fills the card that it stands in, instead of being one. */
export const ALONE_PAGE = 'spec-editor min-w-0 [&_.spec-editor-content]:!rounded-none [&_.spec-editor-content]:!border-0 [&_.spec-editor-content]:!bg-transparent [&_.spec-editor-content]:!shadow-none [&_.spec-editor-content]:focus-visible:!outline-2 [&_.spec-editor-content]:focus-visible:!-outline-offset-2 [&_.spec-editor-content]:focus-visible:!outline-accent'
