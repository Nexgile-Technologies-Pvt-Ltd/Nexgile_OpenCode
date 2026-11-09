/**
 * Skills Module
 *
 * Workspace skills are specialized instructions that extend Claude's capabilities.
 */

export * from './types.ts';
export {
  GLOBAL_AGENT_SKILLS_DIR,
  PROJECT_AGENT_SKILLS_DIR,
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
} from './storage.ts';
export {
  SKILL_SCANS_FILE,
  installSkillFromFolder,
  isSkillFolder,
  readSkillScans,
  recordSkillScan,
  type InstallSkillOptions,
  type SkillScanRecord,
} from './install.ts';
