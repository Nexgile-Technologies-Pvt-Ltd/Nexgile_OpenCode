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

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { resolveConfigDir } from '../config/paths.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { DEFAULT_MODES, getAllModes, normalizeModeSlug } from './builtin.ts';
import {
  effectiveCustomModes,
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
    const parsed = parseModesText(readFileSync(filePath, 'utf-8'), filePath) as { customModes?: unknown };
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

/** Custom modes: the folder's first, then the global ones it does not replace. */
export function loadCustomModes(location: ModesLocation = {}): { modes: ModeConfig[]; errors: string[] } {
  const errors: string[] = [];
  const global = readModesFile(getGlobalCustomModesPath(), 'global');
  if (global.error) errors.push(global.error);
  const folderFile = folderModesFile(location);
  const folder = folderFile ? readModesFile(folderFile, 'project') : { modes: [], raw: [] };
  if (folder.error) errors.push(folder.error);

  const seen = new Set<string>();
  const modes: ModeConfig[] = [];
  for (const mode of [...folder.modes, ...global.modes]) {
    if (seen.has(mode.slug)) continue;
    seen.add(mode.slug);
    modes.push(mode);
  }
  return { modes, errors };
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
  const { modes, errors } = loadCustomModes(location);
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
  };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

function writeFileAtomic(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, content, 'utf-8');
  renameSync(temp, file);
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
    const parsed = parseModesText(readFileSync(file, 'utf-8'), file);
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

  const existing = loadCustomModes(location).modes;
  if (options.isNew) {
    const owner = getAllModes(existing).find(other => other.slug === mode.slug);
    if (owner) throw new Error(`The slug "${mode.slug}" is already used by the mode "${owner.name}". Choose another slug.`);
  }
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

/** What deleting a mode also removes (the confirmation names its rules folder). */
export function checkDeleteCustomMode(slug: string, location: ModesLocation = {}): ModeDeleteCheck {
  const mode = loadCustomModes(location).modes.find(m => m.slug === slug);
  if (!mode) throw new Error('Mode not found');
  const folder = getModeRulesFolder(slug, mode.source ?? 'global', location.projectRoot);
  return folder && existsSync(folder) ? { rulesFolderPath: folder } : {};
}

/** Remove a custom mode from the folder's and the global file, with its rules folder. */
export function deleteCustomMode(slug: string, location: ModesLocation = {}): void {
  const globalFile = getGlobalCustomModesPath();
  const folderFile = folderModesFile(location);
  const inGlobal = readModesFile(globalFile, 'global').raw.some(m => entrySlug(m) === slug);
  const inFolder = folderFile ? readModesFile(folderFile, 'project').raw.some(m => entrySlug(m) === slug) : false;
  if (!inGlobal && !inFolder) throw new Error('Mode not found');
  const source: CustomModeSource = inFolder ? 'project' : 'global';
  if (inFolder && folderFile) updateModesInFile(folderFile, modes => modes.filter(m => entrySlug(m) !== slug));
  if (inGlobal) updateModesInFile(globalFile, modes => modes.filter(m => entrySlug(m) !== slug));
  const rules = getModeRulesFolder(slug, source, location.projectRoot);
  if (rules && existsSync(rules)) rmSync(rules, { recursive: true, force: true });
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
        const content = readFileSync(path, 'utf-8');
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
      return { ok: false, error: `Invalid mode configuration for ${slug}: ${result.error.issues.map(issue => issue.message).join(', ')}` };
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
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content, 'utf-8');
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
