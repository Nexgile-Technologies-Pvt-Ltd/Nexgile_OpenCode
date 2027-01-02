/**
 * Projects Module
 *
 * Public exports for project management.
 */

export type {
  ProjectConfig,
  ProjectAsset,
  CreateProjectInput,
  LoadedProject,
  ProjectPromptContext,
  ProjectContextUrl,
  AddProjectContextUrlInput,
  UploadProjectAssetInput,
  ProjectFolderCheck,
  ProjectFolderProblem,
  ProjectFolderProblemCode,
  ProjectConfigPatch,
  ProjectEnvironment,
  ProjectEnvironmentInput,
  ProjectEnvVariable,
  ProjectRunKind,
  ProjectRunStatus,
} from './types.ts';

// Defaults for new sessions (PRJ-09)
export { normalizeProjectSessionDefaults, takesProjectSessionDefaults } from './session-defaults.ts';
export type { ProjectSessionDefaults } from './session-defaults.ts';

// Icons (PRJ-11)
export { PROJECT_ICON_IDS, isProjectIconId } from './icons.ts';
export { onMemoryWritten } from './memory-written.ts';
export { PROJECT_COLOR_PALETTE, NEW_PROJECT_COLORS, newProjectColor } from './colors.ts';
export type { ProjectIconId } from './icons.ts';

// Environment (PRJ-07): variables, secrets (credential store), setup and run commands
export {
  PROJECT_ENV_NAME_PATTERN,
  MAX_PROJECT_ENV_ENTRIES,
  projectEnvNameProblem,
  assertProjectEnvName,
  normalizeProjectEnvironment,
  withSecretName,
  withoutSecretName,
  projectSecretsCredentialId,
  getProjectSecrets,
  setProjectSecret,
  deleteProjectSecret,
  deleteAllProjectSecrets,
  buildProjectEnv,
  projectRunEnv,
  loadProjectEnv,
  findServerAddress,
} from './environment.ts';
export type { ProjectSecretStore } from './environment.ts';

export type { ProjectTools, ProjectToolList, ProjectToolKind } from './tools.ts';
export {
  isProjectToolOn,
  filterProjectTools,
  projectToolsAreOpen,
  setProjectToolSwitch,
  setProjectToolsOnlySwitchedOn,
  skillSwitchKey,
} from './tools.ts';

export {
  // Path utilities
  ensureProjectsDir,
  ensureProjectAssetsDir,
  getWorkspaceProjectsPath,
  getProjectPath,
  getProjectAssetsPath,
  getProjectMemoryPath,
  MEMORY_FILENAME,
  // Config operations
  loadProjectConfig,
  saveProjectConfig,
  // Memory operations
  loadProjectMemory,
  appendProjectMemoryEntry,
  // Load operations
  loadProject,
  loadProjectById,
  loadWorkspaceProjects,
  // Create/update/delete
  generateProjectSlug,
  createProject,
  createProjectWithContext,
  assignMissingProjectLooksOnce,
  copyProjectContext,
  updateProject,
  deleteProject,
  projectExists,
  // Asset operations
  listProjectAssets,
  uploadProjectAsset,
  deleteProjectAsset,
  sanitizeAssetFilename,
  // Context URL operations
  MAX_CONTEXT_URL_LENGTH,
  normalizeProjectContextUrl,
  listProjectContextUrls,
  addProjectContextUrl,
  removeProjectContextUrl,
  // Prompt context
  buildProjectPromptContext,
} from './storage.ts';

// Library (PRJ-05): context files with where each came from
export {
  LIBRARY_FILE_LIMITS,
  LIBRARY_FOLDER_LIMITS,
  LibraryError,
  getProjectLibraryPath,
  pickFolderFiles,
  folderStamp,
  listProjectLibrary,
  addProjectLibraryFiles,
  addProjectLibraryFolder,
  replaceProjectLibraryItem,
  removeProjectLibraryItem,
  saveSessionOutputToLibrary,
  saveThreadDeliveriesToLibrary,
  saveThreadScreenshotsToLibrary,
  // ART-36: an artifact export as a Library copy
  saveArtifactExportToLibrary,
  listProjectLibraryFilesForPrompt,
  copyProjectLibrary,
  // ART-03: versions
  LIBRARY_VERSIONS_KEPT,
  getLibraryVersionsPath,
  restoreProjectLibraryVersion,
  fileDigest,
  // MCH-2: what a thread saved on its own machine
  libraryVersionFiles,
  adoptLibraryVersion,
} from './library.ts';
export { WORKSPACE_UPLOADS_DIR } from './workspace-uploads.ts';
export type {
  LibraryItem,
  LibraryItemKind,
  LibraryItemOrigin,
  ProjectLibraryEntry,
  LibraryVersion,
  ProjectLibraryVersionEntry,
  AddLibraryFilesResult,
  AddLibraryFolderResult,
  SaveSessionOutputInput,
  ThreadDeliveriesInput,
  ArtifactExportToLibraryInput,
  LibraryArtifactSource,
  FolderPick,
} from './library.ts';

// Instructions limit and Goal (PRJ-02)
export {
  PROJECT_INSTRUCTIONS_MAX,
  instructionsOverBy,
  ProjectInstructionsTooLongError,
  assertProjectInstructionsLength,
  normalizeProjectGoal,
  INSTRUCTIONS_TEMPLATE_PARTS,
  buildInstructionsTemplate,
} from './instructions.ts';
export type { InstructionsTemplatePart } from './instructions.ts';

// Usage and cost limit (PRJ-10)
export { getProjectUsageLedgerPath, appendProjectUsageRecord, keepOneProjectUsageRecord, readProjectUsageRecords } from './usage-ledger.ts';
export {
  PROJECT_COST_LIMIT_MAX_USD,
  usageDay,
  isCostLimitReached,
  costLimitProblem,
  parseTypedDollars,
  assertValidCostLimit,
  formatUsd,
  costLimitRefusal,
  projectSpentUsd,
  summarizeProjectUsage,
} from './usage.ts';
export type { ProjectUsageRecord, ProjectUsageSession, ProjectUsageRow, ProjectUsageSummary } from './usage.ts';
