/**
 * SPC-05 on the spec page: the Comments tab of the side panel (`registerSpecSidePanel`), shown to everyone who can read
 * the document (writing needs `document.comment`), and **Comment** in the selection menu (`registerSpecDocumentAction`,
 * placement `selection`) for people with `document.comment`. RVW-2: the bar with the numbers of the open findings. The highlights, Ctrl+Alt+M and `?thread=` links are the
 * editor's (`attachComments`, called by `SpecDocumentEditor`). Imported once by the spec page; in the browser only,
 * and a hot reload removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { platform } from '../../shell/platform'
import { registerSpecDocumentAction, registerSpecDocumentBar, registerSpecSidePanel } from '../editor/registries'
import { COMMENTS_PANEL_ID, commentOnSelection } from './attach'
import { CommentsPanel } from './CommentsPanel'
import { FindingsBar } from './FindingsBar'
import { commentStoreFor } from './store'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

if (typeof window !== 'undefined') {
  const deps = { client: platform }
  const removePanel = registerSpecSidePanel({
    id: COMMENTS_PANEL_ID,
    titleKey: 'specs.comments.panel.title',
    component: ({ ctx }) => createElement(CommentsPanel, { ctx, deps }),
    part: true,
    visible: () => true,
    shared: true,
    guest: true,
  })
  // RVW-2: the numbers of the findings, below the text
  const removeBar = registerSpecDocumentBar({
    id: 'comments.findings',
    component: ({ ctx }) => createElement(FindingsBar, { ctx }),
    part: true,
    visible: () => true,
    shared: true,
    guest: true,
  })
  const removeAction = registerSpecDocumentAction({
    id: 'comments.new',
    labelKey: 'specs.comments.new.action',
    placement: 'selection',
    place: 'selection',
    order: 10,
    icon: MessageSquarePlus,
    keys: (mac) => (mac ? '⌘⌥M' : `${ctrlKeyName()}+Alt+M`),
    shared: true,
    guest: true,
    part: true,
    visible: (ctx) => ctx.allowed.includes('document.comment'),
    run: (ctx) => commentOnSelection(ctx.editor, commentStoreFor(platform, ctx.orgId, ctx.documentId), ctx.kind),
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      removeAction()
      removeBar()
      removePanel()
    })
}
