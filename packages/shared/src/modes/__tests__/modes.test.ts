import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_MODE_SLUG,
  classifyModeTool,
  claudeDisallowedToolsForMode,
  getModeBySlug,
  getModePromptSection,
  getModeSwitchNotice,
  isToolOfferedInMode,
  listedModes,
  getAllModes,
  modeConfigSchema,
  normalizeModeSlug,
  normalizeSessionModeSlug,
  piDisabledToolsForMode,
  resolveSessionMode,
  type ModeConfig,
  type ModeToolClass,
} from '../index.ts';
import { evaluateModeToolUse, getSessionMode, setSessionMode } from '../policy.ts';
import { PI_TOOL_NAME_MAP } from '../../agent/backend/pi/constants.ts';
import { cleanupModeState, initializeModeState } from '../../agent/mode-manager.ts';
import { permissionsConfigCache } from '../../agent/permissions-config.ts';
import type { PermissionMode } from '../../agent/mode-types.ts';
import { addTrustedFolder } from '../../config/trusted-folders.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../../agent/core/pre-tool-use.ts';
import { getSystemPrompt } from '../../prompts/system.ts';
import { ensureConfigDir } from '../../config/storage/config-file.ts';

const mode = (slug: string): ModeConfig => getModeBySlug(slug)!;

describe('mode registry (MSH-01)', () => {
  it('starts sessions in Code', () => {
    expect(DEFAULT_MODE_SLUG).toBe('code');
    expect(normalizeSessionModeSlug(undefined)).toBe('code');
    expect(normalizeSessionModeSlug('')).toBe('code');
    expect(resolveSessionMode(undefined).name).toBe('Code');
    expect(resolveSessionMode('no-such-mode').slug).toBe('code');
  });

  it('reads legacy slugs as their new names', () => {
    expect(normalizeModeSlug('ask')).toBe('chat');
    expect(normalizeModeSlug('architect')).toBe('plan');
    expect(normalizeSessionModeSlug('ask')).toBe('chat');
    expect(getModeBySlug('ask')?.slug).toBe('chat');
    expect(getModeBySlug('architect')?.name).toBe('Plan');
  });

  it('validates every built-in mode against the ModeConfig schema', () => {
    for (const m of getAllModes()) expect(modeConfigSchema.safeParse(m).success).toBe(true);
  });

  it('strips deprecated groups and refuses duplicate groups and bad regexes', () => {
    const base = { slug: 'x', name: 'X', roleDefinition: 'r' };
    expect(modeConfigSchema.parse({ ...base, groups: ['read', 'browser'] }).groups).toEqual(['read']);
    expect(modeConfigSchema.safeParse({ ...base, groups: ['read', 'read'] }).success).toBe(false);
    expect(modeConfigSchema.safeParse({ ...base, groups: [['edit', { fileRegex: '(' }]] }).success).toBe(false);
    expect(modeConfigSchema.safeParse({ ...base, slug: 'bad slug', groups: [] }).success).toBe(false);
  });

  it('lets a custom mode replace a built-in and leaves hidden modes out of the picker list', () => {
    const custom: ModeConfig = { slug: 'code', name: 'My Code', roleDefinition: 'mine', groups: ['read'] };
    const hidden: ModeConfig = { slug: 'secret', name: 'Secret', roleDefinition: 'x', groups: ['read'], hidden: true };
    const all = getAllModes([custom, hidden]);
    expect(all.find(m => m.slug === 'code')?.name).toBe('My Code');
    expect(listedModes(all).some(m => m.slug === 'secret')).toBe(false);
    expect(getModeBySlug('secret', [hidden])?.name).toBe('Secret');
  });
});

