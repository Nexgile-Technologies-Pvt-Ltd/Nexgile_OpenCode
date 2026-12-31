/**
 * App preference getters and setters stored in config.json.
 *
 * Split out of storage.ts (issue #90); storage.ts re-exports the public names.
 */

import { isSandboxForced, lockedSandboxFieldsIn, normalizeSandboxSettings, ownAllowListView, resolveSandboxSettings, SandboxSettingsLockedError, type SandboxSettings } from '../../sandbox/settings.ts';
import { normalizeThinkingLevel, type ThinkingLevel } from '../../agent/thinking-levels.ts';
import { normalizeBrowserSettings } from '../browser-settings.ts';
import {
  mergeDecisionLayerSettings,
  normalizeDecisionLayerSettings,
  type DecisionLayerSettings,
  type DecisionLayerStoredSettings,
} from '../../decisions/settings.ts';
import { loadConfigDefaults, loadStoredConfig, saveConfig, type OfficeAddinsSettings } from './config-file.ts';
import { getManagedSettings } from '../../managed-settings/loader.ts';
import { artifactsPromptPolicy, normalizeKeepVersions, resolveArtifactsPolicy, type ArtifactsPolicyState } from '../../artifacts/policy.ts';
import type { CodeCompletionSettings } from '@nexgile/protocol';
import { ARTIFACT_TYPES } from '@nexgile/core/types';
import {
  NOTIFICATION_KINDS,
  resolveNotificationTypeSettings,
  type NotificationKind,
  type NotificationTypeSettings,
} from '../notification-types.ts';
import { isValidCommandTimeoutSeconds, resolveCommandTimeoutSeconds } from '../../agent/core/command-timeout.ts';
import { isTerminalProfileId, type TerminalProfileId } from '../../terminal/profiles.ts';
import { normalizeAgentIgnoreSettings, type AgentIgnoreSettings } from '../../ignore/settings.ts';
import { normalizeSpinnerVerbs, type SpinnerVerbsSetting } from '../../sessions/spinner-verbs.ts';
import { isValidSkillListBudget } from '../../skills/skill-list.ts';
import { resetMcpServersEnabledCache } from '../../mcp-config/servers-enabled.ts';
import { getMcpToolSettings, isMcpToolSearchMode, resetMcpToolSettingsCache, type McpToolSettings } from '../../mcp-config/tool-settings.ts';

// Legacy updateApiKey() removed - use setupLlmConnection IPC handler instead.

// Legacy getters/setters removed - use LLM connections instead:
// - getAuthType/setAuthType -> derive from getDefaultLlmConnection()/getLlmConnection()
// - getAnthropicBaseUrl/setAnthropicBaseUrl -> use connection.baseUrl
// - getCustomModel/setCustomModel -> use connection.defaultModel

/**
 * Get whether desktop notifications are enabled.
 * Defaults to true if not set.
 */
export function getNotificationsEnabled(): boolean {
  const config = loadStoredConfig();
  if (config?.notificationsEnabled !== undefined) {
    return config.notificationsEnabled;
  }
  const defaults = loadConfigDefaults();
  return defaults.defaults.notificationsEnabled;
}

/**
 * Set whether desktop notifications are enabled.
 */
export function setNotificationsEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.notificationsEnabled = enabled;
  saveConfig(config);
}

/**
 * Get the on/off state of each notification type ("needs your input", success, failure).
 * A type missing from config.json is on.
 */
export function getNotificationTypeSettings(): NotificationTypeSettings {
  return resolveNotificationTypeSettings(loadStoredConfig()?.notificationTypes);
}

/**
 * Turn one notification type on or off. The other types keep their state.
 */
export function setNotificationTypeEnabled(kind: NotificationKind, enabled: boolean): void {
  if (!NOTIFICATION_KINDS.includes(kind)) throw new Error(`Unknown notification type: ${kind}`);
  const config = loadStoredConfig();
  if (!config) return;
  config.notificationTypes = { ...resolveNotificationTypeSettings(config.notificationTypes), [kind]: enabled };
  saveConfig(config);
}

/**
 * Whether a notification of this type may be shown: desktop notifications are on
 * and this type is on.
 */
export function isNotificationKindEnabled(kind: NotificationKind): boolean {
  return getNotificationsEnabled() && getNotificationTypeSettings()[kind];
}

/**
 * Get whether auto-capitalisation is enabled.
 * Defaults to true if not set.
 */
export function getAutoCapitalisation(): boolean {
  const config = loadStoredConfig();
  if (config?.autoCapitalisation !== undefined) {
    return config.autoCapitalisation;
  }
  const defaults = loadConfigDefaults();
  return defaults.defaults.autoCapitalisation;
}

/**
 * Set whether auto-capitalisation is enabled.
 */
export function setAutoCapitalisation(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.autoCapitalisation = enabled;
  saveConfig(config);
}

/**
 * Get the key combination used to send messages.
 * Defaults to 'enter' if not set.
 */
export function getSendMessageKey(): 'enter' | 'cmd-enter' {
  const config = loadStoredConfig();
  if (config?.sendMessageKey !== undefined) {
    return config.sendMessageKey;
  }
  const defaults = loadConfigDefaults();
  return defaults.defaults.sendMessageKey;
}

/**
 * Set the key combination used to send messages.
 */
export function setSendMessageKey(key: 'enter' | 'cmd-enter'): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.sendMessageKey = key;
  saveConfig(config);
}

/**
 * Get whether spell check is enabled in the input.
 */
export function getSpellCheck(): boolean {
  const config = loadStoredConfig();
  if (config?.spellCheck !== undefined) {
    return config.spellCheck;
  }
  const defaults = loadConfigDefaults();
  return defaults.defaults.spellCheck;
}

/**
 * Set whether spell check is enabled in the input.
 */
export function setSpellCheck(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.spellCheck = enabled;
  saveConfig(config);
}

/**
 * Whether the message box suggests the next message after a reply (Settings → Input →
 * Suggest next message), as Claude Code does. On unless set to false.
 */
