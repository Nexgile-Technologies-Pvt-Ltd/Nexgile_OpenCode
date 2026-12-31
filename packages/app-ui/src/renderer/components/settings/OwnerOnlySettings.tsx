/**
 * A cloud workspace is shared, and what is set for the whole workspace is its owner's to change
 * (RUN-10's lowest role `owner`). Everybody else reads the same pages, so the page says at its top
 * whose those settings are, before a change is refused. Nothing on the desktop, where the person is
 * the owner. The Directory and MCP pages leave out the controls themselves and need no line; the AI
 * page does so for its connections only, not for how chats run.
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

const SettingsPageContext = React.createContext<SettingsSubpage | null>(null)

/** Around a settings page, wherever it shows (the Settings window, or a page of its own on a phone). */
export function SettingsPageScope({ page, children }: React.PropsWithChildren<{ page: SettingsSubpage }>) {
  return <SettingsPageContext.Provider value={page}>{children}</SettingsPageContext.Provider>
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
