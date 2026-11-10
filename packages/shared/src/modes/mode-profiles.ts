/**
 * Profile per mode and `/slug` mode matching (MSH-04). Renderer-safe.
 *
 * Each mode remembers the configuration profile (LLM connection, PRV-03) it last ran on, per
 * workspace (`WorkspaceConfig.modeProfiles`). Switching a session's mode switches it to that
 * profile, unless the workspace locks the profile across modes (`lockProfileAcrossModes`).
 * Picking a profile binds it to the session's mode; switching into a mode with no binding binds
 * the profile the session is on. As in the Coding Agent (`ProviderSettingsManager.modeApiConfigs`,
 * `NexgileProvider.handleModeSwitch`).
 */

import { normalizeModeSlug, normalizeSessionModeSlug } from './builtin.ts';
import type { ModeConfig } from './types.ts';

/** What a workspace stores for profile per mode. */
export interface ModeProfileSettings {
  /** Mode slug → connection slug of the profile the mode last ran on */
  modeProfiles?: Record<string, string>;
  /** Keep the session's profile when its mode changes (Coding Agent `lockApiConfigAcrossModes`) */
  lockProfileAcrossModes?: boolean;
}

/** The fields of a profile (LLM connection) the switch decision reads. */
export interface ModeProfileConnection {
  slug: string;
  providerType?: string;
  piAuthProvider?: string;
}

/** The bindings with renamed built-in slugs mapped to their new names (`ask` → `chat`); invalid entries dropped. */
export function normalizeModeProfiles(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [slug, connection] of Object.entries(value as Record<string, unknown>)) {
    if (typeof connection !== 'string' || !connection.trim() || !slug.trim()) continue;
    const key = normalizeModeSlug(slug.trim());
    // The current slug wins over a legacy one naming the same mode
    if (key !== slug.trim() && result[key]) continue;
    result[key] = connection.trim();
  }
  return result;
}

/** The profile `modeSlug` is bound to, if any. */
export function modeProfileFor(settings: ModeProfileSettings | null | undefined, modeSlug: string | null | undefined): string | undefined {
  return normalizeModeProfiles(settings?.modeProfiles)[normalizeSessionModeSlug(modeSlug)];
}

/** `settings` with `modeSlug` bound to `connectionSlug`; returns null when nothing changes. */
export function withModeProfile<T extends ModeProfileSettings>(settings: T, modeSlug: string | null | undefined, connectionSlug: string): T | null {
  const slug = normalizeSessionModeSlug(modeSlug);
  const current = normalizeModeProfiles(settings.modeProfiles);
  if (current[slug] === connectionSlug && settings.modeProfiles?.[slug] === connectionSlug) return null;
  return { ...settings, modeProfiles: { ...current, [slug]: connectionSlug } };
}

/**
 * Whether a started conversation can move from one profile to another: the conversation is kept
 * by the backend that runs it, so the provider has to be the same (as forking a session to another
 * workspace requires, `findCompatibleLlmConnection`).
 */
export function canSwitchProfileMidConversation(from: ModeProfileConnection | undefined, to: ModeProfileConnection): boolean {
  if (!from) return false;
  return (from.providerType ?? '') === (to.providerType ?? '') && (from.piAuthProvider ?? '') === (to.piAuthProvider ?? '');
}

/** What switching a session to a mode does to its profile. */
export type ModeProfileDecision =
  /** The workspace locks the profile across modes */
  | { kind: 'locked' }
  /** The mode is bound to the profile the session is on */
  | { kind: 'unchanged'; connection: string }
  /** The mode had no profile: it is bound to the session's current one */
  | { kind: 'bind'; connection: string }
  /** The session moves to the mode's profile */
  | { kind: 'switch'; connection: string; from?: string }
  /** The mode's profile was deleted: the session keeps its profile */
  | { kind: 'missing'; connection: string }
  /** The conversation started on another provider than the mode's profile: the session keeps its profile */
  | { kind: 'incompatible'; connection: string; current: string }
  /** No profile is configured at all */
  | { kind: 'none' };

/** What a mode switch did to the session's profile, with the profiles' names for the composer. */
export type ModeProfileOutcome = ModeProfileDecision & { connectionName?: string; currentName?: string };

export interface ModeProfileDecisionInput {
  settings: ModeProfileSettings | null | undefined;
  modeSlug: string;
  /** The profile the session is on (its own, or the default it resolves to) */
  current: ModeProfileConnection | undefined;
  connections: readonly ModeProfileConnection[];
  /** Whether the conversation has started (its backend holds the history) */
  conversationStarted: boolean;
}

/** What switching to `modeSlug` does to the session's profile (Coding Agent `handleModeSwitch`). */
export function decideModeProfile({ settings, modeSlug, current, connections, conversationStarted }: ModeProfileDecisionInput): ModeProfileDecision {
  if (settings?.lockProfileAcrossModes === true) return { kind: 'locked' };
  const bound = modeProfileFor(settings, modeSlug);
  if (!bound) return current ? { kind: 'bind', connection: current.slug } : { kind: 'none' };
  if (current && bound === current.slug) return { kind: 'unchanged', connection: bound };
  const target = connections.find(connection => connection.slug === bound);
  if (!target) return { kind: 'missing', connection: bound };
  if (conversationStarted && current && !canSwitchProfileMidConversation(current, target)) {
    return { kind: 'incompatible', connection: bound, current: current.slug };
  }
  return { kind: 'switch', connection: bound, ...(current ? { from: current.slug } : {}) };
}

// ============================================================
// `/slug` in the `/` menu
// ============================================================

/** Whether every character of `query` appears in `text` in order (case-insensitive). */
function isSubsequence(query: string, text: string): boolean {
  let at = 0;
  for (const char of text) {
    if (char === query[at]) at++;
    if (at === query.length) return true;
  }
  return query.length === 0;
}

/**
 * The modes matching what follows `/`, best first, as the Coding Agent's `/` menu ranks them
 * (`context-mentions.ts`: fuzzy match on `slug name`, then `exactFirst`): an exact slug, then a
 * slug or name that starts with the query, then a word of the name that does, then any other
 * match. Ties keep the list's order. An empty query keeps every mode in order.
 */
export function matchModesForSlash<T extends Pick<ModeConfig, 'slug' | 'name'>>(modes: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...modes];
  const rank = (mode: T): number => {
    const slug = mode.slug.toLowerCase();
    const name = mode.name.toLowerCase();
    if (mode.slug === query.trim()) return 0;
    if (slug === q) return 1;
    if (slug.startsWith(q)) return 2;
    if (name.startsWith(q)) return 3;
    if (name.split(/[\s\-_/]+/).some(word => word.startsWith(q)) || slug.split(/[-_]+/).some(word => word.startsWith(q))) return 4;
    if (slug.includes(q) || name.includes(q)) return 5;
    if (isSubsequence(q, `${slug} ${name}`)) return 6;
    return -1;
  };
  return modes
    .map((mode, index) => ({ mode, index, rank: rank(mode) }))
    .filter(entry => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(entry => entry.mode);
}