export function getPromptSuggestionsEnabled(): boolean {
  return loadStoredConfig()?.promptSuggestions !== false;
}

/**
 * Turn next-message suggestions on or off. Claude chats pick it up when their query next starts.
 */
export function setPromptSuggestionsEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.promptSuggestions = !!enabled;
  saveConfig(config);
}

/**
 * Whether the agent reacts to the person's messages with an emoji its utility model picks
 * (Settings → Input → Agent reactions). On unless set to false.
 */
export function getAgentReactionsEnabled(): boolean {
  return loadStoredConfig()?.agentReactions !== false;
}

/** Turn the agent's emoji reactions on or off. The next message the person sends picks it up. */
export function setAgentReactionsEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.agentReactions = !!enabled;
  saveConfig(config);
}

/**
 * Whether a first message that leaves out something important gets a hint under the box (Settings → Input →
 * Hints for a first message, EVR-6). Off unless set to true: on the desktop this setting is the switch.
 */
export function getPromptHintsEnabled(): boolean {
  return loadStoredConfig()?.promptHints === true;
}

/** Turn the hints for a first message on or off. */
export function setPromptHintsEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.promptHints = !!enabled;
  saveConfig(config);
}

/**
 * Get whether screen should stay awake while sessions are running.
 * Defaults to false if not set.
 */
export function getKeepAwakeWhileRunning(): boolean {
  const config = loadStoredConfig();
  if (config?.keepAwakeWhileRunning !== undefined) {
    return config.keepAwakeWhileRunning;
  }
  const defaults = loadConfigDefaults();
  return defaults.defaults.keepAwakeWhileRunning;
}

/**
 * Set whether screen should stay awake while sessions are running.
 */
export function setKeepAwakeWhileRunning(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.keepAwakeWhileRunning = enabled;
  saveConfig(config);
}

/** Crash reporting consent state. 'unset' means the user has not been asked yet. */
export type CrashReportingConsent = 'granted' | 'denied' | 'unset';

/**
 * Get the user's crash reporting consent (issue #8). Crash reports are opt-in:
 * anything other than an explicit 'granted' means no report leaves the machine.
 */
export function getCrashReportingConsent(): CrashReportingConsent {
  const consent = loadStoredConfig()?.crashReporting?.consent;
  return consent === 'granted' || consent === 'denied' ? consent : 'unset';
}

/** When the user last made their crash reporting choice (epoch ms), if ever. */
export function getCrashReportingDecidedAt(): number | undefined {
  const decidedAt = loadStoredConfig()?.crashReporting?.decidedAt;
  return typeof decidedAt === 'number' ? decidedAt : undefined;
}

/**
 * Record the user's crash reporting choice. Agreeing keeps the install's crash report ID when reports
 * were already on and makes a new random one otherwise; turning them off removes it (DSK-08).
 */
export function setCrashReportingConsent(
  consent: 'granted' | 'denied',
  now: number = Date.now(),
  newId: () => string = () => crypto.randomUUID(),
): void {
  const config = loadStoredConfig();
  if (!config) return;
  const previous = config.crashReporting;
  const installId = consent !== 'granted' ? undefined
    : previous?.consent === 'granted' && isCrashReportId(previous.installId) ? previous.installId
    : newId();
  config.crashReporting = { consent, decidedAt: now, ...(installId ? { installId } : {}) };
  saveConfig(config);
}

const CRASH_REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isCrashReportId(value: unknown): value is string {
  return typeof value === 'string' && CRASH_REPORT_ID.test(value);
}

/**
 * The install's crash report ID while crash reports are on, else undefined (DSK-08). A user who agreed
 * before the ID existed, or whose stored one is not a UUID, gets a new random one here.
 */
export function getCrashReportInstallId(newId: () => string = () => crypto.randomUUID()): string | undefined {
  const config = loadStoredConfig();
  const settings = config?.crashReporting;
  if (!config || settings?.consent !== 'granted') return undefined;
  if (isCrashReportId(settings.installId)) return settings.installId;
  const installId = newId();
  config.crashReporting = { ...settings, installId };
  saveConfig(config);
  return installId;
}

/**
 * Sandbox settings for agent commands and local MCP servers (issue #11), with defaults filled in and,
 * in the cloud, the forced mode applied (RUN-16, `sandbox/settings.ts`).
 */
export function getSandboxSettings(): SandboxSettings {
  return resolveSandboxSettings(loadStoredConfig()?.sandbox);
}

/** What became of an allow-list of the person's own in the cloud (`ownAllowListView`): for the settings page. */
export function getOwnSandboxAllowList(): { own: boolean; notInEffect: string[] } {
  return ownAllowListView(loadStoredConfig()?.sandbox);
}

/**
 * Change some sandbox settings; returns them as they now stand. Invalid domains are dropped.
 * In the cloud a change to `enabled`, `requireSandbox` or `mcpServers` throws `SandboxSettingsLockedError`.
 * `allowedDomains: null` drops the person's own list: the default list again, in the cloud the workspace's whole
 * list, which is the way back after a list of one's own left commands without a host they need.
 */
export function setSandboxSettings(patch: Partial<Record<keyof SandboxSettings, unknown>>): SandboxSettings {
  const locked = lockedSandboxFieldsIn(patch);
  if (locked.length) throw new SandboxSettingsLockedError(locked);
  const config = loadStoredConfig();
  const stored = config?.sandbox && typeof config.sandbox === 'object' ? config.sandbox as Record<string, unknown> : {};
  const dropOwnList = 'allowedDomains' in patch && patch.allowedDomains === null;
  const next = normalizeSandboxSettings({ ...normalizeSandboxSettings(stored), ...patch });
  // Forced mode keeps only what the person set, so an allow-list they never chose stays the workspace's own
  const toStore: Partial<SandboxSettings> = isSandboxForced()
    ? Object.fromEntries(Object.entries(next).filter(([key]) => (key in stored || key in patch) && !(dropOwnList && key === 'allowedDomains')))
    : next;
  if (!config) return resolveSandboxSettings(toStore);
  config.sandbox = toStore;
  saveConfig(config);
  return resolveSandboxSettings(toStore);
}

