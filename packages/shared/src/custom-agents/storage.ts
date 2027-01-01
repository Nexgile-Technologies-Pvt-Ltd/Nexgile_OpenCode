/**
 * Load, list and create custom agents.
 *
 * User agents:      `~/.nexgile-opencode/agents/*.md|json`
 * Workspace agents: `<projectRoot>/.nexgile/agents/*.md|json`
 *
 * Files are read on every call (they are small and few), so edits apply to the
 * next turn without a watcher.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { dirname, extname, join } from 'path';
import { getGlobalAgentsDir, getProjectAgentsDir } from '../nexgile-project/paths.ts';
import { placeOutsideProject } from '../config/project-boundary.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { readInside } from '../utils/read-inside.ts';
import { loadWorkspaceConfig, saveWorkspaceConfig } from '../workspaces/storage.ts';
import { CUSTOM_AGENT_FILE_EXTENSIONS, CUSTOM_AGENT_ID_PATTERN, parseCustomAgentFile } from './parse.ts';
import { getBuiltinCustomAgents, isReservedAgentId } from './builtin.ts';
import { isWindowsDeviceName, reservedCommandName } from '../slash-commands/command-names.ts';
import {
  DEFAULT_AGENT_ID,
  type CustomAgentDefinition,
  type CustomAgentLoadIssue,
  type CustomAgentScope,
  type CustomAgentSummary,
  type CustomAgentsListing,
  type CustomAgentsLoadResult,
  type NewCustomAgentInput,
} from './types.ts';

const SCOPE_RANK: Record<CustomAgentScope, number> = { builtin: 0, user: 1, workspace: 2 };

/** Why an untrusted project's agents are not listed. */
export const UNTRUSTED_PROJECT_MESSAGE = 'This project folder is not trusted yet, so its agents are not loaded. Trust the folder to use them.';

/** Read every definition file in one folder. */
export function loadCustomAgentsFromDir(dir: string, scope: CustomAgentScope): CustomAgentsLoadResult {
  const agents: CustomAgentDefinition[] = [];
  const issues: CustomAgentLoadIssue[] = [];
  if (!existsSync(dir)) return { agents, issues };

  let entries: string[];
  try {
    entries = readdirSync(dir).sort();
  } catch {
    return { agents, issues };
  }

  const seen = new Map<string, string>();
  const isOutside = placeOutsideProject(dirname(dirname(dir))); // `<project>/.nexgile/agents`
  for (const entry of entries) {
    const ext = extname(entry).toLowerCase();
    if (!(CUSTOM_AGENT_FILE_EXTENSIONS as readonly string[]).includes(ext)) continue;
    if (entry.startsWith('.')) continue;
    const filePath = join(dir, entry);
    try {
      if (!statSync(filePath).isFile()) continue;
    } catch {
      continue;
    }

    let content: string;
    try {
      const text = scope === 'workspace' ? readInside(filePath, isOutside, Infinity) : readFileSync(filePath, 'utf-8');
      if (text === null) throw new Error('it is a link that leads out of the project');
      content = text;
    } catch (error) {
      issues.push({ filePath, scope, messages: [`could not be read: ${(error as Error).message}`] });
      continue;
    }

    const result = parseCustomAgentFile(content, filePath, scope);
    if (!result.ok && result.modeFile) continue;
    if (!result.ok) {
      issues.push({ filePath, scope, messages: result.errors });
      continue;
    }
    if (isReservedAgentId(result.agent.id)) {
      issues.push({ filePath, scope, messages: [`"${result.agent.id}" is the id of a built-in agent; rename the file`] });
      continue;
    }
    const previous = seen.get(result.agent.id);
    if (previous) {
      issues.push({ filePath, scope, messages: [`another file already defines agent "${result.agent.id}" (${previous}); this one is ignored`] });
      continue;
    }
    seen.set(result.agent.id, entry);
    agents.push(result.agent);
  }
  return { agents, issues };
}

export interface CustomAgentsLocation {
  /** Project root (session working directory, see `resolveNexgileProjectRoot`). */
  projectRoot: string;
  /** Override for the user-level folder (tests). */
  userAgentsDir?: string;
  /**
   * Whether the project folder is trusted (issue #15): an untrusted folder's
   * `.nexgile/agents` is not loaded. Default: `isFolderTrusted(projectRoot)`.
   */
  trusted?: boolean;
}

