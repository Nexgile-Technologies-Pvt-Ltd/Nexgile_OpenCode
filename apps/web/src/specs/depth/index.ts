/**
 * The panel Depth on the page of a document (DPH-6): the cases of its requirements, for everybody who reads it. The tab is there only while the page
 * has cases (`usePageCases` in SideSections.tsx): not for a design, a product page or a work item, and not while `specs.full_depth` is off. Imported
 * once by each document page, in the browser only; a hot reload removes the registration before the module runs again.
 */
import { createElement } from 'react'
import { hasCases } from '@nexgile/spec-model/cased-requirements'
import { platform } from '../../shell/platform'
import { registerSpecSidePanel } from '../editor/registries'
import { DEPTH_PANEL_ID, depthOfSearch } from './depth-view'
import { DepthPanel } from './DepthPanel'

if (typeof window !== 'undefined') {
  const remove = registerSpecSidePanel({
    id: DEPTH_PANEL_ID,
    titleKey: 'specs.frame.depth',
    component: ({ ctx }) => createElement(DepthPanel, { ctx, client: platform }),
    // without the frame (a guest) the comments stay the first tab
    order: 200,
    visible: ({ kind }) => hasCases(kind),
    openOnLoad: (search) => depthOfSearch(search) !== null,
    shared: true,
    guest: true,
    part: true,
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
