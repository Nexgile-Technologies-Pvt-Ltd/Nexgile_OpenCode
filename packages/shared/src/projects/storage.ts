/**
 * Project Storage
 *
 * CRUD operations for workspace-scoped projects.
 * Projects are stored at {workspaceRootPath}/projects/{projectSlug}/
 *
 * Note: All functions take `workspaceRootPath` (absolute path to workspace folder),
 * NOT a workspace slug. The `LoadedProject.workspaceId` is derived via basename().
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, unlinkSync } from 'fs';
import { basename, extname, join } from 'path';
import { workspaceFolderName } from '../utils/workspace-slug.ts';
import { randomUUID } from 'crypto';
import { atomicWriteFileSync, readOwnJson, getMimeType } from '../utils/files.ts';
import { noteBrokenFile } from '../utils/broken-files.ts';
import { generateUniqueSlug } from '../utils/slug.ts';
import { debug } from '../utils/debug.ts';
import { requireFolderName } from '../utils/folder-name.ts';
import { expandPath, toPortablePath } from '../utils/paths.ts';
import { estimateTokensDensityAware } from '../utils/large-response.ts';
import type {
  ProjectConfig,
  ProjectAsset,
  LoadedProject,
  CreateProjectInput,
  ProjectContextUrl,
  AddProjectContextUrlInput,
  ProjectPromptContext,
  UploadProjectAssetInput,
  ProjectConfigPatch,
} from './types.ts';
import { isProjectIconId, newProjectIcon } from './icons.ts';
import { newProjectColor } from './colors.ts';
import type { MemoryMode } from '@nexgile/session-tools-core';
import { followedOf } from '../memory/left-out.ts';
import { projectMemoryNoteText } from './memory-note.ts';
import { memoryWritten } from './memory-written.ts';
import { addProjectLibraryFiles, copyProjectLibrary, listProjectLibraryFilesForPrompt } from './library.ts';
import { releaseWorkspaceUpload } from './workspace-uploads.ts';
import { assertProjectInstructionsLength, normalizeProjectGoal, normalizeProjectName } from './instructions.ts';
import { assertValidCostLimit } from './usage.ts';
import { normalizeProjectSessionDefaults } from './session-defaults.ts';
import { readProjectBytes, readProjectText } from '../agent/core/project-files.ts';

// ============================================================
// Directory Utilities
// ============================================================

/**
 * Get path to workspace projects directory.
 */
export function getWorkspaceProjectsPath(workspaceRootPath: string): string {
  return join(workspaceRootPath, 'projects');
}

/**
 * Get path to a project folder within a workspace.
 */
export function getProjectPath(workspaceRootPath: string, projectSlug: string): string {
  return join(getWorkspaceProjectsPath(workspaceRootPath), requireFolderName(projectSlug, 'project'));
}

/**
 * Get path to a project's assets directory.
 */
export function getProjectAssetsPath(workspaceRootPath: string, projectSlug: string): string {
  return join(getProjectPath(workspaceRootPath, projectSlug), 'assets');
}

/** Filename of a project's agent-maintained "lessons learned" doc. */
export const MEMORY_FILENAME = 'MEMORY.md';

/**
 * Get path to a project's MEMORY.md. Deliberately a sibling of config.json
 * (outside assets/) so it never shows up in the asset manifest.
 */
export function getProjectMemoryPath(workspaceRootPath: string, projectSlug: string): string {
  return join(getProjectPath(workspaceRootPath, projectSlug), MEMORY_FILENAME);
}

/**
 * Ensure projects directory exists for a workspace.
 */
