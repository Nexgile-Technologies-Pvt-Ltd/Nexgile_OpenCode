/**
 * Steering storage: read, write and delete steering files in the workspace
 * (`<projectRoot>/.nexgile/steering/`) and global (`~/.nexgile-opencode/steering/`)
 * folders, plus the agent-maintained folder instructions file.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { basename, dirname, join, resolve, sep } from 'path';
import { homedir } from 'os';
import { getGlobalNexgileDir, getGlobalSteeringDir, getProjectSteeringDir } from '../nexgile-project/paths.ts';
import type {
  FolderInstructionsResult,
  FolderInstructionsUpdate,
  SteeringFile,
  SteeringFileInput,
  SteeringListResult,
  SteeringScope,
} from './types.ts';
import {
  isInclusion,
  isValidSteeringName,
  normalizeFileMatchPattern,
  parseSteeringContent,
  serializeSteeringFile,
  yamlString,
} from '@nexgile/spec-model/steering/front-matter';
import { getRuntimeManagedSettings } from '../managed-settings/runtime.ts';
import { placeOutsideProject } from '../config/project-boundary.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { readInside } from '../utils/read-inside.ts';
import { isWindowsDeviceName } from '../slash-commands/command-names.ts';
import type { ManagedSettings } from '../managed-settings/types.ts';
import { mustNotLeadOut, readProjectText } from '../agent/core/project-files.ts';

export {
  MAX_STEERING_FILE_BYTES,
  isValidSteeringName,
  normalizeFileMatchPattern,
  parseSteeringContent,
  serializeSteeringFile,
  type ParsedSteeringContent,
} from '@nexgile/spec-model/steering/front-matter';

/** Name of the folder instructions file the agent keeps up to date (CW-42). */
export const FOLDER_INSTRUCTIONS_NAME = 'folder-instructions';
export const FOLDER_INSTRUCTIONS_FILE_NAME = `${FOLDER_INSTRUCTIONS_NAME}.md`;
const FOLDER_INSTRUCTIONS_DESCRIPTION = 'Conventions and facts about this folder, kept up to date by the agent.';
const FOLDER_INSTRUCTIONS_DEFAULT_SECTION = 'Learned facts';

/** The global `AGENTS.md` (config folder), included in every session. */
export function getGlobalAgentsMdPath(): string {
  return join(getGlobalNexgileDir(), 'AGENTS.md');
}

/** Steering folder of a scope. */
export function getSteeringDir(scope: SteeringScope, projectRoot: string): string {
  assertWritableScope(scope);
  return scope === 'global' ? getGlobalSteeringDir() : getProjectSteeringDir(projectRoot);
}

/** Team steering (managed settings) is read-only in the app. */
export const TEAM_STEERING_READ_ONLY_MESSAGE = 'Team steering is managed by your organisation and cannot be changed in the app.';

function assertWritableScope(scope: SteeringScope): void {
  if (scope === 'team') throw new Error(TEAM_STEERING_READ_ONLY_MESSAGE);
}

/** Read one steering file. Returns null when it cannot be read. */
export function readSteeringFile(path: string, scope: SteeringScope): SteeringFile | null {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return null;
    // A file of the workspace came with the repository: a link that leads out of it is none (`<project>/.nexgile/steering/<file>`)
    const text = scope === 'workspace' ? readInside(path, placeOutsideProject(dirname(dirname(dirname(path)))), Infinity) : readFileSync(path, 'utf-8');
    if (text === null) return null;
    const parsed = parseSteeringContent(text);
    const fileName = basename(path);
    const baseName = fileName.replace(/\.md$/i, '');
    return {
      name: parsed.name ?? baseName,
      fileName,
      scope,
      path,
      inclusion: parsed.inclusion,
      ...(parsed.fileMatchPattern ? { fileMatchPattern: parsed.fileMatchPattern } : {}),
      ...(parsed.description ? { description: parsed.description } : {}),
      body: parsed.body,
      updatedAt: stat.mtimeMs,
      ...(parsed.warning ? { frontMatterWarning: parsed.warning } : {}),
    };
  } catch {
    return null;
  }
}

