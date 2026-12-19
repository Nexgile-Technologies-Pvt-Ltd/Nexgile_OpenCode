/**
 * SPC-08 on the document pages: registers the Checks tab of the side panel (SPC-03's `registerSpecSidePanel`) for
 * every checked document, and Insert EARS criterion in the document toolbar and the selection menu of a requirements
 * document (`registerSpecDocumentAction`). Imported once by each document page, after SPC-04's Suggestions, so the
 * tabs keep their order; in the browser only, and a hot reload removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { registerSpecDocumentAction, registerSpecSidePanel } from '../editor/registries'
import { ChecksPanel } from './ChecksPanel'
import { criteriaPlaceAt } from './ears-insert'
import { insertEarsVisible, openInsertEars } from './InsertEarsMenu'
import { CHECKED_KINDS } from './runner'

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'checks',
    titleKey: 'specs.productDocs.checks.title',
    component: ({ ctx }) => createElement(ChecksPanel, { ctx }),
    visible: (ctx) => (CHECKED_KINDS as readonly string[]).includes(ctx.kind),
  })
  const removeToolbar = registerSpecDocumentAction({
    id: 'insert-ears',
    labelKey: 'specs.productDocs.insertEars.action',
    placement: 'toolbar',
    visible: insertEarsVisible,
    run: (ctx) => {
      if (ctx.editor) openInsertEars(ctx.documentId, ctx.editor)
    },
  })
  const removeSelection = registerSpecDocumentAction({
    id: 'insert-ears-selection',
    labelKey: 'specs.productDocs.insertEars.action',
    placement: 'selection',
    visible: (ctx) => insertEarsVisible(ctx) && ctx.editor !== null && criteriaPlaceAt(ctx.editor.state) !== null,
    run: (ctx) => {
      if (ctx.editor) openInsertEars(ctx.documentId, ctx.editor)
    },
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      removePanel()
      removeToolbar()
      removeSelection()
    })
}
