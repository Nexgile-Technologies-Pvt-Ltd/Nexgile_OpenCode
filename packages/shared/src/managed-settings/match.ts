/**
 * Allow-list matching for managed settings, and the permission levels they leave. Browser-safe and pure.
 *
 * Patterns are globs matched against the whole value, ignoring case:
 * `*` is any run of characters (including `/`), `?` is one character.
 */

import { clampPermissionMode, PERMISSION_MODE_CONFIG, type PermissionMode } from '../agent/mode-types.ts';
import type { ManagedSettings } from './types.ts';

/** The Auto model sentinel (agent/model-router.ts); it resolves to an allowed model each turn. */
const AUTO_MODEL_ID = 'nexgile-auto';

/** Between two patterns of one entry that must both match (CTL-6: what two lists allow together). A control character, so that nobody can type it. */
export const BOTH = '\n';
/** An entry as a person reads it. */
export const shownEntry = (entry: string): string => entry.split(BOTH).join(' + ');

const regexCache = new Map<string, RegExp>();

export function globToRegExp(pattern: string): RegExp {
  let re = regexCache.get(pattern);
  if (!re) {
    const source = pattern
      .trim()
      .split('')
      .map(ch => ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[\\^$.+()|[\]{}]/g, '\\$&'))
      .join('');
    re = new RegExp(`^${source}$`, 'i');
    if (regexCache.size > 1000) regexCache.clear();
    regexCache.set(pattern, re);
  }
  return re;
}

export function matchesGlob(pattern: string, value: string): boolean {
  return pattern.split(BOTH).every(part => globToRegExp(part).test(value.trim()));
}

/** Forms of a model id an allow-list entry may name: as stored, and without the Pi `pi/` prefix. */
function modelIdForms(modelId: string): string[] {
  const id = modelId.trim();
  const forms = [id];
  if (id.toLowerCase().startsWith('pi/')) forms.push(id.slice(3));
  // A picker's 1M context entry (`<model>[1m]`, COW-04) is the model it runs
  if (id.endsWith('[1m]')) forms.push(id.slice(0, -4));
  return forms;
}

/** Whether the organization allows a model. No `allowedModels` key = every model. */
export function isModelAllowed(settings: Pick<ManagedSettings, 'allowedModels'>, modelId: string | null | undefined): boolean {
  const patterns = settings.allowedModels;
  if (!patterns) return true;
  if (!modelId) return false;
  if (modelId === AUTO_MODEL_ID) return patterns.length > 0;
  const forms = modelIdForms(modelId);
  return patterns.some(pattern => forms.some(form => matchesGlob(pattern, form)));
}

/** The models of a list the organization allows (order kept). */
export function filterAllowedModels<T extends string | { id: string }>(settings: Pick<ManagedSettings, 'allowedModels'>, models: readonly T[]): T[] {
  if (!settings.allowedModels) return [...models];
  return models.filter(model => isModelAllowed(settings, typeof model === 'string' ? model : model.id));
}

/**
 * The model of a connection for a chat where nobody chose one: its default model when that one is allowed, else its first allowed one.
 * Undefined when it lists none (or there is no allow-list and no default).
 */
export function allowedModelOf(settings: Pick<ManagedSettings, 'allowedModels'>, connection: { defaultModel?: string; models?: ReadonlyArray<string | { id: string }> }): string | undefined {
  if (connection.defaultModel && isModelAllowed(settings, connection.defaultModel)) return connection.defaultModel;
  return (connection.models ?? []).map(model => typeof model === 'string' ? model : model.id).find(id => isModelAllowed(settings, id));
}

/** What an MCP server allow-list entry is matched against. */
export interface McpServerIdentity {
  /** Source slug (folder name). */
  slug?: string;
  /** Display or server name. */
  name?: string;
  /** URL of an HTTP / SSE server. */
  url?: string;
  /** Command of a local (stdio) server. */
  command?: string;
  args?: readonly string[];
}

function commandLine(server: McpServerIdentity): string | undefined {
  if (!server.command) return undefined;
  return [server.command, ...(server.args ?? [])].join(' ');
}

/** Normalize a URL for matching: no trailing slash. */
function urlForms(url: string): string[] {
  const trimmed = url.trim();
  const noSlash = trimmed.replace(/\/+$/, '');
  return noSlash === trimmed ? [trimmed] : [trimmed, noSlash];
}

