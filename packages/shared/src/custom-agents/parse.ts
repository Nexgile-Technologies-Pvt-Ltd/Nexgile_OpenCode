/**
 * Parse custom agent definition files (`.md` with YAML front matter, or `.json`).
 *
 * Markdown:
 *
 * ```markdown
 * ---
 * name: Code reviewer
 * description: Reviews diffs for bugs
 * model: claude-sonnet-5-6
 * tools: [read, shell, "@github"]
 * permissions: { mode: ask, allow: [read], deny: [write] }
 * resources: ["file://CONTRIBUTING.md", ".nexgile/steering/*.md"]
 * mcpServers: [github]
 * welcomeMessage: Paste a diff or name a branch.
 * hooks:
 *   - { trigger: preToolUse, matcher: shell, action: { type: shell, command: "./check.sh" } }
 * ---
 * You are a meticulous code reviewer…
 * ```
 *
 * JSON uses the same fields, with the instructions in `prompt` (a string, or
 * `file://relative/path.md` read next to the JSON file). Kiro's names are
 * accepted as aliases: `allowedTools` (= permissions.allow) and
 * `permissionMode` (= permissions.mode).
 */

import { existsSync, readFileSync } from '../utils/guarded-fs.ts';
import { basename, dirname, extname, isAbsolute, resolve } from 'path';
import matter, { type FrontMatterFile } from '@nexgile/session-tools-core/front-matter';
import { placeOutsideProject } from '../config/project-boundary.ts';
import { readInside } from '../utils/read-inside.ts';
import { parsePermissionMode, type PermissionMode } from '../agent/mode-types.ts';
import { isCustomAgentFileData, isRemoteAgentFileData } from '../modes/mode-files.ts';
import type { CustomAgentDefinition, CustomAgentHook, CustomAgentPermissions, CustomAgentScope } from './types.ts';

export const CUSTOM_AGENT_FILE_EXTENSIONS = ['.md', '.json'] as const;

/** Agent ids: lowercase letters, digits, `-` and `_`, starting with a letter or digit. */
export const CUSTOM_AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** `My Reviewer.md` → `my-reviewer`; returns null when nothing usable is left. */
export function agentIdFromFileName(fileName: string): string | null {
  const stem = basename(fileName, extname(fileName))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return CUSTOM_AGENT_ID_PATTERN.test(stem) ? stem : null;
}

/** `code-reviewer` → `Code reviewer` */
export function displayNameFromId(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type ParseResult =
  | { ok: true; agent: CustomAgentDefinition; warnings: string[] }
  | { ok: false; errors: string[]; modeFile?: never }
  /** A Coding Agent mode file (MSH-06): read as a mode by `modes/mode-files.ts`, not an agent. */
  | { ok: false; errors: []; modeFile: true };

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** A string or a list of strings → trimmed, de-duplicated list (or undefined). */
function asStringList(value: unknown, field: string, errors: string[]): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const list = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : null;
  if (!list) {
    errors.push(`"${field}" must be a list of strings`);
    return undefined;
  }
  const out: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string') {
      errors.push(`"${field}" must only contain strings`);
      return undefined;
    }
    const trimmed = entry.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

function parseMode(value: unknown, errors: string[]): PermissionMode | undefined {
  if (value === undefined || value === null) return undefined;
  const mode = typeof value === 'string' ? parsePermissionMode(value) : null;
  if (!mode) {
    errors.push(`"permissions.mode" must be one of explore, ask, guarded, execute (got ${JSON.stringify(value)})`);
    return undefined;
  }
  return mode;
}

function parsePermissions(data: Record<string, unknown>, errors: string[]): CustomAgentPermissions | undefined {
  const raw = data.permissions;
  if (raw !== undefined && (typeof raw !== 'object' || raw === null || Array.isArray(raw))) {
    errors.push('"permissions" must be an object with mode, allow and deny');
    return undefined;
  }
  const obj = (raw ?? {}) as Record<string, unknown>;
  const mode = parseMode(obj.mode ?? data.permissionMode, errors);
  const allow = asStringList(obj.allow ?? data.allowedTools, 'permissions.allow', errors);
  const deny = asStringList(obj.deny ?? data.deniedTools, 'permissions.deny', errors);
  if (!mode && !allow?.length && !deny?.length) return undefined;
  return {
    ...(mode ? { mode } : {}),
    ...(allow?.length ? { allow } : {}),
    ...(deny?.length ? { deny } : {}),
  };
}

function parseHooks(value: unknown, errors: string[]): CustomAgentHook[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    errors.push('"hooks" must be a list of hook objects');
    return undefined;
  }
  const hooks: CustomAgentHook[] = [];
  value.forEach((hook, index) => {
    if (typeof hook !== 'object' || hook === null || Array.isArray(hook)) {
      errors.push(`hooks[${index}] must be an object`);
      return;
    }
    hooks.push(hook as CustomAgentHook);
  });
  return hooks.length ? hooks : undefined;
}

