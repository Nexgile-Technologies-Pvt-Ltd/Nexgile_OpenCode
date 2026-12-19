/**
 * SSK-1 on the document page: registers the Skill tab of the side panel (SPC-03's `registerSpecSidePanel`) for
 * skills, before the other tabs. Imported once by the document page; in the browser only, and a hot reload removes
 * the registration before the module runs again.
 */
import { createElement } from 'react'
import { registerSpecSidePanel } from '../editor/registries'
import { SkillPanel } from './SkillPanel'

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'skill',
    titleKey: 'specs.skills.panel.title',
    order: 10,
    component: ({ ctx }) => createElement(SkillPanel, { ctx }),
    visible: ctx => ctx.kind === 'skill',
  })
  if (import.meta.hot) import.meta.hot.dispose(() => removePanel())
}
