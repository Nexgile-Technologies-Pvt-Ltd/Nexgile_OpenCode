/**
 * SPC-09's part of a document page, rendered once beside the editor: it gives the editor the statuses of the
 * document's links as the links route reads them (`LinkStatusDecorations.ts`) and holds the link picker.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/core'
import { LinkPickerHost } from './CodeLinkPicker'
import { linkStatusKey } from './LinkStatusDecorations'
import { useDocumentLinks } from './links-store'

export function DesignDocsHost({ orgId, projectId, documentId, editor }: { orgId: string; projectId: string; documentId: string; editor: Editor | null }) {
  const view = useDocumentLinks(orgId, projectId, documentId)
  const items = view.list?.items
  useEffect(() => {
    if (!editor || editor.isDestroyed || !items) return
    // not a change of the document: kept out of undo and of the shared document
    editor.view.dispatch(editor.state.tr.setMeta(linkStatusKey, items).setMeta('addToHistory', false))
  }, [editor, items])
  return <LinkPickerHost orgId={orgId} projectId={projectId} documentId={documentId} editor={editor} />
}