/** `mcpServers` may be a list of slugs or Kiro's `{ name: config }` object (its keys are the slugs). */
function parseMcpServers(value: unknown, errors: string[]): string[] | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return Object.keys(value);
  return asStringList(value, 'mcpServers', errors);
}

/** Resolve `file://relative` against the definition file's folder. What comes with a repository names files of the repository only. */
function resolvePromptFile(prompt: string, filePath: string, scope: CustomAgentScope, errors: string[]): string {
  if (!prompt.startsWith('file://')) return prompt;
  const target = prompt.slice('file://'.length);
  const path = isAbsolute(target) ? target : resolve(dirname(filePath), target);
  if (!existsSync(path)) {
    errors.push(`prompt file not found: ${target}`);
    return '';
  }
  try {
    if (scope !== 'workspace') return readFileSync(path, 'utf-8').trim();
    const text = readInside(path, placeOutsideProject(dirname(dirname(dirname(filePath)))), Infinity);
    if (text === null) errors.push(`prompt file is outside the project: ${target}`);
    return text?.trim() ?? '';
  } catch (error) {
    errors.push(`prompt file could not be read: ${target} (${(error as Error).message})`);
    return '';
  }
}

/** Build a definition from parsed fields (shared by the Markdown and JSON forms). */
function buildDefinition(
  data: Record<string, unknown>,
  prompt: string,
  ctx: { id: string; scope: CustomAgentScope; filePath: string },
): ParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const name = asString(data.name) ?? displayNameFromId(ctx.id);
  const description = asString(data.description) ?? '';
  if (!description) warnings.push('"description" is empty; the selector shows no summary for this agent');

  const tools = asStringList(data.tools, 'tools', errors);
  const permissions = parsePermissions(data, errors);
  const resources = asStringList(data.resources, 'resources', errors);
  const hooks = parseHooks(data.hooks, errors);
  const mcpServers = parseMcpServers(data.mcpServers, errors);

  const model = data.model === undefined ? undefined : asString(data.model);
  if (data.model !== undefined && !model) errors.push('"model" must be a non-empty string');

  const welcomeMessage = asString(data.welcomeMessage);
  const icon = asString(data.icon);

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    warnings,
    agent: {
      id: ctx.id,
      name,
      description,
      prompt: prompt.trim(),
      ...(model ? { model } : {}),
      ...(tools ? { tools } : {}),
      ...(permissions ? { permissions } : {}),
      ...(resources?.length ? { resources } : {}),
      ...(hooks ? { hooks } : {}),
      ...(mcpServers?.length ? { mcpServers } : {}),
      ...(welcomeMessage ? { welcomeMessage } : {}),
      ...(icon ? { icon } : {}),
      scope: ctx.scope,
      filePath: ctx.filePath,
    },
  };
}

/** Parse one definition file's text. */
export function parseCustomAgentFile(content: string, filePath: string, scope: CustomAgentScope): ParseResult {
  const id = agentIdFromFileName(filePath);
  if (!id) {
    return { ok: false, errors: [`"${basename(filePath)}" is not a valid agent id: use letters, digits, "-" and "_"`] };
  }

  const ext = extname(filePath).toLowerCase();
  if (ext === '.json') {
    let data: unknown;
    try {
      data = JSON.parse(content);
    } catch (error) {
      return { ok: false, errors: [`not valid JSON: ${(error as Error).message}`] };
    }
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      return { ok: false, errors: ['the file must contain a JSON object'] };
    }
    const record = data as Record<string, unknown>;
    // A remote agent (the Coding Agent's `kind: remote`) is not a local agent: skipped without a word
    if (isRemoteAgentFileData(record)) return { ok: false, errors: [], modeFile: true };
    const errors: string[] = [];
    const rawPrompt = record.prompt === undefined ? '' : record.prompt;
    if (typeof rawPrompt !== 'string') return { ok: false, errors: ['"prompt" must be a string'] };
    const prompt = resolvePromptFile(rawPrompt, filePath, scope, errors);
    if (errors.length) return { ok: false, errors };
    return buildDefinition(record, prompt, { id, scope, filePath });
  }

  if (ext === '.md') {
    let parsed: FrontMatterFile;
    try {
      parsed = matter(content);
    } catch (error) {
      return { ok: false, errors: [`front matter is not valid YAML: ${(error as Error).message}`] };
    }
    const data = parsed.data as Record<string, unknown>;
    // A file with only the Coding Agent's mode keys is a mode, not an agent (MSH-06)
    // A remote agent (the Coding Agent's `kind: remote`) is neither: skipped without a word too (NAM-02)
    if (!isCustomAgentFileData(data) || isRemoteAgentFileData(data)) return { ok: false, errors: [], modeFile: true };
    return buildDefinition(data, parsed.content, { id, scope, filePath });
  }

  return { ok: false, errors: [`unsupported file type "${ext}" (use .md or .json)`] };
}
