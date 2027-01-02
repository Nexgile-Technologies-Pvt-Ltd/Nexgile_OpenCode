/**
 * Custom modes on disk (MSH-05), as the Coding Agent's `CustomModesManager` keeps them:
 *
 * - Global modes: `<config>/custom_modes.yaml` (`customModes:`), in every workspace.
 * - Folder modes: `<folder>/.nexgilemodes` (YAML, or JSON), only in a trusted folder. A
 *   folder mode wins over a global mode of the same slug, and either over a built-in.
 * - Changed texts of built-in modes and Custom Instructions for All Modes:
 *   `<config>/mode-prompts.json` (the Coding Agent's `customModePrompts` and
 *   `customInstructions` settings).
 * - A mode's rules folder: `<folder>/.nexgile/rules-<slug>/` or `<config>/rules-<slug>/`,
 *   carried by Export and Import and deleted with the mode.
 *
 * Files are re-read when they change (mtime), so an edit made outside the app applies on
 * the next read. Node only.
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from '../utils/guarded-fs.ts';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { resolveConfigDir } from '../config/paths.ts';
import { atomicWriteFileSync } from '../utils/files.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { DEFAULT_MODES, getAllModes, isBuiltinModeSlug, normalizeModeSlug } from './builtin.ts';
import { ALL_MODES_RULES_FOLDER, loadForeignModesFiles, loadModeAgentsDir, type ModeFileWarning } from './mode-sources.ts';
import {
  effectiveCustomModes,
  modeLengthErrors,
  modeNamedLike,
  modeSchemaErrors,
  withModePrompt,
  type CustomModeSource,
  type ModeDeleteCheck,
  type ModeExportResult,
  type ModeImportResult,
  type ModePromptOverride,
  type ModePrompts,
  type ModesListing,
} from './custom-modes.ts';
import { customModesSettingsSchema, modeConfigSchema, type ModeConfig } from './types.ts';
import { makeProjectFolder, readProjectText, replaceProjectFile, writeProjectFile } from '../agent/core/project-files.ts';

export const NEXGILEMODES_FILE_NAME = '.nexgilemodes';
export const GLOBAL_CUSTOM_MODES_FILE_NAME = 'custom_modes.yaml';
export const MODE_PROMPTS_FILE_NAME = 'mode-prompts.json';

export interface ModesLocation {
  /** The folder `.nexgilemodes` lives in (the session's folder, else the workspace's) */
  projectRoot?: string;
  /** Defaults to the trusted-folders list */
  projectTrusted?: boolean;
}

export function getGlobalCustomModesPath(): string {
  return join(resolveConfigDir(), GLOBAL_CUSTOM_MODES_FILE_NAME);
}

export function getFolderModesPath(projectRoot: string): string {
  return join(projectRoot, NEXGILEMODES_FILE_NAME);
}

function getModePromptsPath(): string {
  return join(resolveConfigDir(), MODE_PROMPTS_FILE_NAME);
}

