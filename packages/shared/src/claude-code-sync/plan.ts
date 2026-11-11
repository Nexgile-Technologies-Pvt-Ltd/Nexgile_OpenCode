/**
 * The sync decision for each item, as a pure function of what each side holds
 * now and what was recorded at the last sync. No file access here, so the
 * rules are easy to test.
 *
 * Rules:
 * - New on one side: copied to the other (when the direction allows).
 * - On both sides, never synced: identical content is adopted; different
 *   content is a conflict the user resolves.
 * - Changed on one side since the last sync: copied over.
 * - Changed on both sides: the newer side wins (the direction decides when
 *   only one way is on) and the other copy is backed up first.
 * - Removed on one side: the copy on the other side is removed only when the
 *   sync created that copy and nobody changed it since. Otherwise the removal
 *   is remembered so the item is not copied back, until the original changes.
 */

import type { ClaudeCodeSyncDirection, ClaudeCodeSyncKind, ClaudeCodeSyncRecord, ClaudeCodeSyncSide } from './types.ts';

export interface SyncSideSnapshot {
  path: string;
  hash: string;
  mtimeMs: number;
}

/** One item as it is now on both sides */
export interface SyncEntry {
  key: string;
  kind: ClaudeCodeSyncKind;
  name: string;
  claude?: SyncSideSnapshot;
  nexgile?: SyncSideSnapshot;
  /** Where an export writes when Claude Code has no copy yet */
  claudeTarget: string;
  /** Where an import writes when the workspace has no copy yet */
  nexgileTarget: string;
  canImport: boolean;
  canExport: boolean;
}

export type SyncAction =
  /** Copy Claude Code → Nexgile; `conflict` when the Nexgile copy changed too (it is backed up) */
  | { type: 'import'; key: string; conflict?: boolean }
  /** Copy Nexgile → Claude Code; `conflict` when the Claude Code copy changed too (it is backed up) */
  | { type: 'export'; key: string; conflict?: boolean }
  /** Same content on both sides: record it as synced */
  | { type: 'adopt'; key: string; origin: ClaudeCodeSyncSide }
  /** Remove the copy the sync created on that side (backed up first) */
  | { type: 'delete'; key: string; side: ClaudeCodeSyncSide }
  /** Remember that the user removed the copy on that side */
  | { type: 'mark-removed'; key: string; side: ClaudeCodeSyncSide }
  /** Drop the record (the item is no longer synced) */
  | { type: 'forget'; key: string }
  /** Different content on both sides and no sync history: the user picks */
  | { type: 'conflict'; key: string };

export function directionAllows(direction: ClaudeCodeSyncDirection, way: 'import' | 'export'): boolean {
  return direction === 'both' || direction === way;
}

/** Which side wins when both changed */
function pickWinner(entry: SyncEntry): ClaudeCodeSyncSide | null {
  if (entry.canImport && !entry.canExport) return 'claude';
  if (entry.canExport && !entry.canImport) return 'nexgile';
  if (!entry.canImport && !entry.canExport) return null;
  // Last modified wins; a tie keeps Claude Code's copy
  return (entry.nexgile?.mtimeMs ?? 0) > (entry.claude?.mtimeMs ?? 0) ? 'nexgile' : 'claude';
}

function planUnrecorded(entry: SyncEntry): SyncAction | null {
  const { claude: c, nexgile: n, key } = entry;
  if (c && n) {
    if (c.hash === n.hash) return { type: 'adopt', key, origin: 'claude' };
    return entry.canImport || entry.canExport ? { type: 'conflict', key } : null;
  }
  if (c) return entry.canImport ? { type: 'import', key } : null;
  if (n) return entry.canExport ? { type: 'export', key } : null;
  return null;
}

/** Decide what to do with one item */
export function planEntry(entry: SyncEntry, record: ClaudeCodeSyncRecord | undefined): SyncAction | null {
  const { claude: c, nexgile: n, key } = entry;
  if (!record) return planUnrecorded(entry);
  if (!c && !n) return { type: 'forget', key };

  const cChanged = !!c && c.hash !== record.claudeHash;
  const nChanged = !!n && n.hash !== record.nexgileHash;

  // The user removed the copy on one side earlier and the sync left the original alone
  if (record.removedOn === 'claude') {
    if (!n) return { type: 'forget', key };
    if (c) return planUnrecorded(entry);
    return nChanged && entry.canExport ? { type: 'export', key } : null;
  }
  if (record.removedOn === 'nexgile') {
    if (!c) return { type: 'forget', key };
    if (n) return planUnrecorded(entry);
    return cChanged && entry.canImport ? { type: 'import', key } : null;
  }

  if (c && n) {
    if (!cChanged && !nChanged) return null;
    if (cChanged && !nChanged) return entry.canImport ? { type: 'import', key } : null;
    if (!cChanged && nChanged) return entry.canExport ? { type: 'export', key } : null;
    if (c.hash === n.hash) return { type: 'adopt', key, origin: record.origin };
    const winner = pickWinner(entry);
    if (winner === 'claude') return { type: 'import', key, conflict: true };
    if (winner === 'nexgile') return { type: 'export', key, conflict: true };
    return null;
  }

  // Removed in the workspace, still in Claude Code
  if (c && !n) {
    if (record.origin === 'nexgile') {
      // The Claude Code copy is ours: remove it unless someone edited it there
      if (cChanged) return { type: 'forget', key };
      return entry.canExport ? { type: 'delete', key, side: 'claude' } : { type: 'mark-removed', key, side: 'nexgile' };
    }
    // Claude Code holds the user's original: never delete it
    return { type: 'mark-removed', key, side: 'nexgile' };
  }

  // Removed in Claude Code, still in the workspace
  if (record.origin === 'claude') {
    if (nChanged) return { type: 'forget', key };
    return entry.canImport ? { type: 'delete', key, side: 'nexgile' } : { type: 'mark-removed', key, side: 'claude' };
  }
  return { type: 'mark-removed', key, side: 'claude' };
}

/** Plan every item */
export function planSync(entries: SyncEntry[], records: Record<string, ClaudeCodeSyncRecord>): SyncAction[] {
  const actions: SyncAction[] = [];
  for (const entry of entries) {
    const action = planEntry(entry, records[entry.key]);
    if (action) actions.push(action);
  }
  return actions;
}
