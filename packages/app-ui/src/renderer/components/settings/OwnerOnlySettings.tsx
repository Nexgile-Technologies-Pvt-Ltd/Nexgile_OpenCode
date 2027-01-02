/**
 * A cloud workspace is shared, and what is set for the whole workspace is its owner's to change
 * (RUN-10's lowest role `owner`). Everybody else reads the same pages, so the page says at its top
 * whose those settings are, and their controls are off (`useSettingOff`), so that nobody presses what
 * the server then refuses. Nothing of it on the desktop, where the person is the owner. The Directory
 * and MCP pages leave out the controls themselves and need no line.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useRoleAllows } from '@/host'
import type { SettingsSubpage } from '../../../shared/settings-registry'

/** For each page with settings of the whole workspace: a channel that changes one of them. */
export const WORKSPACE_SETTING_CHANNELS: Partial<Record<SettingsSubpage, string>> = {
  app: RPC_CHANNELS.sandbox.SET_SETTINGS,
  ai: RPC_CHANNELS.settings.SET_INTENT_DETECTION,
  appearance: RPC_CHANNELS.appearance.SET_RICH_TOOL_DESCRIPTIONS,
  input: RPC_CHANNELS.input.SET_PROMPT_SUGGESTIONS,
  workspace: RPC_CHANNELS.workspace.SETTINGS_UPDATE,
  permissions: RPC_CHANNELS.permissions.SET_PRESET,
  modes: RPC_CHANNELS.modes.SAVE,
  agents: RPC_CHANNELS.customAgents.SET_DEFAULT,
  skills: RPC_CHANNELS.skills.SET_OVERRIDE,
  'skills-marketplace': RPC_CHANNELS.skills.MARKETPLACE_INSTALL,
  'slash-commands': RPC_CHANNELS.plugins.COMMANDS_SET_RUN_SLASH_COMMAND,
  plugins: RPC_CHANNELS.plugins.SET_ENABLED,
  hooks: RPC_CHANNELS.hooks.SAVE,
  'bring-setup': RPC_CHANNELS.setupImport.TAKE,
  artifacts: RPC_CHANNELS.artifacts.SET_SETTINGS,
  enterprise: RPC_CHANNELS.telemetry.SET_OTEL_SETTINGS,
  output: RPC_CHANNELS.output.CLEAR,
  preferences: RPC_CHANNELS.preferences.WRITE,
  memory: RPC_CHANNELS.memory.SET_SETTINGS,
  threads: RPC_CHANNELS.threads.SET_SETTINGS,
}

/**
 * Pages on which every row is the whole workspace's. The others (App, AI, Appearance, Input, …) also hold what a person sets for the own
 * browser, and a list to search is no setting: there a row says itself what it changes (`changes`).
 */
const WHOLLY_THE_WORKSPACES: ReadonlySet<SettingsSubpage> = new Set<SettingsSubpage>([
  'workspace', 'permissions', 'modes', 'agents', 'skills', 'slash-commands', 'plugins', 'hooks', 'bring-setup', 'artifacts', 'enterprise', 'preferences', 'memory', 'threads',
])

const SettingsPageContext = React.createContext<SettingsSubpage | null>(null)

/** Around a settings page, wherever it shows (the Settings window, or a page of its own on a phone). */
export function SettingsPageScope({ page, children }: React.PropsWithChildren<{ page: SettingsSubpage }>) {
  return <SettingsPageContext.Provider value={page}>{children}</SettingsPageContext.Provider>
}

const SettingsPartContext = React.createContext<string | undefined>(undefined)

/** Around the rows of a mixed page that all change something of the whole workspace, by the channel `changes`. */
export function WorkspaceSettingsPart({ changes, children }: React.PropsWithChildren<{ changes: string }>) {
  return <SettingsPartContext.Provider value={changes}>{children}</SettingsPartContext.Provider>
}

/** Whether the person may only read a row of Settings: what `changes` calls is refused, or without it what the part or the page it stands on changes. */
export function useSettingOff(changes?: string): boolean {
  const page = React.useContext(SettingsPageContext)
  const part = React.useContext(SettingsPartContext)
  const channel = changes ?? part ?? (page && WHOLLY_THE_WORKSPACES.has(page) ? WORKSPACE_SETTING_CHANNELS[page] : undefined)
  const allowed = useRoleAllows(channel ?? '')
  return channel !== undefined && !allowed
}

/** Under a settings page's title: whose the settings of the whole workspace are. */
export function OwnerOnlyNote() {
  const page = React.useContext(SettingsPageContext)
  const channel = page ? WORKSPACE_SETTING_CHANNELS[page] : undefined
  const allowed = useRoleAllows(channel ?? '')
  const { t } = useTranslation()
  if (!channel || allowed) return null
  return (
    <p className="mt-3 flex items-start gap-2 rounded-lg bg-fill-hover px-3 py-2 text-label-sm text-secondary" data-testid="settings-owner-only">
      <Lock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      {t('settings.ownerOnlyNote')}
    </p>
  )
}
