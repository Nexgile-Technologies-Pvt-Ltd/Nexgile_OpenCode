/**
 * The artifacts policy (ART-37, #270): one answer, asked by every surface, to "may this be done
 * with artifacts here?". Browser-safe: the server resolves it from config.json and the managed
 * settings, and the renderer gets the same object over RPC (`artifacts:getPolicy`).
 *
 * - The person's switches (Settings → Creations): on at all, create unasked, page capabilities.
 * - The organisation's managed values (`artifacts` in the managed settings, or the flat keys
 *   `artifacts.enabled`, `artifacts.export.formats`, …) win over them, key by key, and lock them.
 * - `enabled: false` means no surface makes one: no artifact tool is offered, the prompt says they
 *   are unavailable, Save as artifact is hidden, and the gallery shows what exists read-only.
 *
 * Surfaces: the tools (ART-13) and prompt (ART-14) through `artifactsPromptPolicy` and
 * `artifactTypeRefusal`; Save as artifact (ART-31) and the gallery (ART-27) through `enabled`;
 * the Export menu (ART-16/36) through `isExportFormatAllowed`; Publish to Claude (ART-41) through
 * `publishToClaude`; the render check (ART-20) through `renderCheck`; page capabilities (ART-45/46)
 * through `isCapabilityAllowed`; retention through `retentionDays`.
 */

import {
  ARTIFACT_CAPABILITIES,
  ARTIFACT_TYPES,
  type ArtifactCapability,
  type ArtifactType,
} from '@nexgile/core/types';
import { ARTIFACT_AI_LIMIT_KEYS, ARTIFACT_AI_LIMIT_RANGES, DEFAULT_ARTIFACT_AI_LIMITS, type ArtifactAiLimits } from './ai.ts';

/** What an organisation may set (the managed settings' `artifacts` object). Absent = not managed. */
export interface ManagedArtifactsPolicy {
  enabled?: boolean;
  autoCreate?: boolean;
  /** The types that may be made; others are refused. */
  allowedTypes?: ArtifactType[];
  export?: {
    enabled?: boolean;
    /** Export formats offered (the Export menu's ids: `pdf`, `png`, `html`, `md`, `xlsx`, `csv`, …). */
    formats?: string[];
  };
  publishToClaude?: boolean;
  renderCheck?: boolean;
  /** The page capabilities that may be granted; the others are refused unasked. */
  capabilities?: ArtifactCapability[];
  /** ART-76: the limits of a page's calls to the model (`ai`); each key left out keeps its default. */
  ai?: Partial<ArtifactAiLimits>;
  /** Artifacts nothing links to are removed this many days after their last change. */
  retentionDays?: number;
}

/** The keys of the policy, as the UI names a lock (`export.formats` for the nested one). */
export type ArtifactsPolicyKey =
  | 'enabled'
  | 'autoCreate'
  | 'allowedTypes'
  | 'export.enabled'
  | 'export.formats'
  | 'publishToClaude'
  | 'renderCheck'
  | 'capabilities'
  | 'ai.maxPromptBytes'
  | 'ai.maxTokens'
  | 'ai.perMinute'
  | 'ai.perDay'
  | 'retentionDays';

/** The person's own switches (config.json `artifacts`). */
export interface ArtifactsUserSettings {
  enabled: boolean;
  autoCreate: boolean;
  /** Pages may ask for their capabilities at all. */
  capabilities: boolean;
  /** ART-76: pages may ask the model (`ai`); absent: on. Off narrows `capabilities`, never widens it. */
  ai?: boolean;
  /** ART-20: the agent's one look at each visual artifact it makes (absent: on). */
  renderCheck?: boolean;
  /** ART-35: the types the person turned off in Types allowed (absent: none). */
  typesOff?: ArtifactType[];
  /** ART-35: Keep versions, the most kept per artifact (20 or 50); absent or null: all the store keeps. */
  keepVersions?: number | null;
  /** ART-35: gallery thumbnails are drawn (absent: on). */
  thumbnails?: boolean;
}

/** Keep versions (ART-35): all (the store's own limit), the last 50, or the last 20. */
export const ARTIFACT_KEEP_VERSIONS_CHOICES = [null, 50, 20] as const;

