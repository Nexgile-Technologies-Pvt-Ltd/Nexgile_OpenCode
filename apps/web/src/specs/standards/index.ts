/**
 * DSI-2 on the document pages: the Standards tab of a design's side panel (a spec's design.md and the project's design
 * documents). Whether it shows is what the design's own read says: only where the organisation checks its designs and a
 * rule is for the project. The read starts when the panel is first asked, and its answer asks the panels again
 * (`refreshSpecSidePanels`). Imported once by the pages of spec and project documents, in the browser only.
 */
import { createElement } from 'react'
import { platform } from '../../shell/platform'
import { eventsProjectOf, refreshSpecSidePanels, registerSpecSidePanel, showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { designStandardsStore } from './design-store'
import { standardsShown } from './model'
import { StandardsPanel } from './StandardsPanel'

export const STANDARDS_PANEL_ID = 'standards'

/** `?panel=standards`: the page's address asks for the tab. */
export const asksForPanel = (search: string): boolean => new URLSearchParams(search).get('panel') === STANDARDS_PANEL_ID

const watched = new Set<string>()

export function panelShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId' | 'kind' | 'shared' | 'projectEvents' | 'projectId'>, client = platform, changed: () => void = refreshSpecSidePanels): boolean {
  if (ctx.kind !== 'design' && ctx.kind !== 'system_design') return false
  // a design only shared with the person: what it does with the company's rules is the project's
  if (eventsProjectOf(ctx) === null) return false
  const store = designStandardsStore(client, ctx.orgId, ctx.documentId)
  const key = `${ctx.orgId}:${ctx.documentId}`
  if (!watched.has(key)) {
    watched.add(key)
    let shown = standardsShown(store.snapshot().value)
    // not during the page's own render
    queueMicrotask(() =>
      store.watch(() => {
        const now = standardsShown(store.snapshot().value)
        if (now === shown) return
        shown = now
        changed()
        // a link that asks for the tab (the Standards page's list of designs) came before the tab did
        if (now && asksForPanel(window.location.search)) showSpecSidePanel(STANDARDS_PANEL_ID)
      }),
    )
  }
  return standardsShown(store.snapshot().value)
}

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: STANDARDS_PANEL_ID,
    titleKey: 'specs.standards.title',
    order: 110,
    component: ({ ctx }) => createElement(StandardsPanel, { ctx, client: platform }),
    visible: (ctx) => panelShown(ctx),
    openOnLoad: asksForPanel,
  })
  if (import.meta.hot) import.meta.hot.dispose(removePanel)
}