describe('tool groups for both backends (MSH-01)', () => {
  it('maps Claude tool names to groups', () => {
    for (const name of ['Read', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'NotebookRead', 'ReadMcpResourceTool', 'mcp__session__source_read_resource']) {
      expect({ name, cls: classifyModeTool(name) }).toEqual({ name, cls: 'read' });
    }
    for (const name of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) expect({ name, cls: classifyModeTool(name) }).toEqual({ name, cls: 'edit' });
    for (const name of ['Bash', 'BashOutput', 'KillShell', 'Monitor', 'PowerShell', 'mcp__session__dev_server', 'mcp__session__phone_tool']) {
      expect({ name, cls: classifyModeTool(name) }).toEqual({ name, cls: 'command' });
    }
    for (const name of ['mcp__github__create_issue', 'api_stripe', 'mcp__session__browser_tool', 'mcp__session__source_get_prompt']) {
      expect({ name, cls: classifyModeTool(name) }).toEqual({ name, cls: 'mcp' });
    }
    for (const name of ['TodoWrite', 'SubmitPlan', 'Skill', 'Task', 'mcp__session__spawn_session', 'mcp__session__call_llm']) {
      expect({ name, cls: classifyModeTool(name) }).toEqual({ name, cls: 'always' });
    }
    expect(classifyModeTool('SomeFutureTool')).toBe('unknown');
  });

  it('maps Pi tool names (as Pi names them and as the pipeline sees them) to the same groups', () => {
    const expected: Record<string, ModeToolClass> = { read: 'read', grep: 'read', find: 'read', ls: 'read', web_search: 'read', web_fetch: 'read', write: 'edit', edit: 'edit', bash: 'command' };
    for (const [pi, group] of Object.entries(expected)) {
      expect({ pi, cls: classifyModeTool(pi) }).toEqual({ pi, cls: group });
      const piped = PI_TOOL_NAME_MAP[pi] ?? pi;
      expect({ piped, cls: classifyModeTool(piped) }).toEqual({ piped, cls: group });
    }
  });

  it('offers Code every tool on both backends', () => {
    // Except plan_exit (planning modes), spec_checkpoint (Spec mode) and a project coordinator's tools (Coordinator mode, THR-03).
    expect(claudeDisallowedToolsForMode(mode('code'))).toEqual(['mcp__session__plan_exit', 'mcp__session__spec_checkpoint', 'mcp__session__start_thread', 'mcp__session__list_threads', 'mcp__session__message_thread', 'mcp__session__stop_thread', 'mcp__session__resolve_thread', 'mcp__session__propose_threads', 'mcp__session__plan_threads', 'mcp__session__start_attempts', 'mcp__session__stack_threads', 'mcp__session__ask_person', 'mcp__session__recommend_setup', 'mcp__session__change_instructions', 'mcp__session__add_folder', 'mcp__session__remove_folder', 'mcp__session__schedule_task']);
    expect(piDisabledToolsForMode(mode('code'))).toEqual([]);
    expect(isToolOfferedInMode(mode('code'), 'SomeFutureTool')).toBe(true);
  });

  it('does not offer edit and command tools in Chat, on either backend', () => {
    const claude = claudeDisallowedToolsForMode(mode('chat'));
    for (const name of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'BashOutput', 'KillShell', 'Monitor', 'mcp__session__dev_server', 'mcp__session__phone_tool']) {
      expect(claude).toContain(name);
    }
    for (const name of ['Read', 'Grep', 'Glob', 'WebFetch']) expect(claude).not.toContain(name);
    // No browser in Chat (Coding Agent BROWSERLESS_MODES)
    expect(claude).toContain('mcp__session__browser_tool');
    expect(piDisabledToolsForMode(mode('chat')).sort()).toEqual(['bash', 'edit', 'write']);
    expect(isToolOfferedInMode(mode('chat'), 'mcp__linear__list_issues')).toBe(true);
    expect(isToolOfferedInMode(mode('chat'), 'SomeFutureTool')).toBe(false);
  });

  it('leaves commands out of Plan but keeps its (restricted) edit tools', () => {
    const plan = mode('plan');
    expect(claudeDisallowedToolsForMode(plan)).toContain('Bash');
    expect(claudeDisallowedToolsForMode(plan)).not.toContain('Write');
    expect(piDisabledToolsForMode(plan)).toEqual(['bash']);
  });

  it('honours allowedMcpServers, tools and disallowedTools', () => {
    const narrow: ModeConfig = {
      slug: 'narrow', name: 'Narrow', roleDefinition: 'r', groups: ['read', 'mcp'],
      allowedMcpServers: ['playwright'], disallowedTools: ['web_fetch'], tools: ['read_file', 'search_files', 'web_fetch', 'mcp--playwright'],
    };
    expect(isToolOfferedInMode(narrow, 'mcp__playwright__navigate')).toBe(true);
    expect(isToolOfferedInMode(narrow, 'mcp__github__create_issue')).toBe(false);
    expect(isToolOfferedInMode(narrow, 'Read')).toBe(true);
    expect(isToolOfferedInMode(narrow, 'Grep')).toBe(true);
    expect(isToolOfferedInMode(narrow, 'Glob')).toBe(false);
    expect(isToolOfferedInMode(narrow, 'WebFetch')).toBe(false);
    expect(isToolOfferedInMode(narrow, 'TodoWrite')).toBe(true);
    expect(isToolOfferedInMode(narrow, 'Task')).toBe(false);
  });
});

