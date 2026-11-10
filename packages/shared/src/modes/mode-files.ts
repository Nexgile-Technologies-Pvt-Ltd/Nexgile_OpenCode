/**
 * Mode files written for the Nexgile Coding Agent (MSH-06), read as modes here:
 *
 * - `.nexgile/agents/*.md` (project) and `<config>/agents/*.md` (global) with the Coding Agent's
 *   front matter: `slug` (optional, from the file name), `name`, `roleDefinition`, `whenToUse`,
 *   `description`, `groups`, `tools`, `disallowedTools`, `allowedMcpServers`, `model`,
 *   `isolation`, … The body is the mode's custom instructions (`agentsLoader.ts` in the Coding Agent).
 * - `.roomodes` (Roo Code) and `.kilocodemodes` (Kilo Code): the `.nexgilemodes` format under
 *   another name (`customModes:`, YAML or JSON), read in place (`config-compat/convert/modes.ts`).
 *
 * The same `.nexgile/agents` folder holds this app's own custom agents (`custom-agents/parse.ts`,
 * `tools`, `permissions`, `resources`, `mcpServers`, `welcomeMessage`, `hooks`). A file is a mode
 * when it has a key only modes have (`slug`, `groups`, `whenToUse`, `roleDefinition`); it is a
 * custom agent when it has a key only agents have, or no mode key at all. A file with both kinds
 * is both, so one file works in both apps; its `tools` list is then the agent's (this app's tool
 * names), and the mode takes only the groups that list implies.
 *
 * A key neither schema knows is reported as a warning and ignored, never an error.
 *
 * NAM-02: one folder, both schemas, every file a mode. A file with only this app's agent keys (or
 * none of either) is a custom agent and, as in the Coding Agent, also a mode (`modeFromCustomAgent`):
 * its instructions, model and tool groups become the mode's, and its OpenCode-only fields
 * (`permissions`, `resources`, `mcpServers`, `welcomeMessage`, `hooks`, `icon`) stay with the agent.
 * A remote agent's file (`kind: remote`, the Coding Agent's G13) is neither, and is skipped.
 */

import { basename, extname } from 'node:path';
import matter from 'gray-matter';
import { parse as parseYaml } from 'yaml';
import { normalizeModeSlug } from './builtin.ts';
import { classifyModeTool, codingAgentToolAliases } from './tool-groups.ts';
import { modeConfigSchema, TOOL_GROUPS, type ModeConfig, type ToolGroup } from './types.ts';
import type { CustomAgentDefinition } from '../custom-agents/types.ts';

/** Keys only a mode file has: a `.nexgile/agents` file with one of them is a mode. */
export const MODE_ONLY_KEYS = ['slug', 'groups', 'whenToUse', 'roleDefinition'] as const;

/** Keys only this app's custom agents have (`custom-agents/parse.ts`, Kiro's aliases included). */
export const AGENT_ONLY_KEYS = [
  'permissions', 'resources', 'mcpServers', 'welcomeMessage', 'hooks', 'icon', 'allowedTools', 'permissionMode', 'prompt',
] as const;

/** Every key the mode schema knows. */
const MODE_KEYS = new Set(Object.keys(modeConfigSchema.shape));

/** Keys a file may carry that are decided where it is read (`source`, `origin`): dropped without a word. */
const SET_BY_LOADER = new Set(['source', 'origin']);

const hasKey = (data: Record<string, unknown>, keys: readonly string[]) => keys.some(key => data[key] !== undefined);

/** True when a `.nexgile/agents` file's front matter makes it a mode. */
export function isModeFileData(data: Record<string, unknown>): boolean {
  return hasKey(data, MODE_ONLY_KEYS);
}

/** True when a `.nexgile/agents` file's front matter makes it one of this app's custom agents. */
export function isCustomAgentFileData(data: Record<string, unknown>): boolean {
  return hasKey(data, AGENT_ONLY_KEYS) || !isModeFileData(data);
}

/** True for a remote agent's file (`kind: remote`), which the Coding Agent reads as neither a mode nor a local agent. */
export function isRemoteAgentFileData(data: Record<string, unknown>): boolean {
  return typeof data.kind === 'string' && data.kind.trim().toLowerCase() === 'remote';
}

/** A list as written, or one comma-separated string split into one (`tools: Read, Grep`); anything else as it is. */
function listOrValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.split(',').map(entry => entry.trim()).filter(entry => entry.length > 0);
}

/**
 * The tool groups the named tools belong to, in `TOOL_GROUPS` order. Accepts the Coding Agent's
 * names (`read_file`, `execute_command`, `mcp--server--tool`), this app's tool names (`Read`,
 * `Bash`) and its custom agents' categories (`read`, `write`, `shell`, `web`, `@server`).
 */
