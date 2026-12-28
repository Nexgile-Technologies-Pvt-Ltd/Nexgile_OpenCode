/**
 * SSK-1 on the document page: registers the Skill tab of the side panel (SPC-03's `registerSpecSidePanel`) for
 * skills, before the other tabs. Imported once by the document page; in the browser only, and a hot reload removes
 * the registration before the module runs again.
 *
 * LRN-2: beside it, on the new screens, the Use tab. It is not there on a skill that is shared with the person: how often a project uses a
 * skill is the project's.
 */
import { createElement } from 'react'
import { registerSpecSidePanel } from '../editor/registries'
import { flagsStore } from '../../shell/flags'
import { NEW_SCREENS_FLAG } from '../hooks/useNewScreens'
import { SkillPanel } from './SkillPanel'
import { SkillUsePanel } from './SkillUsePanel'

if (typeof window !== 'undefined') {
  const removePanel = registerSpecSidePanel({
    id: 'skill',
    titleKey: 'specs.skills.panel.title',
    order: 10,
    component: ({ ctx }) => createElement(SkillPanel, { ctx }),
    visible: ctx => ctx.kind === 'skill',
  })
  const removeUse = registerSpecSidePanel({
    id: 'skill-use',
    titleKey: 'specs.skills.use.title',
    order: 15,
    component: ({ ctx }) => createElement(SkillUsePanel, { ctx }),
    visible: ctx => ctx.kind === 'skill' && flagsStore.isOn(ctx.orgId, NEW_SCREENS_FLAG),
  })
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      removePanel()
      removeUse()
    })
}
