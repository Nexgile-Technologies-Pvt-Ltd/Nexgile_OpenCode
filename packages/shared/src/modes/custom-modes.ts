/**
 * Custom modes and edited built-in modes (MSH-05), the renderer-safe half: types, the
 * overrides of a built-in mode's texts, slug generation and the checks a new or renamed
 * mode must pass (slug `^[a-zA-Z0-9-]+$`, slug and name not used by another mode).
 *
 * Files are read and written by `./custom-modes-store.ts` (Node only).
 */

import { DEFAULT_MODES, getAllModes, isBuiltinModeSlug, normalizeModeSlug } from './builtin.ts';
import { TOOL_GROUPS, modeConfigSchema, type ModeConfig, type ToolGroup } from './types.ts';

/** The texts of a built-in mode a person can change (Coding Agent `PromptComponent`). */
export interface ModePromptOverride {
  roleDefinition?: string;
  description?: string;
  whenToUse?: string;
  customInstructions?: string;
}

export type ModePromptField = keyof ModePromptOverride;

export const MODE_PROMPT_FIELDS: readonly ModePromptField[] = ['roleDefinition', 'description', 'whenToUse', 'customInstructions'];

/** Built-in mode slug → its changed texts (Coding Agent `customModePrompts`). */
export type ModePrompts = Record<string, ModePromptOverride>;

/** Where a custom mode is saved: every workspace (Global) or the folder's `.nexgilemodes`. */
export type CustomModeSource = 'global' | 'project';

/** The tool groups a custom mode can switch on or off (`modes` is always available). */
export const EDITABLE_TOOL_GROUPS: readonly ToolGroup[] = TOOL_GROUPS.filter(group => group !== 'modes');

/** Everything Settings → Modes shows. */
export interface ModesListing {
  /** Custom modes, the folder's first (they win over a global mode of the same slug) */
  customModes: ModeConfig[];
  /** Changed texts of built-in modes */
  modePrompts: ModePrompts;
  /** Custom Instructions for All Modes */
  customInstructions: string;
  /** The folder `.nexgilemodes` is read from and written to */
  folder: string;
  /** In an untrusted folder, folder modes load without their model and rules, and replace no built-in or global mode */
  folderTrusted: boolean;
  /** `<config>/custom_modes.yaml` */
  globalModesPath: string;
  /** `<folder>/.nexgilemodes` */
  folderModesPath: string;
  /** Files that could not be read, with why */
  errors: string[];
  /** Problems that leave a mode loaded or skip one mode (an unknown key, a `model:` ignored in an untrusted folder) (MSH-06) */
  warnings: string[];
  /** Slug → the file a custom mode is defined in, and what kind of file it is (MSH-06) */
  definitions: Record<string, { file: string; kind: 'nexgilemodes' | 'custom_modes' | 'agent' | 'foreign' }>;
}

export interface ModeExportResult {
  ok: boolean;
  yaml?: string;
  fileName?: string;
  error?: string;
}

export interface ModeImportResult {
  ok: boolean;
  /** The first imported mode (the page selects it) */
  slug?: string;
  /** Slugs the import replaced */
  replaced?: string[];
  canceled?: boolean;
  error?: string;
}

export interface ModeDeleteCheck {
  /** The mode's rules folder, when it has one: deleted with the mode */
  rulesFolderPath?: string;
  /** The mode's `agents/*.md` definition files (folder and global): moved to the trash with the mode */
  agentFilePaths?: string[];
  /** The folder's file and the global one both hold the mode: the global one goes with it */
  alsoGlobal?: true;
}

/** A built-in mode with its changed texts. Empty or missing texts keep the built-in one. */
export function applyModePrompt(mode: ModeConfig, override: ModePromptOverride | undefined): ModeConfig {
  if (!override) return mode;
  const next: ModeConfig = { ...mode };
  for (const field of MODE_PROMPT_FIELDS) {
    const value = override[field];
    if (typeof value === 'string' && value.trim()) next[field] = value;
  }
  return next;
}

/** True when a built-in mode has at least one changed text. */
export function hasModePrompt(override: ModePromptOverride | undefined): boolean {
  return !!override && MODE_PROMPT_FIELDS.some(field => typeof override[field] === 'string' && !!override[field]!.trim());
}

/**
 * The modes to pass as `customModes` wherever a mode is resolved: the custom modes, then
 * each built-in mode with changed texts (unless a custom mode of its slug replaces it).
 */
