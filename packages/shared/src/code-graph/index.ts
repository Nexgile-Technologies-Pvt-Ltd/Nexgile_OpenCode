/**
 * Whether chats get the code graph tools (`nxgraph_*`, CodeGraph): the host keeps code graphs (it says so with
 * `setCodeGraphHost`; packages/server-core/src/services/code-graph), and the person has not turned them off in
 * Settings. Here, apart from the graphs themselves, because the tool lists of both backends and the built-in skill
 * about the tool ask it.
 */
import { loadStoredConfig, saveConfig } from '../config/storage/config-file.ts'

/** Asked at each tool list: null where the host has no code graphs. */
let host: (() => boolean) | null = null

/** The host's code graphs start or stop being available; the function follows a switch that can change meanwhile. */
export function setCodeGraphHost(available: (() => boolean) | null): void {
  host = available
  invalidateToolLists()
}

/** Cached tool lists are built again at each session's next message. */
export function invalidateToolLists(): void {
  // Lazy import to avoid a cycle (config storage ← session-scoped-tools ← here).
  import('../agent/session-scoped-tools.ts').then(m => m.invalidateAllSessionToolsCaches()).catch(() => {})
}

/** Whether this host can keep code graphs at all (the setting is shown only then). */
export function isCodeGraphAvailable(): boolean {
  return host?.() === true
}

/** Settings > App > Code graph. On unless the person turned it off. */
export function getCodeGraphEnabled(): boolean {
  return loadStoredConfig()?.codeGraphEnabled !== false
}

export function setCodeGraphEnabled(enabled: boolean): void {
  const config = loadStoredConfig()
  if (!config) return
  config.codeGraphEnabled = enabled
  saveConfig(config)
  invalidateToolLists()
}

/** Whether a chat is offered the code graph tools now. */
export function isCodeGraphOffered(): boolean {
  return isCodeGraphAvailable() && getCodeGraphEnabled()
}
