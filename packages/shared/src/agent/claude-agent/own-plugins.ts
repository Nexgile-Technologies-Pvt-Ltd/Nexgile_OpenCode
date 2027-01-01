/**
 * CTL-14: the Claude program can have plugins of its own, beside those of the app: what somebody installed with the program itself (`claude plugin install`,
 * such as in the terminal of a workspace), what lies in its skills folder, and what it got from the person's account. Nobody looked at these, and the app
 * does not see what is in them. So where an organisation or a set of rules says which plugins may be used, a chat gets none of them, and they have to come
 * in through the app (docs/cloud/plugin-rules.md). Where nobody says anything, all is as before.
 *
 * Two things keep them out, because on a computer that its company manages the first one may be dropped by the company's own settings of the program:
 * no marketplace is known to it, and each plugin that is found is switched off by its name.
 */
import { join } from 'path'
import type { Options, Settings } from '@anthropic-ai/claude-agent-sdk'
import { discoverClaudePlugins, readClaudeEnabledPlugins, readClaudeInstalledPlugins } from '../../claude-code-sync/discovery.ts'
import { findPluginFolder } from '../../plugins/roots.ts'
import { restrictsPlugins } from '../../plugins/rules.ts'

/** What every query of the Claude program gets in a chat (inside `forChat`), or nothing. */
export function withoutOwnPlugins(workspaceRoot: string | undefined, cwd?: string): { managedSettings?: Settings; settings?: Settings } {
  if (!restrictsPlugins(workspaceRoot)) return {}
  const settingsOf = (folder: string) => ['settings.json', 'settings.local.json'].map((name) => join(folder, '.claude', name))
  const ids = new Set([
    ...readClaudeInstalledPlugins().map(({ id }) => id),
    ...discoverClaudePlugins().map(({ id }) => id),
    ...Object.keys(readClaudeEnabledPlugins()),
    ...(cwd ? settingsOf(cwd).flatMap((file) => Object.keys(readClaudeEnabledPlugins(file))) : []),
  ])
  return { managedSettings: { strictKnownMarketplaces: [] }, settings: { enabledPlugins: Object.fromEntries([...ids].sort().map((id) => [id, false])) } }
}

/** What the live query knows of it: its plugins are fixed when the program starts, so a change starts a new one. */
export const persistentPluginsKey = ({ managedSettings, settings }: Pick<Options, 'managedSettings' | 'settings'>): string =>
  JSON.stringify([managedSettings?.strictKnownMarketplaces ?? null, (typeof settings === 'object' && settings.enabledPlugins) || null])

/** A tool or an agent of such a plugin, in a program that started before the rules came: `mcp__plugin_<plugin>_<server>__<tool>`, `<plugin>:<agent>`. */
export function isOfOwnPlugin(workspaceRoot: string, toolName: string, agentOf: string | undefined): boolean {
  if (!toolName.startsWith('mcp__plugin_') && agentOf === undefined) return false
  return restrictsPlugins(workspaceRoot) && (agentOf === undefined || findPluginFolder(workspaceRoot, agentOf) === undefined)
}
