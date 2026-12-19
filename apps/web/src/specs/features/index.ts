/**
 * DOC-1 on the document page: registers the Changes tab of the side panel (SPC-03's `registerSpecSidePanel`) for
 * feature documents, before the other tabs. Imported once by the document page; in the browser only, and a hot reload
 * removes the registration before the module runs again.
 */
import { createElement } from 'react'
import { registerSpecSidePanel } from '../editor/registries'
import { ChangesPanel } from './ChangesPanel'

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'feature-changes',
    titleKey: 'specs.features.changes.title',
    order: 10,
    component: ({ ctx }) => createElement(ChangesPanel, { ctx }),
    visible: (ctx) => ctx.kind === 'feature',
  })
  if (import.meta.hot) import.meta.hot.dispose(() => removePanel())
}
