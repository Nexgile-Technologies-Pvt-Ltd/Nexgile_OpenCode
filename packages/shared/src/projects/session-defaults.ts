/**
 * A project's defaults for new sessions (PRJ-09, issue #211; Coding Agent: "Thread profile and
 * effort" per project).
 *
 * Project Settings → General → New sessions choose the AI connection (profile), model, thinking
 * level and permission mode that a new session in the project starts with. Each one is optional;
 * an unset one falls back to the workspace's default, then the app's. They are copied onto the
 * session when it is created, so a session can still change its own, and a later change to the
 * project's defaults leaves the sessions that exist alone.
 *
 * Pure, so the renderer and the server share it.
 */

import { PERMISSION_MODE_ORDER, type PermissionMode } from '../agent/mode-types.ts';
import { THINKING_LEVEL_IDS, type ThinkingLevel } from '../agent/thinking-levels.ts';

/** What a new session in the project starts with. Every field optional. */
export interface ProjectSessionDefaults {
  /** The AI connection (profile) slug. */
  llmConnection?: string;
  /** A model of that connection (else of the workspace's default connection). */
  model?: string;
  thinkingLevel?: ThinkingLevel;
  permissionMode?: PermissionMode;
}

const MAX_ID = 200;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() && value.trim().length <= MAX_ID ? value.trim() : undefined;

/**
 * The defaults kept from a stored or patched value: unknown thinking levels and permission modes,
 * and empty or over-long ids, are dropped. Nothing left → undefined (the key is removed).
 */
export function normalizeProjectSessionDefaults(value: unknown): ProjectSessionDefaults | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const out: ProjectSessionDefaults = {};
  const llmConnection = text(raw.llmConnection);
  if (llmConnection) out.llmConnection = llmConnection;
  const model = text(raw.model);
  if (model) out.model = model;
  if (typeof raw.thinkingLevel === 'string' && (THINKING_LEVEL_IDS as readonly string[]).includes(raw.thinkingLevel)) {
    out.thinkingLevel = raw.thinkingLevel as ThinkingLevel;
  }
  if (typeof raw.permissionMode === 'string' && (PERMISSION_MODE_ORDER as readonly string[]).includes(raw.permissionMode)) {
    out.permissionMode = raw.permissionMode as PermissionMode;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Whether a new session gets the project's defaults: not a branch, a mini or a hidden session. */
export function takesProjectSessionDefaults(options: {
  branchFromSessionId?: string;
  systemPromptPreset?: string;
  hidden?: boolean;
} | undefined): boolean {
  return !options?.branchFromSessionId && options?.systemPromptPreset !== 'mini' && !options?.hidden;
}