/** A mode's rules folder: `<folder>/.nexgile/rules-<slug>` or `<config>/rules-<slug>`. */
export function getModeRulesFolder(slug: string, source: CustomModeSource, projectRoot?: string): string | undefined {
  if (!/^[a-zA-Z0-9-]+$/.test(slug)) return undefined;
  if (source === 'global') return join(resolveConfigDir(), `rules-${slug}`);
  return projectRoot ? join(projectRoot, '.nexgile', `rules-${slug}`) : undefined;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

// Typographic characters a pasted YAML file often holds (Coding Agent `cleanInvisibleCharacters`)
const PROBLEMATIC_CHARS = /[ ​‌‍‐‑‒–—―−‘’“”]/g;

function cleanInvisibleCharacters(content: string): string {
  return content.replace(PROBLEMATIC_CHARS, (match) => {
    switch (match) {
      case ' ': return ' ';
      case '​': case '‌': case '‍': return '';
      case '‘': case '’': return "'";
      case '“': case '”': return '"';
      default: return '-';
    }
  });
}

/** YAML (a `.nexgilemodes` may also be JSON); throws with the parser's message. */
function parseModesText(content: string, filePath: string): unknown {
  const cleaned = cleanInvisibleCharacters(content.replace(/^﻿/, ''));
  try {
    return parseYaml(cleaned) ?? {};
  } catch (yamlError) {
    if (filePath.endsWith(NEXGILEMODES_FILE_NAME)) {
      try {
        return JSON.parse(content);
      } catch {
        // the YAML error says more
      }
    }
    throw yamlError;
  }
}

interface FileRead {
  modes: ModeConfig[];
  /** Every entry as written, valid or not (writes keep the ones this app cannot read) */
  raw: unknown[];
  error?: string;
}

const readCache = new Map<string, { mtimeMs: number; size: number; read: FileRead }>();

function readModesFile(filePath: string, source: CustomModeSource): FileRead {
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    readCache.delete(filePath);
    return { modes: [], raw: [] };
  }
  const cached = readCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.read;

  let read: FileRead;
  try {
    const parsed = parseModesText(readProjectText(filePath), filePath) as { customModes?: unknown };
    const raw = parsed && typeof parsed === 'object' && Array.isArray(parsed.customModes) ? parsed.customModes : [];
    const result = customModesSettingsSchema.safeParse({ customModes: raw });
    if (result.success) {
      // A mode written here is this app's own: an `origin` is never read
      const modes = result.data.customModes.map(({ origin: _origin, ...mode }) => ({ ...mode, slug: normalizeModeSlug(mode.slug), source }));
      read = { modes, raw };
    } else {
      const issues = result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ');
      read = { modes: [], raw, error: `${filePath}: ${issues}` };
    }
  } catch (error) {
    read = { modes: [], raw: [], error: `${filePath}: ${error instanceof Error ? error.message : String(error)}` };
  }
  readCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, read });
  return read;
}

function folderModesFile(location: ModesLocation): string | undefined {
  if (!location.projectRoot) return undefined;
  const trusted = location.projectTrusted ?? isFolderTrusted(location.projectRoot);
  return trusted ? getFolderModesPath(location.projectRoot) : undefined;
}

/** Where a loaded custom mode is defined (MSH-06): the file Settings → Modes edits, or a file read in place. */
export interface ModeDefinition {
  file: string;
  /**
   * `nexgilemodes` / `custom_modes`: this app's own modes files (edited in place).
   * `agent`: a `.nexgile/agents/*.md` or `<config>/agents/*.md` file (an edit is saved to the
   * modes file, whose mode then wins). `foreign`: `.roomodes` / `.kilocodemodes`, read only.
   */
  kind: 'nexgilemodes' | 'custom_modes' | 'agent' | 'foreign';
}

export interface LoadedCustomModes {
  modes: ModeConfig[];
  /** Files that could not be read, with why */
  errors: string[];
  /** Problems that leave the mode loaded (unknown keys, an ignored `model:`) or skip one mode */
  warnings: string[];
  /** Slug → where the loaded mode is defined */
  definitions: Map<string, ModeDefinition>;
}

const fileWarning = (warning: ModeFileWarning) => `${warning.file}: ${warning.message}`;

/**
 * Custom modes, the Coding Agent's tiers (`CustomModesManager.readCustomModes`), highest first:
 *
 * 1. The folder's own: `.nexgile/agents/*.md` mode files, with `.nexgilemodes` winning by slug.
 * 2. Other tools' modes in the folder: `.roomodes`, then `.kilocodemodes` (read in place).
 * 3. Global: `<config>/agents/*.md` mode files, then `<config>/custom_modes.yaml`.
 *
 * In a folder that is not trusted its modes still load, but a `model:` is ignored (with a
 * warning), they never replace a built-in or global mode, and their rules folders are not read.
 */
