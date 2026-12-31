/**
 * Load, merge and cache the managed settings (Node only).
 *
 * Precedence, key by key: device-wide (machine) policies, then user policies,
 * then `NEXGILE_MANAGED_SETTINGS_FILE`. A key is taken whole from the first
 * source that sets it (lists are not merged), so a user policy can never widen
 * a device allow-list.
 *
 * The first `getManagedSettings()` call reads the policies synchronously, so
 * they apply before the first session starts. `refreshManagedSettings()` reads
 * them again (the app calls it on a timer and from Settings > Enterprise) and
 * tells listeners when something changed.
 */

import { managedKeysOf, parseManagedSettings } from './parse.ts';
import { defaultPolicyReaderDeps, readPolicySources, type PolicyReaderDeps, type RawPolicySource } from './sources.ts';
import type { ManagedSettingKey, ManagedSettings, ManagedSettingsProblem, ManagedSettingsSource, ManagedSettingsState } from './types.ts';
import { MANAGED_SETTING_KEYS } from './types.ts';
import { setManagedSettingsProvider } from './runtime.ts';
import { rulesOfSession, withRules } from '../rule-sets/in-force.ts';

/** Merge raw sources (highest precedence first) into the enforced state. */
export function resolveManagedSettings(sources: RawPolicySource[], now: Date = new Date()): ManagedSettingsState {
  const settings: ManagedSettings = {};
  const origins: Partial<Record<ManagedSettingKey, string>> = {};
  const used: ManagedSettingsSource[] = [];
  const problems: ManagedSettingsProblem[] = [];
  for (const source of sources) {
    if (source.error) problems.push({ location: source.location, message: source.error });
    if (!source.values) continue;
    const parsed = parseManagedSettings(source.values, source.location);
    problems.push(...parsed.problems);
    const keys = managedKeysOf(parsed.settings);
    used.push({ kind: source.kind, scope: source.scope, location: source.location, keys });
    for (const key of keys) {
      if (settings[key] !== undefined) continue;
      (settings as Record<ManagedSettingKey, unknown>)[key] = parsed.settings[key];
      origins[key] = source.location;
    }
  }
  return {
    active: MANAGED_SETTING_KEYS.some(key => settings[key] !== undefined),
    settings,
    origins,
    sources: used,
    problems,
    loadedAt: now.toISOString(),
  };
}

export function loadManagedSettings(deps: PolicyReaderDeps = defaultPolicyReaderDeps()): ManagedSettingsState {
  return resolveManagedSettings(readPolicySources(deps));
}

// ============================================================
// Process-wide cache
// ============================================================

let cached: ManagedSettingsState | null = null;
let readerDeps: PolicyReaderDeps | null = null;
const listeners = new Set<(state: ManagedSettingsState) => void>();

function fingerprint(state: ManagedSettingsState): string {
  return JSON.stringify({ s: state.settings, o: state.origins, p: state.problems });
}

/** The managed settings in force (read on first use). */
export function getManagedSettingsState(): ManagedSettingsState {
  if (!cached) {
    try {
      cached = loadManagedSettings(readerDeps ?? defaultPolicyReaderDeps());
    } catch (error) {
      cached = {
        ...resolveManagedSettings([]),
        problems: [{ location: 'managed settings', message: error instanceof Error ? error.message : String(error) }],
      };
    }
  }
  return cached;
}

// Browser-safe modules (model lists, etc.) read the enforced values through runtime.ts.
setManagedSettingsProvider(() => getManagedSettings());

/** Shorthand for the enforced values, with the rules that hold for this chat, or for the whole workspace without one (CTL-6). */
export function getManagedSettings(sessionId?: string | null): ManagedSettings {
  return withRules(getManagedSettingsState().settings, rulesOfSession(sessionId));
}

export function isManaged(key: ManagedSettingKey): boolean {
  return getManagedSettings()[key] !== undefined;
}

/** Read the policies again; listeners hear about it when the result changed. */
export function refreshManagedSettings(): ManagedSettingsState {
  const previous = cached;
  cached = null;
  const next = getManagedSettingsState();
  if (!previous || fingerprint(previous) !== fingerprint(next)) announceManagedSettings();
  return next;
}

/** Tells the listeners that what holds may be different now: the policies, or the sets of rules in them (CTL-6). */
export function announceManagedSettings(): void {
  const state = getManagedSettingsState();
  for (const listener of listeners) {
    try { listener(state); } catch { /* a listener's failure must not stop the others */ }
  }
}

/** Called after `refreshManagedSettings()` finds a change. Returns an unsubscribe function. */
export function onManagedSettingsChanged(listener: (state: ManagedSettingsState) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Tests: replace what the readers see (null = the real system) and drop the cache. */
export function setManagedSettingsReaderForTests(deps: PolicyReaderDeps | null): void {
  readerDeps = deps;
  cached = null;
}

/** Tests: force a state without reading anything. */
export function setManagedSettingsStateForTests(state: ManagedSettingsState | null): void {
  cached = state;
}
