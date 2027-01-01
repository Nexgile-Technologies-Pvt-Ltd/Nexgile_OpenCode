/**
 * The mode files read in place besides `.nexgilemodes` and `custom_modes.yaml` (MSH-06), and the
 * per-mode rules folders. Node only.
 *
 * - `<folder>/.nexgile/agents/*.md|json` and `<config>/agents/*.md|json`: Coding Agent mode files
 *   and this app's custom agents, every one a mode (NAM-02; `mode-files.ts` tells them apart).
 * - `<folder>/.roomodes` (Roo Code) and `<folder>/.kilocodemodes` (Kilo Code): read in place, never
 *   written; each mode carries `origin` (`roo` / `kilo`) so it is shown as another tool's.
 * - `rules-<slug>/` folders in `<config>/` and `<folder>/.nexgile/` (the old slug's folder too, as
 *   `rules-ask` for Chat): their text files are added to the mode's instructions, as in the
 *   Coding Agent's `loadModeRuleFiles`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import { placeOutsideProject } from '../config/project-boundary.ts';
import { readInside } from '../utils/read-inside.ts';
import { isBuiltinModeSlug, legacySlugsFor, normalizeModeSlug } from './builtin.ts';
import { isModeFileData, isRemoteAgentFileData, modeFromCustomAgent, parseModeMarkdown, parseModesFileText, slugFromFileName, type ParsedModeFile } from './mode-files.ts';
import { parseCustomAgentFile } from '../custom-agents/parse.ts';
import { isReservedAgentId } from '../custom-agents/builtin.ts';
import type { ModeConfig } from './types.ts';
import matter from '@nexgile/session-tools-core/front-matter';

/** A problem with one mode file, shown next to the mode list. Never stops the other files. */
export interface ModeFileWarning {
  file: string;
  slug?: string;
  message: string;
}

export interface ModeFilesResult {
  modes: ModeConfig[];
  warnings: ModeFileWarning[];
  /** Slug → the file the mode was read from */
  files: Record<string, string>;
}

/** Other tools' modes files read in place, in precedence order (`sources.ts` FOREIGN_MODES_FILES). */
export const FOREIGN_MODES_FILES: readonly { origin: string; file: string }[] = [
  { origin: 'roo', file: '.roomodes' },
  { origin: 'kilo', file: '.kilocodemodes' },
];

/** Largest mode or rules file read; bigger ones are skipped with a warning. */
const MAX_MODE_FILE_BYTES = 256 * 1024;

/** `isOutside` for a file of a repository: a link that leads out of it says nothing. */
function readSmallFile(path: string, warnings: ModeFileWarning[], isOutside?: (place: string) => boolean): string | null {
  try {
    const stats = statSync(path);
    if (!stats.isFile()) return null;
    if (stats.size > MAX_MODE_FILE_BYTES) {
      warnings.push({ file: path, message: `The file is larger than ${MAX_MODE_FILE_BYTES / 1024} KB and is not read` });
      return null;
    }
    return isOutside ? readInside(path, isOutside, MAX_MODE_FILE_BYTES) : readFileSync(path, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      warnings.push({ file: path, message: `The file could not be read: ${(error as Error).message}` });
    }
    return null;
  }
}

/**
 * The modes of an agents folder's `*.md` and `*.json` files, in file-name order (NAM-02). A mode
 * file is read as the Coding Agent reads it; a file that is one of this app's custom agents only
 * becomes a mode through `modeFromCustomAgent`, unless it names a built-in mode (the agent then
 * stays an agent only, with a warning). A broken mode file is reported; a broken agent file and a
 * remote agent's file are skipped without a word (the custom agents list reports the former).
 * Within the folder the first file of a slug wins. `projectRoot` for the folder of a repository.
 */
export function loadModeAgentsDir(dir: string, projectRoot?: string): ModeFilesResult {
  let names: string[];
  try {
    names = readdirSync(dir).filter(name => /\.(md|json)$/i.test(name) && !name.startsWith('.')).sort();
  } catch {
    agentsDirCache.delete(dir);
    return { modes: [], warnings: [], files: {} };
  }
  // Re-read only when a file was added, removed or changed
  const stamp = names.map(name => `${name}:${fileStamp(join(dir, name))}`).join('|');
  const cached = agentsDirCache.get(dir);
  if (cached && cached.stamp === stamp) return cached.result;
  const result = readModeAgentsDir(dir, names, projectRoot ? placeOutsideProject(projectRoot) : undefined);
  agentsDirCache.set(dir, { stamp, result });
  return result;
}

const agentsDirCache = new Map<string, { stamp: string; result: ModeFilesResult }>();

