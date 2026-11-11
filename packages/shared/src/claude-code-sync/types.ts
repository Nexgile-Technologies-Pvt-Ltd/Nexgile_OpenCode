/**
 * Claude Code sync types (#65, CW-32).
 *
 * Skills and plugins sync continuously between a workspace and Claude Code:
 *
 * | Claude Code                                   | Nexgile workspace                    |
 * |-----------------------------------------------|--------------------------------------|
 * | ~/.claude/skills/{slug}/SKILL.md              | {workspace}/skills/{slug}/           |
 * | installed plugins (installed_plugins.json),   | {workspace}/plugins/{name}/          |
 * | skills-dir plugins, plugins synced from claude.ai                                    |
 * | {project}/.claude/skills/{slug}/              | {project}/.agents/skills/{slug}/     |
 * | MCP servers in ~/.claude.json (import only)   | workspace sources                    |
 *
 * Nexgile plugins are exported as skills-directory plugins
 * (~/.claude/skills/{name}/.claude-plugin/plugin.json), which Claude Code loads
 * in place as `{name}@skills-dir` without a marketplace or an install step.
 *
 * Imported skills and plugins are security scanned (#66): items with
 * findings above low wait in `pendingReviews` until the user installs them
 * anyway or declines that content.
 *
 * This file has no Node imports so the renderer can use the types.
 */

import type { SecurityScanReport } from '../security-scan/types.ts';

/** Which way changes flow */
export type ClaudeCodeSyncDirection = 'import' | 'export' | 'both';

/** Sync settings of one workspace */
export interface ClaudeCodeSyncSettings {
  enabled: boolean;
  direction: ClaudeCodeSyncDirection;
  /** Also sync {project}/.claude/skills with {project}/.agents/skills for the workspace's project folders */
  includeProjectSkills: boolean;
  /** Also import Claude Code's user MCP servers (~/.claude.json) as workspace sources */
  includeMcpServers: boolean;
}

export const DEFAULT_CLAUDE_CODE_SYNC_SETTINGS: ClaudeCodeSyncSettings = {
  enabled: false,
  direction: 'both',
  includeProjectSkills: true,
  includeMcpServers: true,
};

/** What a synced item is */
export type ClaudeCodeSyncKind = 'skill' | 'plugin' | 'project-skill' | 'mcp';

/** Which side an item first came from */
export type ClaudeCodeSyncSide = 'claude' | 'nexgile';

/**
 * Provenance of one synced item (persisted). Only items with a record are ever
 * deleted by the sync, and only on the side the sync created them.
 */
export interface ClaudeCodeSyncRecord {
  key: string;
  kind: ClaudeCodeSyncKind;
  name: string;
  /** The side the item came from: the sync created the copy on the other side */
  origin: ClaudeCodeSyncSide;
  claudePath: string;
  nexgilePath: string;
  /** Content hash of each side right after the last sync */
  claudeHash?: string;
  nexgileHash?: string;
  syncedAt: number;
  /**
   * The user removed the copy on this side and the sync did not propagate it
   * (the other side is the user's original). The item is not copied over
   * again until the original changes.
   */
  removedOn?: ClaudeCodeSyncSide;
}

/** An item that exists on both sides with different content and was never synced: the user picks a side */
export interface ClaudeCodeSyncConflict {
  key: string;
  kind: ClaudeCodeSyncKind;
  name: string;
  claudePath: string;
  nexgilePath: string;
  claudeModifiedAt: number;
  nexgileModifiedAt: number;
  detectedAt: number;
}

/** A conflict the sync resolved by itself (both sides changed): the newer side won, the other was backed up */
export interface ClaudeCodeSyncResolvedConflict {
  key: string;
  kind: ClaudeCodeSyncKind;
  name: string;
  winner: ClaudeCodeSyncSide;
  /** Folder (or file) holding the replaced copy */
  backupPath?: string;
  resolvedAt: number;
}

/** Counts of one sync run */
export interface ClaudeCodeSyncRunCounts {
  imported: number;
  exported: number;
  removed: number;
}

/** One error of the last run */
export interface ClaudeCodeSyncError {
  key?: string;
  name?: string;
  message: string;
}

/** A Claude Code item the scan stopped from importing: the user reviews it (#66) */
export interface ClaudeCodeSyncPendingReview {
  key: string;
  kind: ClaudeCodeSyncKind;
  name: string;
  claudePath: string;
  scan: SecurityScanReport;
  /** Critical findings and the organization does not allow installing anyway */
  blockedByPolicy?: boolean;
  detectedAt: number;
}

/** What the user decided for the scanned content of one item (a changed item is scanned again) */
export interface ClaudeCodeSyncScanDecision {
  contentHash: string;
  decision: 'accepted' | 'declined';
  decidedAt: number;
}

/** Status shown under the setting */
export interface ClaudeCodeSyncStatus {
  settings: ClaudeCodeSyncSettings;
  /** Claude Code's folder on this machine (~/.claude or CLAUDE_CONFIG_DIR) */
  claudeDir: string;
  /** Whether Claude Code's folder exists */
  claudeDirFound: boolean;
  /** Whether file watchers run (sync is on and the watchers started) */
  watching: boolean;
  running: boolean;
  lastSyncAt?: number;
  /** Items currently in sync, by kind */
  counts: Record<ClaudeCodeSyncKind, number>;
  lastRun?: ClaudeCodeSyncRunCounts;
  errors: ClaudeCodeSyncError[];
  conflicts: ClaudeCodeSyncConflict[];
  /** Recent automatic resolutions, newest first */
  resolved: ClaudeCodeSyncResolvedConflict[];
  /** Items not imported because their security scan needs a review (#66) */
  pendingReviews: ClaudeCodeSyncPendingReview[];
}

/** A change to the settings */
export type ClaudeCodeSyncSettingsPatch = Partial<ClaudeCodeSyncSettings>;

/** The persisted file: {workspace}/.claude-code-sync/state.json */
export interface ClaudeCodeSyncStateFile {
  version: 1;
  settings: ClaudeCodeSyncSettings;
  records: Record<string, ClaudeCodeSyncRecord>;
  conflicts: ClaudeCodeSyncConflict[];
  resolved: ClaudeCodeSyncResolvedConflict[];
  /** Imports waiting for a security review (#66) */
  pendingReviews: ClaudeCodeSyncPendingReview[];
  /** Install anyway / Cancel decisions, by item key, for one content hash each */
  scanDecisions: Record<string, ClaudeCodeSyncScanDecision>;
  lastSyncAt?: number;
  lastRun?: ClaudeCodeSyncRunCounts;
  errors: ClaudeCodeSyncError[];
}