/**
 * Get whether the app keeps running in the background (tray / menu bar) when
 * its last window is closed, so scheduled automations keep firing.
 * Defaults to true if not set.
 */
export function getKeepRunningInBackground(): boolean {
  return loadStoredConfig()?.keepRunningInBackground ?? true;
}

/**
 * Set whether the app keeps running in the background when its last window is closed.
 */
export function setKeepRunningInBackground(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.keepRunningInBackground = enabled;
  saveConfig(config);
}

/**
 * Get whether scheduled automations (SchedulerTick) are paused app-wide.
 * Defaults to false if not set.
 */
export function getSchedulesPaused(): boolean {
  return loadStoredConfig()?.schedulesPaused ?? false;
}

/**
 * Pause or resume scheduled automations app-wide.
 */
export function setSchedulesPaused(paused: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.schedulesPaused = paused;
  saveConfig(config);
}

/**
 * Get whether rich tool descriptions are enabled.
 * When enabled, all tool calls include intent and display name metadata.
 * Defaults to true if not set.
 */
export function getRichToolDescriptions(): boolean {
  const config = loadStoredConfig();
  if (config?.richToolDescriptions !== undefined) {
    return config.richToolDescriptions;
  }
  return true;
}

/**
 * Set whether rich tool descriptions are enabled.
 */
export function setRichToolDescriptions(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.richToolDescriptions = enabled;
  saveConfig(config);
}

/**
 * Get whether extended prompt cache (1h TTL) is enabled.
 * When enabled, the interceptor upgrades cache_control TTL from 5m to 1h.
 * Defaults to false if not set.
 */
export function getExtendedPromptCache(): boolean {
  const config = loadStoredConfig();
  return config?.extendedPromptCache ?? false;
}

/**
 * Set whether extended prompt cache (1h TTL) is enabled.
 */
export function setExtendedPromptCache(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.extendedPromptCache = enabled;
  saveConfig(config);
}

export type AgentBrowser = 'builtin' | 'chrome';

/**
 * Which browser the agent's browser_tool drives: the built-in one (default) or the user's own Chrome
 * through the Nexgile Code extension (issue #75).
 */
export function getAgentBrowser(): AgentBrowser {
  const config = loadStoredConfig();
  // Settings > Browser > "Use the browser installed on this machine" off: always the built-in one (BRW-01).
  if (!normalizeBrowserSettings(config?.browserSettings).useSystemChrome) return 'builtin';
  return config?.agentBrowser === 'chrome' ? 'chrome' : 'builtin';
}

/** The browser chosen in Settings, whatever "Use the browser installed on this machine" says. */
export function getChosenAgentBrowser(): AgentBrowser {
  return loadStoredConfig()?.agentBrowser === 'chrome' ? 'chrome' : 'builtin';
}

export function setAgentBrowser(browser: AgentBrowser): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.agentBrowser = browser;
  saveConfig(config);
}

/** Pairing token for the Chrome extension, or undefined before the first pairing. */
export function getChromeExtensionToken(): string | undefined {
  const token = loadStoredConfig()?.chromeExtensionToken;
  return typeof token === 'string' && token.length >= 16 ? token : undefined;
}

export function setChromeExtensionToken(token: string): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.chromeExtensionToken = token;
  saveConfig(config);
}

/**
 * Get whether the built-in browser tool is enabled.
 * When disabled, browser_tool is not included in session tools.
 * Defaults to true if not set.
 */
export function getBrowserToolEnabled(): boolean {
  const config = loadStoredConfig();
  if (config?.browserToolEnabled !== undefined) {
    return config.browserToolEnabled;
  }
  const defaults = loadConfigDefaults();
  return defaults.defaults.browserToolEnabled;
}

export const DEFAULT_OFFICE_ADDINS_PORT = 47318;

/** Settings of the Excel/PowerPoint add-ins bridge (off until the user turns it on). */
export function getOfficeAddinsSettings(): Required<Pick<OfficeAddinsSettings, 'enabled' | 'port'>> & Pick<OfficeAddinsSettings, 'workspaceId'> {
  const stored = loadStoredConfig()?.officeAddins;
  const port = typeof stored?.port === 'number' && Number.isInteger(stored.port) && stored.port >= 1024 && stored.port <= 65535
    ? stored.port
    : DEFAULT_OFFICE_ADDINS_PORT;
  return { enabled: stored?.enabled === true, port, workspaceId: stored?.workspaceId || undefined };
}

/** Whether the Office add-ins bridge is turned on (gates the office_* session tools). */
export function getOfficeAddinsEnabled(): boolean {
  return getOfficeAddinsSettings().enabled;
}

/** Update the Office add-ins settings (merged into what is stored). */
export function setOfficeAddinsSettings(patch: Partial<OfficeAddinsSettings>): void {
  const config = loadStoredConfig();
  if (!config) return;
  const current = getOfficeAddinsSettings();
  config.officeAddins = { ...current, ...patch, enabled: patch.enabled ?? current.enabled };
  saveConfig(config);
  // The office_* tools follow the setting: rebuild cached session tool lists.
  import('../../agent/session-scoped-tools.ts').then(m => m.invalidateAllSessionToolsCaches()).catch(() => {});
}

/**
 * Set whether the built-in browser tool is enabled.
 */
export function setBrowserToolEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.browserToolEnabled = enabled;
  saveConfig(config);

  // Clear session tool caches so all sessions pick up the change immediately.
  // Lazy import to avoid circular dependency (storage ← session-scoped-tools ← storage).
  import('../../agent/session-scoped-tools.ts').then(m => m.invalidateAllSessionToolsCaches()).catch(() => {});
}

/**
 * Get whether 1M context window is enabled: the model pickers then offer a 1M context entry
 * (`<model>[1m]`) for Claude models with a 1M window, and only that entry runs with 1M (COW-04).
 * When disabled, the interceptor also strips the context-1m beta header.
 * Defaults to false — the 1M beta requires Anthropic Tier 4+, and enabling it by default
 * causes 400 "Invalid Request" for lower-tier API keys on large contexts (issue #567).
 * Users opt in via AI Settings → Performance → Extended Context (1M).
 */