describe('fileRegex refusal (MSH-01)', () => {
  const cwd = '/work/project';

  it('lets Plan write Markdown and refuses source files with "Markdown files only"', () => {
    const plan = mode('plan');
    expect(evaluateModeToolUse(plan, 'Write', { file_path: 'notes.md', content: '# x' }, { workingDirectory: cwd })).toEqual({ type: 'allow' });
    expect(evaluateModeToolUse(plan, 'Write', { file_path: `${cwd}/docs/notes.md`, content: '# x' }, { workingDirectory: cwd })).toEqual({ type: 'allow' });
    const refused = evaluateModeToolUse(plan, 'Write', { file_path: 'src/a.ts', content: 'x' }, { workingDirectory: cwd });
    expect(refused.type).toBe('block');
    expect(refused.type === 'block' && refused.reason).toBe(
      "Tool 'Write' in mode 'Plan' can only edit files matching pattern: \\.(md|markdown|mdx)$ (Markdown files only). Got: src/a.ts",
    );
    // Pi's edit tool reaches the pipeline as Edit with `file_path`
    const piEdit = evaluateModeToolUse(plan, PI_TOOL_NAME_MAP.edit!, { file_path: `${cwd}/src/a.ts` }, { workingDirectory: cwd });
    expect(piEdit.type === 'block' && piEdit.reason).toContain('Markdown files only');
    expect(piEdit.type === 'block' && piEdit.reason).toContain('it resolves to src/a.ts');
  });

  it('refuses a path outside the workspace, except a plan in the session plans folder', () => {
    const plan = mode('plan');
    const outside = evaluateModeToolUse(plan, 'Write', { file_path: '/etc/notes.md' }, { workingDirectory: cwd });
    expect(outside.type === 'block' && outside.reason).toContain('it resolves outside the workspace');
    expect(evaluateModeToolUse(plan, 'Write', { file_path: '/sessions/s1/plans/plan.md' }, { workingDirectory: cwd, plansFolderPath: '/sessions/s1/plans' }))
      .toEqual({ type: 'allow' });
  });

  it('refuses a tool outside the mode with the mode name', () => {
    const refused = evaluateModeToolUse(mode('chat'), 'Bash', { command: 'ls' }, { workingDirectory: cwd });
    expect(refused.type === 'block' && refused.reason).toContain('Tool "Bash" is not allowed in Chat mode.');
  });

  it('keeps a per-session mode for the pipeline', () => {
    setSessionMode('modes-unit', mode('chat'));
    expect(getSessionMode('modes-unit').slug).toBe('chat');
    setSessionMode('modes-unit', null);
    expect(getSessionMode('modes-unit').slug).toBe('code');
  });
});

