/**
 * The organisation settings pages (WEB-07 step 1): one line per page. Other issues add theirs here, one line each
 * (WEB-16 `network`, WEB-17 `ai`, WEB-18 `api-tokens`, `usage`, `billing`, `audit`, `activity`, OPS-07 `data`, PLT-18
 * `sso`, SPC pages from order 200); `registry.ts` has the fields and the default order.
 */
import { createElement } from 'react'
import { orgSettingsRegistry, registerOrgSettingsPage } from '../registry'

registerOrgSettingsPage({ id: 'general', titleKey: 'web.settings.general.title', load: () => import('./GeneralPage') })
registerOrgSettingsPage({ id: 'members', titleKey: 'web.settings.members.title', load: () => import('./MembersPage') })
// Every member sees the installations (`repo.list`); the change controls check `git.installation.manage`. Until
// WEB-07 M2's Git page, WEB-04's install return page (PLT-05's callback lands here with ?installed=1 or ?error=)
registerOrgSettingsPage({
  id: 'git',
  titleKey: 'web.settings.git.title',
  load: () => import('../../cloud/agents/GitInstallReturnPage').then(module => ({ default: () => createElement(module.default, { params: {} }) })),
})

export { orgSettingsRegistry }
