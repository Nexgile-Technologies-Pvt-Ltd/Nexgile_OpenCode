/**
 * SPC-04 on the spec page: registers Suggesting (SPC-03's `registerSuggestModeController`) before the page first
 * draws, so a Commenter opens in Suggesting, and the Suggestions tab of the side panel (`registerSpecSidePanel`),
 * shown to everyone who can read the document (Accept and Reject only with `suggestion.decide`; a drift check's
 * `?drift=<id>` link opens it, SAG-06, and an agent chat's `?chat=<id>`, EDT-1). Imported once by the spec page; in the browser only (unit tests that import the
 * page keep SPC-03's registry empty), and a hot reload removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { platform } from '../../shell/platform'
import { driftFilterOf } from '../drift/model'
import { registerSpecSidePanel, registerSuggestModeController } from '../editor/registries'
import { createSuggestModeController } from './controller'
import { chatFilterOf } from './panel-model'
import { SuggestionsPanel } from './SuggestionsPanel'

if (typeof window !== 'undefined') {
  const removeController = registerSuggestModeController(createSuggestModeController({ client: platform }))
  const deps = { client: platform }
  const removePanel = registerSpecSidePanel({
    id: 'suggestions',
    titleKey: 'specs.suggestions.panel.title',
    component: ({ ctx }) => createElement(SuggestionsPanel, { ctx, deps }),
    visible: () => true,
    shared: true,
    // a drift check's "Review the suggested spec changes" link (SAG-06), a document's link in an agent chat (EDT-1)
    openOnLoad: (search) => driftFilterOf(search) !== null || chatFilterOf(search) !== null,
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      removePanel()
      removeController()
    })
}
