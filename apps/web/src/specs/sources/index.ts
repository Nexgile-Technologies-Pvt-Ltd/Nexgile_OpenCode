/**
 * TRC-1.3 on the spec page: the Sources tab of the side panel, for everyone who reads the document, and **Add source**
 * in the document toolbar and in the menu beside selected text, for people who may edit it. The marks in the text are
 * the editor's (`useRequirementSources`). Imported once by each document page, in the browser only; a hot reload
 * removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { Quote } from 'lucide-react'
import { flagsStore } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { registerSpecDocumentAction, registerSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { placeOf } from '../paths'
import { SOURCED_KINDS } from './model'
import { mayEditSources } from './rights'
import { SourcesPanel } from './SourcesPanel'
import { resetSourcesStores, sourcesStoreFor } from './store'
import { SOURCES_PANEL_ID, startAddingSource } from './useRequirementSources'

const shows = (ctx: SpecDocumentContext) => SOURCED_KINDS.has(ctx.kind) && flagsStore.isOn(ctx.orgId, 'specs.requirement_sources')

if (typeof window !== 'undefined') {
  const deps = { client: platform }
  const removes = [
    registerSpecSidePanel({
      id: SOURCES_PANEL_ID,
      titleKey: 'specs.sources.panel.title',
      // after the Agent's, before the History
      order: 116,
      component: ({ ctx }) => createElement(SourcesPanel, { ctx, deps }),
      visible: shows,
      shared: true,
      // TRC-2: a link from the page of the sources to check
      openOnLoad: (search) => placeOf(search) !== null,
    }),
    ...(['toolbar', 'selection'] as const).map((placement) =>
      registerSpecDocumentAction({
        id: `sources.add-${placement}`,
        icon: Quote,
        labelKey: 'specs.sources.add.action',
        placement,
        ...(placement === 'selection' ? { place: 'selection', isMore: true } : { place: 'slash' }),
        shared: true,
        visible: (ctx) => shows(ctx) && mayEditSources(ctx) && ctx.editor !== null,
        run: (ctx) => {
          if (ctx.editor) startAddingSource(ctx.editor, sourcesStoreFor(platform, ctx.orgId, ctx.documentId), ctx.kind)
        },
      }),
    ),
  ]
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      for (const remove of removes) remove()
      resetSourcesStores()
    })
}
