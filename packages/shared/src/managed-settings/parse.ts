/**
 * Turn the raw values of one policy source (a JSON file, a macOS plist, the
 * Windows registry) into validated managed settings. Browser-safe.
 *
 * Key names are matched without regard to case, so `DefaultPermissionMode`
 * (registry, plist convention) and `defaultPermissionMode` (JSON) both work.
 * A value that cannot be used is dropped and reported as a problem; the other
 * keys still apply.
 */

import { parsePermissionMode } from '../agent/mode-types.ts';
import { parseSkillsPolicy } from '../skills/skills-policy.ts';
import { isManagedArtifactsPolicySet, parseManagedArtifactsPolicy } from '../artifacts/policy.ts';
import type {
  AppUpdates,
  ManagedSettingKey,
  ManagedSettings,
  ManagedSettingsProblem,
  ManagedSteeringDocument,
  UpdateChannel,
} from './types.ts';
import { MANAGED_SETTING_KEYS, UPDATE_CHANNELS } from './types.ts';

export interface ParsedManagedSettings {
  settings: ManagedSettings;
  problems: ManagedSettingsProblem[];
}

const MAX_LIST_ITEMS = 500;
const MAX_STEERING_DOCUMENTS = 100;
const MAX_STEERING_BYTES = 256 * 1024;

/** Values of a registry subkey or plist dictionary used as a list: ordered by numeric name, then by name. */
function objectValues(value: Record<string, unknown>): unknown[] {
  return Object.keys(value)
    .sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.localeCompare(b);
    })
    .map(k => value[k]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A list of strings from an array, a registry/plist list (object), a
 * REG_MULTI_SZ (array) or a single string (one item; a JSON array in a string
 * is accepted too, since some MDM tools only offer string fields).
 */
function stringList(value: unknown): string[] | null {
  let items: unknown[];
  if (Array.isArray(value)) items = value;
  else if (isRecord(value)) items = objectValues(value);
  else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) items = parsed;
        else return null;
      } catch {
        return null;
      }
    } else {
      items = trimmed ? [trimmed] : [];
    }
  } else return null;
  if (!items.every(item => typeof item === 'string')) return null;
  const cleaned = (items as string[]).map(item => item.trim()).filter(Boolean);
  return Array.from(new Set(cleaned)).slice(0, MAX_LIST_ITEMS);
}

function steeringDocuments(value: unknown): ManagedSteeringDocument[] | null {
  const docs: ManagedSteeringDocument[] = [];
  const add = (name: string | undefined, content: unknown) => {
    if (typeof content !== 'string' || !content.trim()) return;
    docs.push({ name: name ?? `team-${docs.length + 1}`, content: content.slice(0, MAX_STEERING_BYTES) });
  };
  if (typeof value === 'string') {
    add(undefined, value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      if (isRecord(item)) add(typeof item.name === 'string' && item.name.trim() ? item.name.trim() : undefined, item.content);
      else add(undefined, item);
    }
  } else if (isRecord(value)) {
    // Registry subkey / plist dictionary: value name = steering name (numeric names get the default name).
    for (const key of Object.keys(value).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      add(/^\d+$/.test(key) ? undefined : key, value[key]);
    }
  } else {
    return null;
  }
  return docs.slice(0, MAX_STEERING_DOCUMENTS);
}

function updateChannel(value: unknown): UpdateChannel | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (v === 'latest' || v === 'release') return 'stable';
  return (UPDATE_CHANNELS as readonly string[]).includes(v) ? v as UpdateChannel : null;
}

/** A switch: a JSON or plist boolean, a registry REG_DWORD (0 or 1), or the same as text. */
function onOff(value: unknown): boolean | null {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : value;
  if (v === false || v === 0 || v === 'false' || v === '0' || v === 'off') return false;
  if (v === true || v === 1 || v === 'true' || v === '1' || v === 'on') return true;
  return null;
}

/** `automatic` or `off`; a switch is understood too. */
function appUpdates(value: unknown): AppUpdates | null {
  if (typeof value === 'string' && value.trim().toLowerCase() === 'automatic') return 'automatic';
  const on = onOff(value);
  return on === null ? null : on ? 'automatic' : 'off';
}

/** Canonical key for a raw key name (case-insensitive, `_`/`-` ignored), or null. */
export function canonicalManagedKey(raw: string): ManagedSettingKey | null {
  const flat = raw.replace(/[_\-\s]/g, '').toLowerCase();
  return MANAGED_SETTING_KEYS.find(k => k.toLowerCase() === flat) ?? null;
}