describe('the permission pipeline checks the mode, independently of the permission level (MSH-01)', () => {
  const SESSION = 'modes-pipeline-test';
  const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
  let configDir: string;
  let workspaceRootPath: string;
  let project: string;

  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'modes-config-'));
    workspaceRootPath = join(configDir, 'workspaces', 'my-ws');
    project = mkdtempSync(join(tmpdir(), 'modes-project-'));
    mkdirSync(join(configDir, 'permissions'), { recursive: true });
    mkdirSync(workspaceRootPath, { recursive: true });
    writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
      allowedBashPatterns: [{ pattern: '^ls\\b' }], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [],
    }));
    process.env.NEXGILE_CONFIG_DIR = configDir;
    addTrustedFolder(project);
    permissionsConfigCache.clear();
  });

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
    else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
    permissionsConfigCache.clear();
    cleanupModeState(SESSION);
    setSessionMode(SESSION, null);
    rmSync(configDir, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  });

  function input(toolName: string, toolInput: Record<string, unknown>, permission: PermissionMode): PreToolUseInput {
    initializeModeState(SESSION, permission);
    return {
      toolName,
      input: toolInput,
      sessionId: SESSION,
      permissionMode: permission,
      workspaceRootPath,
      workspaceId: 'ws',
      workingDirectory: project,
      activeSourceSlugs: [],
      allSourceSlugs: [],
      hasSourceActivation: false,
      permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c.split(' ')[0] ?? c, isDomainWhitelisted: () => false },
    };
  }

  it('refuses a forced edit or command in Chat even with Execute', () => {
    setSessionMode(SESSION, mode('chat'));
    const write = runPreToolUseChecks(input('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'allow-all'));
    expect(write.type).toBe('block');
    expect(write.type === 'block' && write.reason).toContain('not allowed in Chat mode');
    const bash = runPreToolUseChecks(input('Bash', { command: 'ls' }, 'allow-all'));
    expect(bash.type).toBe('block');
    expect(runPreToolUseChecks(input('Read', { file_path: join(project, 'a.ts') }, 'allow-all')).type).not.toBe('block');
  });

  it('applies Plan\'s fileRegex in the pipeline', () => {
    setSessionMode(SESSION, mode('plan'));
    expect(runPreToolUseChecks(input('Write', { file_path: join(project, 'notes.md'), content: '# n' }, 'allow-all')).type).not.toBe('block');
    const refused = runPreToolUseChecks(input('Write', { file_path: join(project, 'src', 'a.ts'), content: 'x' }, 'allow-all'));
    expect(refused.type === 'block' && refused.reason).toContain('Markdown files only');
  });

  it('keeps the permission level working on its own in Code', () => {
    setSessionMode(SESSION, mode('code'));
    // Explore (safe) still blocks a write, whatever the mode allows
    expect(runPreToolUseChecks(input('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'safe')).type).toBe('block');
    expect(runPreToolUseChecks(input('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'allow-all')).type).not.toBe('block');
  });
});

describe('mode prompt (MSH-01)', () => {
  it('adds the mode role and instructions to the system prompt', () => {
    ensureConfigDir();
    const ws = mkdtempSync(join(tmpdir(), 'modes-prompt-'));
    try {
      const plain = getSystemPrompt(undefined, undefined, ws, ws);
      expect(plain).not.toContain('<mode slug=');
      const code = getSystemPrompt(undefined, undefined, ws, ws, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'code');
      expect(code).toContain('<mode slug="code" name="Code">');
      expect(code).toContain(mode('code').roleDefinition);
      const chat = getSystemPrompt(undefined, undefined, ws, ws, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'ask');
      expect(chat).toContain('<mode slug="chat" name="Chat">');
      expect(chat).toContain(`Mode-specific Instructions:\n${mode('chat').customInstructions}`);
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it('carries the new role in a one-time switch notice', () => {
    const notice = getModeSwitchNotice(mode('plan'));
    expect(notice).toContain('<mode_switch mode="plan">');
    expect(notice).toContain('This session switched to Plan mode');
    expect(notice).toContain('Markdown files only');
    expect(getModePromptSection(mode('chat'))).toContain('no file edits, no commands');
  });
});