export function getEnable1MContext(): boolean {
  const config = loadStoredConfig();
  return config?.enable1MContext === true;
}

/**
 * Set whether 1M context window is enabled.
 */
export function setEnable1MContext(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.enable1MContext = enabled;
  saveConfig(config);
}

/**
 * Get the Claude auto-compact window in tokens, or undefined for the SDK default.
 * The SDK compacts near min(window, model limit). Its default is the model's full window, and the
 * CLI runs first-party Opus with 1M even when enable1MContext is off, so a long session re-reads up
 * to ~1M tokens on every call. A smaller window trades more compactions for cheaper calls; subagents
 * inherit it. Only integers the CLI accepts (100K–1M) are returned.
 */
export function getAutoCompactWindow(): number | undefined {
  const value = loadStoredConfig()?.autoCompactWindow;
  return Number.isInteger(value) && value! >= 100_000 && value! <= 1_000_000 ? value : undefined;
}

/** Set the Claude auto-compact window; `null` (or a value outside 100K–1M) restores the SDK default. */
export function setAutoCompactWindow(tokens: number | null): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (tokens !== null && Number.isInteger(tokens) && tokens >= 100_000 && tokens <= 1_000_000) {
    config.autoCompactWindow = tokens;
  } else {
    delete config.autoCompactWindow;
  }
  saveConfig(config);
}

/**
 * The model prompt and verifier hooks ask (MSH-13): the connection's fast model
 * (its utility model, the default) or the session's own model. A global hook's
 * `apiConfigId` names its own.
 */
export const HOOK_MODELS = ['fast', 'session'] as const;

export type HookModel = typeof HOOK_MODELS[number];

export function getHookModel(): HookModel {
  const value = loadStoredConfig()?.hookModel;
  return HOOK_MODELS.includes(value as HookModel) ? (value as HookModel) : 'fast';
}

/** Set the model of prompt and verifier hooks; `null` (or `fast`) is the default. */
export function setHookModel(model: HookModel | null): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (model === 'session') config.hookModel = model;
  else delete config.hookModel;
  saveConfig(config);
}

/**
 * Suggestions while somebody types (SHW-7), as they were set; what nobody set is `undefined`. The desktop app waits until a person turns them on, because
 * they cost money; in the web app the switch of the organisation does that.
 */
export function getCodeCompletion(): Partial<CodeCompletionSettings> {
  const { isOn, connection, model, dayUsd, inComments } = loadStoredConfig()?.codeCompletion ?? {};
  return {
    ...(typeof isOn === 'boolean' ? { isOn } : {}),
    ...(connection && model ? { chosen: { connection, model } } : {}),
    ...(typeof dayUsd === 'number' && dayUsd >= 0 ? { dayUsd } : {}),
    ...(typeof inComments === 'boolean' ? { inComments } : {}),
  };
}

export function setCodeCompletion(changes: Partial<CodeCompletionSettings>): void {
  const config = loadStoredConfig();
  if (!config) return;
  const { chosen, ...rest } = changes;
  const next = { ...config.codeCompletion, ...rest };
  if (chosen) Object.assign(next, chosen);
  else if (chosen === null) {
    delete next.connection;
    delete next.model;
  }
  config.codeCompletion = next;
  saveConfig(config);
}

/**
 * The profile (LLM connection slug) prompt and verifier hooks ask (MSH-17,
 * Settings → Hooks → Model for prompt hooks), or undefined for the task's own.
 * A profile that no longer exists falls back to the task's own.
 */
export function getHookProfile(): string | undefined {
  const config = loadStoredConfig();
  const slug = config?.hookProfile;
  if (typeof slug !== 'string' || !slug) return undefined;
  return config?.llmConnections?.some(connection => connection.slug === slug) ? slug : undefined;
}

/** Set the profile of prompt and verifier hooks; `null` (or empty) is the task's own profile. */
export function setHookProfile(slug: string | null): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (slug) config.hookProfile = slug;
  else delete config.hookProfile;
  saveConfig(config);
}

/** Settings → Hooks → Enable hooks (MSH-17): off stops every hook in every workspace. Default on. */
export function getHooksEnabled(): boolean {
  return loadStoredConfig()?.hooksEnabled !== false;
}

export function setHooksEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (enabled) delete config.hooksEnabled;
  else config.hooksEnabled = false;
  saveConfig(config);
}

/** Settings → Hooks → Log full hook output (MSH-17). Default off. */
export function getHooksVerboseLogging(): boolean {
  return loadStoredConfig()?.hooksVerboseLogging === true;
}

export function setHooksVerboseLogging(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (enabled) config.hooksVerboseLogging = true;
  else delete config.hooksVerboseLogging;
  saveConfig(config);
}

/**
 * What a new chat starts on. `default`: the configured connection, model and effort.
 * `last` is an explicit opt-in to reuse regular chats' last model and effort.
 */
export type NewSessionModelChoice = 'last' | 'default';

export function getNewSessionModelChoice(): NewSessionModelChoice {
  return loadStoredConfig()?.newSessionModelChoice === 'last' ? 'last' : 'default';
}

/** Set what a new chat starts on; `default` also forgets the last choice. */
export function setNewSessionModelChoice(choice: NewSessionModelChoice): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (choice === 'default') {
    config.newSessionModelChoice = 'default';
    delete config.lastSessionChoice;
  } else {
    config.newSessionModelChoice = 'last';
  }
  saveConfig(config);
}

/** The model and effort last chosen (COW-04), as Claude Code's default; the effort also per model. */
export interface LastSessionChoice {
  llmConnection?: string;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  /** The effort last chosen with each model, by model id (Claude Code's `modelSettings`) */
  efforts?: Record<string, ThinkingLevel>;
}

