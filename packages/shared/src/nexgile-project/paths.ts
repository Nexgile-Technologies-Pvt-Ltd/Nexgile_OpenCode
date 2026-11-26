/**
 * Project-level `.nexgile/` folder: where a project keeps its specs, steering,
 * hooks and custom agents (the Nexgile equivalent of Kiro's `.kiro/`).
 *
 *   <projectRoot>/.nexgile/
 *     ├── specs/<name>/{requirements|bugfix,design,tasks}.md   (E5)
 *     ├── steering/*.md                                         (E6)
 *     ├── hooks/<id>.json                                       (E7)
 *     └── agents/*.md|json                                      (E9-7)
 *   <projectRoot>/.nexgileignore                                (E6-4)
 *
 * Global (user-level) counterparts live in the app's config folder
 * (`~/.nexgile-opencode/`, or NEXGILE_CONFIG_DIR): `steering/`, `agents/`, `hooks/` and
 * the global ignore file `nexgileignore`.
 *
 * The project root is the folder the user works in: the session's working
 * directory, else the workspace's default working directory, else the
 * workspace folder itself (so a workspace without any folder still has one
 * place for its specs, steering and hooks).
 *
 * Trust (issue #15, KR-130): project-level steering, hooks and agents must load
 * only when `isFolderTrusted(projectRoot)` (config/trusted-folders.ts) is true,
 * as project skills and context files already do. An untrusted folder's
 * `.nexgile/` content can come from anyone who wrote to the repository.
 */

import { existsSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import { loadWorkspaceConfig } from '../workspaces/storage.ts';

/** Name of the project-level folder. */
export const NEXGILE_PROJECT_DIR_NAME = '.nexgile';

/** Sub-folders of `.nexgile/` (project) and of the global config folder. */
export const NEXGILE_SPECS_DIR_NAME = 'specs';
export const NEXGILE_STEERING_DIR_NAME = 'steering';
export const NEXGILE_HOOKS_DIR_NAME = 'hooks';
export const NEXGILE_AGENTS_DIR_NAME = 'agents';

/** Project ignore file (gitignore syntax), at the project root. */
export const NEXGILE_IGNORE_FILE_NAME = '.nexgileignore';
/** Global ignore file, in the global config folder. */
export const NEXGILE_GLOBAL_IGNORE_FILE_NAME = 'nexgileignore';

function isDirectory(path: string | undefined): path is string {
  if (!path) return false;
  try {
    return existsSync(path) && statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export interface ProjectRootInput {
  /** Workspace folder (`~/.nexgile-opencode/workspaces/<slug>`). */
  workspaceRootPath: string;
  /** Session (or caller-chosen) working directory, when there is one. */
  workingDirectory?: string | null;
}

/**
 * The folder `.nexgile/` lives in, for a workspace and an optional working
 * directory. Missing or non-directory candidates are skipped.
 */
export function resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory }: ProjectRootInput): string {
  if (isDirectory(workingDirectory ?? undefined)) return resolve(workingDirectory!);
  try {
    const defaultDir = loadWorkspaceConfig(workspaceRootPath)?.defaults?.workingDirectory;
    if (isDirectory(defaultDir)) return resolve(defaultDir);
  } catch {
    // An unreadable workspace config falls back to the workspace folder
  }
  return resolve(workspaceRootPath);
}

/** `<projectRoot>/.nexgile` */
export function getProjectNexgileDir(projectRoot: string): string {
  return join(projectRoot, NEXGILE_PROJECT_DIR_NAME);
}
export function getProjectSpecsDir(projectRoot: string): string {
  return join(getProjectNexgileDir(projectRoot), NEXGILE_SPECS_DIR_NAME);
}
export function getProjectSteeringDir(projectRoot: string): string {
  return join(getProjectNexgileDir(projectRoot), NEXGILE_STEERING_DIR_NAME);
}
export function getProjectHooksDir(projectRoot: string): string {
  return join(getProjectNexgileDir(projectRoot), NEXGILE_HOOKS_DIR_NAME);
}
export function getProjectAgentsDir(projectRoot: string): string {
  return join(getProjectNexgileDir(projectRoot), NEXGILE_AGENTS_DIR_NAME);
}
export function getProjectIgnoreFile(projectRoot: string): string {
  return join(projectRoot, NEXGILE_IGNORE_FILE_NAME);
}

/** The global config folder (`~/.nexgile-opencode`, or NEXGILE_CONFIG_DIR). */
export function getGlobalNexgileDir(): string {
  return CONFIG_DIR;
}
export function getGlobalSteeringDir(): string {
  return join(getGlobalNexgileDir(), NEXGILE_STEERING_DIR_NAME);
}
export function getGlobalHooksDir(): string {
  return join(getGlobalNexgileDir(), NEXGILE_HOOKS_DIR_NAME);
}
export function getGlobalAgentsDir(): string {
  return join(getGlobalNexgileDir(), NEXGILE_AGENTS_DIR_NAME);
}
export function getGlobalIgnoreFile(): string {
  return join(getGlobalNexgileDir(), NEXGILE_GLOBAL_IGNORE_FILE_NAME);
}
