/**
 * The project settings tabs that each project role sees, in their order. `role-visibility.test.tsx` holds the page's
 * rule (`visibleSettingsTabs`) to this table, and `e2e/specs/specs-projects.e2e.ts` the page in the browser: a new tab
 * is added here once, and the unit test asks for it before the browser tests do.
 */
import type { SpecsRole } from '@nexgile/platform-client'
import type { SettingsTab } from '../paths'

const ADMIN: SettingsTab[] = ['general', 'members', 'parts', 'guests', 'repositories', 'pull-requests', 'drift-checks', 'feedback-form', 'templates', 'terms', 'variants', 'approvals', 'statuses', 'design-categories', 'test-accounts', 'security-contacts', 'standards', 'urgent-fixes', 'requests', 'programmes', 'tickets', 'figma', 'publishing']
const READER: SettingsTab[] = ['members', 'repositories', 'drift-checks', 'templates', 'terms', 'variants', 'approvals', 'statuses', 'security-contacts', 'standards', 'urgent-fixes', 'requests', 'tickets', 'figma', 'publishing']

export const SETTINGS_TABS_BY_ROLE: Record<SpecsRole, SettingsTab[]> = {
  owner: ADMIN,
  admin: ADMIN,
  editor: ['members', 'repositories', 'drift-checks', 'feedback-form', 'templates', 'terms', 'variants', 'approvals', 'statuses', 'security-contacts', 'standards', 'urgent-fixes', 'requests', 'tickets', 'figma', 'publishing'],
  commenter: READER,
  viewer: READER,
}