/** Whether one allow-list entry matches a server. */
export function mcpServerEntryMatches(entry: string, server: McpServerIdentity): boolean {
  if (entry.includes(BOTH)) return entry.split(BOTH).every(part => mcpServerEntryMatches(part, server));
  const m = entry.trim().match(/^(name|url|command):\s*(.*)$/i);
  const field = m ? m[1]!.toLowerCase() : null;
  const pattern = m ? m[2]! : entry.trim();
  if (!pattern) return false;
  const names = [server.slug, server.name].filter((v): v is string => !!v);
  const urls = server.url ? urlForms(server.url) : [];
  const line = commandLine(server);
  const commands = line ? [line, server.command!] : [];
  const candidates = field === 'name' ? names
    : field === 'url' ? urls
    : field === 'command' ? commands
    : [...names, ...urls, ...commands];
  return candidates.some(value => matchesGlob(pattern, value));
}

/** Whether the organization allows an MCP server. No `allowedMcpServers` key = every server. */
export function isMcpServerAllowed(settings: Pick<ManagedSettings, 'allowedMcpServers'>, server: McpServerIdentity): boolean {
  const entries = settings.allowedMcpServers;
  if (!entries) return true;
  return entries.some(entry => mcpServerEntryMatches(entry, server));
}

/** Why a model may not be used, with the ones that may, or null when the organization allows it. */
export function modelNotAllowedReason(settings: Pick<ManagedSettings, 'allowedModels'>, modelId: string | null | undefined): string | null {
  if (isModelAllowed(settings, modelId)) return null;
  const allowed = settings.allowedModels ?? [];
  const list = allowed.length > 0 ? `Allowed models: ${allowed.map(shownEntry).join(', ')}.` : 'It does not allow any model.';
  const name = modelId?.trim().replace(/^pi\//i, '') || '(none)';
  return `Your organisation does not allow the model "${name}" (managed settings). ${list}`;
}

/** The error shown when a chat would use a model the organization does not allow, or null when it may. */
export function modelNotAllowedMessage(settings: Pick<ManagedSettings, 'allowedModels'>, modelId: string | null | undefined): string | null {
  const reason = modelNotAllowedReason(settings, modelId);
  return reason && `${reason} Pick an allowed model for this chat.`;
}

/** The error for an MCP server the organization does not allow, or null when it may run. */
export function mcpServerNotAllowedMessage(settings: Pick<ManagedSettings, 'allowedMcpServers'>, server: McpServerIdentity): string | null {
  if (isMcpServerAllowed(settings, server)) return null;
  const label = server.name ?? server.slug ?? server.url ?? [server.command, ...(server.args ?? [])].filter(Boolean).join(' ');
  return `Your organisation does not allow the MCP server "${label || 'unknown'}" (managed settings: allowedMcpServers).`;
}

type PermissionLevels = Pick<ManagedSettings, 'allowBypassPermissions' | 'highestPermissionMode'>;

/** Whether the organization lets anything run at this permission level: up to its highest one, and Bypass permissions only where it is not forbidden. */
export function isPermissionModeAllowed(settings: PermissionLevels, mode: PermissionMode): boolean {
  return permittedPermissionMode(settings, mode) === mode;
}

/**
 * The level something runs at that asks for `mode`: the level itself, Auto where the organization forbids Bypass
 * permissions, or its highest level where that is stricter. Auto also works where nobody can answer (tasks,
 * automations): what its reviewer refuses is refused.
 */
export function permittedPermissionMode(settings: PermissionLevels, mode: PermissionMode): PermissionMode {
  const allowed = mode === 'allow-all' && settings.allowBypassPermissions === false ? 'guarded' : mode;
  return settings.highestPermissionMode ? clampPermissionMode(allowed, settings.highestPermissionMode) : allowed;
}

/** What a person hears who chooses a level the organization forbids, or null when it is allowed. */
export function permissionModeNotAllowedMessage(settings: PermissionLevels, mode: PermissionMode): string | null {
  if (isPermissionModeAllowed(settings, mode)) return null;
  const highest = permittedPermissionMode(settings, 'allow-all');
  if (highest === 'guarded') return 'Your organisation does not allow Bypass permissions. Choose Auto or a stricter level.';
  return `Your organisation does not allow more than ${PERMISSION_MODE_CONFIG[highest].displayName} here. Choose that or a stricter level.`;
}
