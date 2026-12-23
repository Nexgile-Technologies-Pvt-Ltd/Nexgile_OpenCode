/**
 * SCP-1 on the document pages: the Demands tab of the side panel, on a document that answers a demand of a tender, a
 * contract or a regulation. The marks in the text and the read are the editor's (`useDocumentDemands`). Imported once by
 * each document page, in the browser only; a hot reload removes the registration before the module runs again.
 */
import { createElement } from 'react'
import { flagsStore } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { registerSpecSidePanel } from '../editor/registries'
import { documentDemandsFor, placed, resetDocumentDemands } from './document-demands'
import { DocumentDemandsPanel } from './DocumentDemandsPanel'
import { answersDemands, DEMANDS_PANEL_ID } from './useDocumentDemands'

if (typeof window !== 'undefined') {
  const remove = registerSpecSidePanel({
    id: DEMANDS_PANEL_ID,
    titleKey: 'specs.demands.document.title',
    // after the Sources
    order: 117,
    component: ({ ctx }) => createElement(DocumentDemandsPanel, { ctx }),
    visible: (ctx) => ctx.shared !== true && answersDemands(ctx.kind) && flagsStore.isOn(ctx.orgId, 'specs.demands') && placed(documentDemandsFor(platform, ctx.orgId, ctx.documentId).snapshot()).length > 0,
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      remove()
      resetDocumentDemands()
    })
}