export function groupsForTools(tools: readonly unknown[]): ToolGroup[] {
  const groups = new Set<ToolGroup>();
  for (const raw of tools) {
    if (typeof raw !== 'string') continue;
    const name = raw.trim();
    const lower = name.toLowerCase();
    if (!lower) continue;
    if (lower.startsWith('@') || lower.startsWith('mcp--') || lower.startsWith('mcp__') || lower.startsWith('api_')) {
      groups.add('mcp');
      continue;
    }
    if (lower === 'read' || lower === 'web') { groups.add('read'); continue; }
    if (lower === 'write') { groups.add('edit'); continue; }
    if (lower === 'shell') { groups.add('command'); continue; }
    for (const candidate of codingAgentToolAliases(lower) ?? [name]) {
      const cls = classifyModeTool(candidate);
      if (cls !== 'always' && cls !== 'unknown') groups.add(cls);
    }
  }
  return TOOL_GROUPS.filter(group => groups.has(group));
}

export type ParsedModeFile =
  | { ok: true; mode: ModeConfig; warnings: string[] }
  | { ok: false; error: string };

function schemaIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map(issue => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`).join('; ');
}

/** The slug a file name gives (`security-reviewer.md` → `security-reviewer`). */
export function slugFromFileName(fileName: string): string {
  return basename(fileName, extname(fileName));
}

/**
 * One `.nexgile/agents/*.md` file as a mode (the Coding Agent's `parseAgentMarkdown`). Call it
 * only for a file `isModeFileData` accepts. `roleDefinition` falls back to the name, then the slug.
 */
export function parseModeMarkdown(content: string, fallbackSlug: string): ParsedModeFile {
  let parsed: matter.GrayMatterFile<string>;
  try {
    // A fresh options object keeps gray-matter from returning a cached result for equal input
    parsed = matter(content, {});
  } catch (error) {
    return { ok: false, error: `Failed to parse frontmatter: ${error instanceof Error ? error.message : String(error)}` };
  }
  const data = (parsed.data ?? {}) as Record<string, unknown>;
  return modeFromFrontMatter(data, parsed.content ?? '', fallbackSlug);
}

/** The mode a front matter object and body describe (see `parseModeMarkdown`). */
export function modeFromFrontMatter(data: Record<string, unknown>, rawBody: string, fallbackSlug: string): ParsedModeFile {
  const body = rawBody.trim();
  const warnings: string[] = [];
  const slug = normalizeModeSlug(typeof data.slug === 'string' && data.slug.trim() ? data.slug.trim() : fallbackSlug);
  if (!/^[a-zA-Z0-9-]+$/.test(slug)) {
    return { ok: false, error: `Invalid slug "${slug}" — must contain only letters, numbers, and dashes` };
  }

  for (const key of Object.keys(data)) {
    if (!MODE_KEYS.has(key) && !(AGENT_ONLY_KEYS as readonly string[]).includes(key) && !SET_BY_LOADER.has(key)) {
      warnings.push(`Unknown key "${key}" is ignored`);
    }
  }

  // With this app's agent keys, `tools` is the agent's list (its tool names): only its groups apply to the mode
  const agentToo = hasKey(data, AGENT_ONLY_KEYS);
  const tools = listOrValue(data.tools);
  const candidate: Record<string, unknown> = {
    slug,
    name: data.name ?? slug,
    roleDefinition: data.roleDefinition ?? data.name ?? slug,
    // No `groups` but a `tools` list: the groups those tools are in
    groups: data.groups ?? (Array.isArray(tools) ? groupsForTools(tools) : []),
  };
  if (tools !== undefined && !agentToo) candidate.tools = tools;
  for (const key of ['disallowedTools', 'skills'] as const) {
    if (data[key] !== undefined) candidate[key] = listOrValue(data[key]);
  }
  for (const key of ['maxTurns', 'effort', 'background', 'allowedMcpServers', 'isolation', 'hidden'] as const) {
    if (data[key] !== undefined) candidate[key] = data[key];
  }
  if (typeof data.whenToUse === 'string') candidate.whenToUse = data.whenToUse;
  if (typeof data.description === 'string') candidate.description = data.description;
  if (data.model !== undefined) candidate.model = typeof data.model === 'string' ? data.model.trim() : data.model;
  if (body.length > 0) candidate.customInstructions = body;
  else if (typeof data.customInstructions === 'string') candidate.customInstructions = data.customInstructions;

  const result = modeConfigSchema.safeParse(candidate);
  if (!result.success) return { ok: false, error: `Schema validation failed: ${schemaIssues(result.error)}` };
  return { ok: true, mode: result.data, warnings };
}

/** Agent tool categories a `permissions.deny` entry takes away as a whole group. */
const DENIED_CATEGORY_GROUPS: Record<string, ToolGroup> = { read: 'read', write: 'edit', shell: 'command' };

/**
 * One of this app's custom agents as a mode (NAM-02). The slug is the agent's id (`_` as `-`), the
 * name and description are the agent's, `roleDefinition` falls back to the name as in the Coding
 * Agent, the agent's instructions are the mode's custom instructions, and its model is the mode's.
 * Its tool groups are the ones its `tools` list implies, or every group when it has none (an agent
 * without `tools` may use every tool), less a category its `permissions.deny` names (`write`,
 * `shell`, `read`). The agent's own tool list, permissions and other fields still apply whenever
 * the agent is picked; the mode keeps none of them.
 */
export function modeFromCustomAgent(agent: CustomAgentDefinition): ParsedModeFile {
  const slug = normalizeModeSlug(agent.id.replace(/_/g, '-'));
  const denied = new Set((agent.permissions?.deny ?? []).map(entry => DENIED_CATEGORY_GROUPS[entry.trim().toLowerCase()]).filter(Boolean));
  const groups = (agent.tools ? groupsForTools(agent.tools) : [...TOOL_GROUPS]).filter(group => !denied.has(group));
  const candidate: Record<string, unknown> = {
    slug,
    name: agent.name || slug,
    roleDefinition: agent.name || slug,
    groups,
  };
  if (agent.description) candidate.description = agent.description;
  if (agent.model) candidate.model = agent.model;
  if (agent.prompt) candidate.customInstructions = agent.prompt;
  const result = modeConfigSchema.safeParse(candidate);
  if (!result.success) return { ok: false, error: `Schema validation failed: ${schemaIssues(result.error)}` };
  return { ok: true, mode: result.data, warnings: [] };
}

export interface ModesFileResult {
  modes: ModeConfig[];
  /** Problems with the file or one mode in it; a mode with a problem other than an unknown key is skipped. */
  warnings: { slug?: string; message: string }[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parsed as YAML, which reads JSON too; JSON alone when YAML refuses it (a tab in a JSON file). */
function parseYamlOrJson(text: string): { ok: true; data: unknown } | { ok: false; error: string } {
  const content = text.replace(/^﻿/, '');
  try {
    return { ok: true, data: parseYaml(content) ?? {} };
  } catch (yamlError) {
    try {
      return { ok: true, data: JSON.parse(content) };
    } catch {
      return { ok: false, error: yamlError instanceof Error ? yamlError.message : String(yamlError) };
    }
  }
}

/**
 * A `customModes:` file (`.roomodes`, `.kilocodemodes`; the `.nexgilemodes` format) read mode by
 * mode: an unknown key is reported and ignored, a mode the schema refuses is skipped with the
 * reason, and an old slug is read as the new one (`ask` → `chat`).
 */
export function parseModesFileText(text: string): ModesFileResult {
  const result: ModesFileResult = { modes: [], warnings: [] };
  const parsed = parseYamlOrJson(text);
  if (!parsed.ok) {
    result.warnings.push({ message: `The file could not be read: ${parsed.error}` });
    return result;
  }
  if (!isPlainObject(parsed.data) || (parsed.data.customModes !== undefined && !Array.isArray(parsed.data.customModes))) {
    result.warnings.push({ message: 'The file has no "customModes" list' });
    return result;
  }
  if (parsed.data.customModes === undefined && Object.keys(parsed.data).length > 0) {
    result.warnings.push({ message: 'The file has no "customModes" list' });
  }
  for (const key of Object.keys(parsed.data)) {
    if (key !== 'customModes') result.warnings.push({ message: `Unknown key "${key}" is ignored` });
  }

  const seen = new Set<string>();
  ((parsed.data.customModes as unknown[] | undefined) ?? []).forEach((entry, index) => {
    const label = isPlainObject(entry) && typeof entry.slug === 'string' ? entry.slug : `#${index + 1}`;
    if (!isPlainObject(entry)) {
      result.warnings.push({ slug: label, message: `Mode ${label} is skipped: (root): not an object` });
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!MODE_KEYS.has(key)) result.warnings.push({ slug: label, message: `Mode ${label}: unknown key "${key}" is ignored` });
    }
    const known = Object.fromEntries(Object.entries(entry).filter(([key]) => MODE_KEYS.has(key) && !SET_BY_LOADER.has(key)));
    const validated = modeConfigSchema.safeParse({
      ...known,
      ...(typeof entry.slug === 'string' ? { slug: normalizeModeSlug(entry.slug) } : {}),
    });
    if (!validated.success) {
      result.warnings.push({ slug: label, message: `Mode ${label} is skipped: ${schemaIssues(validated.error)}` });
      return;
    }
    if (seen.has(validated.data.slug)) {
      result.warnings.push({ slug: label, message: `Mode ${label} is skipped: another mode in this file has the same slug` });
      return;
    }
    seen.add(validated.data.slug);
    result.modes.push(validated.data);
  });
  return result;
}
