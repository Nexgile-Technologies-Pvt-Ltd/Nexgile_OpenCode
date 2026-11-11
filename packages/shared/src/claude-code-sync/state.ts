/**
 * Sync state of a workspace: {workspace}/.claude-code-sync/state.json
 * (settings, per-item provenance, conflicts and the last run).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { getSyncStateFile } from './paths.ts';
import {
  DEFAULT_CLAUDE_CODE_SYNC_SETTINGS,
  type ClaudeCodeSyncDirection,
  type ClaudeCodeSyncSettings,
  type ClaudeCodeSyncSettingsPatch,
  type ClaudeCodeSyncStateFile,
} from './types.ts';

const DIRECTIONS: readonly ClaudeCodeSyncDirection[] = ['import', 'export', 'both'];

export function emptySyncState(): ClaudeCodeSyncStateFile {
  return {
    version: 1,
    settings: { ...DEFAULT_CLAUDE_CODE_SYNC_SETTINGS },
    records: {},
    conflicts: [],
    resolved: [],
    pendingReviews: [],
    scanDecisions: {},
    errors: [],
  };
}

export function normalizeSyncSettings(raw: unknown): ClaudeCodeSyncSettings {
  const value = raw && typeof raw === 'object' ? raw as Partial<ClaudeCodeSyncSettings> : {};
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_CLAUDE_CODE_SYNC_SETTINGS.enabled,
    direction: DIRECTIONS.includes(value.direction as ClaudeCodeSyncDirection)
      ? value.direction as ClaudeCodeSyncDirection
      : DEFAULT_CLAUDE_CODE_SYNC_SETTINGS.direction,
    includeProjectSkills: typeof value.includeProjectSkills === 'boolean'
      ? value.includeProjectSkills
      : DEFAULT_CLAUDE_CODE_SYNC_SETTINGS.includeProjectSkills,
    includeMcpServers: typeof value.includeMcpServers === 'boolean'
      ? value.includeMcpServers
      : DEFAULT_CLAUDE_CODE_SYNC_SETTINGS.includeMcpServers,
  };
}

export function readSyncState(workspaceRoot: string): ClaudeCodeSyncStateFile {
  const path = getSyncStateFile(workspaceRoot);
  if (!existsSync(path)) return emptySyncState();
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<ClaudeCodeSyncStateFile>;
    const empty = emptySyncState();
    return {
      version: 1,
      settings: normalizeSyncSettings(parsed.settings),
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : empty.records,
      conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : empty.conflicts,
      resolved: Array.isArray(parsed.resolved) ? parsed.resolved : empty.resolved,
      pendingReviews: Array.isArray(parsed.pendingReviews) ? parsed.pendingReviews : empty.pendingReviews,
      scanDecisions: parsed.scanDecisions && typeof parsed.scanDecisions === 'object' && !Array.isArray(parsed.scanDecisions)
        ? parsed.scanDecisions
        : empty.scanDecisions,
      errors: Array.isArray(parsed.errors) ? parsed.errors : empty.errors,
      lastSyncAt: typeof parsed.lastSyncAt === 'number' ? parsed.lastSyncAt : undefined,
      lastRun: parsed.lastRun,
    };
  } catch {
    return emptySyncState();
  }
}

export function writeSyncState(workspaceRoot: string, state: ClaudeCodeSyncStateFile): void {
  const path = getSyncStateFile(workspaceRoot);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, path);
}

export function readSyncSettings(workspaceRoot: string): ClaudeCodeSyncSettings {
  return readSyncState(workspaceRoot).settings;
}

/** Change the settings and save; returns the new settings */
export function updateSyncSettings(workspaceRoot: string, patch: ClaudeCodeSyncSettingsPatch): ClaudeCodeSyncSettings {
  const state = readSyncState(workspaceRoot);
  state.settings = normalizeSyncSettings({ ...state.settings, ...patch });
  writeSyncState(workspaceRoot, state);
  return state.settings;
}