/** The last choice a new chat starts on, or undefined when new chats start on the defaults. */
export function getLastSessionChoice(): LastSessionChoice | undefined {
  const config = loadStoredConfig();
  if (!config || config.newSessionModelChoice !== 'last') return undefined;
  const stored = config.lastSessionChoice;
  if (!stored || typeof stored !== 'object') return undefined;
  const choice: LastSessionChoice = {};
  if (typeof stored.llmConnection === 'string' && stored.llmConnection) choice.llmConnection = stored.llmConnection;
  if (typeof stored.model === 'string' && stored.model) choice.model = stored.model;
  const level = normalizeThinkingLevel(stored.thinkingLevel);
  if (level) choice.thinkingLevel = level;
  const efforts = readEfforts(stored.efforts);
  if (efforts) choice.efforts = efforts;
  return Object.keys(choice).length ? choice : undefined;
}

/** The stored per-model efforts that are still valid, or undefined when none are. */
function readEfforts(stored: unknown): Record<string, ThinkingLevel> | undefined {
  if (!stored || typeof stored !== 'object') return undefined;
  const efforts: Record<string, ThinkingLevel> = {};
  for (const [model, value] of Object.entries(stored as Record<string, unknown>)) {
    const level = normalizeThinkingLevel(value);
    if (model && level) efforts[model] = level;
  }
  return Object.keys(efforts).length ? efforts : undefined;
}

/**
 * Remember what the user just chose in a regular chat, for the next new chat when opted in.
 * A choice on another connection starts the record over: a model
 * or effort only carries over with its connection. An effort chosen `effortFor` a model is also
 * kept for that model, across connections, as Claude Code keeps one per model. Nothing is kept
 * while new chats always start on the defaults.
 */
export function rememberLastSessionChoice(choice: Omit<LastSessionChoice, 'efforts'> & { effortFor?: string }): void {
  const config = loadStoredConfig();
  if (!config || config.newSessionModelChoice !== 'last') return;
  const before: LastSessionChoice = config.lastSessionChoice ?? {};
  const sameConnection = (before.llmConnection ?? undefined) === (choice.llmConnection ?? undefined);
  const next: LastSessionChoice = sameConnection ? { ...before } : (before.efforts ? { efforts: before.efforts } : {});
  if (choice.llmConnection) next.llmConnection = choice.llmConnection; else delete next.llmConnection;
  if ('model' in choice) {
    if (choice.model) next.model = choice.model; else delete next.model;
  }
  if ('thinkingLevel' in choice) {
    const level = normalizeThinkingLevel(choice.thinkingLevel);
    if (level) next.thinkingLevel = level; else delete next.thinkingLevel;
    if (level && choice.effortFor) next.efforts = { ...readEfforts(before.efforts), [choice.effortFor]: level };
  }
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  config.lastSessionChoice = next;
  saveConfig(config);
}

/** Models a subagent can be moved to, cheapest first (the Agent tool's `model` aliases). */
export const SUBAGENT_MODELS = ['haiku', 'sonnet'] as const;

export type SubagentModel = typeof SUBAGENT_MODELS[number];

/**
 * Get the model for Claude subagents whose Agent call names none, or undefined to run them on the
 * session's model (the SDK default). Subagents re-read their context on every step, so running
 * them on the session's model (often Opus) is a large share of a session's cost.
 */
export function getSubagentModel(): SubagentModel | undefined {
  const value = loadStoredConfig()?.subagentModel;
  return SUBAGENT_MODELS.includes(value as SubagentModel) ? value : undefined;
}

/** Set the default subagent model; `null` runs subagents on the session's model. */
export function setSubagentModel(model: SubagentModel | null): void {
  const config = loadStoredConfig();
  if (!config) return;
  if (model && SUBAGENT_MODELS.includes(model)) {
    config.subagentModel = model;
  } else {
    delete config.subagentModel;
  }
  saveConfig(config);
}

/**
 * Settings → Modes → New spec workflow (the Coding Agent's `specDefaultWorkflow`, default "ask"):
 * the workflow a new feature spec follows when the request names none. Read on every turn.
 */
export function getSpecDefaultWorkflow(): 'ask' | 'requirements-first' | 'design-first' | 'quick' {
  const value = loadStoredConfig()?.specDefaultWorkflow;
  return value === 'requirements-first' || value === 'design-first' || value === 'quick' ? value : 'ask';
}

export function setSpecDefaultWorkflow(workflow: 'ask' | 'requirements-first' | 'design-first' | 'quick'): void {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the spec workflow setting: config.json is not initialized');
  if (workflow === 'ask') delete config.specDefaultWorkflow;
  else config.specDefaultWorkflow = workflow;
  saveConfig(config);
}

/**
 * Whether smart intent detection is on (default: true). When on, a message the app reads as
 * a question (`agent/intent.ts`) is answered without changes: in Execute or Guarded mode any
 * change in that turn asks first, and the agent is told to answer rather than act.
 */
export function getIntentDetectionEnabled(): boolean {
  return loadStoredConfig()?.intentDetection !== false;
}

/** Turn smart intent detection on or off. */
export function setIntentDetectionEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.intentDetection = enabled;
  saveConfig(config);
}

/**
 * Settings → Permissions → Always allow mode switch / Always allow sub-tasks (the Coding Agent's
 * `alwaysAllowModeSwitch` and `alwaysAllowSubtasks`, both off by default): `switch_mode`, and
 * `new_task` / `new_parallel_tasks`, run without asking in every permission level. Read on every
 * call, so a change applies to running sessions. See agent/core/delegation-approval.ts.
 */
export function getDelegationAutoApprovals(): { modeSwitch: boolean; subtasks: boolean } {
  const config = loadStoredConfig();
  return { modeSwitch: config?.alwaysAllowModeSwitch === true, subtasks: config?.alwaysAllowSubtasks === true };
}

export function setDelegationAutoApprovals(update: { modeSwitch?: boolean; subtasks?: boolean }): void {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the mode switch and sub-task setting: config.json is not initialized');
  if (typeof update.modeSwitch === 'boolean') config.alwaysAllowModeSwitch = update.modeSwitch;
  if (typeof update.subtasks === 'boolean') config.alwaysAllowSubtasks = update.subtasks;
  saveConfig(config);
}

