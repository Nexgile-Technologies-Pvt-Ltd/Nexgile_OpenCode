/**
 * SPC-08 on the document pages: registers the Checks tab of the side panel (SPC-03's `registerSpecSidePanel`) for
 * every checked document, and Insert EARS criterion in the document toolbar and the selection menu of a requirements
 * document (`registerSpecDocumentAction`), and GRN-9's Insert requirement in the toolbar. Imported once by each
 * document page, after SPC-04's Suggestions, so the tabs keep their order; in the browser only, and a hot reload
 * removes the registrations before the module runs again.
 */
import { ListChecks, ListPlus } from 'lucide-react'
import { createElement } from 'react'
import type { Editor } from '@tiptap/core'
import { registerSpecDocumentAction, registerSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { revealRange } from '../editor/reveal'
import { ChecksPanel } from './ChecksPanel'
import { criteriaPlaceAt } from './ears-insert'
import { loadStandard, standardForInsert, warmStandard } from './id-style'
import { insertEarsVisible, openInsertEars } from './InsertEarsMenu'
import { featureRequirementPlace, insertRequirement, languageOfDocument, requirementIdsOf, requirementPlace } from './requirement-insert'
import { CHECKED_KINDS } from './runner'

/**
 * GRN-9: Insert requirement. A document with requirements keeps their form (and LNG-3: its language); one without any
 * follows the project's writing standard (`id-style.ts`: read when the action shows, so the insert does not wait;
 * numbered and English when it cannot be read). Only a press before that first read ends waits for it.
 */
async function insertRequirementFor(ctx: SpecDocumentContext, editor: Editor): Promise<void> {
  const known = standardForInsert(ctx.projectId)
  let standard = known
  const isFeature = ctx.kind === 'feature'
  // a feature needs only the language of the project, and only where its page does not show one: then it is the same whatever the project says
  const showsLanguage = () => languageOfDocument(editor.state.doc, 'en', 'feature') === languageOfDocument(editor.state.doc, 'de', 'feature')
  if (isFeature ? standard === undefined && !showsLanguage() : requirementIdsOf(editor.state.doc).length === 0) {
    standard ??= await loadStandard(ctx.orgId, ctx.projectId)
    // read again for the next press, in case the standard changed elsewhere
    if (known !== undefined) void loadStandard(ctx.orgId, ctx.projectId)
  }
  if (editor.isDestroyed || !editor.isEditable) return
  const { doc } = editor.state
  const language = languageOfDocument(doc, standard?.language, isFeature ? 'feature' : 'requirements')
  editor.view.dispatch(insertRequirement(editor.state, isFeature ? featureRequirementPlace(doc, language) : requirementPlace(doc, standard?.requirementIds, language), language))
  // the new requirement stands behind the last one, far from where the button was pressed
  revealRange(editor, editor.state.selection)
}

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'checks',
    titleKey: 'specs.productDocs.checks.title',
    component: ({ ctx }) => createElement(ChecksPanel, { ctx }),
    // an API contract's checks run from its own page (DSI-1, `contracts/checks.ts`)
    part: true,
    visible: (ctx) => (CHECKED_KINDS as readonly string[]).includes(ctx.kind) || (ctx.kind === 'contract' && !ctx.shared),
  })
  const removeToolbar = registerSpecDocumentAction({
    id: 'insert-ears',
    icon: ListChecks,
    labelKey: 'specs.productDocs.insertEars.action',
    placement: 'toolbar',
    place: 'slash',
    part: true,
    visible: (ctx) => insertEarsVisible(ctx),
    run: (ctx) => {
      if (ctx.editor) openInsertEars(ctx.documentId, ctx.editor, ctx.kind)
    },
  })
  const removeRequirement = registerSpecDocumentAction({
    id: 'insert-requirement',
    icon: ListPlus,
    labelKey: 'specs.productDocs.insertRequirement.action',
    placement: 'toolbar',
    place: 'slash',
    visible: (ctx) => {
      if (!insertEarsVisible(ctx)) return false
      warmStandard(ctx.orgId, ctx.projectId)
      return true
    },
    run: (ctx) => {
      if (ctx.editor) void insertRequirementFor(ctx, ctx.editor)
    },
  })
  const removeSelection = registerSpecDocumentAction({
    id: 'insert-ears-selection',
    icon: ListChecks,
    labelKey: 'specs.productDocs.insertEars.action',
    placement: 'selection',
    place: 'selection',
    isMore: true,
    part: true,
    visible: (ctx) => insertEarsVisible(ctx) && ctx.editor !== null && criteriaPlaceAt(ctx.editor.state) !== null,
    run: (ctx) => {
      if (ctx.editor) openInsertEars(ctx.documentId, ctx.editor, ctx.kind)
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