/** All steering files of one folder (`*.md`, not recursive), sorted by name; duplicate names keep the first. */
export function loadSteeringDir(dir: string, scope: SteeringScope): SteeringFile[] {
  let entries: string[];
  try {
    if (!existsSync(dir)) return [];
    entries = readdirSync(dir).filter(n => /\.md$/i.test(n) && !n.startsWith('.')).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const files: SteeringFile[] = [];
  for (const entry of entries) {
    const file = readSteeringFile(join(dir, entry), scope);
    if (!file) continue;
    const key = file.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    files.push(file);
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

export interface SteeringDirs {
  /** Project root (`.nexgile/` lives in it). */
  projectRoot: string;
  /** Override of the global steering folder (tests). */
  globalDir?: string;
  /** Override of the managed settings team steering comes from (tests). */
  managedSettings?: Pick<ManagedSettings, 'teamSteering' | 'teamSteeringPaths'>;
  /**
   * Whether the project folder is trusted (issue #15, KR-130). Default:
   * `isFolderTrusted(projectRoot)`. Workspace steering of an untrusted folder is
   * listed (flagged `untrusted`) but never applies.
   */
  projectTrusted?: boolean;
}

/**
 * Workspace and global steering files. Global files whose name a workspace
 * file also uses are flagged `overridden` (the workspace file wins).
 */
export function listSteeringFiles({ projectRoot, globalDir, managedSettings, projectTrusted }: SteeringDirs): SteeringListResult {
  const workspaceDir = getProjectSteeringDir(projectRoot);
  const resolvedGlobalDir = globalDir ?? getGlobalSteeringDir();
  const team = loadTeamSteeringFiles(managedSettings ?? getRuntimeManagedSettings());
  const trusted = projectTrusted ?? isFolderTrusted(projectRoot);
  // An untrusted folder's steering can come from anyone who wrote to it: list it, never apply it
  const workspace = loadSteeringDir(workspaceDir, 'workspace').map(f => trusted ? f : { ...f, untrusted: true });
  // A workspace inside the config folder could make both folders the same: list it once
  const global = resolve(resolvedGlobalDir) === resolve(workspaceDir) ? [] : loadSteeringDir(resolvedGlobalDir, 'global');
  const teamNames = new Set(team.map(f => f.name.toLowerCase()));
  const workspaceFlagged = workspace.map(f => teamNames.has(f.name.toLowerCase()) ? { ...f, overridden: true } : f);
  // Only a workspace file that applies can shadow a global one
  const workspaceNames = new Set(workspace.filter(f => !f.untrusted).map(f => f.name.toLowerCase()));
  const globalFlagged = global.map(f => teamNames.has(f.name.toLowerCase()) || workspaceNames.has(f.name.toLowerCase()) ? { ...f, overridden: true } : f);
  return { projectRoot, workspaceDir, globalDir: resolvedGlobalDir, projectTrusted: trusted, files: [...team, ...workspaceFlagged, ...globalFlagged] };
}

// ============================================================
// Team steering (managed settings, issue #79, KR-95)
// ============================================================

/** Expand `~`, `$VAR`, `${VAR}` and `%VAR%` in a path the organization configured. */
export function expandManagedPath(path: string, env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  let out = path.trim();
  if (out === '~' || out.startsWith('~/') || out.startsWith('~\\')) out = home + out.slice(1);
  out = out.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, name: string) => env[name] ?? env[name.toUpperCase()] ?? m);
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a: string | undefined, b: string | undefined) => env[(a ?? b)!] ?? m);
  return out;
}

/**
 * Team steering files: the Markdown texts in the policy (`teamSteering`) and
 * the files and folders it names (`teamSteeringPaths`), in that order. The
 * first file with a name wins. Missing paths are skipped.
 */
