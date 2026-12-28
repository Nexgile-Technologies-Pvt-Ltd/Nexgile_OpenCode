/**
 * KNW-5 on the document pages, on the new screens: Make a clickable design and Make slides in the menu of a document that can have them,
 * and in the same menu the ones that are there already. In the browser only, and a hot reload removes the registrations before the module
 * runs again.
 */
import { createElement } from 'react'
import { MousePointerClick, Presentation } from 'lucide-react'
import { registerSpecDocumentAction, registerSpecDocumentBar, type SpecDocumentContext } from '../editor/registries'
import { mayDraw, makeFromDocument } from './make-from-document'
import { DrawingsInMenu } from './DrawingsOfDocument'
import { DRAWN_KINDS } from './model'

if (typeof window !== 'undefined') {
  const removals = [
    registerSpecDocumentAction({ id: 'drawings.make', needsAgent: true, icon: MousePointerClick, labelKey: 'specs.drawings.make', place: 'menu', group: 'agent', visible: (ctx) => mayDraw(ctx), run: (ctx) => makeFromDocument(ctx, 'clickable') }),
    registerSpecDocumentAction({ id: 'drawings.make-slides', needsAgent: true, icon: Presentation, labelKey: 'specs.drawings.makeSlides', place: 'menu', group: 'agent', visible: (ctx) => mayDraw(ctx), run: (ctx) => makeFromDocument(ctx, 'slides') }),
    // draws nothing: it puts the drawings of the document into the menu
    registerSpecDocumentBar({ id: 'drawings.of-document', component: ({ ctx }: { ctx: SpecDocumentContext }) => createElement(DrawingsInMenu, { ctx }), visible: (ctx) => !ctx.shared && DRAWN_KINDS.includes(ctx.kind), part: true }),
  ]
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      for (const remove of removals) remove()
    })
}
