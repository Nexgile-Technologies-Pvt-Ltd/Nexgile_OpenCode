/**
 * DOC-1 on the document page: registers the Changes tab of the side panel (SPC-03's `registerSpecSidePanel`) for
 * feature documents, before the other tabs, and DOC-6's Connected tab after it (not on a shared feature: everything
 * it lists is the project's). Imported once by the document page; in the browser only, and a hot reload
 * removes the registration before the module runs again.
 */
import { createElement } from 'react'
import { registerSpecSidePanel } from '../editor/registries'
import { CameToBePanel } from '../items/past/CameToBe'
import { ChangesPanel } from './ChangesPanel'
import { ConnectedPanel } from './ConnectedPanel'

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'feature-changes',
    titleKey: 'specs.features.changes.title',
    order: 10,
    component: ({ ctx }) => createElement(ChangesPanel, { ctx }),
    part: true,
    visible: (ctx) => ctx.kind === 'feature',
  })
  const removeConnected = registerSpecSidePanel({
    id: 'feature-connected',
    titleKey: 'specs.features.connected.title',
    order: 11,
    component: ({ ctx }) => createElement(ConnectedPanel, { ctx }),
    visible: (ctx) => ctx.kind === 'feature',
  })
  // PAS-2: the finished work from the history of the code that made the feature
  const removeCameToBe = registerSpecSidePanel({
    id: 'feature-came-to-be',
    titleKey: 'specs.pastWork.cameToBe.title',
    order: 12,
    component: ({ ctx }) => createElement(CameToBePanel, { ctx }),
    visible: (ctx) => ctx.kind === 'feature',
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      removePanel()
      removeConnected()
      removeCameToBe()
    })
}
