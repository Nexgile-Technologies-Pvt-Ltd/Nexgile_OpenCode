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
  listProjectLibraryFilesForPrompt,
} from './library.ts';
export type {
  LibraryItem,
  LibraryItemKind,
  LibraryItemOrigin,
  ProjectLibraryEntry,
  AddLibraryFilesResult,
  AddLibraryFolderResult,
  SaveSessionOutputInput,
  FolderPick,
} from './library.ts';
