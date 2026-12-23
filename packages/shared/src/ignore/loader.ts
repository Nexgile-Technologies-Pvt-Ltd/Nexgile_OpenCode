/**
 * Loads the agent ignore files for a project (mtime-cached) and builds the
 * `AgentIgnoreChecker` every enforcement point uses: the pre-tool-use pipeline
 * (both agent backends), the per-turn reminder, the composer's `@` file search
 * and file mentions.
 */

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { CONFIG_DIR } from '../config/paths.ts';
import { getAgentIgnoreSettings } from '../config/storage/preferences.ts';
import {
  getGlobalIgnoreFile,
  NEXGILE_PROJECT_DIR_NAME,
  resolveNexgileProjectRoot,
} from '../nexgile-project/paths.ts';
import { AgentIgnoreChecker, type AgentIgnoreSnapshot, type IgnoreSourceSnapshot } from './checker.ts';
import type { AgentReadScope } from './scope.ts';
import type { AgentIgnoreSettings, AgentIgnoreSettingsView } from './settings.ts';

/**
 * Entries of a workspace folder that belong to the app. They are never ignored,
 * even when the workspace folder is the project root (a session without a
 * working directory).
 */
export const WORKSPACE_INTERNAL_ENTRIES: readonly string[] = [
  'sessions',
  'skills',
  'sources',
  'labels',
  'statuses',
  'pages',
  'plans',
  'projects',
  'views',
  'tool-icons',
  '.claude-plugin',
  'config.json',
  'permissions.json',
  'automations.json',
  'theme.json',
  'events.jsonl',
];

/** Top-level project folders only a pattern naming them can ignore. */
export const PROTECTED_PROJECT_NAMES: readonly string[] = [NEXGILE_PROJECT_DIR_NAME, '.agents'];

interface CachedFile {
  mtimeMs: number;
  size: number;
  content: string | null;
}

const fileCache = new Map<string, CachedFile>();

/** Read a file through an mtime/size cache. Missing or unreadable files read as null. */
export function readIgnoreFileCached(path: string): string | null {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(path);
  } catch {
    fileCache.delete(path);
    return null;
  }
  if (!stat.isFile()) return null;
  const cached = fileCache.get(path);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.content;
  let content: string | null;
  try {
    content = readFileSync(path, 'utf-8');
  } catch {
    content = null;
  }
  fileCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, content });
  return content;
}

let settingsCache: { key: string; settings: AgentIgnoreSettings } | null = null;

/** The `agentIgnoreFiles` setting, re-read only when config.json changes. */
export function getCachedAgentIgnoreSettings(): AgentIgnoreSettings {
  const configFile = join(CONFIG_DIR, 'config.json');
  let key = 'missing';
  try {
    const stat = statSync(configFile);
    key = `${stat.mtimeMs}:${stat.size}`;
  } catch {
    // No config yet: defaults
  }
  if (settingsCache && settingsCache.key === key) return settingsCache.settings;
  const settings = getAgentIgnoreSettings();
  settingsCache = { key, settings };
  return settings;
}

/** `~/…` display form of an absolute path. */
export function toDisplayPath(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path;
}