export function loadCustomModesWithDetails(location: ModesLocation = {}): LoadedCustomModes {
  const errors: string[] = [];
  const warnings: string[] = [];
  const definitions = new Map<string, ModeDefinition>();
  const configDir = resolveConfigDir();

  // Global tier: agent files, then custom_modes.yaml (agent files win, as in the Coding Agent)
  const globalFile = getGlobalCustomModesPath();
  const global = readModesFile(globalFile, 'global');
  if (global.error) errors.push(global.error);
  const globalAgentsDir = join(configDir, 'agents');
  const globalAgents = loadModeAgentsDir(globalAgentsDir);
  warnings.push(...globalAgents.warnings.map(fileWarning));
  const globalModes = new Map<string, ModeConfig>();
  const globalDefinitions = new Map<string, ModeDefinition>();
  for (const mode of globalAgents.modes) {
    if (globalModes.has(mode.slug)) continue;
    globalModes.set(mode.slug, { ...mode, source: 'global' });
    globalDefinitions.set(mode.slug, { file: globalAgents.files[mode.slug] ?? globalAgentsDir, kind: 'agent' });
  }
  for (const mode of global.modes) {
    if (globalModes.has(mode.slug)) continue;
    globalModes.set(mode.slug, mode);
    globalDefinitions.set(mode.slug, { file: globalFile, kind: 'custom_modes' });
  }

  // Folder tier
  const projectModes = new Map<string, ModeConfig>();
  if (location.projectRoot) {
    const root = location.projectRoot;
    const trusted = location.projectTrusted ?? isFolderTrusted(root);
    const agentsDir = join(root, '.nexgile', 'agents');
    const agents = loadModeAgentsDir(agentsDir, root);
    warnings.push(...agents.warnings.map(fileWarning));
    const nexgilemodesFile = getFolderModesPath(root);
    const own = readModesFile(nexgilemodesFile, 'project');
    if (own.error) errors.push(own.error);
    const foreign = loadForeignModesFiles(root);
    warnings.push(...foreign.warnings.map(fileWarning));

    const add = (mode: ModeConfig, definition: ModeDefinition, replace: boolean) => {
      if (!replace && projectModes.has(mode.slug)) return;
      let next: ModeConfig = { ...mode, source: 'project' };
      if (!trusted) {
        // An untrusted folder's mode never takes the place of the built-in or the person's own mode
        if (isBuiltinModeSlug(next.slug) || globalModes.has(next.slug)) {
          warnings.push(`${definition.file}: Mode "${next.slug}" is not used: this folder is not trusted, so its modes cannot replace a built-in or global mode.`);
          return;
        }
        if (next.model) {
          warnings.push(`${definition.file}: Mode "${next.slug}": model "${next.model}" is ignored because this folder is not trusted. Trust the folder to use it.`);
          const { model: _model, ...rest } = next;
          next = rest;
        }
      }
      projectModes.set(next.slug, next);
      definitions.set(next.slug, definition);
    };
    for (const mode of agents.modes) add(mode, { file: agents.files[mode.slug] ?? agentsDir, kind: 'agent' }, false);
    for (const mode of own.modes) add(mode, { file: nexgilemodesFile, kind: 'nexgilemodes' }, true);
    for (const mode of foreign.modes) add(mode, { file: foreign.files[mode.slug] ?? root, kind: 'foreign' }, false);
  }

  const modes: ModeConfig[] = [...projectModes.values()];
  for (const [slug, mode] of globalModes) {
    if (projectModes.has(slug)) continue;
    modes.push(mode);
    definitions.set(slug, globalDefinitions.get(slug)!);
  }
  return { modes, errors, warnings, definitions };
}

/** Custom modes: the folder's first, then the global ones it does not replace (see `loadCustomModesWithDetails`). */
export function loadCustomModes(location: ModesLocation = {}): { modes: ModeConfig[]; errors: string[]; warnings: string[] } {
  const { modes, errors, warnings } = loadCustomModesWithDetails(location);
  return { modes, errors, warnings };
}

interface ModePromptsFile {
  modePrompts?: ModePrompts;
  customInstructions?: string;
}

let promptsCache: { path: string; mtimeMs: number; data: Required<ModePromptsFile> } | null = null;

/** Changed texts of built-in modes and Custom Instructions for All Modes. */
export function loadModePrompts(): Required<ModePromptsFile> {
  const file = getModePromptsPath();
  try {
    const { mtimeMs } = statSync(file);
    if (promptsCache && promptsCache.path === file && promptsCache.mtimeMs === mtimeMs) return promptsCache.data;
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as ModePromptsFile;
    const modePrompts: ModePrompts = {};
    if (parsed.modePrompts && typeof parsed.modePrompts === 'object') {
      for (const [slug, override] of Object.entries(parsed.modePrompts)) {
        if (override && typeof override === 'object') modePrompts[normalizeModeSlug(slug)] = override;
      }
    }
    const data = { modePrompts, customInstructions: typeof parsed.customInstructions === 'string' ? parsed.customInstructions : '' };
    promptsCache = { path: file, mtimeMs, data };
    return data;
  } catch {
    return { modePrompts: {}, customInstructions: '' };
  }
}

function saveModePromptsFile(data: Required<ModePromptsFile>): void {
  const file = getModePromptsPath();
  writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
  promptsCache = null;
}