export function loadTeamSteeringFiles(settings: Pick<ManagedSettings, 'teamSteering' | 'teamSteeringPaths'> = getRuntimeManagedSettings()): SteeringFile[] {
  const files: SteeringFile[] = [];
  const seen = new Set<string>();
  const add = (file: SteeringFile | null) => {
    if (!file) return;
    const key = file.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    files.push(file);
  };
  for (const doc of settings.teamSteering ?? []) {
    const parsed = parseSteeringContent(doc.content);
    const name = parsed.name ?? doc.name;
    add({
      name,
      fileName: `${name}.md`,
      scope: 'team',
      path: `managed-settings://team-steering/${encodeURIComponent(name)}`,
      inclusion: parsed.inclusion,
      ...(parsed.fileMatchPattern ? { fileMatchPattern: parsed.fileMatchPattern } : {}),
      ...(parsed.description ? { description: parsed.description } : {}),
      body: parsed.body,
      updatedAt: 0,
      managedInline: true,
      ...(parsed.warning ? { frontMatterWarning: parsed.warning } : {}),
    });
  }
  for (const rawPath of settings.teamSteeringPaths ?? []) {
    const path = resolve(expandManagedPath(rawPath));
    try {
      if (!existsSync(path)) continue;
      if (statSync(path).isDirectory()) {
        for (const file of loadSteeringDir(path, 'team')) add(file);
      } else if (/\.md$/i.test(path)) {
        add(readSteeringFile(path, 'team'));
      }
    } catch {
      // An unreadable path is skipped
    }
  }
  return files;
}

/** The steering files that apply to a project (workspace wins over global). */
export function loadEffectiveSteeringFiles(dirs: SteeringDirs): SteeringFile[] {
  return listSteeringFiles(dirs).files.filter(f => !f.overridden && !f.untrusted);
}

/** Find a steering file by scope and name (case-insensitive). */
export function findSteeringFile(dirs: SteeringDirs, scope: SteeringScope, name: string): SteeringFile | null {
  const key = name.toLowerCase();
  return listSteeringFiles(dirs).files.find(f => f.scope === scope && f.name.toLowerCase() === key) ?? null;
}

function writeFileAtomic(path: string, content: string): void {
  mustNotLeadOut(path);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, 'utf-8');
  renameSync(tmp, path);
}

function validateInput(input: SteeringFileInput): void {
  if (!isValidSteeringName(input.name)) {
    throw new Error(`Invalid steering name "${input.name}": use letters, digits, "-", "_" or "." (it is referenced as #${input.name}).`);
  }
  if (!isInclusion(input.inclusion)) {
    throw new Error(`Invalid inclusion mode "${String(input.inclusion)}".`);
  }
  if (input.inclusion === 'fileMatch' && !normalizeFileMatchPattern(input.fileMatchPattern)) {
    throw new Error('A fileMatch steering file needs a fileMatchPattern.');
  }
  if (input.inclusion === 'auto' && !input.description?.trim()) {
    throw new Error('An auto steering file needs a description.');
  }
}

/** Create a steering file `<name>.md` in the scope's folder. Fails if the name is taken in that scope. */
export function createSteeringFile(dirs: SteeringDirs, scope: SteeringScope, input: SteeringFileInput): SteeringFile {
  assertWritableScope(scope);
  validateInput(input);
  if (isWindowsDeviceName(input.name)) throw new Error(`Windows keeps the name "${input.name}" for itself. Choose another name.`);
  const dir = scope === 'global' ? (dirs.globalDir ?? getGlobalSteeringDir()) : getProjectSteeringDir(dirs.projectRoot);
  const existing = loadSteeringDir(dir, scope);
  if (existing.some(f => f.name.toLowerCase() === input.name.toLowerCase())) {
    throw new Error(`A ${scope} steering file named "${input.name}" already exists.`);
  }
  const path = join(dir, `${input.name}.md`);
  if (existsSync(path)) throw new Error(`${path} already exists.`);
  writeFileAtomic(path, serializeSteeringFile(input, input.name));
  const created = readSteeringFile(path, scope);
  if (!created) throw new Error(`Could not read back ${path}.`);
  return created;
}

/**
 * Save a steering file in place (front matter + body). Renaming changes only
 * the front matter `name`, never the file name, so links to the file keep working.
 */
export function saveSteeringFile(file: Pick<SteeringFile, 'path' | 'scope'>, input: SteeringFileInput): SteeringFile {
  assertWritableScope(file.scope);
  validateInput(input);
  const baseName = basename(file.path).replace(/\.md$/i, '');
  writeFileAtomic(file.path, serializeSteeringFile(input, baseName));
  const saved = readSteeringFile(file.path, file.scope);
  if (!saved) throw new Error(`Could not read back ${file.path}.`);
  return saved;
}

