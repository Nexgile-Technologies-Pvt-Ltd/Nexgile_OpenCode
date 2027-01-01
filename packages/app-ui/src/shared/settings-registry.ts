/**
 * Settings Registry - Single Source of Truth
 *
 * This file defines all settings pages in one place. All other files that need
 * settings page information should import from here.
 *
 * To add a new settings page:
 * 1. Add an entry to SETTINGS_PAGES below
 * 2. Create the page component in renderer/pages/settings/
 * 3. Add to SETTINGS_PAGE_COMPONENTS in renderer/pages/settings/settings-pages.ts
 * 4. Add icon to SETTINGS_ICONS in renderer/components/icons/SettingsIcons.tsx
 *
 * That's it - types, routes, and validation are derived automatically.
 */

/**
 * Settings page definition
 */
export interface SettingsPageDefinition {
  /** Unique identifier used in routes and navigation */
  id: string
  /** i18n key for display label in settings navigator */
  labelKey: string
  /** i18n key for short description shown in settings navigator */
  descriptionKey: string
  /**
   * A page shown inside another page's section: it keeps its route (links and commands open it),
   * has no row of its own in the settings navigator, and the parent's row stays selected.
   */
  parent?: string
}

/**
 * The canonical list of all settings pages.
 * Order here determines display order in the settings navigator.
 *
 * ADD NEW PAGES HERE - everything else derives from this list.
 *
 * NOTE: labelKey/descriptionKey are i18n translation keys, resolved at render
 * time via t(). Do NOT call i18n.t() here — this module loads before i18n init.
 */
export const SETTINGS_PAGES = [
  { id: 'app' as const, labelKey: 'settings.app.title', descriptionKey: 'settings.app.description' },
  { id: 'ai' as const, labelKey: 'settings.ai.title', descriptionKey: 'settings.ai.description' },
  { id: 'appearance' as const, labelKey: 'settings.appearance.title', descriptionKey: 'settings.appearance.description' },
  { id: 'browser' as const, labelKey: 'settings.browser.title', descriptionKey: 'settings.browser.description' },
  { id: 'input' as const, labelKey: 'settings.input.title', descriptionKey: 'settings.input.description' },
  { id: 'editor' as const, labelKey: 'settings.editor.title', descriptionKey: 'settings.editor.description' },
  { id: 'extensions' as const, labelKey: 'settings.extensions.title', descriptionKey: 'settings.extensions.description' },
  { id: 'workspace' as const, labelKey: 'settings.workspace.title', descriptionKey: 'settings.workspace.description' },
  { id: 'permissions' as const, labelKey: 'settings.permissions.title', descriptionKey: 'settings.permissions.description' },
  { id: 'labels' as const, labelKey: 'settings.labels.title', descriptionKey: 'settings.labels.description' },
  { id: 'modes' as const, labelKey: 'settings.modes.title', descriptionKey: 'settings.modes.description' },
  { id: 'agents' as const, labelKey: 'settings.agents.title', descriptionKey: 'settings.agents.description' },
  { id: 'skills' as const, labelKey: 'settings.skills.title', descriptionKey: 'settings.skills.description' },
  { id: 'slash-commands' as const, labelKey: 'settings.slashCommands.title', descriptionKey: 'settings.slashCommands.description' },
  { id: 'plugins' as const, labelKey: 'settings.plugins.title', descriptionKey: 'settings.plugins.description' },
  { id: 'bring-setup' as const, labelKey: 'settings.bringSetup.title', descriptionKey: 'settings.bringSetup.description' },
  { id: 'hooks' as const, labelKey: 'settings.hooks.title', descriptionKey: 'settings.hooks.description' },
  { id: 'directory' as const, labelKey: 'settings.directory.title', descriptionKey: 'settings.directory.description' },
  { id: 'mcp' as const, labelKey: 'settings.mcp.title', descriptionKey: 'settings.mcp.description' },
  // Opened from MCP Servers (Add MCP): part of that section, not a row of its own
  { id: 'mcp-marketplace' as const, labelKey: 'settings.mcpMarketplace.title', descriptionKey: 'settings.mcpMarketplace.description', parent: 'mcp' as const },
  { id: 'skills-marketplace' as const, labelKey: 'settings.skillsMarketplace.title', descriptionKey: 'settings.skillsMarketplace.description' },
  { id: 'artifacts' as const, labelKey: 'settings.artifacts.title', descriptionKey: 'settings.artifacts.description' },
  { id: 'office' as const, labelKey: 'settings.office.title', descriptionKey: 'settings.office.description' },
  { id: 'account' as const, labelKey: 'settings.account.title', descriptionKey: 'settings.account.description' },
  { id: 'enterprise' as const, labelKey: 'settings.enterprise.title', descriptionKey: 'settings.enterprise.description' },
  { id: 'shortcuts' as const, labelKey: 'settings.shortcuts.title', descriptionKey: 'settings.shortcuts.description' },
  { id: 'output' as const, labelKey: 'settings.output.title', descriptionKey: 'settings.output.description' },
  { id: 'preferences' as const, labelKey: 'settings.preferences.title', descriptionKey: 'settings.preferences.description' },
  { id: 'memory' as const, labelKey: 'settings.memory.title', descriptionKey: 'settings.memory.description' },
  { id: 'threads' as const, labelKey: 'settings.threads.title', descriptionKey: 'settings.threads.description' },
] satisfies readonly SettingsPageDefinition[]

/**
 * Settings subpage type - derived from SETTINGS_PAGES
 * This replaces the manual union type in types.ts
 */
export type SettingsSubpage = (typeof SETTINGS_PAGES)[number]['id']

/**
 * Array of valid settings subpage IDs - for runtime validation
 */
export const VALID_SETTINGS_SUBPAGES: readonly SettingsSubpage[] = SETTINGS_PAGES.map(p => p.id)

/**
 * Type guard to check if a string is a valid settings subpage
 */
export function isValidSettingsSubpage(value: string): value is SettingsSubpage {
  return VALID_SETTINGS_SUBPAGES.includes(value as SettingsSubpage)
}

/**
 * Get settings page definition by ID
 */
export function getSettingsPage(id: SettingsSubpage): SettingsPageDefinition {
  const page = SETTINGS_PAGES.find(p => p.id === id)
  if (!page) throw new Error(`Unknown settings page: ${id}`)
  return page
}

/**
 * The settings navigator row a page belongs to: its parent's for a page shown inside another
 * page's section (MCP Marketplace → MCP Servers), else its own.
 */
export function getSettingsNavigatorPage(id: SettingsSubpage): SettingsSubpage {
  const parent = (SETTINGS_PAGES.find(p => p.id === id) as SettingsPageDefinition | undefined)?.parent
  return parent && isValidSettingsSubpage(parent) ? parent : id
}

/** Pages shown inside the given page's section (for the navigator's search). */
export function getSettingsChildPages(id: SettingsSubpage): readonly SettingsPageDefinition[] {
  return (SETTINGS_PAGES as readonly SettingsPageDefinition[]).filter(p => p.parent === id)
}