/**
 * The modes to resolve a session's mode against: custom modes and the built-in modes with
 * changed texts (pass as `customModes` to `getModeBySlug` / `resolveSessionMode`).
 */
export function loadSessionModes(location: ModesLocation = {}): ModeConfig[] {
  return effectiveCustomModes(loadCustomModes(location).modes, loadModePrompts().modePrompts);
}

/** Custom Instructions for All Modes ('' when none). */
export function loadGlobalModeInstructions(): string {
  return loadModePrompts().customInstructions;
}

/** Everything Settings → Modes shows. */
export function listModes(location: ModesLocation & { projectRoot: string }): ModesListing {
  const { modes, errors, warnings, definitions } = loadCustomModesWithDetails(location);
  const prompts = loadModePrompts();
  return {
    customModes: modes,
    modePrompts: prompts.modePrompts,
    customInstructions: prompts.customInstructions,
    folder: location.projectRoot,
    folderTrusted: location.projectTrusted ?? isFolderTrusted(location.projectRoot),
    globalModesPath: getGlobalCustomModesPath(),
    folderModesPath: getFolderModesPath(location.projectRoot),
    errors,
    warnings,
    definitions: Object.fromEntries(definitions),
  };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** What holds for all projects is beside the app's own settings, where no agent of a cloud workspace writes. Every other file is in a folder that a command can change. */
function writeFileAtomic(file: string, content: string): void {
  makeProjectFolder(dirname(file));
  if (resolve(dirname(file)) === resolve(resolveConfigDir())) atomicWriteFileSync(file, content);
  else replaceProjectFile(file, content);
  readCache.delete(file);
}

function targetFile(source: CustomModeSource, location: ModesLocation): string {
  if (source === 'global') return getGlobalCustomModesPath();
  if (!location.projectRoot) throw new Error('Open a folder before saving a mode to it.');
  return getFolderModesPath(location.projectRoot);
}

/** Rewrites a modes file's `customModes:` list, keeping its other keys and entries. */
function updateModesInFile(file: string, operation: (modes: unknown[]) => unknown[]): void {
  let settings: Record<string, unknown> = {};
  if (existsSync(file)) {
    const parsed = parseModesText(readProjectText(file), file);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) settings = parsed as Record<string, unknown>;
  }
  const current = Array.isArray(settings.customModes) ? settings.customModes : [];
  settings.customModes = operation(current);
  writeFileAtomic(file, stringifyYaml(settings, { lineWidth: 0 }));
}

const entrySlug = (entry: unknown): string | undefined =>
  entry && typeof entry === 'object' && typeof (entry as { slug?: unknown }).slug === 'string' ? (entry as { slug: string }).slug : undefined;

/** The mode as written to a file: no `source` or `origin`, no empty optional texts. */
function toFileEntry(mode: ModeConfig): Record<string, unknown> {
  const { source: _source, origin: _origin, ...rest } = mode;
  const entry: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (value === undefined) continue;
    if ((key === 'description' || key === 'whenToUse' || key === 'customInstructions') && typeof value === 'string' && !value.trim()) continue;
    entry[key] = value;
  }
  return entry;
}

export interface SaveModeOptions {
  /**
   * A new mode (Create, Import of a new slug): refused when its slug or name is another
   * mode's. An edit of an existing mode only checks its name against the others.
   */
  isNew?: boolean;
  /** Import writes a mode as exported, over one of the same slug, without the name check */
  skipNameCheck?: boolean;
}

/**
 * Create or change a custom mode in its file (`config.source`, Global by default). An edit
 * keeps the mode's place in the file; a new mode is added last.
 */
