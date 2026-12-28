/** KNW-2: "/page" in the text of a page makes one below it, and puts a link to it where the person writes. */
import { useEffect, useRef } from 'react'
import type { Editor } from '@tiptap/core'
import { FilePlus2 } from 'lucide-react'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { registerSpecDocumentAction } from '../editor/registries'
import { knowledgeFilePath } from '../paths'
import type { KnowledgeFileViewProps } from './KnowledgeFileView'

export const PAGE_BELOW_ACTION_ID = 'knowledge.page-below'

/** The name of the page as a link, and a space to write on after it. */
export function insertPageLink(editor: Editor, { name }: Pick<KnowledgeFile, 'name'>, href: string): void {
  if (editor.isDestroyed || !editor.isEditable) return
  editor.chain().focus().insertContent([{ type: 'text', text: name, marks: [{ type: 'link', attrs: { href, title: null } }] }, { type: 'text', text: ' ' }]).run()
}

/** The page of Knowledge that is open and can have others below it, and how one is made. */
let openPage: { documentId: string; add(editor: Editor): void } | null = null

// with the document page, as everything in its menus; it is offered in the text of the open page only
if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: PAGE_BELOW_ACTION_ID,
    labelKey: 'specs.knowledge.pages.slash',
    icon: FilePlus2,
    place: 'slash',
    shared: true,
    visible: (ctx) => openPage !== null && ctx.documentId === openPage.documentId && ctx.mode === 'editing' && ctx.editor !== null && !ctx.editor.isDestroyed && !ctx.locked,
    run: ({ editor }) => {
      if (editor) openPage?.add(editor)
    },
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}

export function usePageInText({ detail, orgSlug, projectKey, onNewBelow }: Pick<KnowledgeFileViewProps, 'detail' | 'orgSlug' | 'projectKey' | 'onNewBelow'>): void {
  const { documentId } = detail.file
  const add = useRef<(editor: Editor) => void>(() => undefined)
  add.current = (editor) => onNewBelow?.((page) => insertPageLink(editor, page, knowledgeFilePath(orgSlug, projectKey, page.id)))
  const isOn = onNewBelow !== null
  useEffect(() => {
    if (!isOn || documentId === null) return
    const mine = { documentId, add: (editor: Editor) => add.current(editor) }
    openPage = mine
    return () => {
      // the page that is shown next may have taken its place already
      if (openPage === mine) openPage = null
    }
  }, [isOn, documentId])
}
