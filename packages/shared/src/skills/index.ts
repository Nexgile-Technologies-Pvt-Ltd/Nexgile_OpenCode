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
  loadSkill,
  loadAllSkills,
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
} from './storage.ts';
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
export { buildSkillList, type BuiltSkillList, type SkillListInput } from './skill-list-builder.ts';
export { buildSkillsSettingsView, createSkillStub, deleteSkillAt, skillLocationDir, type SkillsSettingsInput } from './settings-data.ts';