/** A Keep versions value as stored: one of the choices, else all. */
export function normalizeKeepVersions(value: unknown): number | null {
  return value === 50 || value === 20 ? value : null;
}

/** The types the person may switch in Types allowed, with Whiteboard and App marked Beta. */
export const ARTIFACT_BETA_TYPES: readonly ArtifactType[] = ['whiteboard', 'app'];

/** The policy in force. */
export interface ArtifactsPolicyState {
  enabled: boolean;
  autoCreate: boolean;
  allowedTypes: ArtifactType[];
  exportEnabled: boolean;
  /** null: every format. */
  exportFormats: string[] | null;
  publishToClaude: boolean;
  renderCheck: boolean;
  /** The capabilities pages may be granted (none when the person's switch is off). */
  capabilities: ArtifactCapability[];
  /** ART-76: the limits of `ai` calls, the organisation's where it set them. */
  ai: ArtifactAiLimits;
  /** null: kept until deleted. */
  retentionDays: number | null;
  /** The types the person turned off (ART-35), as against those the organisation does not allow. */
  typesOff: ArtifactType[];
  /** The most versions kept per artifact (ART-35); null: the store's own limit. */
  keepVersions: number | null;
  /** Gallery thumbnails are drawn (ART-35). */
  thumbnails: boolean;
  /** Keys the organisation set: shown locked, "Set by your organisation". */
  managed: ArtifactsPolicyKey[];
}

export const ARTIFACT_RETENTION_MIN_DAYS = 1;
export const ARTIFACT_RETENTION_MAX_DAYS = 3650;

/** The policy with nothing set: everything on, every type, format and capability. */
export const DEFAULT_ARTIFACTS_POLICY: ArtifactsPolicyState = {
  enabled: true,
  autoCreate: true,
  allowedTypes: [...ARTIFACT_TYPES],
  exportEnabled: true,
  exportFormats: null,
  publishToClaude: true,
  renderCheck: true,
  capabilities: [...ARTIFACT_CAPABILITIES],
  ai: { ...DEFAULT_ARTIFACT_AI_LIMITS },
  retentionDays: null,
  typesOff: [],
  keepVersions: null,
  thumbnails: true,
  managed: [],
};

/** The person's switches, then the organisation's values over them. */
export function resolveArtifactsPolicy(user: ArtifactsUserSettings, managed?: ManagedArtifactsPolicy): ArtifactsPolicyState {
  const m = managed ?? {};
  const locked: ArtifactsPolicyKey[] = [];
  const pick = <T>(key: ArtifactsPolicyKey, value: T | undefined, fallback: T): T => {
    if (value === undefined) return fallback;
    locked.push(key);
    return value;
  };
  const enabled = pick('enabled', m.enabled, user.enabled);
  const autoCreate = pick('autoCreate', m.autoCreate, user.autoCreate);
  const allowedTypes = pick('allowedTypes', m.allowedTypes, [...ARTIFACT_TYPES]);
  const exportEnabled = pick('export.enabled', m.export?.enabled, true);
  const exportFormats = pick<string[] | null>('export.formats', m.export?.formats, null);
  const publishToClaude = pick('publishToClaude', m.publishToClaude, true);
  const renderCheck = pick('renderCheck', m.renderCheck, user.renderCheck !== false);
  const allowedCapabilities = pick('capabilities', m.capabilities, [...ARTIFACT_CAPABILITIES]);
  const retentionDays = pick<number | null>('retentionDays', m.retentionDays, null);
  const ai = { ...DEFAULT_ARTIFACT_AI_LIMITS };
  for (const key of ARTIFACT_AI_LIMIT_KEYS) ai[key] = pick(`ai.${key}`, m.ai?.[key], ai[key]);
  // ART-35: the person's Types allowed narrow what the organisation allows, never widen it
  // (a type the organisation does not allow is its refusal, not the person's)
  const typesOff = ARTIFACT_TYPES.filter((type) => (user.typesOff ?? []).includes(type) && allowedTypes.includes(type));
  return {
    enabled,
    autoCreate,
    allowedTypes: ARTIFACT_TYPES.filter((type) => allowedTypes.includes(type) && !typesOff.includes(type)),
    // Off means none is made or changed; the ones there are still exported (the gallery's banner says so)
    exportEnabled,
    exportFormats: exportFormats ? [...exportFormats] : null,
    publishToClaude: enabled && publishToClaude,
    renderCheck,
    capabilities: enabled && user.capabilities
      ? ARTIFACT_CAPABILITIES.filter((c) => allowedCapabilities.includes(c) && (c !== 'ai' || user.ai !== false))
      : [],
    ai,
    retentionDays,
    typesOff,
    keepVersions: normalizeKeepVersions(user.keepVersions),
    thumbnails: user.thumbnails !== false,
    managed: locked,
  };
}