export function saveCustomMode(slug: string, config: ModeConfig, location: ModesLocation = {}, options: SaveModeOptions = {}): ModeConfig {
  const source: CustomModeSource = config.source === 'project' ? 'project' : 'global';
  const mode = { ...config, slug: normalizeModeSlug(config.slug), source };
  const errors = modeSchemaErrors(mode);
  const first = Object.entries(errors)[0];
  if (first) throw new Error(`Invalid mode configuration: ${first[0]}: ${first[1]}`);
  modeConfigSchema.parse(mode);

  const loaded = loadCustomModesWithDetails(location);
  const existing = loaded.modes;
  // Roo Code's and Kilo Code's files are read in place, never written (MSH-06)
  const definition = loaded.definitions.get(mode.slug);
  if (!options.isNew && !options.skipNameCheck && definition?.kind === 'foreign') {
    throw new Error(`The mode "${mode.slug}" is read from ${definition.file}, another tool's file, and is not changed here. Change it in that file.`);
  }
  // A global agent file wins over custom_modes.yaml, so an edit saved there would not take effect
  if (!options.isNew && !options.skipNameCheck && definition?.kind === 'agent' && source === 'global') {
    throw new Error(`The mode "${mode.slug}" is read from ${definition.file}. Change it in that file.`);
  }
  if (options.isNew) {
    const owner = getAllModes(existing).find(other => other.slug === mode.slug);
    if (owner) throw new Error(`The slug "${mode.slug}" is already used by the mode "${owner.name}". Choose another slug.`);
  }
  const tooLong = options.skipNameCheck ? {} : modeLengthErrors(mode);
  if (options.isNew && tooLong.slug) throw new Error(`The slug is longer than ${tooLong.slug} characters.`);
  if (tooLong.name && existing.find(other => other.slug === mode.slug)?.name !== mode.name) throw new Error(`The name is longer than ${tooLong.name} characters.`);
  const named = options.skipNameCheck ? undefined : modeNamedLike(getAllModes(existing), mode.name, mode.slug);
  if (named) throw new Error(`A mode named "${mode.name.trim()}" already exists. Choose another name.`);

  const file = targetFile(source, location);
  const entry = toFileEntry(mode);
  updateModesInFile(file, (modes) => {
    const index = modes.findIndex(other => entrySlug(other) === slug);
    if (index === -1) return [...modes, entry];
    return modes.flatMap((other, i) => (entrySlug(other) !== slug ? [other] : i === index ? [entry] : []));
  });
  return mode;
}

/**
 * The `agents/*.md` files that define the mode, the folder's then the global one (MSH-06): the
 * Coding Agent moves them to the trash when the mode is deleted.
 */
export function modeAgentFiles(slug: string, location: ModesLocation = {}): Array<{ file: string; source: CustomModeSource }> {
  const dirs: Array<{ dir: string; source: CustomModeSource }> = [];
  if (location.projectRoot) dirs.push({ dir: join(location.projectRoot, '.nexgile', 'agents'), source: 'project' });
  dirs.push({ dir: join(resolveConfigDir(), 'agents'), source: 'global' });
  return dirs.flatMap(({ dir, source }) => {
    const file = loadModeAgentsDir(dir, source === 'project' ? location.projectRoot : undefined).files[slug];
    return file && existsSync(file) ? [{ file, source }] : [];
  });
}

/** The files of custom modes, the folder's and the global one, that hold the mode. */
function modesFilesWith(slug: string, location: ModesLocation): string[] {
  const holds = (file: string, source: CustomModeSource) => readModesFile(file, source).raw.some(m => entrySlug(m) === slug);
  const folderFile = folderModesFile(location);
  const globalFile = getGlobalCustomModesPath();
  return [
    ...(folderFile && holds(folderFile, 'project') ? [folderFile] : []),
    ...(holds(globalFile, 'global') ? [globalFile] : []),
  ];
}

/** What deleting a mode also removes (the confirmation names its rules folder, agent files and its global copy). */
export function checkDeleteCustomMode(slug: string, location: ModesLocation = {}): ModeDeleteCheck {
  const mode = loadCustomModes(location).modes.find(m => m.slug === slug);
  if (!mode) throw new Error('Mode not found');
  const check: ModeDeleteCheck = {};
  const folder = getModeRulesFolder(slug, mode.source ?? 'global', location.projectRoot);
  if (folder && existsSync(folder)) check.rulesFolderPath = folder;
  const agentFiles = modeAgentFiles(slug, location).map(entry => entry.file);
  if (agentFiles.length > 0) check.agentFilePaths = agentFiles;
  if (modesFilesWith(slug, location).length > 1) check.alsoGlobal = true;
  return check;
}

const removeFile = async (file: string) => { rmSync(file, { force: true }); };

/**
 * Remove a custom mode from the folder's and the global file, with its rules folder, and move its
 * agent files to the trash (`trash`; deleted outright when there is no trash). A mode read from
 * another tool's file (`.roomodes`, `.kilocodemodes`) is deleted there.
 */