function fileStamp(path: string): string {
  try {
    const stats = statSync(path);
    return `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return '-';
  }
}

function readModeAgentsDir(dir: string, names: string[], isOutside?: (place: string) => boolean): ModeFilesResult {
  const result: ModeFilesResult = { modes: [], warnings: [], files: {} };
  const seen = new Set<string>();
  for (const name of names) {
    const file = join(dir, name);
    const content = readSmallFile(file, result.warnings, isOutside);
    if (content === null) continue;
    const isJson = name.toLowerCase().endsWith('.json');
    let data: Record<string, unknown>;
    try {
      data = (isJson ? JSON.parse(content) : matter(content).data ?? {}) as Record<string, unknown>;
    } catch {
      // Not a mode we can tell; the custom agents list reports its front matter
      continue;
    }
    if (typeof data !== 'object' || data === null || Array.isArray(data) || isRemoteAgentFileData(data)) continue;
    let parsed: ParsedModeFile;
    if (!isJson && isModeFileData(data)) {
      parsed = parseModeMarkdown(content, slugFromFileName(name));
    } else {
      // One of this app's custom agents: a mode too (NAM-02)
      const agent = parseCustomAgentFile(content, file, isOutside ? 'workspace' : 'user');
      // A broken agent file, or one the custom agents list refuses (a built-in agent's id), is no mode either
      if (!agent.ok || isReservedAgentId(agent.agent.id)) continue;
      parsed = modeFromCustomAgent(agent.agent);
      if (parsed.ok && isBuiltinModeSlug(parsed.mode.slug)) {
        result.warnings.push({ file, slug: parsed.mode.slug, message: `The custom agent "${agent.agent.id}" has the slug of a built-in mode, so it is not shown as a mode. Rename the file to use it as a mode too.` });
        continue;
      }
    }
    if (!parsed.ok) {
      result.warnings.push({ file, message: parsed.error });
      continue;
    }
    for (const message of parsed.warnings) result.warnings.push({ file, slug: parsed.mode.slug, message });
    if (seen.has(parsed.mode.slug)) {
      result.warnings.push({ file, slug: parsed.mode.slug, message: `Duplicate slug "${parsed.mode.slug}": this file is skipped` });
      continue;
    }
    seen.add(parsed.mode.slug);
    result.modes.push(parsed.mode);
    result.files[parsed.mode.slug] = file;
  }
  return result;
}

/** Roo Code's and Kilo Code's modes files in a folder: one mode per slug, the first file's. */
export function loadForeignModesFiles(projectRoot: string): ModeFilesResult {
  const stamp = FOREIGN_MODES_FILES.map(({ file }) => fileStamp(join(projectRoot, file))).join('|');
  const cached = foreignCache.get(projectRoot);
  if (cached && cached.stamp === stamp) return cached.result;
  const result = readForeignModesFiles(projectRoot);
  foreignCache.set(projectRoot, { stamp, result });
  return result;
}

const foreignCache = new Map<string, { stamp: string; result: ModeFilesResult }>();

function readForeignModesFiles(projectRoot: string): ModeFilesResult {
  const result: ModeFilesResult = { modes: [], warnings: [], files: {} };
  const seen = new Set<string>();
  const isOutside = placeOutsideProject(projectRoot);
  for (const { origin, file: name } of FOREIGN_MODES_FILES) {
    const file = join(projectRoot, name);
    const text = readSmallFile(file, result.warnings, isOutside);
    if (text === null) continue;
    const parsed = parseModesFileText(text);
    for (const warning of parsed.warnings) result.warnings.push({ file, ...warning });
    for (const mode of parsed.modes) {
      if (seen.has(mode.slug)) continue;
      seen.add(mode.slug);
      result.modes.push({ ...mode, origin });
      result.files[mode.slug] = file;
    }
  }
  return result;
}

/** The rules folder every mode reads (`rules/`), before the mode's own `rules-<slug>/`. */
export const ALL_MODES_RULES_FOLDER = 'rules';

/**
 * The rules folders of a mode, in the order their text is added: the ones for all modes (global,
 * then the folder's), then the mode's own (global, then the folder's), as in the Coding Agent.
 */
export function modeRulesFolders(slug: string, options: { projectRoot?: string | null; configDir: string }): string[] {
  const current = normalizeModeSlug(slug);
  const slugs = [current, ...legacySlugsFor(current)];
  const bases = [options.configDir, ...(options.projectRoot ? [join(options.projectRoot, '.nexgile')] : [])];
  return [
    ...bases.map(base => join(base, ALL_MODES_RULES_FOLDER)),
    ...bases.flatMap(base => slugs.map(s => join(base, `rules-${s}`))),
  ];
}

const MAX_RULES_FILES = 50;

/** Every text file in a folder and its subfolders, sorted by path. */
function rulesFiles(dir: string, depth = 0): string[] {
  if (depth > 3) return [];
  let entries: import('node:fs').Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...rulesFiles(path, depth + 1));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/** Binary files are left out of the instructions. */
function looksLikeText(content: string): boolean {
  return !content.includes('\u0000');
}

/**
 * The text of a mode's rules folders (`rules/` for all modes, then `rules-<slug>/`), each file under a `# Rules from <path>:`
 * heading, or '' when there are none. A folder's rules only apply once the folder is trusted
 * (`projectTrusted`), like its other context files.
 */
export function readModeRules(slug: string, options: { projectRoot?: string | null; configDir: string; projectTrusted?: boolean }): string {
  const projectRoot = options.projectTrusted === false ? null : options.projectRoot;
  const sections: string[] = [];
  const warnings: ModeFileWarning[] = [];
  let count = 0;
  const isOutside = projectRoot ? placeOutsideProject(projectRoot) : undefined;
  for (const folder of modeRulesFolders(slug, { projectRoot, configDir: options.configDir })) {
    if (!existsSync(folder)) continue;
    for (const file of rulesFiles(folder)) {
      if (count >= MAX_RULES_FILES) break;
      const content = readSmallFile(file, warnings, projectRoot && folder.startsWith(join(projectRoot, '.nexgile')) ? isOutside : undefined);
      if (!content || !content.trim() || !looksLikeText(content)) continue;
      count += 1;
      sections.push(`# Rules from ${file}:\n${content.trim()}`);
    }
  }
  return sections.join('\n\n');
}