/** The prompt's policy (ART-14): off, or made unasked, or only when asked. A project's own choice wins over the person's, never over the organisation's. */
export function artifactsPromptPolicy(policy: ArtifactsPolicyState, projectAutoCreate?: boolean): 'auto' | 'on_request' | 'off' {
  if (!policy.enabled) return 'off';
  const auto = policy.managed.includes('autoCreate') ? policy.autoCreate : (projectAutoCreate ?? policy.autoCreate);
  return auto ? 'auto' : 'on_request';
}

export function isArtifactTypeAllowed(policy: ArtifactsPolicyState, type: string): boolean {
  return policy.enabled && (policy.allowedTypes as string[]).includes(type);
}

/** Why an artifact of `type` cannot be made or changed here, or null when it can. */
export function artifactTypeRefusal(policy: ArtifactsPolicyState, type: string): string | null {
  if (!policy.enabled) {
    return policy.managed.includes('enabled')
      ? 'Artifacts are turned off by your organisation.'
      : 'Artifacts are turned off in Settings → Creations.';
  }
  if ((policy.typesOff as string[]).includes(type)) {
    return `${type} artifacts are turned off in Settings → Creations → Types allowed. Answer in chat or write a file instead, or ask the person to turn ${type} back on there.`;
  }
  if (!(ARTIFACT_TYPES as readonly string[]).includes(type)) {
    return `There is no artifact type "${type}"; the types are ${policy.allowedTypes.join(', ') || 'none'}.`;
  }
  if (!(policy.allowedTypes as string[]).includes(type)) {
    return `Your organisation does not allow ${type} artifacts here; the types allowed are ${policy.allowedTypes.join(', ') || 'none'}.`;
  }
  return null;
}

/** Whether an export format (an Export menu id) is offered. */
export function isExportFormatAllowed(policy: ArtifactsPolicyState, format: string): boolean {
  if (!policy.exportEnabled) return false;
  return policy.exportFormats === null || policy.exportFormats.includes(format.toLowerCase());
}

export function isCapabilityAllowed(policy: ArtifactsPolicyState, capability: string): boolean {
  return (policy.capabilities as string[]).includes(capability);
}

// ============================================================================
// Reading the managed value
// ============================================================================

export interface ManagedArtifactsParse {
  policy: ManagedArtifactsPolicy;
  problems: Array<{ key: string; message: string }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A boolean as a policy source writes it: true/false, 1/0 (a registry DWORD), "true"/"false". */
function policyBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === 0) return value === 1;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes' || v === 'on') return true;
    if (v === 'false' || v === '0' || v === 'no' || v === 'off') return false;
  }
  return null;
}

/** A list as a policy source writes it: an array, a registry/plist list, a JSON array in a string, or one string (commas split it). */
function policyList(value: unknown): string[] | null {
  let items: unknown[];
  if (Array.isArray(value)) items = value;
  else if (isRecord(value)) items = Object.keys(value).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((k) => value[k]);
  else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!Array.isArray(parsed)) return null;
        items = parsed;
      } catch {
        return null;
      }
    } else items = trimmed ? trimmed.split(',') : [];
  } else return null;
  if (!items.every((item) => typeof item === 'string')) return null;
  return [...new Set((items as string[]).map((item) => item.trim().toLowerCase()).filter(Boolean))];
}

const flat = (key: string) => key.replace(/[_\-\s]/g, '').toLowerCase();

