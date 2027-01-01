/**
 * The organisation settings pages (WEB-07 step 1): one line per page. Other issues add theirs here, one line each
 * (WEB-16 `network`, WEB-17 `ai`, WEB-18 `api-tokens`, `usage`, `billing`, `audit`, `activity`, OPS-07 `data`, PLT-18
 * `sso`, SPC pages from order 200: SAG-02 `knowledge`, SAG-04 `automations`); `registry.ts` has the fields, the groups
 * of the navigation and the default order.
 *
 * A page made of the Specs area's parts loads the area's strings with it (`withSpecsStrings`), so that nobody who only
 * signs in loads them. A page of Studio does the same (`withStudioStrings`), and one of Cowork that opens late (`withCoworkStrings`).
 */
import { GROUP_FLAGS } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { withCoworkStrings, withSpecsStrings, withStudioStrings } from '../../app-strings'
import { orgSettingsRegistry, registerOrgSettingsPage } from '../registry'

// What is left to set up, in any order, and handing a step to a colleague (docs/cloud/setup.md)
registerOrgSettingsPage({ id: 'setup', group: 'organisation', titleKey: 'web.setup.title', order: 5, action: 'org.update', load: () => import('./SetupPage') })
registerOrgSettingsPage({ id: 'general', group: 'organisation', titleKey: 'web.settings.general.title', load: () => import('./GeneralPage') })
// EVR-5: how far each language of the app is, and the one that people start with. Every member reads it; owners and admins change it
registerOrgSettingsPage({ id: 'languages', group: 'organisation', titleKey: 'web.languages.page.title', order: 12, flag: 'cloud.languages', load: () => import('./LanguagesPage') })
// OPS-07: Export data and the recent exports, owners and admins (`org.export`); a deleted organisation's address shows
// the restore page instead (`OrgRoute`)
registerOrgSettingsPage({ id: 'data', group: 'organisation', titleKey: 'web.privacy.org.title', order: 15, action: 'org.export', load: () => import('../../privacy/OrgDataPage') })
// Not in a personal space (ADR 0014): it has one member and nobody is invited to it
registerOrgSettingsPage({ id: 'members', group: 'people', titleKey: 'web.settings.members.title', teamOnly: true, load: () => import('./MembersPage') })
// SGN-2.2: people from outside with rights on single documents, and the rules for them. A personal space has none
registerOrgSettingsPage({ id: 'guests', group: 'people', titleKey: 'web.settings.guests.title', order: 25, action: 'guest.manage', teamOnly: true, load: () => import('./GuestsPage') })
// CTL-15: groups of people, for the parts that name them: the page is there as soon as one of them is on. Whoever looks after the people
registerOrgSettingsPage({ id: 'groups', group: 'people', titleKey: 'web.groups.title', order: 26, action: 'studio.people.manage', teamOnly: true, flag: GROUP_FLAGS[0], flagOr: GROUP_FLAGS.slice(1), load: () => import('../../groups/GroupsPage') })
// CTL-3: the built-in roles, and those that the organisation puts together itself. Whoever manages roles; a personal space has one member
registerOrgSettingsPage({ id: 'roles', group: 'people', titleKey: 'web.roles.title', order: 27, action: 'role.manage', teamOnly: true, flag: 'cloud.own_roles', load: () => import('../../roles/RolesPage') })
registerOrgSettingsPage({ id: 'workspaces', group: 'agents', titleKey: 'web.settings.workspaces.title', load: () => import('./WorkspacesPage') })
// MCH-3: what a repository needs, built ahead. Every member sees it (`environment.read`); owners and admins change it (`environment.manage`)
registerOrgSettingsPage({ id: 'environments', group: 'agents', titleKey: 'web.settings.environments.title', flag: 'cloud.environments', load: () => import('./EnvironmentsPage') })
// MCH-9: the organisation's own machines, on which workspaces can run. Owners and admins; a personal space can have some too
registerOrgSettingsPage({ id: 'machines', group: 'agents', titleKey: 'web.settings.machines.title', action: 'machine.read', flag: 'cloud.own_machines', load: () => import('./MachinesPage') })
// WIS-4: the databases and warehouses that a chat can ask. Whoever may ask sees those that are open for them; owners and admins connect them (`data.manage`)
registerOrgSettingsPage({ id: 'databases', group: 'agents', titleKey: 'web.settings.databases.title', order: 38, action: 'data.ask', flag: 'cloud.data_agent', load: withCoworkStrings(i18n, () => import('../../cloud/data/DataPage')) })
// Every member sees the installations (`repo.list`); the change controls check `git.installation.manage`. PLT-05's
// install callback lands here with ?installed=1 or ?error=<code>.
registerOrgSettingsPage({ id: 'git', group: 'agents', titleKey: 'web.settings.git.title', load: () => import('./GitPage') })
// PRQ-2: the settings, numbers and rules of the automatic review, opened from the Git page. Every member reads the numbers of the repositories that they may open
registerOrgSettingsPage({ id: 'automatic-review', group: 'agents', under: 'git', titleKey: 'web.settings.review.title', order: 41, flag: 'cloud.auto_review', load: () => import('./automatic-review/ReviewPage') })
// CTL-6: what differs from the organisation, by name, and where it holds. A personal space has repositories and workspaces, and no groups
registerOrgSettingsPage({ id: 'rule-sets', group: 'security', titleKey: 'web.settings.ruleSets.title', order: 43, action: 'rules.manage', flag: 'cloud.rule_sets', load: () => import('../../rule-sets/RuleSetsPage') })
// Whoever may see which secrets there are (`secret.org.read`: owners, admins, and the right of an own role), and change them with `secret.org.manage`; a workspace's owner manages its own secrets on the Workspaces page's tab.
registerOrgSettingsPage({ id: 'secrets', group: 'security', titleKey: 'web.settings.secrets.title', order: 45, action: 'secret.org.read', load: () => import('./SecretsPage') })
// MCH-13: commands of a workspace sign in to the organisation's own cloud account with a token that lasts minutes. Whoever may see which secrets there are
registerOrgSettingsPage({ id: 'cloud-sign-in', group: 'security', titleKey: 'web.settings.cloudSignIn.title', order: 46, action: 'secret.org.read', flag: 'cloud.identity_tokens', load: () => import('./CloudSignInPage') })
// WEB-17: the organisation's shared AI connections and policies. Every member reads it (keys never shown); owners and
// admins change it (`secret.org.manage`, `org.update`).
registerOrgSettingsPage({ id: 'ai', group: 'agents', titleKey: 'web.settings.ai.title', load: () => import('../AiSettingsOrgPage') })
// Owners and admins (`org.update`, WEB-16): the hosts the organisation's cloud workspaces may reach besides the built-in ones.
registerOrgSettingsPage({ id: 'network', group: 'security', titleKey: 'web.settings.network.title', action: 'org.update', load: () => import('./NetworkAccessPage') })
// CTL-13: what is looked for in a text before a model gets it. Whoever may set rules; a personal space can have some too
registerOrgSettingsPage({ id: 'message-rules', group: 'security', titleKey: 'web.settings.messages.title', order: 43.5, action: 'rules.manage', flag: 'cloud.message_rules', load: () => import('./MessageRulesPage') })
// CTL-14: which plugins may be used, and the ones that everybody gets. Whoever may set rules; a personal space can have some too
registerOrgSettingsPage({ id: 'plugins', group: 'security', titleKey: 'web.settings.plugins.title', order: 43.7, action: 'rules.manage', flag: 'cloud.plugin_rules', load: () => import('./PluginsPage') })
// CTL-4: from which addresses the organisation is reached. CTL-9: under whose key its data lies, which goes on while its switch is off. CTL-10: whom an
// installation of its own goes out to. Owners and Admins
registerOrgSettingsPage({ id: 'sign-in-data', group: 'security', titleKey: 'web.settings.signInData.title', order: 44, action: 'org.addresses.manage', flag: 'cloud.ip_list', flagOr: ['cloud.customer_keys'], ofOwnInstallation: true, ownGate: true, load: () => import('./SignInDataPage') })
// SHW-2: the addresses at which apps of workspaces are open to others, and how far people may share
registerOrgSettingsPage({ id: 'previews', group: 'security', titleKey: 'web.settings.previews.title', order: 60, action: 'org.update', flag: 'cloud.previews', load: () => import('./PreviewsPage') })
registerOrgSettingsPage({ id: 'published-pages', group: 'security', titleKey: 'web.settings.publishedPages.title', order: 61, action: 'org.update', flag: 'cloud.published_creations', load: () => import('./PublishedPagesPage') })
// SHW-4: how far people may share a single chat
registerOrgSettingsPage({ id: 'shared-chats', group: 'security', titleKey: 'web.titles.sharedChats', order: 62, action: 'org.update', flag: 'cloud.shared_chats', teamOnly: true, load: () => import('./SharedChatsPage') })
// CLI-7: how far people may let their own chats use folders of their computers
registerOrgSettingsPage({ id: 'own-computers', group: 'security', titleKey: 'web.titles.ownComputers', order: 63, action: 'org.update', flag: 'cloud.local_folder', load: () => import('./OwnComputersPage') })
// SHW-9: the browser's sign-ins at test environments that hold for the whole organisation
registerOrgSettingsPage({ id: 'browser-sign-ins', group: 'security', titleKey: 'web.settings.browserSignIns.title', order: 64, action: 'org.update', flag: 'cloud.org_sign_ins', load: () => import('./BrowserSignInsPage') })
// CLI-4: whether people may reach workspaces with SSH from their own computers
registerOrgSettingsPage({ id: 'ssh', group: 'security', titleKey: 'web.titles.sshAccess', order: 65, action: 'org.update', flag: 'cloud.tunnels', load: () => import('./SshAccessPage') })
// WEB-18. API tokens: owners and admins.
registerOrgSettingsPage({ id: 'api-tokens', group: 'security', titleKey: 'web.settings.apiTokens.title', order: 70, action: 'api_token.service.manage', load: () => import('./ApiTokensPage') })
// Every member sees the plan block; the meters and the daily view need `usage.read` (owners and admins).
registerOrgSettingsPage({ id: 'usage', group: 'usage', titleKey: 'web.settings.usage.title', order: 80, load: () => import('./UsagePage') })
// CTL-11: what agents have done, beside the work of people in the same repositories. Whoever may see the use of the organisation
registerOrgSettingsPage({ id: 'benefit', group: 'usage', titleKey: 'web.benefit.title', order: 85, action: 'usage.read', flag: 'cloud.adoption_numbers', load: () => import('./BenefitPage') })
registerOrgSettingsPage({ id: 'billing', group: 'usage', titleKey: 'web.settings.billing.title', order: 90, action: 'billing.manage', load: () => import('./BillingPage') })
registerOrgSettingsPage({ id: 'audit', group: 'security', titleKey: 'web.settings.audit.title', order: 100, action: 'audit.read', load: () => import('./AuditPage') })
// PLT-18: single sign-on (domains, identity providers, enforcement), owners only (`org.sso.manage`).
registerOrgSettingsPage({ id: 'sso', group: 'people', titleKey: 'web.sso.title', order: 65, action: 'org.sso.manage', load: () => import('./SsoPage') })
registerOrgSettingsPage({ id: 'activity', group: 'usage', titleKey: 'web.settings.activity.title', order: 110, load: () => import('./ActivityPage') })
// SAG-02: the organisation's own knowledge files; every member reads them, owners and admins change them
registerOrgSettingsPage({ id: 'knowledge', group: 'documents', titleKey: 'specs.knowledge.org.title', order: 200, english: true, load: withSpecsStrings(i18n, () => import('../../specs/knowledge/OrgKnowledgePage')) })
// SRC-2: the document systems that knowledge is read through
registerOrgSettingsPage({ id: 'connections', group: 'documents', titleKey: 'web.settings.connections.title', order: 205, action: 'knowledge.connect', english: true, load: withSpecsStrings(i18n, () => import('./ConnectionsPage')) })
// SRC-7: the copies that nobody can read, with the reason
registerOrgSettingsPage({ id: 'unread-files', group: 'documents', titleKey: 'web.settings.unreadFiles.title', order: 206, action: 'knowledge.connect', english: true, load: withSpecsStrings(i18n, () => import('./UnreadFilesPage')) })
// SAG-04: Pause all automations; every member sees whether they run, owners and admins pause and resume them
registerOrgSettingsPage({ id: 'automations', group: 'agents', titleKey: 'specs.automations.org.title', order: 210, aboutAgents: true, english: true, load: withSpecsStrings(i18n, () => import('../../specs/automations/OrgAutomationsPage')) })
// DOR-4: the chat programs from which people start threads, their channels, and whose account is whose. Owners and Admins change it
registerOrgSettingsPage({ id: 'chat-programs', group: 'agents', titleKey: 'web.settings.chatPrograms.title', order: 215, aboutAgents: true, flag: 'cloud.chat_programs', load: withCoworkStrings(i18n, () => import('../../cloud/chat-programs/ChatProgramsPage')) })
// RDY-1: what is new in Studio and opened for the organisation. Every member sees what is on; owners and admins turn it on and off
registerOrgSettingsPage({ id: 'new-parts', group: 'agents', titleKey: 'web.settings.studioParts.title', order: 220, ofStudio: true, english: true, load: withStudioStrings(i18n, () => import('../../studio/parts/PartsPage')) })
// STP-3: how the emails look in which the organisation asks people. Every member sees the designs; owners and admins change them
registerOrgSettingsPage({ id: 'mail-designs', group: 'agents', titleKey: 'web.settings.mailDesigns.title', order: 230, ofStudio: true, gap: 'flw', english: true, load: withStudioStrings(i18n, () => import('../../studio/mail-designs/DesignsPage')) })

export { orgSettingsRegistry }