export function ensureProjectsDir(workspaceRootPath: string): void {
  const dir = getWorkspaceProjectsPath(workspaceRootPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

/**
 * Ensure a project's assets directory exists.
 */
export function ensureProjectAssetsDir(workspaceRootPath: string, projectSlug: string): void {
  const dir = getProjectAssetsPath(workspaceRootPath, projectSlug);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

// ============================================================
// Config Operations
// ============================================================

/**
 * Load project config.json.
 * Returns null if the config does not exist or fails to parse.
 */
export function loadProjectConfig(
  workspaceRootPath: string,
  projectSlug: string,
): ProjectConfig | null {
  const configPath = join(getProjectPath(workspaceRootPath, projectSlug), 'config.json');
  if (!existsSync(configPath)) return null;

  try {
    const config = readOwnJson<ProjectConfig>(configPath);
    // Everything else about a project asks for it by these two
    if (typeof config.id !== 'string' || typeof config.name !== 'string' || typeof config.slug !== 'string') { noteBrokenFile(configPath); return null; }

    // Expand portable paths on read so consumers always see absolute paths.
    if (config.workingDirectory) {
      config.workingDirectory = expandPath(config.workingDirectory);
    }

    return config;
  } catch (error) {
    debug('[loadProjectConfig] Failed to read project config:', projectSlug, error);
    return null;
  }
}

/**
 * Save project config.json (atomic write, bumps updatedAt).
 */
export function saveProjectConfig(workspaceRootPath: string, config: ProjectConfig): void {
  const dir = getProjectPath(workspaceRootPath, config.slug);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  const storageConfig: ProjectConfig = {
    ...config,
    updatedAt: Date.now(),
  };

  if (storageConfig.workingDirectory) {
    storageConfig.workingDirectory = toPortablePath(storageConfig.workingDirectory);
  }

  atomicWriteFileSync(join(dir, 'config.json'), JSON.stringify(storageConfig, null, 2));
}

// ============================================================
// Memory Operations
// ============================================================

/**
 * Load a project's MEMORY.md, capped at `maxTokens` for prompt injection.
 *
 * Returns `null` when the file is missing or effectively empty. Over the budget,
 * the start and the end are kept with a marker between them: notes are appended
 * at the end (`appendProjectMemoryEntry`), while older files were written
 * newest-first at the top. The returned string — marker included — stays within
 * the token budget.
 */
export function loadProjectMemory(
  workspaceRootPath: string,
  projectSlug: string,
  maxTokens = 5000,
): string | null {
  const memoryPath = getProjectMemoryPath(workspaceRootPath, projectSlug);
  if (!existsSync(memoryPath)) return null;

  let content: string;
  try {
    content = readProjectText(memoryPath);
  } catch (error) {
    debug('[loadProjectMemory] Failed to read MEMORY.md:', projectSlug, error);
    return null;
  }

  if (!content.trim()) return null;
  content = followedOf({ workspaceRootPath, projectSlug }, content);

  const tokens = estimateTokensDensityAware(content);
  if (tokens <= maxTokens) return content;

  // Over budget: reserve room for the marker, then keep 30% from the start and 70%
  // from the end (where new notes land). `charsPerToken` is derived from the actual
  // content so a density-corrected estimate (base64-heavy memory) still maps back to
  // a sensible character budget.
  const marker = `\n\n…[MEMORY.md is over the ${maxTokens}-token cap; its middle is omitted]…\n\n`;
  const markerTokens = estimateTokensDensityAware(marker);
  const bodyBudget = Math.max(0, maxTokens - markerTokens);
  const charsPerToken = content.length / tokens;
  const charBudget = Math.floor(bodyBudget * charsPerToken);
  const headChars = Math.floor(charBudget * 0.3);
  const head = content.slice(0, headChars).trimEnd();
  const tail = content.slice(content.length - (charBudget - headChars)).trimStart();
  return `${head}${marker}${tail}`;
}

/**
 * Append a note to a project's MEMORY.md under a `## <heading>` line, creating
 * the file. One O_APPEND write and no read-modify-write, so sessions appending
 * at the same time keep each other's notes (rewriting the file with Write/Edit
 * from a session-start snapshot lost them).
 */
export function appendProjectMemoryEntry(
  workspaceRootPath: string,
  projectSlug: string,
  heading: string,
  note: string,
): { path: string; heading: string; bytesAppended: number } {
  const path = getProjectMemoryPath(workspaceRootPath, projectSlug);
  mkdirSync(getProjectPath(workspaceRootPath, projectSlug), { recursive: true });
  const cleanHeading = heading.replace(/\s+/g, ' ').trim();
  // Reading only to pick the blank line before the heading; the write itself never rewrites.
  const existing = existsSync(path) ? readProjectText(path) : '';
  const separator = existing === '' ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  const chunk = `${separator}## ${cleanHeading}\n\n${projectMemoryNoteText(note)}\n`;
  appendFileSync(path, chunk, 'utf-8');
  memoryWritten(path);
  return { path, heading: cleanHeading, bytesAppended: Buffer.byteLength(chunk, 'utf-8') };
}

// ============================================================
// Load Operations
// ============================================================

/**
 * Load a single project by slug.
 */
export function loadProject(
  workspaceRootPath: string,
  projectSlug: string,
): LoadedProject | null {
  const config = loadProjectConfig(workspaceRootPath, projectSlug);
  if (!config) return null;

  const folderPath = getProjectPath(workspaceRootPath, projectSlug);
  const assetsPath = getProjectAssetsPath(workspaceRootPath, projectSlug);
  const workspaceId = workspaceFolderName(workspaceRootPath);

  return {
    config,
    folderPath,
    assetsPath,
    workspaceRootPath,
    workspaceId,
  };
}

/**
 * Load a project by id (scans workspace projects for a matching id).
 * Slugs are unique within a workspace, but callers may persist the project id
 * on a session (more stable across renames).
 */
export function loadProjectById(
  workspaceRootPath: string,
  projectId: string,
): LoadedProject | null {
  const projects = loadWorkspaceProjects(workspaceRootPath);
  return projects.find((p) => p.config.id === projectId) ?? null;
}

/**
 * Load all projects for a workspace.
 */
export function loadWorkspaceProjects(workspaceRootPath: string): LoadedProject[] {
  const projects: LoadedProject[] = [];
  const projectsDir = getWorkspaceProjectsPath(workspaceRootPath);

  if (!existsSync(projectsDir)) return projects;

  const entries = readdirSync(projectsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const project = loadProject(workspaceRootPath, entry.name);
    if (project) projects.push(project);
  }

  return projects;
}

// ============================================================
// Create / Update / Delete
// ============================================================

/**
 * Generate a URL-safe, workspace-unique project slug.
 */
export function generateProjectSlug(workspaceRootPath: string, name: string): string {
  const projectsDir = getWorkspaceProjectsPath(workspaceRootPath);
  const existingSlugs = new Set<string>();
  if (existsSync(projectsDir)) {
    for (const entry of readdirSync(projectsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) existingSlugs.add(entry.name);
    }
  }
  return generateUniqueSlug(name, existingSlugs, 'project');
}

/**
 * In a workspace's folder (not its projects folder, whose entries are the projects): its projects
 * were given a missing colour and icon.
 */
const PROJECT_LOOKS_MARKER = '.project-looks-assigned';

/**
 * Once per workspace: each project made before new projects got a colour (and an icon) of their
 * own gets the ones a new project would, oldest first, each different from the others. They are
 * saved as a choice in Project settings would be, and settings change or clear them; the marker
 * keeps this from running again, so a colour cleared there stays cleared. Returns how many changed.
 */
export function assignMissingProjectLooksOnce(workspaceRootPath: string): number {
  const projectsDir = getWorkspaceProjectsPath(workspaceRootPath);
  if (!existsSync(projectsDir)) return 0;
  const marker = join(workspaceRootPath, PROJECT_LOOKS_MARKER);
  if (existsSync(marker)) return 0;
  const configs = loadWorkspaceProjects(workspaceRootPath)
    .map(p => p.config)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  let changed = 0;
  configs.forEach((config, index) => {
    if (config.color && config.icon) return;
    const others = configs.filter((_, i) => i !== index);
    const next: ProjectConfig = {
      ...config,
      ...(config.icon ? {} : { icon: newProjectIcon(config.name, others.map(p => p.icon)) }),
      ...(config.color ? {} : { color: newProjectColor(others.map(p => p.color)) }),
    };
    saveProjectConfig(workspaceRootPath, next);
    configs[index] = next;
    changed++;
  });
  writeFileSync(marker, '');
  return changed;
}

/**
 * Create a new project in a workspace.
 */
export function createProject(
  workspaceRootPath: string,
  input: CreateProjectInput,
): ProjectConfig {
  assertProjectInstructionsLength(input.details);
  const name = normalizeProjectName(input.name) ?? '';
  const slug = generateProjectSlug(workspaceRootPath, name);
  const now = Date.now();
  const goal = normalizeProjectGoal(input.goal);

  // An icon and a colour of its own, so the sidebar and the Projects page tell projects apart
  // (PRJ-11); Project settings change either
  const others = loadWorkspaceProjects(workspaceRootPath).map(p => p.config);
  const icon = newProjectIcon(name, others.map(p => p.icon));
  const color = input.color || newProjectColor(others.map(p => p.color));

  const config: ProjectConfig = {
    id: `proj_${randomUUID().slice(0, 8)}`,
    slug,
    name,
    description: input.description,
    workingDirectory: input.workingDirectory,
    details: input.details,
    ...(goal ? { goal } : {}),
    icon,
    colorTheme: input.colorTheme,
    color,
    ...(typeof input.threadsOpenPullRequests === 'boolean' ? { threadsOpenPullRequests: input.threadsOpenPullRequests } : {}),
    ...(input.pinned ? { pinnedAt: now } : {}),
    createdAt: now,
    updatedAt: now,
  };

  saveProjectConfig(workspaceRootPath, config);
  ensureProjectAssetsDir(workspaceRootPath, slug);

  return config;
}

/**
 * Copy a project's context into another project ("Import from project"): every file and
 * folder of its Library (each keeping its original or its session, see
 * `copyProjectLibrary`) and every saved link, plus the instructions (`details`) unless
 * `includeDetails` is false. Sessions, MEMORY.md and settings are not copied, and the
 * source is only read. Copies keep their names (a clash gets " (2)", " (3)", …) and a
 * link the target already has is not added twice.
 */
export function copyProjectContext(
  workspaceRootPath: string,
  sourceSlug: string,
  targetSlug: string,
  options: { includeDetails?: boolean } = {},
): { assetsCopied: number; urlsCopied: number; detailsCopied: boolean } {
  const source = loadProjectConfig(workspaceRootPath, sourceSlug);
  if (!source) throw new Error(`Project not found: ${sourceSlug}`);
  if (!projectExists(workspaceRootPath, targetSlug)) throw new Error(`Project not found: ${targetSlug}`);
  if (sourceSlug === targetSlug) throw new Error('A workstream cannot import from itself');

  const assetsCopied = copyProjectLibrary(workspaceRootPath, sourceSlug, targetSlug);

  let urlsCopied = 0;
  const targetUrls = new Set(listProjectContextUrls(workspaceRootPath, targetSlug).map((entry) => entry.url));
  for (const entry of listProjectContextUrls(workspaceRootPath, sourceSlug)) {
    if (targetUrls.has(entry.url)) continue;
    addProjectContextUrl(workspaceRootPath, targetSlug, { url: entry.url, title: entry.title, note: entry.note });
    targetUrls.add(entry.url);
    urlsCopied++;
  }

  const detailsCopied = options.includeDetails !== false && !!source.details?.trim();
  if (detailsCopied) updateProject(workspaceRootPath, targetSlug, { details: source.details });

  return { assetsCopied, urlsCopied, detailsCopied };
}

/**
 * Create a project with its starting context in one step (New project form): the config,
 * the files in `input.assets`, the links in `input.contextUrls`, and, for "Import from
 * project", what `copyProjectContext` copies from `input.copyFromProjectId`. Instructions
 * typed in the form win over the imported ones. If any step fails the half-made project
 * is removed and the error is thrown, so a failed Create leaves nothing behind.
 */
export function createProjectWithContext(
  workspaceRootPath: string,
  input: CreateProjectInput,
): ProjectConfig {
  // Resolve the source first: an unknown source must fail before anything is written.
  const source = input.copyFromProjectId ? loadProjectById(workspaceRootPath, input.copyFromProjectId) : null;
  if (input.copyFromProjectId && !source) {
    throw new Error(`Project to import from was not found: ${input.copyFromProjectId}`);
  }
  // Validate every link up front for the same reason.
  for (const entry of input.contextUrls ?? []) normalizeProjectContextUrl(entry.url);

  const { assets, contextUrls, copyFromProjectId: _copyFrom, ...base } = input;
  const config = createProject(workspaceRootPath, base);
  try {
    if (source) {
      copyProjectContext(workspaceRootPath, source.config.slug, config.slug, {
        includeDetails: !input.details?.trim(),
      });
    }
    // Files picked from disk go into the Library like Add files… (its limits, and each
    // remembers its original, so "original changed" and Replace work); text or base64
    // contents have no original and are stored as they are.
    const picked = (assets ?? []).filter((asset) => asset.sourcePath && asset.base64 === undefined && asset.text === undefined);
    if (picked.length > 0) {
      const { failed } = addProjectLibraryFiles(workspaceRootPath, config.slug, picked.map((asset) => asset.sourcePath!), { keepUploads: true });
      if (failed.length > 0) throw new Error(`Could not copy ${failed[0]!.name}: ${failed[0]!.reason}`);
    }
    for (const asset of assets ?? []) {
      if (!picked.includes(asset)) uploadProjectAsset(workspaceRootPath, config.slug, asset);
    }
    for (const entry of contextUrls ?? []) addProjectContextUrl(workspaceRootPath, config.slug, entry);
    // Only now: a creation that fails is tried again with the same files
    for (const asset of picked) releaseWorkspaceUpload(workspaceRootPath, asset.sourcePath!);
  } catch (error) {
    deleteProject(workspaceRootPath, config.slug);
    throw error;
  }
  return loadProjectConfig(workspaceRootPath, config.slug) ?? config;
}

/**
 * Update a project's config with a partial patch.
 * `id` and `slug` cannot be changed.
 */
export function updateProject(
  workspaceRootPath: string,
  projectSlug: string,
  patch: ProjectConfigPatch,
): ProjectConfig {
  const existing = loadProjectConfig(workspaceRootPath, projectSlug);
  if (!existing) {
    throw new Error(`Project not found: ${projectSlug}`);
  }
  // New Instructions over the limit are refused; a patch that leaves them alone never is,
  // so a project saved before the limit keeps its text (PRJ-02).
  if (typeof patch.details === 'string' && patch.details !== existing.details) {
    assertProjectInstructionsLength(patch.details);
  }
  // An emptied name keeps the one the project has: a row without a name cannot be found again
  if ('name' in patch) patch = { ...patch, name: normalizeProjectName(patch.name) ?? existing.name };
  if ('goal' in patch) patch = { ...patch, goal: normalizeProjectGoal(patch.goal) };
  if (patch.icon !== undefined && patch.icon !== null && !isProjectIconId(patch.icon)) {
    throw new Error(`Unknown project icon: ${patch.icon}`);
  }
  if ('costLimitUsd' in patch) assertValidCostLimit(patch.costLimitUsd);
  // PRJ-09: unknown values are dropped; nothing left removes the key.
  if ('sessionDefaults' in patch) patch = { ...patch, sessionDefaults: normalizeProjectSessionDefaults(patch.sessionDefaults) ?? null };

  const updated = {
    ...existing,
    ...patch,
    id: existing.id,
    slug: existing.slug,
    createdAt: existing.createdAt,
    updatedAt: Date.now(),
  } as ProjectConfig & { icon?: string | null; color?: string | null; description?: string | null; workingDirectory?: string | null };
  // null clears (PRJ-11: the icon picker's and the colour picker's "None"; Settings → General's
  // emptied Description and Folder; an emptied Goal is normalized to nothing above)
  if (updated.icon === null) delete updated.icon;
  if (updated.color === null) delete updated.color;
  if (updated.description === null) delete updated.description;
  if (updated.workingDirectory === null) delete updated.workingDirectory;
  if (updated.goal === undefined) delete updated.goal;
  // Emptied Instructions are none. They come as an empty text: a field that is undefined does not get over the wire
  if (!updated.details?.trim()) delete updated.details;

  // A removed cost limit leaves no key behind.
  if (updated.costLimitUsd === null || updated.costLimitUsd === undefined) delete updated.costLimitUsd;
  if (!updated.sessionDefaults) delete updated.sessionDefaults;
  // ART-35: only on or off is kept; null (inherit) or anything else removes it
  if (typeof updated.artifactsAutoCreate !== 'boolean') delete (updated as { artifactsAutoCreate?: unknown }).artifactsAutoCreate;

  saveProjectConfig(workspaceRootPath, updated);
  return updated;
}

/**
 * Delete a project (removes folder and all assets).
 * Caller is responsible for unsetting `projectId` on sessions that referenced it.
 */
export function deleteProject(workspaceRootPath: string, projectSlug: string): void {
  const dir = getProjectPath(workspaceRootPath, projectSlug);
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true });
  }
}

