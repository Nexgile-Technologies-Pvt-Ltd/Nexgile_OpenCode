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