function isInsideOrEqual(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

export interface AgentIgnoreInput {
  /** Workspace folder (`<config dir>/workspaces/<slug>`). */
  workspaceRootPath?: string;
  /** Session working directory, when there is one. */
  workingDirectory?: string | null;
  /** Explicit project root (skips `resolveNexgileProjectRoot`). */
  projectRoot?: string;
  /** Settings override (tests); defaults to the stored setting. */
  settings?: AgentIgnoreSettings;
  /** RPO-7.2: all that the session may read (`getSessionReadScope`), for the few sessions that are kept to some places. */
  only?: AgentReadScope;
}

/** The serializable snapshot for a project: the ignore files' content plus exemptions. */
export function buildAgentIgnoreSnapshot(input: AgentIgnoreInput): AgentIgnoreSnapshot {
  const projectRoot = resolve(
    input.projectRoot
      ?? (input.workspaceRootPath
        ? resolveNexgileProjectRoot({ workspaceRootPath: input.workspaceRootPath, workingDirectory: input.workingDirectory })
        : input.workingDirectory ?? process.cwd()),
  );
  const settings = input.settings ?? getCachedAgentIgnoreSettings();

  const sources: IgnoreSourceSnapshot[] = [];
  if (settings.globalFile) {
    const globalFile = getGlobalIgnoreFile();
    const content = readIgnoreFileCached(globalFile);
    if (content !== null) sources.push({ label: toDisplayPath(globalFile), global: true, content });
  }
  for (const name of settings.files) {
    const content = readIgnoreFileCached(join(projectRoot, name));
    if (content !== null) sources.push({ label: name, global: false, content });
  }

  const exemptRoots = [resolve(CONFIG_DIR), join(homedir(), '.agents', 'skills')];
  const internalPaths: string[] = [];
  if (input.workspaceRootPath) {
    const workspaceRoot = resolve(input.workspaceRootPath);
    exemptRoots.push(workspaceRoot);
    if (isInsideOrEqual(workspaceRoot, projectRoot)) {
      for (const entry of WORKSPACE_INTERNAL_ENTRIES) internalPaths.push(join(workspaceRoot, entry));
    }
  }

  return {
    projectRoot,
    sources,
    exemptRoots,
    internalPaths,
    protectedNames: [...PROTECTED_PROJECT_NAMES],
    nocase: process.platform === 'darwin' || process.platform === 'win32',
    ...(input.only ? { only: input.only } : {}),
  };
}

const checkerCache = new Map<string, AgentIgnoreChecker>();

/**
 * The ignore checker for a workspace + working directory (or an explicit
 * project root). Cheap to call per tool call: files are mtime-cached and the
 * checker is reused while the snapshot is unchanged.
 */
export function getAgentIgnoreChecker(input: AgentIgnoreInput): AgentIgnoreChecker {
  const snapshot = buildAgentIgnoreSnapshot(input);
  const key = JSON.stringify(snapshot);
  let checker = checkerCache.get(key);
  if (!checker) {
    checker = new AgentIgnoreChecker(snapshot);
    if (checkerCache.size > 32) checkerCache.clear();
    checkerCache.set(key, checker);
  }
  return checker;
}

/**
 * A reminder for the model listing the ignore patterns, or null when no
 * ignore file has patterns. Sent with each turn so the model avoids the files
 * (the tools block them too).
 */
export function buildAgentIgnoreReminder(checker: AgentIgnoreChecker): string | null {
  if (!checker.hasRules) return null;
  const described = checker.describe();
  if (described.length === 0) return null;
  const lines = described.map(({ label, patterns }) => `- ${label}: ${patterns.map((p) => `\`${p}\``).join(', ')}`);
  return [
    '<system-reminder>',
    `Agent ignore files are active for ${toDisplayPath(checker.projectRoot)} (gitignore syntax, relative to that folder). Do not read, search, list, edit or reference files matching these patterns, and do not try to reach them through the shell; tool calls on them are blocked:`,
    ...lines,
    '</system-reminder>',
  ].join('\n');
}

/** The settings plus the global ignore file, for the Settings page. */
export function readAgentIgnoreSettingsView(settings: AgentIgnoreSettings): AgentIgnoreSettingsView {
  const globalFilePath = getGlobalIgnoreFile();
  const content = readIgnoreFileCached(globalFilePath);
  return {
    ...settings,
    globalFilePath,
    globalFileContent: content ?? '',
    globalFileExists: content !== null,
  };
}

/** Write the global ignore file (creating the config folder if needed). */
export function writeGlobalIgnoreFile(content: string): void {
  const path = getGlobalIgnoreFile();
  mkdirSync(dirname(path), { recursive: true });
  const text = content.length > 0 && !content.endsWith('\n') ? `${content}\n` : content;
  writeFileSync(path, text, 'utf-8');
  fileCache.delete(path);
}
