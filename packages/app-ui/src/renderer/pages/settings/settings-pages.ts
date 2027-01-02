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

import { createElement, Suspense, type ComponentType } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { PartLoading } from '@/components/ui/part-loading'
import type { SettingsSubpage } from '../../../shared/settings-registry'

/**
 * Each page is its own chunk, loaded when it is first opened, so the settings pages
 * (about 400 KB) stay out of the app's startup code (apps/electron/quality/budgets.json).
 */
function lazyPage(load: () => Promise<{ default: ComponentType }>): ComponentType {
  const Page = lazyPart(load)
  function LazySettingsPage() {
    return createElement(Suspense, { fallback: createElement(PartLoading, { 'data-settings-page-loading': '' }) }, createElement(Page))
  }
  return LazySettingsPage
}

const AppSettingsPage = lazyPage(() => import('./AppSettingsPage'))
const AiSettingsPage = lazyPage(() => import('./AiSettingsPage'))
const AppearanceSettingsPage = lazyPage(() => import('./AppearanceSettingsPage'))
const InputSettingsPage = lazyPage(() => import('./InputSettingsPage'))
const EditorSettingsPage = lazyPage(() => import('./EditorSettingsPage'))
const ExtensionsSettingsPage = lazyPage(() => import('./ExtensionsSettingsPage'))
const BrowserSettingsPage = lazyPage(() => import('./BrowserSettingsPage'))
const WorkspaceSettingsPage = lazyPage(() => import('./WorkspaceSettingsPage'))
const PermissionsSettingsPage = lazyPage(() => import('./PermissionsSettingsPage'))
const LabelsSettingsPage = lazyPage(() => import('./LabelsSettingsPage'))
const PluginsSettingsPage = lazyPage(() => import('./PluginsSettingsPage'))
const SkillsSettingsPage = lazyPage(() => import('./SkillsSettingsPage'))
const SlashCommandsSettingsPage = lazyPage(() => import('./SlashCommandsSettingsPage'))
const ModesSettingsPage = lazyPage(() => import('./ModesSettingsPage'))
const AgentsSettingsPage = lazyPage(() => import('./AgentsSettingsPage'))
const HooksSettingsPage = lazyPage(() => import('./HooksSettingsPage'))
const BringSetupPage = lazyPage(() => import('./BringSetupPage'))
const DirectorySettingsPage = lazyPage(() => import('./DirectorySettingsPage'))
const McpServersSettingsPage = lazyPage(() => import('./McpServersSettingsPage'))
const McpMarketplacePage = lazyPage(() => import('./McpMarketplacePage'))
const SkillsMarketplacePage = lazyPage(() => import('./SkillsMarketplacePage'))
const ShortcutsPage = lazyPage(() => import('./ShortcutsPage'))
const PreferencesPage = lazyPage(() => import('./PreferencesPage'))
const EnterpriseSettingsPage = lazyPage(() => import('./EnterpriseSettingsPage'))
const OutputSettingsPage = lazyPage(() => import('./OutputSettingsPage'))
const AccountSettingsPage = lazyPage(() => import('./AccountSettingsPage'))
const MemorySettingsPage = lazyPage(() => import('./MemorySettingsPage'))
const ThreadsSettingsPage = lazyPage(() => import('./ThreadsSettingsPage'))
const OfficeSettingsPage = lazyPage(() => import('./OfficeSettingsPage'))
const ArtifactsSettingsPage = lazyPage(() => import('./ArtifactsSettingsPage'))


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
  agents: AgentsSettingsPage,
  hooks: HooksSettingsPage,
  'bring-setup': BringSetupPage,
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
  artifacts: ArtifactsSettingsPage,
}

/**
 * Get the component for a settings subpage
 */
export function getSettingsPageComponent(subpage: SettingsSubpage): ComponentType {
  return SETTINGS_PAGE_COMPONENTS[subpage]
}