export function effectiveCustomModes(customModes: readonly ModeConfig[], modePrompts?: ModePrompts): ModeConfig[] {
  const result = [...customModes];
  const taken = new Set(customModes.map(mode => normalizeModeSlug(mode.slug)));
  for (const [slug, override] of Object.entries(modePrompts ?? {})) {
    const current = normalizeModeSlug(slug);
    if (taken.has(current) || !hasModePrompt(override)) continue;
    const builtin = DEFAULT_MODES.find(mode => mode.slug === current);
    if (builtin) {
      result.push(applyModePrompt(builtin, override));
      taken.add(current);
    }
  }
  return result;
}

/** `prompts` with `slug`'s override replaced; fields equal to the built-in text are dropped. */
export function withModePrompt(prompts: ModePrompts, slug: string, override: ModePromptOverride | undefined): ModePrompts {
  const current = normalizeModeSlug(slug);
  const builtin = DEFAULT_MODES.find(mode => mode.slug === current);
  const next: ModePrompts = { ...prompts };
  const cleaned: ModePromptOverride = {};
  for (const field of MODE_PROMPT_FIELDS) {
    const value = override?.[field];
    if (typeof value !== 'string' || !value.trim()) continue;
    if (builtin && (builtin[field] ?? '') === value) continue;
    cleaned[field] = value;
  }
  if (hasModePrompt(cleaned)) next[current] = cleaned;
  else delete next[current];
  return next;
}

/** A slug made from a name (Coding Agent `generateSlug`): lowercase letters, digits and dashes. */
export function generateModeSlug(name: string, attempt = 0): string {
  const base = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return attempt === 0 ? base : `${base}-${attempt}`;
}

/** The mode (other than `exceptSlug`) already called `name`, ignoring case. */
export function modeNamedLike(modes: readonly ModeConfig[], name: string, exceptSlug?: string): ModeConfig | undefined {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return undefined;
  return modes.find(mode => mode.name.trim().toLowerCase() === wanted && mode.slug !== exceptSlug);
}

/** A name and slug no mode uses yet: "New Custom Mode", then "New Custom Mode 2", … */
export function freshModeName(modes: readonly ModeConfig[], base = 'New Custom Mode'): { name: string; slug: string } {
  let attempt = 0;
  let name = base;
  let slug = generateModeSlug(name);
  while (modes.some(mode => mode.slug === slug || mode.name === name)) {
    attempt += 1;
    name = `${base} ${attempt + 1}`;
    slug = generateModeSlug(name);
  }
  return { name, slug };
}

export type ModeFieldErrors = Partial<Record<'name' | 'slug' | 'roleDefinition' | 'description' | 'groups', string>>;

/** Why a mode cannot be saved as it is: the schema's messages, by field. */
export function modeSchemaErrors(mode: unknown): ModeFieldErrors {
  const result = modeConfigSchema.safeParse(mode);
  if (result.success) return {};
  const errors: ModeFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if ((field === 'name' || field === 'slug' || field === 'roleDefinition' || field === 'description' || field === 'groups') && !errors[field]) {
      errors[field] = issue.message;
    }
  }
  return errors;
}

/** The longest slug and name a new mode may have. The slug is also a folder's name (`rules-<slug>`) and is typed after a slash. */
export const MODE_LENGTH_LIMITS = { slug: 64, name: 100 } as const;

/**
 * The fields of a new or renamed mode that are too long, each with its limit. Not a rule of the schema: a mode that a
 * file already holds goes on working.
 */
export function modeLengthErrors(mode: Pick<ModeConfig, 'slug' | 'name'>): Partial<Record<'slug' | 'name', number>> {
  const errors: Partial<Record<'slug' | 'name', number>> = {};
  for (const field of ['slug', 'name'] as const) {
    if ([...mode[field].trim()].length > MODE_LENGTH_LIMITS[field]) errors[field] = MODE_LENGTH_LIMITS[field];
  }
  return errors;
}

/** The mode already using `slug`, among the built-in and custom modes. */
export function modeUsingSlug(customModes: readonly ModeConfig[], slug: string): ModeConfig | undefined {
  return getAllModes(customModes).find(mode => mode.slug === normalizeModeSlug(slug));
}

/** True for a custom mode of the listing (one saved in a file), as opposed to a built-in. */
export function isCustomModeSlug(customModes: readonly ModeConfig[], slug: string): boolean {
  return customModes.some(mode => mode.slug === slug && !!mode.source);
}

/** True when `slug` names a built-in mode with no custom mode in its place. */
export function isEditableBuiltin(customModes: readonly ModeConfig[], slug: string): boolean {
  return isBuiltinModeSlug(slug) && !isCustomModeSlug(customModes, slug);
}