/** Auto mode's reviewer settings (Settings → Permissions → Auto mode). */
export interface AutoModeSettings {
  /** The reviewer's AI connection (slug); unset: the chat's own. */
  connection?: string;
  /** The reviewer's model on that connection; unset: its default (or the chat's model). */
  model?: string;
  /** How long one check may take before the action asks the person (ms). */
  timeoutMs?: number;
  /** Infrastructure the person trusts, in their own words, shown to the reviewer. */
  environmentNotes: string;
}

export function getAutoModeSettings(): AutoModeSettings {
  const config = loadStoredConfig();
  return {
    ...(typeof config?.autoModeConnection === 'string' && config.autoModeConnection ? { connection: config.autoModeConnection } : {}),
    ...(typeof config?.autoModeModel === 'string' && config.autoModeModel ? { model: config.autoModeModel } : {}),
    ...(typeof config?.autoModeTimeoutMs === 'number' && Number.isFinite(config.autoModeTimeoutMs) ? { timeoutMs: config.autoModeTimeoutMs } : {}),
    environmentNotes: typeof config?.autoModeEnvironmentNotes === 'string' ? config.autoModeEnvironmentNotes : '',
  };
}

/** Save a partial update; `null` or '' clears a choice (back to the chat's own connection or model). */
export function setAutoModeSettings(update: { connection?: string | null; model?: string | null; timeoutMs?: number | null; environmentNotes?: string }): AutoModeSettings {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the auto mode settings: config.json is not initialized');
  if ('connection' in update) {
    if (typeof update.connection === 'string' && update.connection.trim()) config.autoModeConnection = update.connection.trim();
    else delete config.autoModeConnection;
  }
  if ('model' in update) {
    if (typeof update.model === 'string' && update.model.trim()) config.autoModeModel = update.model.trim();
    else delete config.autoModeModel;
  }
  if ('timeoutMs' in update) {
    if (typeof update.timeoutMs === 'number' && Number.isFinite(update.timeoutMs)) config.autoModeTimeoutMs = Math.min(60_000, Math.max(2_000, Math.round(update.timeoutMs)));
    else delete config.autoModeTimeoutMs;
  }
  if (typeof update.environmentNotes === 'string') config.autoModeEnvironmentNotes = update.environmentNotes.slice(0, 2_000);
  saveConfig(config);
  return getAutoModeSettings();
}

/**
 * The live line's words (Claude Code's `spinnerVerbs`): undefined = Claude Code's own list.
 * Settings → Appearance → Working words.
 */
export function getSpinnerVerbsSetting(): SpinnerVerbsSetting | undefined {
  return normalizeSpinnerVerbs(loadStoredConfig()?.spinnerVerbs);
}

/** Save the words (cleaned as `normalizeSpinnerVerbs` does); `null` goes back to Claude Code's list alone. */
export function setSpinnerVerbsSetting(value: SpinnerVerbsSetting | null): SpinnerVerbsSetting | undefined {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the working words: config.json is not initialized');
  const setting = value ? normalizeSpinnerVerbs(value) : undefined;
  if (setting && (setting.mode === 'replace' || setting.verbs.length > 0)) config.spinnerVerbs = setting;
  else delete config.spinnerVerbs;
  saveConfig(config);
  return getSpinnerVerbsSetting();
}

/**
 * Get whether rtk Bash-output compression is enabled.
 * When enabled, the PreToolUse pipeline rewrites Bash commands to their `rtk` equivalents
 * to reduce token consumption on common dev commands (git, ls, grep, test runners, etc.).
 * Defaults to false — opt-in. Requires the `rtk` binary on PATH or bundled with the app.
 * https://github.com/rtk-ai/rtk
 */
export function getRtkEnabled(): boolean {
  const config = loadStoredConfig();
  return config?.rtkEnabled === true;
}

/**
 * Base commands (first word) that are never routed through rtk, from
 * `rtkExcludeCommands` in config.json. Non-strings and blanks are ignored.
 */
export function getRtkExcludeCommands(): string[] {
  const value = loadStoredConfig()?.rtkExcludeCommands;
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map(entry => entry.trim());
}

/**
 * The ignore files the agent honours (`agentIgnoreFiles` / `agentIgnoreGlobalFile`
 * in config.json, see `ignore/settings.ts`). Defaults: `.nexgileignore` and the global file.
 */
export function getAgentIgnoreSettings(): AgentIgnoreSettings {
  const config = loadStoredConfig();
  return normalizeAgentIgnoreSettings({ files: config?.agentIgnoreFiles, globalFile: config?.agentIgnoreGlobalFile });
}

/** Update the agent ignore settings (each field optional) and return the normalized result. */
export function setAgentIgnoreSettings(patch: { files?: unknown; globalFile?: unknown }): AgentIgnoreSettings {
  const config = loadStoredConfig();
  if (!config) {
    throw new Error('Cannot save agent ignore settings: config.json is not initialized');
  }
  const current = normalizeAgentIgnoreSettings({ files: config.agentIgnoreFiles, globalFile: config.agentIgnoreGlobalFile });
  const next = normalizeAgentIgnoreSettings({
    files: patch.files !== undefined ? patch.files : current.files,
    globalFile: typeof patch.globalFile === 'boolean' ? patch.globalFile : current.globalFile,
  });
  config.agentIgnoreFiles = next.files;
  config.agentIgnoreGlobalFile = next.globalFile;
  saveConfig(config);
  return next;
}

/**
 * Set whether rtk Bash-output compression is enabled.
 */
export function setRtkEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) return;
  config.rtkEnabled = enabled;
  saveConfig(config);
}

/**
 * Get the terminal command timeout (KR-44) in seconds: how long one agent shell command may run
 * before it is stopped, or `null` when the user switched the limit off. Unset means the default
 * (2 minutes). Read on every tool call, so a change applies to running sessions.
 * See `agent/core/command-timeout.ts` for how each backend enforces it.
 */
