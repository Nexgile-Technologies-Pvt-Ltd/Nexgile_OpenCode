/**
 * The organisation settings pages (WEB-07 step 1): one line per page. Other issues add theirs here, one line each
 * (WEB-16 `network`, WEB-17 `ai`, WEB-18 `api-tokens`, `usage`, `billing`, `audit`, `activity`, OPS-07 `data`, PLT-18
 * `sso`, SPC pages from order 200); `registry.ts` has the fields and the default order.
 */
import { orgSettingsRegistry, registerOrgSettingsPage } from '../registry'

registerOrgSettingsPage({ id: 'general', titleKey: 'web.settings.general.title', load: () => import('./GeneralPage') })
registerOrgSettingsPage({ id: 'members', titleKey: 'web.settings.members.title', load: () => import('./MembersPage') })
registerOrgSettingsPage({ id: 'workspaces', titleKey: 'web.settings.workspaces.title', load: () => import('./WorkspacesPage') })
// Every member sees the installations (`repo.list`); the change controls check `git.installation.manage`. PLT-05's
// install callback lands here with ?installed=1 or ?error=<code>.
registerOrgSettingsPage({ id: 'git', titleKey: 'web.settings.git.title', load: () => import('./GitPage') })
// Owners and admins (`secret.org.manage`); a workspace's owner manages its own secrets on the Workspaces page's tab.
registerOrgSettingsPage({ id: 'secrets', titleKey: 'web.settings.secrets.title', order: 45, action: 'secret.org.manage', minRole: 'admin', load: () => import('./SecretsPage') })
// Owners and admins (`org.update`, WEB-16): the hosts the organisation's cloud workspaces may reach besides the built-in ones.
registerOrgSettingsPage({ id: 'network', titleKey: 'web.settings.network.title', action: 'org.update', minRole: 'admin', load: () => import('./NetworkAccessPage') })

export { orgSettingsRegistry }
