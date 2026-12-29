/** The groups in which a project's settings are listed: each tab stands in one, and a group without a tab is not shown. */
import type { SettingsTab } from '../paths'

export interface SettingsTabGroup {
  id: string
  titleKey: string
  tabs: readonly SettingsTab[]
}

export const SETTINGS_TAB_GROUPS: readonly SettingsTabGroup[] = [
  { id: 'basics', titleKey: 'specs.project.settings.group.basics', tabs: ['general', 'statuses', 'programmes', 'requests'] },
  { id: 'people', titleKey: 'specs.project.settings.group.people', tabs: ['members', 'parts', 'guests', 'approvals', 'urgent-fixes', 'security-contacts'] },
  { id: 'documents', titleKey: 'specs.project.settings.group.documents', tabs: ['templates', 'terms', 'variants', 'design-categories', 'standards'] },
  { id: 'code', titleKey: 'specs.project.settings.group.code', tabs: ['repositories', 'pull-requests', 'drift-checks', 'test-accounts'] },
  { id: 'systems', titleKey: 'specs.project.settings.group.systems', tabs: ['tickets', 'publishing', 'figma', 'feedback-form'] },
]

/** The groups with only the tabs that are `shown`. */
export const groupsOf = (shown: readonly SettingsTab[]): SettingsTabGroup[] =>
  SETTINGS_TAB_GROUPS.map((group) => ({ ...group, tabs: group.tabs.filter((tab) => shown.includes(tab)) })).filter((group) => group.tabs.length > 0)

/** What each tab is called. */
export const SETTINGS_TAB_KEYS: Record<SettingsTab, string> = {
  general: 'specs.project.settings.general',
  members: 'specs.project.settings.members',
  parts: 'specs.areas.title',
  guests: 'specs.guests.title',
  repositories: 'specs.project.settings.repositories',
  'pull-requests': 'specs.project.settings.pullRequests',
  'drift-checks': 'specs.project.settings.driftChecks',
  'feedback-form': 'specs.project.settings.feedbackForm',
  templates: 'specs.project.settings.templates',
  terms: 'specs.project.settings.terms',
  variants: 'specs.variants.title',
  approvals: 'specs.project.settings.approvals',
  statuses: 'specs.project.settings.statuses',
  'design-categories': 'specs.project.settings.designCategories',
  'test-accounts': 'specs.project.settings.testAccounts',
  'security-contacts': 'specs.project.settings.securityContacts',
  standards: 'specs.standards.title',
  'urgent-fixes': 'specs.project.settings.urgentFixes',
  requests: 'specs.project.settings.requests',
  programmes: 'specs.programmes.title',
  tickets: 'specs.project.settings.tickets',
  figma: 'specs.figma.title',
  publishing: 'specs.publishing.settings.tab',
}