/** Workspace agents load only from a trusted project folder (its files can come from anyone who wrote to the repository). */
function isProjectTrusted(location: CustomAgentsLocation): boolean {
  if (location.trusted !== undefined) return location.trusted;
  try {
    return isFolderTrusted(location.projectRoot);
  } catch {
    return false;
  }
}

/**
 * Every agent visible from a project: built-in, then user, then workspace.
 * When ids collide, the higher scope wins and records which scope it overrides.
 */
export function loadCustomAgents(location: CustomAgentsLocation): CustomAgentsLoadResult {
  const { projectRoot, userAgentsDir } = location;
  const byId = new Map<string, CustomAgentDefinition>();
  const issues: CustomAgentLoadIssue[] = [];

  const workspaceDir = getProjectAgentsDir(projectRoot);
  let workspaceLayer: CustomAgentsLoadResult = { agents: [], issues: [] };
  if (isProjectTrusted(location)) {
    workspaceLayer = loadCustomAgentsFromDir(workspaceDir, 'workspace');
  } else if (existsSync(workspaceDir)) {
    workspaceLayer.issues.push({ filePath: workspaceDir, scope: 'workspace', messages: [UNTRUSTED_PROJECT_MESSAGE] });
  }

  const layers: CustomAgentsLoadResult[] = [
    { agents: getBuiltinCustomAgents(), issues: [] },
    loadCustomAgentsFromDir(userAgentsDir ?? getGlobalAgentsDir(), 'user'),
    workspaceLayer,
  ];

  for (const layer of layers) {
    issues.push(...layer.issues);
    for (const agent of layer.agents) {
      const existing = byId.get(agent.id);
      if (existing && SCOPE_RANK[existing.scope] >= SCOPE_RANK[agent.scope]) continue;
      byId.set(agent.id, existing ? { ...agent, overrides: existing.scope } : agent);
    }
  }

  const agents = [...byId.values()].sort((a, b) =>
    SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || a.name.localeCompare(b.name),
  );
  return { agents, issues };
}

/** One agent by id, or null. */
export function getCustomAgent(location: CustomAgentsLocation, id: string | undefined | null): CustomAgentDefinition | null {
  if (!id) return null;
  return loadCustomAgents(location).agents.find(agent => agent.id === id) ?? null;
}

export function toCustomAgentSummary(agent: CustomAgentDefinition): CustomAgentSummary {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    scope: agent.scope,
    ...(agent.icon ? { icon: agent.icon } : {}),
    ...(agent.model ? { model: agent.model } : {}),
    ...(agent.tools ? { tools: agent.tools } : {}),
    ...(agent.permissions?.mode ? { permissionMode: agent.permissions.mode } : {}),
    ...(agent.mcpServers ? { mcpServers: agent.mcpServers } : {}),
    ...(agent.resources ? { resources: agent.resources } : {}),
    hookCount: agent.hooks?.length ?? 0,
    ...(agent.welcomeMessage ? { welcomeMessage: agent.welcomeMessage } : {}),
    ...(agent.filePath ? { filePath: agent.filePath } : {}),
    ...(agent.overrides ? { overrides: agent.overrides } : {}),
  };
}

// ============================================================
// Default agent (per workspace)
// ============================================================

/** The workspace's default agent for new sessions (`default` when unset). */
export function getDefaultCustomAgentId(workspaceRootPath: string): string {
  try {
    return loadWorkspaceConfig(workspaceRootPath)?.defaults?.agentId || DEFAULT_AGENT_ID;
  } catch {
    return DEFAULT_AGENT_ID;
  }
}

/** Set (or clear, with `default`) the workspace's default agent. */
export function setDefaultCustomAgentId(workspaceRootPath: string, agentId: string): void {
  const config = loadWorkspaceConfig(workspaceRootPath);
  if (!config) throw new Error('Workspace config not found');
  const defaults = { ...(config.defaults ?? {}) };
  if (!agentId || agentId === DEFAULT_AGENT_ID) delete defaults.agentId;
  else defaults.agentId = agentId;
  config.defaults = defaults;
  saveWorkspaceConfig(workspaceRootPath, config);
}

