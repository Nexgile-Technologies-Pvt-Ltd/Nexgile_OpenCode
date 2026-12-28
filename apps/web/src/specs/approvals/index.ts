/**
 * SPC-07 on the spec page: the Approvals tab of the side panel (`registerSpecSidePanel`), shown on a spec's documents
 * (not on a project's product and steering documents). The workflow bar is the page's own (`SpecApprovalsBar`).
 * Imported once by the spec page; in the browser only, and a hot reload removes the registration before the module
 * runs again.
 */
import { createElement } from 'react'
import { platform } from '../../shell/platform'
import { registerSpecSidePanel } from '../editor/registries'
import { asksForApprovals } from '../paths'
import { ApprovalsPanel } from './ApprovalsPanel'

export const APPROVALS_PANEL_ID = 'approvals'

if (typeof window !== 'undefined') {
  const deps = { client: platform }
  const removePanel = registerSpecSidePanel({
    id: APPROVALS_PANEL_ID,
    titleKey: 'specs.approvals.panel.title',
    order: 105,
    component: ({ ctx }) => createElement(ApprovalsPanel, { ctx, deps }),
    visible: (ctx) => ctx.specId !== null,
    openOnLoad: asksForApprovals,
  })
  if (import.meta.hot) import.meta.hot.dispose(() => removePanel())
}
