/**
 * SPC-09 and DOC-4 on the document pages: the Links and "Linked from" tabs of every document's side panel, the Design level tab
 * of a spec's design document, and "Link to code" and "Link to a design document" in the document toolbar and the
 * selection menu, and Mention in the toolbar (`registerSpecDocumentAction`). The editor's own parts (the Mermaid preview, the link statuses and
 * Ctrl+Alt+K) are in `specPageExtensions`. Imported once by each document page; in the browser only, and a hot reload
 * removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { AtSign, Code, FileSymlink, GitCompare } from 'lucide-react'
import { registerSpecDocumentAction, registerSpecSidePanel } from '../editor/registries'
import { openLinkPicker } from './CodeLinkPicker'
import { openMentionPicker } from './MentionPicker'
import { FeatureDesignBar } from './FeatureDesignBar'
import { BacklinksPanel, LinksPanel } from './LinksPanel'
import { hasConnections, openConnections } from './connections'
import { canInsertLinks, holdsLinks } from './links-model'

if (typeof window !== 'undefined') {
  const removals = [
    registerSpecSidePanel({ id: 'design-docs.links', titleKey: 'specs.designDocs.links.title', order: 150, component: ({ ctx }) => createElement(LinksPanel, { ctx }), part: true, visible: holdsLinks }),
    registerSpecSidePanel({ id: 'design-docs.backlinks', titleKey: 'specs.designDocs.backlinks.title', order: 151, component: ({ ctx }) => createElement(BacklinksPanel, { ctx }), part: true, visible: () => true }),
    registerSpecSidePanel({ id: 'design-docs.feature', titleKey: 'specs.designDocs.feature.title', order: 149, component: ({ ctx }) => createElement(FeatureDesignBar, { ctx }), visible: ctx => ctx.kind === 'design' }),
    ...(['toolbar', 'selection'] as const).flatMap(placement => [
      registerSpecDocumentAction({ id: `design-docs.link-code${placement === 'selection' ? '-selection' : ''}`, icon: Code, labelKey: 'specs.designDocs.picker.codeAction', placement, ...(placement === 'selection' ? { place: 'selection', isMore: true } : { place: 'slash' }), visible: canInsertLinks, run: ctx => openLinkPicker(ctx.documentId, 'code') }),
      registerSpecDocumentAction({ id: `design-docs.link-design${placement === 'selection' ? '-selection' : ''}`, icon: FileSymlink, labelKey: 'specs.designDocs.picker.designAction', placement, ...(placement === 'selection' ? { place: 'selection', isMore: true } : { place: 'slash' }), visible: canInsertLinks, run: ctx => openLinkPicker(ctx.documentId, 'design') }),
    ]),
    registerSpecDocumentAction({ id: 'design-docs.connections', labelKey: 'specs.designDocs.connections', place: 'bar', order: 10, icon: GitCompare, part: true, visible: hasConnections, run: openConnections }),
    // DOC-4: the mention picker from the toolbar (`@` in the text opens it too)
    registerSpecDocumentAction({ id: 'design-docs.mention', icon: AtSign, labelKey: 'specs.mentions.picker.action', placement: 'toolbar', place: 'slash', part: true, visible: canInsertLinks, run: ctx => openMentionPicker(ctx.documentId) }),
  ]
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      for (const remove of removals) remove()
    })
}