/** The policy keys by their flat spelling (`exportformats` for `export.formats`). */
const KEYS: Record<string, ArtifactsPolicyKey> = {
  enabled: 'enabled',
  autocreate: 'autoCreate',
  allowedtypes: 'allowedTypes',
  'export.enabled': 'export.enabled',
  'export.formats': 'export.formats',
  publishtoclaude: 'publishToClaude',
  rendercheck: 'renderCheck',
  capabilities: 'capabilities',
  'ai.maxpromptbytes': 'ai.maxPromptBytes',
  'ai.maxtokens': 'ai.maxTokens',
  'ai.perminute': 'ai.perMinute',
  'ai.perday': 'ai.perDay',
  retentiondays: 'retentionDays',
};

/** The `key: value` pairs of an `artifacts` value, nested `export` flattened to `export.<key>`. */
function entriesOf(value: Record<string, unknown>, prefix = ''): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  for (const [key, inner] of Object.entries(value)) {
    const path = `${prefix}${flat(key)}`;
    if ((path === 'export' || path === 'ai') && isRecord(inner)) out.push(...entriesOf(inner, `${path}.`));
    else out.push([path, inner]);
  }
  return out;
}

/**
 * The managed `artifacts` value, checked key by key: a value that cannot be used is left out and
 * reported, the others apply. Takes the object (or its JSON in a string), plus any flat keys
 * (`artifacts.enabled`) a policy source wrote beside it.
 */
export function parseManagedArtifactsPolicy(value: unknown, flatKeys: Array<[string, unknown]> = []): ManagedArtifactsParse {
  const policy: ManagedArtifactsPolicy = {};
  const problems: ManagedArtifactsParse['problems'] = [];
  let object: unknown = value;
  if (typeof object === 'string') {
    try {
      object = JSON.parse(object);
    } catch {
      problems.push({ key: 'artifacts', message: 'Expected an object of artifact settings (or its JSON).' });
      object = {};
    }
  }
  if (object !== undefined && !isRecord(object)) {
    problems.push({ key: 'artifacts', message: 'Expected an object of artifact settings.' });
    object = {};
  }
  const entries = [...entriesOf((object ?? {}) as Record<string, unknown>), ...flatKeys.map(([key, v]) => [key.split('.').map(flat).join('.'), v] as [string, unknown])];
  for (const [path, raw] of entries) {
    const key = KEYS[path];
    const where = `artifacts.${key ?? path}`;
    if (!key) {
      problems.push({ key: where, message: 'Not an artifact setting; it was ignored.' });
      continue;
    }
    const bad = (message: string) => problems.push({ key: where, message });
    switch (key) {
      case 'enabled':
      case 'autoCreate':
      case 'publishToClaude':
      case 'renderCheck': {
        const b = policyBoolean(raw);
        if (b === null) bad('Expected true or false.');
        else policy[key] = b;
        break;
      }
      case 'export.enabled': {
        const b = policyBoolean(raw);
        if (b === null) bad('Expected true or false.');
        else policy.export = { ...policy.export, enabled: b };
        break;
      }
      case 'export.formats': {
        const list = policyList(raw);
        if (!list || list.some((format) => !/^[a-z0-9][a-z0-9-]{0,15}$/.test(format))) bad('Expected a list of export formats such as "pdf", "png" or "xlsx".');
        else policy.export = { ...policy.export, formats: list };
        break;
      }
      case 'allowedTypes': {
        const list = policyList(raw);
        const unknown = list?.filter((type) => !(ARTIFACT_TYPES as readonly string[]).includes(type)) ?? [];
        if (!list || unknown.length > 0) bad(`Expected a list of artifact types (${ARTIFACT_TYPES.join(', ')})${unknown.length ? `; not types: ${unknown.join(', ')}` : ''}.`);
        else policy.allowedTypes = list as ArtifactType[];
        break;
      }
      case 'capabilities': {
        // `false` allows none, `true` all
        const b = typeof raw === 'boolean' ? raw : null;
        const list = b === null ? policyList(raw) : b ? [...ARTIFACT_CAPABILITIES] : [];
        const unknown = list?.filter((c) => !(ARTIFACT_CAPABILITIES as readonly string[]).includes(c)) ?? [];
        if (!list || unknown.length > 0) bad(`Expected a list of page capabilities (${ARTIFACT_CAPABILITIES.join(', ')}), or true or false.`);
        else policy.capabilities = list as ArtifactCapability[];
        break;
      }
      case 'ai.maxPromptBytes':
      case 'ai.maxTokens':
      case 'ai.perMinute':
      case 'ai.perDay': {
        const limit = key.slice(3) as keyof ArtifactAiLimits;
        const [min, max] = ARTIFACT_AI_LIMIT_RANGES[limit];
        const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
        if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
          bad(`Expected a whole number from ${min} to ${max}.`);
        } else policy.ai = { ...policy.ai, [limit]: n };
        break;
      }
      case 'retentionDays': {
        const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
        if (typeof n !== 'number' || !Number.isInteger(n) || n < ARTIFACT_RETENTION_MIN_DAYS || n > ARTIFACT_RETENTION_MAX_DAYS) {
          bad(`Expected a whole number of days from ${ARTIFACT_RETENTION_MIN_DAYS} to ${ARTIFACT_RETENTION_MAX_DAYS}.`);
        } else policy.retentionDays = n;
        break;
      }
    }
  }
  return { policy, problems };
}