/** Delete a steering file. The path must be inside one of the steering folders. */
export function deleteSteeringFile(dirs: SteeringDirs, file: Pick<SteeringFile, 'path' | 'scope'>): void {
  assertWritableScope(file.scope);
  const dir = file.scope === 'global' ? (dirs.globalDir ?? getGlobalSteeringDir()) : getProjectSteeringDir(dirs.projectRoot);
  const target = resolve(file.path);
  if (!target.startsWith(resolve(dir) + sep)) {
    throw new Error('Refusing to delete a file outside the steering folder.');
  }
  rmSync(target, { force: true });
}

// ============================================================
// Folder instructions (CW-42)
// ============================================================

export function getFolderInstructionsPath(projectRoot: string): string {
  return join(getProjectSteeringDir(projectRoot), FOLDER_INSTRUCTIONS_FILE_NAME);
}

function sectionHeading(section: string): string {
  return section.replace(/[\r\n#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/**
 * Update `<projectRoot>/.nexgile/steering/folder-instructions.md`, the folder
 * instructions the agent keeps current. The file is an `always` steering
 * file; content lives under `## <section>` headings. `append` adds to the end
 * of the section (creating it), `replace` replaces the section body (empty
 * content removes the section). Front matter and other sections are kept.
 */
export function updateFolderInstructions(projectRoot: string, update: FolderInstructionsUpdate): FolderInstructionsResult {
  const path = getFolderInstructionsPath(projectRoot);
  const section = sectionHeading(update.section || FOLDER_INSTRUCTIONS_DEFAULT_SECTION) || FOLDER_INSTRUCTIONS_DEFAULT_SECTION;
  const mode = update.mode ?? 'append';
  const content = (update.content ?? '').replace(/\s+$/, '');
  if (mode === 'append' && !content.trim()) throw new Error('content is required.');

  const fileExisted = existsSync(path);
  let frontMatter: string;
  let body: string;
  if (fileExisted) {
    const text = readProjectText(path);
    const m = text.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
    frontMatter = m ? m[0].replace(/\s*$/, '\n') : '';
    body = m ? text.slice(m[0].length) : text;
  } else {
    frontMatter = `---\ninclusion: always\ndescription: ${yamlString(FOLDER_INSTRUCTIONS_DESCRIPTION)}\n---\n`;
    body = '# Folder instructions\n\nConventions and facts about this folder that every session should follow. Maintained by the agent with the update_folder_instructions tool; edit freely.\n';
  }

  // Locate `## section` (case-insensitive) and its extent (up to the next `## ` heading)
  const lines = body.split('\n');
  const headingRe = /^##\s+(?!\s)((?:\S(?:.*\S)?)?)\s*$/;
  let start = -1;
  let heading = section;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(headingRe);
    if (m && m[1]!.toLowerCase() === section.toLowerCase()) { start = i; heading = m[1]!; break; }
  }
  let end = lines.length;
  if (start >= 0) {
    for (let i = start + 1; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i]!)) { end = i; break; }
    }
  }

  let action: FolderInstructionsResult['action'];
  if (start < 0) {
    if (mode === 'replace' && !content.trim()) {
      // Nothing to remove
      return { path, section, action: 'removed' };
    }
    const trimmed = body.replace(/\s+$/, '');
    body = `${trimmed}${trimmed ? '\n\n' : ''}## ${section}\n\n${content}\n`;
    action = fileExisted ? 'appended' : 'created';
  } else {
    const before = lines.slice(0, start);
    const after = lines.slice(end);
    const existing = lines.slice(start + 1, end).join('\n').replace(/^\s+|\s+$/g, '');
    if (mode === 'replace' && !content.trim()) {
      body = [...before, ...after].join('\n').replace(/\n{3,}/g, '\n\n');
      action = 'removed';
    } else {
      const newSection = mode === 'replace' ? content : `${existing}${existing ? '\n' : ''}${content}`;
      const sectionLines = [`## ${heading}`, '', ...newSection.split('\n'), ''];
      body = [...before, ...sectionLines, ...after].join('\n').replace(/\n{3,}/g, '\n\n');
      action = mode === 'replace' ? 'replaced' : 'appended';
    }
  }
  if (!body.endsWith('\n')) body += '\n';
  writeFileAtomic(path, `${frontMatter}${body}`);
  return { path, section: heading, action };
}
