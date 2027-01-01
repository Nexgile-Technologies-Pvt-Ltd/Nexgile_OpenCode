/**
 * Skills Module
 *
 * Workspace skills are specialized instructions that extend Claude's capabilities.
 */

export * from './types.ts';
export {
  GLOBAL_AGENT_SKILLS_DIR,
  PROJECT_AGENT_SKILLS_DIR,
  PROJECT_NEXGILE_SKILLS_DIR,
  globalNexgileSkillsDir,
  globalSkillsDirs,
  projectSkillsDirs,
  modeSkillsDirs,
  withModeSkillsDirs,
  loadSkillsFromDirEntry,
  loadSkill,
  loadAllSkills,
  ownSkillFolder,
  loadPluginSkills,
  loadSkillsFromDir,
  invalidateSkillsCache,
  loadSkillBySlug,
  getSkillIconPath,
  deleteSkill,
  skillExists,
  listSkillSlugs,
  skillNeedsIconDownload,
  downloadSkillIcon,
  isSkillForbiddenByPolicy,
  loadBuiltinSkills,
  loadOrgSkills,
  loadNestedSkills,
  type NestedSkillsLoad,
} from './storage.ts';
export { BUILTIN_SKILL_NEEDS_TOOL, builtinSkillsDir, isBuiltinSkillUsable, setBuiltinSkillsDirForTests, offerIncidentSkill, offerMeasuringSkills, setSpecsOffered } from './builtin-skills.ts';
export * from './skill-paths.ts';
export { NESTED_SKILL_SOURCES, NESTED_SKILLS_MAX_DEPTH, NESTED_SKILLS_MAX_FOLDERS, findNestedSkillFolders, nestedSkillName, nestedSkillScope } from './nested-skills.ts';
export * from './org-skills-types.ts';
export {
  LIBRARY_ENTRY_REF,
  ORG_SKILLS_DEFAULT_PATH,
  ORG_SKILLS_DEFAULT_REF,
  ORG_SKILLS_LIBRARY_FILE,
  ORG_SKILLS_SYNC_INTERVAL_MS,
  addOwnOrgSkillsRepository,
  configureLibrarySkills,
  getOrgSkillsState,
  isOrgSkillsSyncing,
  libraryEntryId,
  listOrgSkillFolders,
  onOrgSkillsChanged,
  orgSkillsRoot,
  readLibraryEntries,
  removeOwnOrgSkillsRepository,
  setOrgSkillsEnvironmentForTests,
  startOrgSkillsSync,
  syncLibraryEntries,
  onLibrarySynced,
  syncLibrarySkills,
  syncOrgSkills,
  type LibrarySkillListing,
  type LibrarySkillsClient,
  type LibrarySkillsEntry,
  type LibrarySource,
  type OrgSkillsEnvironment,
} from './org-skills.ts';
export * from './skills-policy.ts';
export * from './skill-scan.ts';
export { currentSkillsPolicy, currentSkillsPolicyState, skillsPolicyFingerprint } from './policy-state.ts';
export { POLICY_PROJECT_SKILL_DIRS, buildSkillsPolicySummary, listSkillsBlockedByPolicy, missingRequiredSkills } from './policy-blocked.ts';
export {
  SKILL_SCANS_FILE,
  installSkillFromFolder,
  isSkillFolder,
  readSkillScans,
  recordSkillScan,
  type InstallSkillOptions,
  type SkillScanRecord,
} from './install.ts';
export * from './overrides.ts';
export * from './skill-list.ts';
export * from './settings-view.ts';
export {
  SKILL_UNUSED_DAYS,
  SKILL_USAGE_KEPT_DAYS,
  SKILL_USAGE_FILE_NAME,
  localDay,
  readSkillUsage,
  recordSkillUse,
  skillUseCounts,
  skillUsesInWindow,
  type SkillUsage,
  type StoredSkillUse,
} from './usage.ts';
export {
  annotateSkillOverrides,
  getSkillOverridesView,
  readMachineSkillOverrides,
  readWorkspaceSkillOverrides,
  setSkillOverride,
  skillOverrideResolver,
} from './override-store.ts';
export { findSkillProblems, checkSkillFileContent, skillDirsFor } from './problems.ts';
export { buildSkillList, fileSkillsToOffer, type BuiltSkillList, type SkillListInput } from './skill-list-builder.ts';
export { buildSkillsSettingsView, createSkillStub, deleteSkillAt, skillLocationDir, updateSkillModes, type SkillsSettingsInput } from './settings-data.ts';
export { SKILL_MODE_KEYS, isSkillAvailableInMode, setSkillModesInFrontMatter, skillModeSlugsFromFrontMatter, skillNotInModeReason } from './mode-availability.ts';

// Servers started by skills (MCP-11)
export {
  SKILL_MCP_FILE,
  SessionSkillMcp,
  decideSkillMcp,
  listSkillMcpServers,
  onSkillMcpChanged,
  readSkillMcpFile,
  skillMcpRefusal,
  summarizeSkillMcp,
} from './skill-mcp.ts';
export type { SkillMcpDecision, SkillMcpServerEntry, SkillMcpServerState, SkillMcpSummary } from './skill-mcp-types.ts';
export { claimedSkillMcpServers, hiddenSkillMcpServers, readSkillMcpServers } from './skill-mcp-claims.ts';