export async function deleteCustomMode(slug: string, location: ModesLocation = {}, trash: (file: string) => Promise<void> = removeFile): Promise<void> {
  const modesFiles = modesFilesWith(slug, location);
  const inFolder = modesFiles.some(file => file !== getGlobalCustomModesPath());
  const agentFiles = modeAgentFiles(slug, location);
  if (modesFiles.length === 0 && agentFiles.length === 0) {
    const definition = loadCustomModesWithDetails(location).definitions.get(slug);
    if (definition?.kind === 'foreign') {
      throw new Error(`The mode "${slug}" is defined in ${definition.file}. Delete it there.`);
    }
    throw new Error('Mode not found');
  }
  const source: CustomModeSource = inFolder || agentFiles.some(entry => entry.source === 'project') ? 'project' : 'global';
  for (const file of modesFiles) updateModesInFile(file, modes => modes.filter(m => entrySlug(m) !== slug));
  const rules = getModeRulesFolder(slug, source, location.projectRoot);
  if (rules && existsSync(rules)) rmSync(rules, { recursive: true, force: true });
  for (const { file } of agentFiles) {
    try {
      await trash(file);
    } catch {
      await removeFile(file);
    }
  }
}

/** Change (or with undefined, reset) the texts of a built-in mode. */
export function saveModePrompt(slug: string, override: ModePromptOverride | undefined): ModePrompts {
  const data = loadModePrompts();
  const modePrompts = withModePrompt(data.modePrompts, slug, override);
  saveModePromptsFile({ ...data, modePrompts });
  return modePrompts;
}

/** Reset one text of a built-in mode to its default. */
export function resetModePromptField(slug: string, field: keyof ModePromptOverride): ModePrompts {
  const current = loadModePrompts().modePrompts[normalizeModeSlug(slug)] ?? {};
  const { [field]: _removed, ...rest } = current;
  return saveModePrompt(slug, rest);
}

/** Save Custom Instructions for All Modes. */
export function saveGlobalModeInstructions(text: string): void {
  const data = loadModePrompts();
  saveModePromptsFile({ ...data, customInstructions: text });
}

/** True when the mode's rules folder holds a non-empty file (Export then carries it). */
/**
 * Create a rules file if it is missing and return its path (the Coding Agent's links under the
 * custom instructions): `rules-<slug>/rules.md` for a mode, `rules/rules.md` for all modes, in
 * the folder's `.nexgile/` or the global config folder.
 */
export function ensureRulesFile(slug: string | null, scope: CustomModeSource, location: ModesLocation = {}): string {
  const folder = slug
    ? getModeRulesFolder(slug, scope, location.projectRoot)
    : scope === 'global' ? join(resolveConfigDir(), ALL_MODES_RULES_FOLDER) : location.projectRoot ? join(location.projectRoot, '.nexgile', ALL_MODES_RULES_FOLDER) : undefined;
  if (!folder) throw new Error(slug && !/^[a-zA-Z0-9-]+$/.test(slug) ? `"${slug}" is not a valid mode slug.` : 'Open a folder to keep rules in it.');
  const file = join(folder, 'rules.md');
  makeProjectFolder(folder);
  if (!existsSync(file)) writeProjectFile(file, '');
  return file;
}

export function modeRulesFolderHasContent(slug: string, location: ModesLocation = {}): boolean {
  const mode = loadCustomModes(location).modes.find(m => m.slug === slug);
  const folder = getModeRulesFolder(slug, mode?.source ?? 'project', location.projectRoot);
  return !!folder && readRulesFiles(folder).length > 0;
}

// ---------------------------------------------------------------------------
// Export / Import
// ---------------------------------------------------------------------------

interface RuleFile {
  relativePath: string;
  content: string;
}

function readRulesFiles(folder: string): RuleFile[] {
  const files: RuleFile[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const content = readProjectText(path);
        if (content.trim()) files.push({ relativePath: relative(folder, path).split(sep).join('/'), content: content.trim() });
      }
    }
  };
  walk(folder);
  return files;
}

/**
 * A mode as a shareable YAML file (`customModes: [mode]`), with the files of its rules
 * folder. A built-in mode is exported with its changed texts.
 */
