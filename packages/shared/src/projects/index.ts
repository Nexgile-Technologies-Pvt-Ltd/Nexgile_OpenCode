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
} from './types.ts';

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