/** Everything the agent selector shows. */
export function listCustomAgents(location: CustomAgentsLocation & { workspaceRootPath: string }): CustomAgentsListing {
  const { agents, issues } = loadCustomAgents(location);
  return {
    agents: agents.map(toCustomAgentSummary),
    issues,
    defaultAgentId: getDefaultCustomAgentId(location.workspaceRootPath),
    userAgentsDir: location.userAgentsDir ?? getGlobalAgentsDir(),
    workspaceAgentsDir: getProjectAgentsDir(location.projectRoot),
  };
}

// ============================================================
// Create
// ============================================================

/** Text of a new agent file, with every supported field shown (optional ones commented out). */
export function customAgentTemplate(input: Omit<NewCustomAgentInput, 'scope'>): string {
  const name = input.name?.trim() || input.id;
  const description = input.description?.trim() || 'What this agent is for, in one line.';
  const prompt = input.prompt?.trim() || 'You are a focused assistant. Describe how this agent should work here.';
  return [
    '---',
    `name: ${JSON.stringify(name)}`,
    `description: ${JSON.stringify(description)}`,
    '# model: claude-sonnet-5-6            # model the session switches to',
    '# tools: [read, write, shell, web]     # read, write, shell, web, spec, @mcp, @<source>, tool names',
    '# permissions:',
    '#   mode: ask                          # explore, ask, guarded or execute',
    '#   allow: [read]                      # run without asking',
    '#   deny: []                           # always blocked',
    '# resources: ["file://README.md"]      # files added to the agent\'s context',
    '# mcpServers: []                       # sources to turn on',
    '# welcomeMessage: "How can I help?"',
    '# hooks:                               # same fields as .nexgile/hooks/<id>.json',
    '#   - { trigger: promptSubmit, action: { type: shell, command: "git status --short" } }',
    '---',
    '',
    prompt,
    '',
  ].join('\n');
}

/** Write a new agent file and return its path. Refuses to overwrite. */
export function createCustomAgentFile(location: CustomAgentsLocation, input: NewCustomAgentInput, commandNames: readonly string[] = []): string {
  if (!CUSTOM_AGENT_ID_PATTERN.test(input.id)) {
    throw new Error('Agent ids use lowercase letters, digits, "-" and "_" (up to 64 characters)');
  }
  if (isReservedAgentId(input.id)) throw new Error(`"${input.id}" is the id of a built-in agent`);
  // `/btw` runs the app's own command: an agent of that name could never be called
  if (reservedCommandName(input.id, 'project')) throw new Error(`/${input.id} is one of the app's own commands. Choose another name.`);
  if (isWindowsDeviceName(input.id)) throw new Error(`Windows keeps the name "${input.id}" for itself. Choose another name.`);
  // The agent would answer `/name` in place of the command, which nobody could run any more
  if (commandNames.includes(input.id)) throw new Error(`There is already a command /${input.id}. Choose another name.`);
  const dir = input.scope === 'user'
    ? (location.userAgentsDir ?? getGlobalAgentsDir())
    : getProjectAgentsDir(location.projectRoot);
  mkdirSync(dir, { recursive: true });
  for (const ext of CUSTOM_AGENT_FILE_EXTENSIONS) {
    if (existsSync(join(dir, `${input.id}${ext}`))) throw new Error(`An agent named "${input.id}" already exists in ${dir}`);
  }
  const filePath = join(dir, `${input.id}.md`);
  writeFileSync(filePath, customAgentTemplate(input), 'utf-8');
  return filePath;
}

// ============================================================
// `/agent-id` commands (KR-49)
// ============================================================

/**
 * A message that starts with `/<id>` of a user or workspace agent selects that
 * agent; the text after it (if any) is the message for the agent.
 */
export function parseCustomAgentCommand(
  message: string,
  agentIds: readonly string[],
): { agentId: string; rest: string } | null {
  const match = /^\/([a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(message.trim());
  if (!match || !agentIds.includes(match[1]!)) return null;
  return { agentId: match[1]!, rest: (match[2] ?? '').trim() };
}

/** Ids of the user and workspace agents visible from a project (the `/id` commands). */
export function listCustomAgentCommandIds(location: CustomAgentsLocation): string[] {
  return loadCustomAgents(location).agents.filter(agent => agent.scope !== 'builtin').map(agent => agent.id);
}
