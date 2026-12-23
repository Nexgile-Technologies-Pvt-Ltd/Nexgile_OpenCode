/**
 * SPC-09 and DOC-4 on the document pages: the Links and "Linked from" tabs of every document's side panel, the Design level tab
 * of a spec's design document, and "Link to code" and "Link to a design document" in the document toolbar and the
 * selection menu, and Mention in the toolbar (`registerSpecDocumentAction`). The editor's own parts (the Mermaid preview, the link statuses and
 * Ctrl+Alt+K) are in `specPageExtensions`. Imported once by each document page; in the browser only, and a hot reload
 * removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { kindIsSource } from '@nexgile/spec-editor'
import { registerSpecDocumentAction, registerSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { openLinkPicker } from './CodeLinkPicker'
import { openMentionPicker } from './MentionPicker'
import { FeatureDesignBar } from './FeatureDesignBar'
import { BacklinksPanel, LinksPanel } from './LinksPanel'

// an API contract (DSI-1) is source text: it holds no Markdown links to list or to insert (others can link to it)
const holdsLinks = (ctx: SpecDocumentContext) => !kindIsSource(ctx.kind)
const canInsert = (ctx: SpecDocumentContext) => holdsLinks(ctx) && ctx.mode !== 'viewing' && Boolean(ctx.editor?.isEditable)

if (typeof window !== 'undefined') {
  const removals = [
    registerSpecSidePanel({ id: 'design-docs.links', titleKey: 'specs.designDocs.links.title', order: 150, component: ({ ctx }) => createElement(LinksPanel, { ctx }), part: true, visible: holdsLinks }),
    registerSpecSidePanel({ id: 'design-docs.backlinks', titleKey: 'specs.designDocs.backlinks.title', order: 151, component: ({ ctx }) => createElement(BacklinksPanel, { ctx }), part: true, visible: () => true }),
    registerSpecSidePanel({ id: 'design-docs.feature', titleKey: 'specs.designDocs.feature.title', order: 149, component: ({ ctx }) => createElement(FeatureDesignBar, { ctx }), visible: ctx => ctx.kind === 'design' }),
    ...(['toolbar', 'selection'] as const).flatMap(placement => [
      registerSpecDocumentAction({ id: `design-docs.link-code${placement === 'selection' ? '-selection' : ''}`, labelKey: 'specs.designDocs.picker.codeAction', placement, visible: canInsert, run: ctx => openLinkPicker(ctx.documentId, 'code') }),
      registerSpecDocumentAction({ id: `design-docs.link-design${placement === 'selection' ? '-selection' : ''}`, labelKey: 'specs.designDocs.picker.designAction', placement, visible: canInsert, run: ctx => openLinkPicker(ctx.documentId, 'design') }),
    ]),
    // DOC-4: the mention picker from the toolbar (`@` in the text opens it too)
    registerSpecDocumentAction({ id: 'design-docs.mention', labelKey: 'specs.mentions.picker.action', placement: 'toolbar', part: true, visible: canInsert, run: ctx => openMentionPicker(ctx.documentId) }),
  ]
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      for (const remove of removals) remove()
    })
}
