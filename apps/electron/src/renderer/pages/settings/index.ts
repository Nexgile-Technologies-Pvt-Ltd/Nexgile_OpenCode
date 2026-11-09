/**
 * Settings Pages
 *
 * All pages that appear under the settings navigator.
 */

export { default as SettingsNavigator } from './SettingsNavigator'
export { default as AppSettingsPage, meta as AppSettingsMeta } from './AppSettingsPage'
export { default as AiSettingsPage, meta as AiSettingsMeta } from './AiSettingsPage'
export { default as AppearanceSettingsPage, meta as AppearanceMeta } from './AppearanceSettingsPage'
export { default as InputSettingsPage, meta as InputMeta } from './InputSettingsPage'
export { default as WorkspaceSettingsPage, meta as WorkspaceSettingsMeta } from './WorkspaceSettingsPage'
export { default as PermissionsSettingsPage, meta as PermissionsMeta } from './PermissionsSettingsPage'
export { default as LabelsSettingsPage, meta as LabelsMeta } from './LabelsSettingsPage'
export { default as PluginsSettingsPage, meta as PluginsMeta } from './PluginsSettingsPage'
export { default as DirectorySettingsPage, meta as DirectoryMeta } from './DirectorySettingsPage'
export { default as ShortcutsPage, meta as ShortcutsMeta } from './ShortcutsPage'
export { default as PreferencesPage, meta as PreferencesMeta } from './PreferencesPage'
export { default as OfficeSettingsPage, meta as OfficeSettingsMeta } from './OfficeSettingsPage'
export { default as EditorSettingsPage, meta as EditorSettingsMeta } from './EditorSettingsPage'
export { default as ExtensionsSettingsPage, meta as ExtensionsSettingsMeta } from './ExtensionsSettingsPage'
export { default as EnterpriseSettingsPage, meta as EnterpriseSettingsMeta } from './EnterpriseSettingsPage'
export { default as OutputSettingsPage, meta as OutputSettingsMeta } from './OutputSettingsPage'
export { default as AccountSettingsPage, meta as AccountSettingsMeta } from './AccountSettingsPage'
export { default as MemorySettingsPage, meta as MemoryMeta } from './MemorySettingsPage'

// Re-export types
export type { DetailsPageMeta } from '@/lib/navigation-registry'