export function getTerminalCommandTimeoutSeconds(): number | null {
  return resolveCommandTimeoutSeconds(loadStoredConfig()?.terminalCommandTimeoutSeconds);
}

/**
 * Set the terminal command timeout: 1–600 seconds, or `null` to switch the limit off.
 * Throws on anything else, so a bad value is never silently replaced by the default.
 */
export function setTerminalCommandTimeoutSeconds(seconds: number | null): void {
  if (seconds !== null && !isValidCommandTimeoutSeconds(seconds)) {
    throw new Error(`Invalid terminal command timeout: ${seconds}. Use a whole number of seconds from 1 to 600, or null for no limit.`);
  }
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the terminal command timeout: config.json is not initialized');
  // 0 = off, so "unset" can keep meaning the default.
  config.terminalCommandTimeoutSeconds = seconds ?? 0;
  saveConfig(config);
}

/**
 * Whether the model may run your slash commands with `run_slash_command` (MSH-11, the Coding
 * Agent's "Enable model-initiated slash commands"). On unless switched off: OpenCode offered the
 * tool before the switch existed (MSH-10). Read on every call, so a change applies to running sessions.
 */
export function getRunSlashCommandEnabled(): boolean {
  return loadStoredConfig()?.runSlashCommand !== false;
}

export function setRunSlashCommandEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the slash command setting: config.json is not initialized');
  config.runSlashCommand = !!enabled;
  saveConfig(config);
}

/** Settings → Artifacts (ART-14): artifacts on at all, and made unasked when a page beats text. */
export interface ArtifactsSettings {
  enabled: boolean;
  autoCreate: boolean;
  /** Pages may ask for their capabilities (ART-45: save themselves, offer files). Off refuses every call with `disabled`. */
  capabilities: boolean;
  /** ART-76: pages may ask the model (`ai`). */
  ai: boolean;
  /** ART-20: the agent's one look at each visual artifact it makes. */
  renderCheck: boolean;
  /** ART-35: types turned off in Types allowed. */
  typesOff: import('@nexgile/core/types').ArtifactType[];
  /** ART-35: Keep versions, 50 or 20; null keeps all the store keeps. */
  keepVersions: number | null;
  /** ART-35: gallery thumbnails are drawn. */
  thumbnails: boolean;
}

/** config.json `artifacts`; unset reads as on, on and on. */
export function getArtifactsSettings(): ArtifactsSettings {
  const stored = loadStoredConfig()?.artifacts;
  return {
    enabled: stored?.enabled !== false,
    autoCreate: stored?.autoCreate !== false,
    capabilities: stored?.capabilities !== false,
    ai: stored?.ai !== false,
    renderCheck: stored?.renderCheck !== false,
    typesOff: Array.isArray(stored?.typesOff) ? ARTIFACT_TYPES.filter((type) => stored!.typesOff!.includes(type)) : [],
    keepVersions: normalizeKeepVersions(stored?.keepVersions),
    thumbnails: stored?.thumbnails !== false,
  };
}

/**
 * The artifacts policy in force (ART-37): the person's switches with the organisation's managed
 * values over them. Read on every call, so a change (Settings, a policy refresh) applies at once.
 */
export function getArtifactsPolicyState(): ArtifactsPolicyState {
  return resolveArtifactsPolicy(getArtifactsSettings(), getManagedSettings().artifacts);
}

/** ART-45: page capabilities are on when artifacts are, and some capability may be granted. */
export function getArtifactCapabilitiesEnabled(): boolean {
  return getArtifactsPolicyState().capabilities.length > 0;
}

export function setArtifactsSettings(patch: Partial<ArtifactsSettings>): ArtifactsSettings {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the artifact settings: config.json is not initialized');
  config.artifacts = {
    ...config.artifacts,
    ...(patch.enabled !== undefined ? { enabled: !!patch.enabled } : {}),
    ...(patch.autoCreate !== undefined ? { autoCreate: !!patch.autoCreate } : {}),
    ...(patch.capabilities !== undefined ? { capabilities: !!patch.capabilities } : {}),
    ...(patch.ai !== undefined ? { ai: !!patch.ai } : {}),
    ...(patch.renderCheck !== undefined ? { renderCheck: !!patch.renderCheck } : {}),
    ...(patch.typesOff !== undefined ? { typesOff: ARTIFACT_TYPES.filter((type) => (patch.typesOff ?? []).includes(type)) } : {}),
    ...(patch.keepVersions !== undefined ? { keepVersions: normalizeKeepVersions(patch.keepVersions) } : {}),
    ...(patch.thumbnails !== undefined ? { thumbnails: !!patch.thumbnails } : {}),
  };
  saveConfig(config);
  return getArtifactsSettings();
}

/**
 * The prompt's artifact policy (ART-14): `off` when artifacts are turned off (by the person or
 * the organisation, ART-37), else `auto` or `on_request` from Create artifacts automatically. `projectAutoCreate` is a project's own choice
 * (ART-35's per-project override); undefined inherits the app's.
 */
export function getArtifactsPolicy(projectAutoCreate?: boolean): import('../../prompts/artifacts-section.ts').ArtifactsPolicy {
  return artifactsPromptPolicy(getArtifactsPolicyState(), projectAutoCreate);
}

/**
 * Settings → Skills → Run commands in skills and commands (SKL-07): the `` !`cmd` `` lines and
 * ```` ```! ```` blocks of a skill or command run before the agent reads it. Unset reads as on.
 */
export function getSkillShellEnabled(): boolean {
  return loadStoredConfig()?.skillShellEnabled !== false;
}

export function setSkillShellEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the skill command setting: config.json is not initialized');
  config.skillShellEnabled = !!enabled;
  saveConfig(config);
}

/**
 * Settings → Skills → Suggest skills from my work (SKL-08): after a task, the agent may
 * suggest a new skill, or a fix to one it used, for the person to review. Unset reads as on.
 */
