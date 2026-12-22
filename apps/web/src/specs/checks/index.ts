/**
 * SPC-08 on the document pages: registers the Checks tab of the side panel (SPC-03's `registerSpecSidePanel`) for
 * every checked document, and Insert EARS criterion in the document toolbar and the selection menu of a requirements
 * document (`registerSpecDocumentAction`), and GRN-9's Insert requirement in the toolbar. Imported once by each
 * document page, after SPC-04's Suggestions, so the tabs keep their order; in the browser only, and a hot reload
 * removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import type { Editor } from '@tiptap/core'
import type { RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import { registerSpecDocumentAction, registerSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { ChecksPanel } from './ChecksPanel'
import { criteriaPlaceAt } from './ears-insert'
import { knownIdStyle, loadIdStyle, warmIdStyle } from './id-style'
import { insertEarsVisible, openInsertEars } from './InsertEarsMenu'
import { insertRequirement, requirementIdsOf, requirementPlace } from './requirement-insert'
import { CHECKED_KINDS } from './runner'

/**
 * GRN-9: Insert requirement. A document with requirements keeps their form; one without any follows the project's
 * writing standard (`id-style.ts`: read when the action shows, so the insert does not wait; numbered when it cannot be
 * read). Only a press before that first read ends waits for it.
 */
async function insertRequirementFor(ctx: SpecDocumentContext, editor: Editor): Promise<void> {
  let style: RequirementIdStyle = 'numbered'
  if (requirementIdsOf(editor.state.doc).length === 0) {
    const known = knownIdStyle(ctx.projectId)
    style = known ?? (await loadIdStyle(ctx.orgId, ctx.projectId))
    // read again for the next press, in case the standard changed elsewhere
    if (known !== undefined) void loadIdStyle(ctx.orgId, ctx.projectId)
  }
  if (editor.isDestroyed || !editor.isEditable) return
  editor.view.dispatch(insertRequirement(editor.state, requirementPlace(editor.state.doc, style)))
  editor.view.focus()
}

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'checks',
    titleKey: 'specs.productDocs.checks.title',
    component: ({ ctx }) => createElement(ChecksPanel, { ctx }),
    // an API contract's checks run from its own page (DSI-1, `contracts/checks.ts`)
    visible: (ctx) => (CHECKED_KINDS as readonly string[]).includes(ctx.kind) || (ctx.kind === 'contract' && !ctx.shared),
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
  const removeRequirement = registerSpecDocumentAction({
    id: 'insert-requirement',
    labelKey: 'specs.productDocs.insertRequirement.action',
    placement: 'toolbar',
    visible: (ctx) => {
      if (!insertEarsVisible(ctx)) return false
      warmIdStyle(ctx.orgId, ctx.projectId)
      return true
    },
    run: (ctx) => {
      if (ctx.editor) void insertRequirementFor(ctx, ctx.editor)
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
      removeRequirement()
      removeSelection()
    })
}