/**
 * Check if a project exists in a workspace.
 */
export function projectExists(workspaceRootPath: string, projectSlug: string): boolean {
  return existsSync(join(getProjectPath(workspaceRootPath, projectSlug), 'config.json'));
}

// ============================================================
// Asset Operations
// ============================================================

/**
 * Sanitize an upload filename so it stays inside the assets directory.
 * Strips path separators and leading dots; falls back to a uuid name if empty.
 */
export function sanitizeAssetFilename(filename: string): string {
  // Strip path separators AND control chars (NUL/newlines/DEL) so a crafted upload name can't
  // escape the assets dir or, once listed, forge new lines in the <project_assets> prompt block.
  // eslint-disable-next-line no-control-regex
  const base = basename(filename).replace(/[\\/\x00-\x1f\x7f]+/g, '').replace(/^\.+/, '');
  if (!base) return `asset_${randomUUID().slice(0, 8)}`;
  return base.slice(0, 255);
}

/**
 * List all assets for a project (sorted newest first).
 */
export function listProjectAssets(
  workspaceRootPath: string,
  projectSlug: string,
): ProjectAsset[] {
  ensureProjectAssetsDir(workspaceRootPath, projectSlug);

  const assetsDir = getProjectAssetsPath(workspaceRootPath, projectSlug);
  if (!existsSync(assetsDir)) return [];

  const assets: ProjectAsset[] = [];
  for (const entry of readdirSync(assetsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const filePath = join(assetsDir, entry.name);
    try {
      const stats = statSync(filePath);
      assets.push({
        filename: entry.name,
        sizeBytes: stats.size,
        mimeType: getMimeType(filePath),
        uploadedAt: stats.mtimeMs,
        absolutePath: filePath,
      });
    } catch (error) {
      debug('[listProjectAssets] Failed to stat asset:', filePath, error);
    }
  }

  assets.sort((a, b) => b.uploadedAt - a.uploadedAt);
  return assets;
}

export type { UploadProjectAssetInput } from './types.ts';

/**
 * Upload (write) an asset into the project's assets directory.
 * Accepts base64, text, or a sourcePath to copy from.
 * Resolves filename collisions by appending `-{n}` before the extension.
 */
export function uploadProjectAsset(
  workspaceRootPath: string,
  projectSlug: string,
  input: UploadProjectAssetInput,
): ProjectAsset {
  if (!projectExists(workspaceRootPath, projectSlug)) {
    throw new Error(`Project not found: ${projectSlug}`);
  }

  ensureProjectAssetsDir(workspaceRootPath, projectSlug);

  const safeName = sanitizeAssetFilename(input.filename);
  const assetsDir = getProjectAssetsPath(workspaceRootPath, projectSlug);
  const targetPath = resolveUniqueAssetPath(assetsDir, safeName);

  if (input.base64 !== undefined) {
    writeFileSync(targetPath, Buffer.from(input.base64, 'base64'));
  } else if (input.text !== undefined) {
    writeFileSync(targetPath, input.text, 'utf-8');
  } else if (input.sourcePath) {
    if (!existsSync(input.sourcePath)) {
      throw new Error(`Source file does not exist: ${input.sourcePath}`);
    }
    const data = readProjectBytes(input.sourcePath);
    writeFileSync(targetPath, data);
  } else {
    throw new Error('uploadProjectAsset requires one of: base64, text, sourcePath');
  }

  const stats = statSync(targetPath);
  return {
    filename: basename(targetPath),
    sizeBytes: stats.size,
    mimeType: getMimeType(targetPath),
    uploadedAt: stats.mtimeMs,
    absolutePath: targetPath,
  };
}

/**
 * Delete a single asset from a project (no-op if missing).
 */
export function deleteProjectAsset(
  workspaceRootPath: string,
  projectSlug: string,
  filename: string,
): void {
  const safe = sanitizeAssetFilename(filename);
  const target = join(getProjectAssetsPath(workspaceRootPath, projectSlug), safe);
  if (!existsSync(target)) return;

  // Refuse to follow path traversal — `safe` should already be the bare filename.
  if (basename(target) !== safe) {
    throw new Error(`Refusing to delete asset outside assets directory: ${filename}`);
  }

  try {
    unlinkSync(target);
  } catch (error) {
    debug('[deleteProjectAsset] Failed to delete asset:', target, error);
    throw error;
  }
}

/**
 * Resolve a target path inside `assetsDir` that does not collide with existing files.
 * Returns the original name if free; otherwise appends `-2`, `-3`, ... before the extension.
 */
function resolveUniqueAssetPath(assetsDir: string, filename: string): string {
  const candidate = join(assetsDir, filename);
  if (!existsSync(candidate)) return candidate;

  const ext = extname(filename);
  const stem = ext ? filename.slice(0, -ext.length) : filename;

  let counter = 2;
  while (existsSync(join(assetsDir, `${stem}-${counter}${ext}`))) counter++;
  return join(assetsDir, `${stem}-${counter}${ext}`);
}

// ============================================================
// Context URL Operations
// ============================================================

/** Longest URL accepted as project context. */
export const MAX_CONTEXT_URL_LENGTH = 2048;
const MAX_CONTEXT_URL_TITLE_LENGTH = 200;
const MAX_CONTEXT_URL_NOTE_LENGTH = 1000;

/**
 * Normalize a user-typed URL for storage as project context.
 * Accepts http(s) URLs; a bare host such as `docs.example.com/guide` gets `https://`.
 * Throws on anything else (other schemes, spaces, missing host, over-long input).
 */
export function normalizeProjectContextUrl(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) throw new Error('URL is empty');
  if (trimmed.length > MAX_CONTEXT_URL_LENGTH) {
    throw new Error(`URL is longer than ${MAX_CONTEXT_URL_LENGTH} characters`);
  }
  if (/\s/.test(trimmed)) throw new Error(`Not a valid URL: ${trimmed}`);

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  // `localhost:3000` parses as scheme "localhost:", so only trust a scheme followed by `//` or a known one.
  const looksLikeHostPort = /^[^/:]+:\d+(\/|$)/.test(trimmed);
  const candidate = hasScheme && !looksLikeHostPort ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Not a valid URL: ${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Only http and https URLs can be saved (got ${parsed.protocol.replace(/:$/, '')})`);
  }
  if (!parsed.hostname) throw new Error(`Not a valid URL: ${trimmed}`);
  // Saved URLs go into config.json and the system prompt, so never keep credentials in them.
  if (parsed.username || parsed.password) {
    throw new Error('URLs with a username or password cannot be saved as links of a workstream');
  }
  return parsed.href;
}

/** Collapse a label to one trimmed line of at most `max` characters; empty → undefined. */
function cleanContextUrlText(value: string | undefined, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  const flat = String(value).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat ? flat.slice(0, max) : undefined;
}

/**
 * List a project's saved context URLs (oldest first, the order they were added).
 * Returns [] when the project does not exist.
 */
export function listProjectContextUrls(
  workspaceRootPath: string,
  projectSlug: string,
): ProjectContextUrl[] {
  const config = loadProjectConfig(workspaceRootPath, projectSlug);
  if (!config || !Array.isArray(config.contextUrls)) return [];
  return config.contextUrls.filter(
    (entry): entry is ProjectContextUrl => !!entry && typeof entry.url === 'string' && typeof entry.id === 'string',
  );
}

/**
 * Save a URL as project context. Adding a URL that is already saved updates its
 * title/note (when given) instead of creating a duplicate.
 */
export function addProjectContextUrl(
  workspaceRootPath: string,
  projectSlug: string,
  input: AddProjectContextUrlInput,
): ProjectContextUrl {
  const config = loadProjectConfig(workspaceRootPath, projectSlug);
  if (!config) throw new Error(`Project not found: ${projectSlug}`);

  const url = normalizeProjectContextUrl(input.url);
  const title = cleanContextUrlText(input.title, MAX_CONTEXT_URL_TITLE_LENGTH);
  const note = cleanContextUrlText(input.note, MAX_CONTEXT_URL_NOTE_LENGTH);
  const existing = listProjectContextUrls(workspaceRootPath, projectSlug);

  const match = existing.find((entry) => entry.url === url);
  if (match) {
    const updated: ProjectContextUrl = {
      ...match,
      ...(title !== undefined ? { title } : {}),
      ...(note !== undefined ? { note } : {}),
    };
    saveProjectConfig(workspaceRootPath, {
      ...config,
      contextUrls: existing.map((entry) => (entry.id === match.id ? updated : entry)),
    });
    return updated;
  }

  const entry: ProjectContextUrl = {
    id: `url_${randomUUID().slice(0, 8)}`,
    url,
    ...(title !== undefined ? { title } : {}),
    ...(note !== undefined ? { note } : {}),
    addedAt: Date.now(),
  };
  saveProjectConfig(workspaceRootPath, { ...config, contextUrls: [...existing, entry] });
  return entry;
}

/**
 * Remove a saved context URL by id (or by its URL). Returns whether anything was removed.
 */
export function removeProjectContextUrl(
  workspaceRootPath: string,
  projectSlug: string,
  idOrUrl: string,
): boolean {
  const config = loadProjectConfig(workspaceRootPath, projectSlug);
  if (!config) throw new Error(`Project not found: ${projectSlug}`);

  const existing = listProjectContextUrls(workspaceRootPath, projectSlug);
  let normalized: string | null = null;
  try {
    normalized = normalizeProjectContextUrl(idOrUrl);
  } catch {
    // Not a URL: match by id only.
  }
  const remaining = existing.filter((entry) => entry.id !== idOrUrl && entry.url !== normalized);
  if (remaining.length === existing.length) return false;
  saveProjectConfig(workspaceRootPath, { ...config, contextUrls: remaining });
  return true;
}

// ============================================================
// Prompt Context
// ============================================================

/**
 * Snapshot a project for system-prompt injection: description, details, the
 * assets manifest, saved context URLs and MEMORY.md (left out when memory is off).
 * Shared by every agent backend.
 */
export function buildProjectPromptContext(
  workspaceRootPath: string,
  project: LoadedProject,
  memoryMode: MemoryMode = 'learn',
): ProjectPromptContext {
  const slug = project.config.slug;
  const urls = listProjectContextUrls(workspaceRootPath, slug).map((entry) => ({
    url: entry.url,
    ...(entry.title ? { title: entry.title } : {}),
    ...(entry.note ? { note: entry.note } : {}),
  }));
  return {
    name: project.config.name,
    ...(project.config.goal ? { goal: project.config.goal } : {}),
    description: project.config.description,
    details: project.config.details,
    assetsPath: getProjectAssetsPath(workspaceRootPath, slug),
    assets: [
      ...listProjectAssets(workspaceRootPath, slug).map((a) => ({
        filename: a.filename,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
      })),
      // Folders added to the Library (PRJ-05): their files, as folder/relative/path.
      ...listProjectLibraryFilesForPrompt(workspaceRootPath, slug),
    ],
    ...(urls.length > 0 ? { urls } : {}),
    memoryPath: getProjectMemoryPath(workspaceRootPath, slug),
    // Memory off: the project block keeps its context and assets but no memory.
    memoryContent: memoryMode === 'off' ? undefined : loadProjectMemory(workspaceRootPath, slug) ?? undefined,
    memoryMode,
  };
}
