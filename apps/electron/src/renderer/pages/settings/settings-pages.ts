/**
 * Settings Page Components Registry
 *
 * Maps settings subpage IDs to their React components.
 * TypeScript enforces that all pages defined in settings-registry have a component here.
 *
 * To add a new settings page:
 * 1. Add to SETTINGS_PAGES in shared/settings-registry.ts
 * 2. Create the page component (e.g., NewSettingsPage.tsx)
 * 3. Add to SETTINGS_PAGE_COMPONENTS below
 * 4. Add icon to SETTINGS_ICONS in components/icons/SettingsIcons.tsx
 */

import type { ComponentType } from 'react'
import type { SettingsSubpage } from '../../../shared/settings-registry'

import AppSettingsPage from './AppSettingsPage'
import AiSettingsPage from './AiSettingsPage'
import AppearanceSettingsPage from './AppearanceSettingsPage'
import InputSettingsPage from './InputSettingsPage'
import EditorSettingsPage from './EditorSettingsPage'
import ExtensionsSettingsPage from './ExtensionsSettingsPage'
import BrowserSettingsPage from './BrowserSettingsPage'
import WorkspaceSettingsPage from './WorkspaceSettingsPage'
import PermissionsSettingsPage from './PermissionsSettingsPage'
import LabelsSettingsPage from './LabelsSettingsPage'
import PluginsSettingsPage from './PluginsSettingsPage'
import SkillsSettingsPage from './SkillsSettingsPage'
import SlashCommandsSettingsPage from './SlashCommandsSettingsPage'
import ModesSettingsPage from './ModesSettingsPage'
import HooksSettingsPage from './HooksSettingsPage'
import DirectorySettingsPage from './DirectorySettingsPage'
import McpServersSettingsPage from './McpServersSettingsPage'
import McpMarketplacePage from './McpMarketplacePage'
import SkillsMarketplacePage from './SkillsMarketplacePage'
import ShortcutsPage from './ShortcutsPage'
import PreferencesPage from './PreferencesPage'
import EnterpriseSettingsPage from './EnterpriseSettingsPage'
import OutputSettingsPage from './OutputSettingsPage'
import AccountSettingsPage from './AccountSettingsPage'
import MemorySettingsPage from './MemorySettingsPage'
import ThreadsSettingsPage from './ThreadsSettingsPage'
import OfficeSettingsPage from './OfficeSettingsPage'

/**
 * Map of settings subpage IDs to their page components.
 * TypeScript will error if a page from SETTINGS_PAGES is missing here.
 */
export const SETTINGS_PAGE_COMPONENTS: Record<SettingsSubpage, ComponentType> = {
  app: AppSettingsPage,
  ai: AiSettingsPage,
  appearance: AppearanceSettingsPage,
  browser: BrowserSettingsPage,
  input: InputSettingsPage,
  editor: EditorSettingsPage,
  extensions: ExtensionsSettingsPage,
  workspace: WorkspaceSettingsPage,
  permissions: PermissionsSettingsPage,
  labels: LabelsSettingsPage,
  modes: ModesSettingsPage,
  hooks: HooksSettingsPage,
  skills: SkillsSettingsPage,
  'slash-commands': SlashCommandsSettingsPage,
  plugins: PluginsSettingsPage,
  directory: DirectorySettingsPage,
  mcp: McpServersSettingsPage,
  'mcp-marketplace': McpMarketplacePage,
  'skills-marketplace': SkillsMarketplacePage,
  shortcuts: ShortcutsPage,
  output: OutputSettingsPage,
  preferences: PreferencesPage,
  enterprise: EnterpriseSettingsPage,
  account: AccountSettingsPage,
  memory: MemorySettingsPage,
  threads: ThreadsSettingsPage,
  office: OfficeSettingsPage,
}

/**
 * Get the component for a settings subpage
 */
export function getSettingsPageComponent(subpage: SettingsSubpage): ComponentType {
  return SETTINGS_PAGE_COMPONENTS[subpage]
}