export function getSkillSuggestionsEnabled(): boolean {
  return loadStoredConfig()?.skillSuggestionsEnabled !== false;
}

export function setSkillSuggestionsEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the skill suggestions setting: config.json is not initialized');
  config.skillSuggestionsEnabled = !!enabled;
  saveConfig(config);
}

/** The default terminal profile (#32), or null for "Automatic". An unknown stored id counts as Automatic. */
export function getDefaultTerminalProfileId(): TerminalProfileId | null {
  const stored = loadStoredConfig()?.defaultTerminalProfile;
  return isTerminalProfileId(stored) ? stored : null;
}

/** Set the default terminal profile; null switches back to "Automatic". Throws on an unknown id. */
export function setDefaultTerminalProfileId(id: TerminalProfileId | null): void {
  if (id !== null && !isTerminalProfileId(id)) throw new Error(`Unknown terminal profile: ${String(id)}`);
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the default terminal profile: config.json is not initialized');
  if (id === null) delete config.defaultTerminalProfile;
  else config.defaultTerminalProfile = id;
  saveConfig(config);
}

/**
 * Decision layer (Jev / TypeSafe System One) settings with defaults applied.
 * Off by default; the `enabled` switch is the only master gate.
 * See `src/decisions/settings.ts` for the shape and `src/decisions/resolve.ts` for how it is used.
 */
export function getDecisionLayerSettings(): DecisionLayerSettings {
  const config = loadStoredConfig();
  return normalizeDecisionLayerSettings(config?.decisionLayer);
}

/**
 * Merge a settings patch (features merge key-wise; `null` clears an optional
 * string) and persist. Returns the normalized result.
 */
export function setDecisionLayerSettings(patch: Partial<Record<keyof DecisionLayerStoredSettings, unknown>>): DecisionLayerSettings {
  const config = loadStoredConfig();
  if (!config) {
    // Unlike the void rtk setter, callers display the returned value — do not
    // pretend a write happened.
    throw new Error('Cannot save decision model settings: config.json is not initialized');
  }
  config.decisionLayer = mergeDecisionLayerSettings(config.decisionLayer, patch);
  saveConfig(config);
  return normalizeDecisionLayerSettings(config.decisionLayer);
}

/**
 * Get persisted Git Bash path (Windows only).
 * Used to set CLAUDE_CODE_GIT_BASH_PATH for the SDK subprocess.
 */
export function getGitBashPath(): string | undefined {
  const config = loadStoredConfig();
  return config?.gitBashPath;
}

/**
 * Set Git Bash path (Windows only).
 * Persists to config so it survives app restarts.
 * Returns false if the config could not be loaded (path not persisted).
 */
export function setGitBashPath(path: string): boolean {
  const config = loadStoredConfig();
  if (!config) {
    console.warn('[storage] Failed to persist Git Bash path: config could not be loaded');
    return false;
  }
  config.gitBashPath = path;
  saveConfig(config);
  return true;
}

/**
 * Clear persisted Git Bash path (Windows only).
 * Used when the stored path is stale or invalid.
 */
export function clearGitBashPath(): void {
  const config = loadStoredConfig();
  if (!config || !config.gitBashPath) return;
  delete config.gitBashPath;
  saveConfig(config);
}

/**
 * The "Skill list size" (Settings → Skills, SKL-05): the most characters the skill list may take
 * in each request, or `null` for automatic (about 1% of the model's context window, at least
 * 4,000). Read for every message, so a change applies to running sessions.
 */
export function getSkillListBudget(): number | null {
  const stored = loadStoredConfig()?.skillListBudget;
  return isValidSkillListBudget(stored) ? stored : null;
}

/** Set the skill list size: a whole number from 2,000 to 200,000, or `null` for automatic. */
export function setSkillListBudget(budget: number | null): void {
  if (budget !== null && !isValidSkillListBudget(budget)) {
    throw new Error(`Invalid skill list size: ${budget}. Use a whole number from 2,000 to 200,000, or null for automatic.`);
  }
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the skill list size: config.json is not initialized');
  if (budget === null) delete config.skillListBudget;
  else config.skillListBudget = budget;
  saveConfig(config);
}

/**
 * Turn MCP servers on or off app-wide (Settings → MCP Servers → Enable MCP Servers, MCP-04).
 * Read with `isMcpServersEnabled` (mcp-config/servers-enabled.ts).
 */
export function setMcpServersEnabled(enabled: boolean): void {
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save Enable MCP Servers: config.json is not initialized');
  config.mcpEnabled = enabled;
  saveConfig(config);
  resetMcpServersEnabledCache();
}

/**
 * Change the MCP tool settings (Settings → MCP Servers, MCP-09): Load tools when needed, Call MCP
 * tools as code, Enable MCP Server Creation. Read with `getMcpToolSettings`
 * (mcp-config/tool-settings.ts). Returns the settings now in effect.
 */
export function setMcpToolSettings(patch: Partial<McpToolSettings>): McpToolSettings {
  if (patch.toolSearch !== undefined && !isMcpToolSearchMode(patch.toolSearch)) {
    throw new Error(`Invalid Load tools when needed value: ${String(patch.toolSearch)}. Use auto, on or off.`);
  }
  for (const key of ['toolScripting', 'serverCreation'] as const) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean') throw new Error(`${key} must be true or false`);
  }
  const config = loadStoredConfig();
  if (!config) throw new Error('Cannot save the MCP tool settings: config.json is not initialized');
  if (patch.toolSearch !== undefined) {
    if (patch.toolSearch === 'auto') delete config.mcpToolSearch;
    else config.mcpToolSearch = patch.toolSearch;
  }
  if (patch.toolScripting !== undefined) {
    if (patch.toolScripting) config.mcpToolScripting = true;
    else delete config.mcpToolScripting;
  }
  if (patch.serverCreation !== undefined) {
    if (patch.serverCreation) config.mcpServerCreation = true;
    else delete config.mcpServerCreation;
  }
  saveConfig(config);
  resetMcpToolSettingsCache();
  return getMcpToolSettings();
}