export function exportMode(slug: string, location: ModesLocation = {}): ModeExportResult {
  const custom = loadCustomModes(location).modes.find(m => m.slug === slug);
  let mode: ModeConfig | undefined = custom;
  if (!mode) {
    const builtin = DEFAULT_MODES.find(m => m.slug === normalizeModeSlug(slug));
    if (!builtin) return { ok: false, error: 'Mode not found' };
    mode = effectiveCustomModes([], loadModePrompts().modePrompts).find(m => m.slug === builtin.slug) ?? builtin;
  }
  const source: CustomModeSource = mode.source === 'global' ? 'global' : 'project';
  const folder = getModeRulesFolder(mode.slug, source, location.projectRoot);
  const rulesFiles = folder ? readRulesFiles(folder) : [];
  const exported: Record<string, unknown> = { ...toFileEntry(mode), source: 'project' };
  if (rulesFiles.length > 0) exported.rulesFiles = rulesFiles;
  return { ok: true, yaml: stringifyYaml({ customModes: [exported] }, { lineWidth: 0 }), fileName: `${mode.slug}-export.yaml` };
}

/** Rule-file paths stay inside the rules folder. */
function safeRulePath(folder: string, relativePath: unknown): string | undefined {
  if (typeof relativePath !== 'string' || !relativePath.trim() || isAbsolute(relativePath)) return undefined;
  const target = normalize(join(folder, relativePath));
  const rel = relative(folder, target);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? target : undefined;
}

/** Slugs in an export that would replace a custom mode already saved. */
export function importReplaces(yamlContent: string, location: ModesLocation = {}): string[] {
  try {
    const parsed = parseYaml(yamlContent) as { customModes?: Array<{ slug?: unknown }> };
    const slugs = Array.isArray(parsed?.customModes) ? parsed.customModes.map(m => m?.slug).filter((s): s is string => typeof s === 'string') : [];
    const existing = new Set(loadCustomModes(location).modes.map(m => m.slug));
    return slugs.filter(slug => existing.has(slug));
  } catch {
    return [];
  }
}

/**
 * Import an exported YAML file as Global or folder modes (Coding Agent
 * `importModeWithRules`): each mode is written to the chosen file and its rules files are
 * recreated in its rules folder (replacing the folder's old files).
 */
export function importModes(yamlContent: string, source: CustomModeSource, location: ModesLocation = {}): ModeImportResult {
  let parsed: { customModes?: unknown };
  try {
    parsed = parseYaml(cleanInvisibleCharacters(yamlContent)) as { customModes?: unknown };
  } catch (error) {
    return { ok: false, error: `Invalid YAML format: ${error instanceof Error ? error.message : 'Failed to parse YAML'}` };
  }
  if (!parsed || !Array.isArray(parsed.customModes) || parsed.customModes.length === 0) {
    return { ok: false, error: "Invalid import format: Expected 'customModes' array in YAML" };
  }
  if (source === 'project' && !location.projectRoot) return { ok: false, error: 'No folder found' };

  // Every mode is checked before anything is written
  const entries: Array<{ mode: ModeConfig; rulesFiles: unknown[] }> = [];
  for (const item of parsed.customModes as Array<Record<string, unknown>>) {
    const { rulesFiles, ...config } = item ?? {};
    const result = modeConfigSchema.safeParse({ ...config, source });
    if (!result.success) {
      const slug = typeof config.slug === 'string' ? config.slug : '?';
      return { ok: false, error: `Invalid mode configuration for ${slug}: ${result.error.issues.map(issue => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message)).join(', ')}` };
    }
    entries.push({ mode: { ...result.data, source }, rulesFiles: Array.isArray(rulesFiles) ? rulesFiles : [] });
  }

  const replaced = importReplaces(yamlContent, location);
  for (const { mode, rulesFiles } of entries) {
    saveCustomMode(mode.slug, mode, location, { skipNameCheck: true });
    const folder = getModeRulesFolder(mode.slug, source, location.projectRoot);
    if (!folder) continue;
    if (existsSync(folder)) rmSync(folder, { recursive: true, force: true });
    for (const file of rulesFiles as Array<{ relativePath?: unknown; content?: unknown }>) {
      const target = safeRulePath(folder, file?.relativePath);
      if (!target || typeof file?.content !== 'string') continue;
      makeProjectFolder(dirname(target));
      writeProjectFile(target, file.content);
    }
  }
  return { ok: true, slug: entries[0]?.mode.slug, replaced };
}

/** Create the modes file if it is missing (Edit Global Modes / Edit Folder Modes), and return its path. */
export function ensureModesFile(source: CustomModeSource, location: ModesLocation = {}): string {
  const file = targetFile(source, location);
  if (!existsSync(file)) writeFileAtomic(file, stringifyYaml({ customModes: [] }, { lineWidth: 0 }));
  return file;
}