/** True when the parsed value sets anything. */
export function isManagedArtifactsPolicySet(policy: ManagedArtifactsPolicy | undefined): boolean {
  return !!policy && Object.keys(policy).some((key) => (key === 'export' || key === 'ai' ? Object.keys(policy[key] ?? {}).length > 0 : true));
}

/**
 * The keys an organisation set, each with its value as the admin wrote it (`export.formats` =
 * `pdf, png`): what Settings → Enterprise and Settings → Creations list.
 */
export function managedArtifactsEntries(policy: ManagedArtifactsPolicy | undefined): Array<{ key: ArtifactsPolicyKey; value: string }> {
  if (!policy) return [];
  const show = (value: unknown): string => (Array.isArray(value) ? value.join(', ') : String(value));
  const entries: Array<{ key: ArtifactsPolicyKey; value: unknown }> = [
    { key: 'enabled', value: policy.enabled },
    { key: 'autoCreate', value: policy.autoCreate },
    { key: 'allowedTypes', value: policy.allowedTypes },
    { key: 'export.enabled', value: policy.export?.enabled },
    { key: 'export.formats', value: policy.export?.formats },
    { key: 'publishToClaude', value: policy.publishToClaude },
    { key: 'renderCheck', value: policy.renderCheck },
    { key: 'capabilities', value: policy.capabilities },
    { key: 'ai.maxPromptBytes', value: policy.ai?.maxPromptBytes },
    { key: 'ai.maxTokens', value: policy.ai?.maxTokens },
    { key: 'ai.perMinute', value: policy.ai?.perMinute },
    { key: 'ai.perDay', value: policy.ai?.perDay },
    { key: 'retentionDays', value: policy.retentionDays },
  ];
  return entries.filter((entry) => entry.value !== undefined).map(({ key, value }) => ({ key, value: show(value) }));
}

/** What Settings → Creations and every renderer surface read (ART-37). */
export interface ArtifactsPolicyView {
  policy: ArtifactsPolicyState;
  /** The person's own switches, under any managed value. */
  settings: ArtifactsUserSettings;
  /** The keys the organisation set, as written. */
  managedEntries: Array<{ key: ArtifactsPolicyKey; value: string }>;
}

/**
 * Why the person cannot change `patch`, or null: `enabled`, `autoCreate` and `renderCheck` are locked when the
 * organisation set them. The capabilities switch never is: turning pages' capabilities off only
 * narrows what the organisation allows.
 */
export function artifactsSettingsRefusal(policy: ArtifactsPolicyState, patch: Partial<ArtifactsUserSettings>): string | null {
  const locked = (['enabled', 'autoCreate', 'renderCheck'] as const).filter((key) => patch[key] !== undefined && policy.managed.includes(key));
  return locked.length > 0 ? `${locked.join(', ')} ${locked.length === 1 ? 'is' : 'are'} set by your organisation.` : null;
}
