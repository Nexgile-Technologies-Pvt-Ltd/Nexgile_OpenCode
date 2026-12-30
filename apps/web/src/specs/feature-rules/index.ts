/**
 * IMP-3 on the document pages: registers the Rules tab of the side panel for feature documents (after Changes and
 * Connected, which open first), and the Rule changes tab for a spec's requirements and bugfix documents; DPH-1: Bring this page to the
 * new form on a feature document. None shows on a document only shared with the
 * person: a rule names specs of the project. Imported once by each document page; in the browser only, and a hot reload
 * removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { platform } from '../../shell/platform'
import { registerSpecDocumentBar, registerSpecSidePanel } from '../editor/registries'
import { mayBringToNewForm, NewForm } from './NewForm'
import { RuleChangesPanel } from './RuleChangesPanel'
import { RulesPanel } from './RulesPanel'

export const RULES_PANEL = 'feature-rules'

if (typeof window !== 'undefined') {
  const removeRules = registerSpecSidePanel({
    id: RULES_PANEL,
    titleKey: 'specs.rules.title',
    order: 12,
    component: ({ ctx }) => createElement(RulesPanel, { ctx }),
    visible: (ctx) => ctx.kind === 'feature',
  })
  const removeChanges = registerSpecSidePanel({
    id: 'spec-rule-changes',
    titleKey: 'specs.rules.spec.title',
    order: 155,
    component: ({ ctx }) => createElement(RuleChangesPanel, { ctx }),
    visible: (ctx) => ctx.specId !== null && (ctx.kind === 'requirements' || ctx.kind === 'bugfix'),
  })
  const removeNewForm = registerSpecDocumentBar({
    id: 'feature-new-form',
    needsAgent: true,
    component: ({ ctx }) => createElement(NewForm, { ctx, client: platform }),
    visible: mayBringToNewForm,
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      removeNewForm()
      removeRules()
      removeChanges()
    })
}
