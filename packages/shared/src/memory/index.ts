/**
 * Memory: the account (global) memory in preferences.json and each project's MEMORY.md,
 * the app-wide memory mode, the per-session switch, the per-project "Use account memory"
 * switch, sub-agent read-only access, and the sensitive-topic filter.
 */

export {
  MEMORY_MODES,
  isMemoryMode,
  DEFAULT_MEMORY_SETTINGS,
  resolveMemoryPolicy,
  memoryPolicyAllowsTool,
  detectSensitiveTopics,
  containsSecret,
  checkMemoryWrite,
  PROJECT_MEMORY_TYPES,
} from '@nexgile/session-tools-core';
export type {
  MemoryMode,
  MemorySettings,
  SessionMemoryPolicy,
  SensitiveTopic,
  ProjectMemoryType,
  MemoryEntryType,
} from '@nexgile/session-tools-core';

export { getMemorySettings, setMemorySettings } from './settings.ts';
export {
  parseProjectMemory,
  formatProjectMemoryHeading,
  listProjectMemoryEntries,
  deleteProjectMemoryEntry,
  listGlobalMemoryEntries,
  deleteGlobalMemoryEntry,
  getMemoryOverview,
  deleteMemoryEntry,
  addProjectMemoryEntry,
  updateProjectMemoryEntry,
  updateMemoryEntry,
  clearProjectMemory,
  clearProjectMemoryById,
  getProjectMemoryView,
  USER_MEMORY_WRITER,
  formatMemoryForAgent,
} from './store.ts';
export type { MemoryEntry, MemoryScope, MemoryOverview, ProjectMemorySummary, ProjectMemoryView, ProfileField } from './store.ts';
export { formatMemoryPolicyForPrompt, formatMemoryPolicyChangeNotice, memoryPolicyChanged } from './prompt.ts';
export { resolveMemoryPolicyForSession, getSessionMemoryPolicy } from './session-policy.ts';
export type { SessionMemoryFields } from './session-policy.ts';
export { memoryWriteBlockedForSubagent } from './subagent.ts';
