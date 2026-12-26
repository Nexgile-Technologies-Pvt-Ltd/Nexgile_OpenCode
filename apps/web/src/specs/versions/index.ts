/**
 * SPC-06 on the spec page: registers the History tab of the side panel (`registerSpecSidePanel`), shown on every
 * document to everyone who can read it. Imported once by the spec page and the project document page, in the browser
 * only; a hot reload removes the registration before the module runs again.
 */
import { createElement } from 'react'
import { platform } from '../../shell/platform'
import { registerSpecSidePanel } from '../editor/registries'
import { docVersionOf } from '../paths'
import { HistoryPanel, HISTORY_PANEL_ID } from './HistoryPanel'
import { resetVersionStores } from './store'

const deps = { client: platform }

if (typeof window !== 'undefined') {
  const remove = registerSpecSidePanel({
    id: HISTORY_PANEL_ID,
    titleKey: 'specs.versions.panel.title',
    // after SPC-04's Suggestions and SAG-01's Agent
    order: 120,
    component: ({ ctx }) => createElement(HistoryPanel, { ctx, deps }),
    part: true,
    visible: () => true,
    shared: true,
    // a version's own address (#1319)
    openOnLoad: (search) => docVersionOf(search) !== null,
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      remove()
      resetVersionStores()
    })
}