/** What a policy may hold beside settings: a profile's own fields and notes for its reader. */
function isNoSetting(rawKey: string): boolean {
  return /^(payload|\$|_|\/\/|#|comment$)/i.test(rawKey.trim());
}

/**
 * Validate the raw values of one policy source. An unknown key sets nothing and
 * is named as a problem: a misspelled allow-list must not look as if it held.
 */
export function parseManagedSettings(raw: unknown, location: string): ParsedManagedSettings {
  const settings: ManagedSettings = {};
  const problems: ManagedSettingsProblem[] = [];
  if (!isRecord(raw)) {
    if (raw !== undefined && raw !== null) problems.push({ location, message: 'The policy is not a set of key/value pairs.' });
    return { settings, problems };
  }
  const problem = (key: string, message: string) => problems.push({ location, key, message });

  // ART-37: `artifacts` as one object, and/or flat keys `artifacts.<key>` (registry, plist, MDM forms)
  let artifactsValue: unknown;
  let artifactsSeen = false;
  const artifactsFlat: Array<[string, unknown]> = [];
  for (const [rawKey, value] of Object.entries(raw)) {
    const dotted = /^artifacts\.(.+)$/i.exec(rawKey.trim());
    if (dotted) {
      artifactsFlat.push([dotted[1]!, value]);
      artifactsSeen = true;
    } else if (canonicalManagedKey(rawKey) === 'artifacts') {
      artifactsValue = value;
      artifactsSeen = true;
    }
  }
  if (artifactsSeen) {
    const parsed = parseManagedArtifactsPolicy(artifactsValue, artifactsFlat);
    for (const one of parsed.problems) problem(one.key, one.message);
    if (isManagedArtifactsPolicySet(parsed.policy)) settings.artifacts = parsed.policy;
  }

  for (const [rawKey, value] of Object.entries(raw)) {
    const key = canonicalManagedKey(rawKey);
    if (key === 'artifacts' || /^artifacts\./i.test(rawKey.trim())) continue;
    if (!key) {
      if (!isNoSetting(rawKey)) problem(rawKey, 'This version knows no setting of this name, so it has no effect.');
      continue;
    }
    switch (key) {
      case 'highestPermissionMode':
      case 'defaultPermissionMode': {
        const mode = typeof value === 'string' ? parsePermissionMode(value) : null;
        if (mode) settings[key] = mode;
        else problem(rawKey, `"${String(value)}" is not a permission mode (use explore, ask, guarded or execute).`);
        break;
      }
      case 'allowBypassPermissions': {
        const allowed = onOff(value);
        if (allowed !== null) settings.allowBypassPermissions = allowed;
        else problem(rawKey, `"${String(value)}" is neither true nor false.`);
        break;
      }
      case 'allowCloudFolders': {
        const allowed = onOff(value);
        if (allowed !== null) settings.allowCloudFolders = allowed;
        else problem(rawKey, `"${String(value)}" is neither true nor false.`);
        break;
      }
      case 'allowedModels':
      case 'allowedMcpServers':
      case 'teamSteeringPaths': {
        const list = stringList(value);
        if (list) settings[key] = list;
        else problem(rawKey, 'Expected a list of strings.');
        break;
      }
      case 'teamSteering': {
        const docs = steeringDocuments(value);
        if (docs) settings.teamSteering = docs;
        else problem(rawKey, 'Expected Markdown text or a list of Markdown texts.');
        break;
      }
      case 'updateChannel': {
        const channel = updateChannel(value);
        if (channel) settings.updateChannel = channel;
        else problem(rawKey, `"${String(value)}" is not an update channel (use stable or beta).`);
        break;
      }
      case 'appUpdates': {
        const updates = appUpdates(value);
        if (updates) settings.appUpdates = updates;
        else problem(rawKey, `"${String(value)}" does not say whether the app updates itself (use automatic or off).`);
        break;
      }
      case 'skillsPolicy': {
        // Strict: a policy that cannot be used is kept as failed closed, never dropped
        const parsed = parseSkillsPolicy(value);
        if (parsed.ok) settings.skillsPolicy = { policy: parsed.policy };
        else {
          settings.skillsPolicy = { failedClosed: parsed.reason };
          problem(rawKey, `The skills policy cannot be used: ${parsed.reason}. Installing skills is off until it is fixed.`);
        }
        break;
      }
    }
  }
  return { settings, problems };
}

/** Keys set in a parsed policy, in the canonical order. */
export function managedKeysOf(settings: ManagedSettings): ManagedSettingKey[] {
  return MANAGED_SETTING_KEYS.filter(key => settings[key] !== undefined);
}
