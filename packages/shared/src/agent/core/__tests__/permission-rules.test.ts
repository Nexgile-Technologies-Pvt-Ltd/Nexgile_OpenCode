import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import {
  addPermissionRule,
  getSourcePermissionsPath,
  removePermissionRule,
  getWorkspacePermissionsPath,
  permissionsConfigCache,
  setConnectorToolRule,
  setWorkspacePermissionPreset,
} from '../../permissions-config.ts';
import type { PermissionMode, PermissionRule } from '../../mode-types.ts';
import { applyGuardedModeCheck } from '../guarded-mode.ts';
import {
  blockedToolsToRules,
  compilePermissionRule,
  compilePresetRules,
  evaluatePermissionRules,
  suggestDenyRule,
  type CompiledPermissionRule,
} from '../permission-rules.ts';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';
import { NOBODY_IS_ASKED, runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { setSessionLimits } from '../../session-limits.ts';

// Issue #13 (CW-35, KR-42, KR-129): capability + match + effect rules, per tool and per connector.
const SESSION = 'permission-rules-test';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;
let project: string;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'perm-rules-config-'));
  workspaceRootPath = join(configDir, 'workspaces', 'ws');
  project = mkdtempSync(join(tmpdir(), 'perm-rules-project-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  mkdirSync(join(workspaceRootPath, 'sources', 'linear'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
    allowedBashPatterns: [{ pattern: '^ls\\b' }, { pattern: '^cat\\b' }, { pattern: '^git (status|log)\\b' }],
    allowedMcpPatterns: ['get', 'list'],
    allowedApiEndpoints: [],
    allowedWritePaths: [],
  }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  addTrustedFolder(project); // untrusted folders ask before every command (#15)
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  rmSync(configDir, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

const ctx = () => ({ workingDirectory: project, workspaceRootPath });
const compile = (rules: PermissionRule[]): CompiledPermissionRule[] => rules.map(rule => compilePermissionRule(rule, 'workspace')!);
const effect = (toolName: string, input: Record<string, unknown>, rules: PermissionRule[]) =>
  evaluatePermissionRules(toolName, input, compile(rules), ctx())?.effect ?? null;

function writeWorkspacePermissions(config: Record<string, unknown>): void {
  writeFileSync(getWorkspacePermissionsPath(workspaceRootPath), JSON.stringify(config));
  permissionsConfigCache.clear();
}

function pipelineInput(toolName: string, input: Record<string, unknown>, mode: PermissionMode, whitelisted = false): PreToolUseInput {
  initializeModeState(SESSION, mode);
  return {
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: mode,
    workspaceRootPath,
    workspaceId: 'ws',
    workingDirectory: project,
    activeSourceSlugs: ['linear'],
    allSourceSlugs: ['linear'],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => whitelisted, getBaseCommand: (c: string) => c.split(' ')[0] ?? c, isDomainWhitelisted: () => whitelisted },
  };
}

async function decide(toolName: string, input: Record<string, unknown>, mode: PermissionMode, whitelisted = false) {
  const ctxInput = pipelineInput(toolName, input, mode, whitelisted);
  return applyGuardedModeCheck(runPreToolUseChecks(ctxInput), ctxInput, null);
}

describe('matching', () => {
  it('matches shell globs, with a trailing " *" also matching the bare command', () => {
    const rules: PermissionRule[] = [{ capability: 'shell', match: 'git push *', effect: 'deny' }];
    expect(effect('Bash', { command: 'git push origin main' }, rules)).toBe('deny');
    expect(effect('Bash', { command: 'git push' }, rules)).toBe('deny');
    expect(effect('Bash', { command: 'git pushx' }, rules)).toBeNull();
    expect(effect('Bash', { command: 'git status' }, rules)).toBeNull();
  });

  it('sees every command of a line, and through sudo/env/sh -c for deny and ask', () => {
    const deny: PermissionRule[] = [{ capability: 'shell', match: 'git push *', effect: 'deny' }];
    for (const command of ['npm test && git push', 'sudo git push -f', 'env A=1 git push', "bash -c 'git push origin'", 'echo $(git push)',
      'git -C ../b push', 'git -c user.name=x --git-dir ../b/.git push', '/usr/bin/git push', 'sudo /usr/bin/git -C ../b push']) {
      expect({ command, effect: effect('Bash', { command }, deny) }).toEqual({ command, effect: 'deny' });
    }
  });

  it('allows a shell line only when every command is allowed, and never through a wrapper', () => {
    const allow: PermissionRule[] = [{ capability: 'shell', match: 'npm *', effect: 'allow' }];
    expect(effect('Bash', { command: 'npm test' }, allow)).toBe('allow');
    expect(effect('Bash', { command: 'npm test && rm -rf build' }, allow)).toBeNull();
    expect(effect('Bash', { command: 'sudo npm install -g x' }, allow)).toBeNull();
  });

  it('deny beats ask beats allow', () => {
    const rules: PermissionRule[] = [
      { capability: 'shell', match: '*', effect: 'allow' },
      { capability: 'shell', match: 'git *', effect: 'ask' },
      { capability: 'shell', match: 'git push *', effect: 'deny' },
    ];
    expect(effect('Bash', { command: 'make' }, rules)).toBe('allow');
    expect(effect('Bash', { command: 'git commit -m x' }, rules)).toBe('ask');
    expect(effect('Bash', { command: 'git push' }, rules)).toBe('deny');
  });

  it('scopes connector rules to their source and matches the tool name', () => {
    const rules: PermissionRule[] = [{ capability: 'mcp', source: 'linear', match: 'delete_*', effect: 'deny' }];
    expect(effect('mcp__linear__delete_issue', {}, rules)).toBe('deny');
    expect(effect('mcp__github__delete_issue', {}, rules)).toBeNull();
    expect(effect('mcp__linear__create_issue', {}, rules)).toBeNull();
    // Unscoped mcp rules match every source; the full name also works
    expect(effect('mcp__github__create_issue', {}, [{ capability: 'mcp', match: 'mcp__github__*', effect: 'ask' }])).toBe('ask');
    // The built-in session server is only reachable through `tool` rules
    expect(effect('mcp__session__SubmitPlan', {}, [{ capability: 'mcp', match: '*', effect: 'deny' }])).toBeNull();
  });

  it('matches API calls as "METHOD /path"', () => {
    const rules: PermissionRule[] = [{ capability: 'api', source: 'stripe', match: 'POST /v1/refunds*', effect: 'deny' }];
    expect(effect('api_stripe', { method: 'POST', path: '/v1/refunds/re_1' }, rules)).toBe('deny');
    expect(effect('api_stripe', { method: 'GET', path: '/v1/refunds' }, rules)).toBeNull();
    expect(effect('api_github', { method: 'POST', path: '/v1/refunds' }, rules)).toBeNull();
  });

  it('matches file writes by path glob, relative to the working directory or absolute', () => {
    expect(effect('Write', { file_path: join(project, 'migrations', '001.sql') }, [{ capability: 'file_write', match: 'migrations/**', effect: 'ask' }])).toBe('ask');
    expect(effect('Edit', { file_path: 'src/a.ts' }, [{ capability: 'file_write', match: 'migrations/**', effect: 'ask' }])).toBeNull();
    expect(effect('Write', { file_path: 'config/env.txt' }, [{ capability: 'file_write', match: '*.env', effect: 'deny' }])).toBeNull();
    expect(effect('Write', { file_path: 'config/prod.env' }, [{ capability: 'file_write', match: '*.env', effect: 'deny' }])).toBe('deny');
    const absoluteDir = join(configDir, 'protected');
    expect(effect('Write', { file_path: join(absoluteDir, 'hosts') }, [{ capability: 'file_write', match: join(absoluteDir, '**'), effect: 'deny' }])).toBe('deny');
    expect(effect('Write', { file_path: join(configDir, 'protected-sibling', 'hosts') }, [{ capability: 'file_write', match: join(absoluteDir, '**'), effect: 'deny' }])).toBeNull();
  });

  it('matches tools by name, regexes, and risk classes', () => {
    expect(effect('WebFetch', { url: 'https://x' }, [{ capability: 'tool', match: 'WebFetch', effect: 'deny' }])).toBe('deny');
    expect(effect('Bash', { command: 'npm publish' }, [{ capability: 'shell', match: 're:^npm (publish|unpublish)\\b', effect: 'deny' }])).toBe('deny');
    expect(effect('Bash', { command: 'git push origin' }, [{ capability: 'shell', match: '@external', effect: 'ask' }])).toBe('ask');
    expect(effect('Bash', { command: 'npm test' }, [{ capability: 'shell', match: '@risky', effect: 'ask' }])).toBeNull();
    expect(effect('mcp__slack__send_message', {}, [{ capability: 'mcp', match: '@external', effect: 'ask' }])).toBe('ask');
    expect(effect('Write', { file_path: '/opt/x.txt' }, [{ capability: 'file_write', match: '@outside_workspace', effect: 'ask' }])).toBe('ask');
    expect(compilePermissionRule({ capability: 'shell', match: '@nonsense', effect: 'deny' }, 'workspace')).toBeNull();
    expect(compilePermissionRule({ capability: 'shell', match: 're:(', effect: 'deny' }, 'workspace')).toBeNull();
  });

  it('checks your own rules before the preset', () => {
    const rules = [
      ...compile([{ capability: 'shell', match: 'git push origin *', effect: 'allow' }]),
      ...compilePresetRules('balanced'),
    ];
    expect(evaluatePermissionRules('Bash', { command: 'git push origin main' }, rules, ctx())?.effect).toBe('allow');
    expect(evaluatePermissionRules('Bash', { command: 'git push upstream main' }, rules, ctx())?.effect).toBe('ask');
    expect(evaluatePermissionRules('Bash', { command: 'npm test' }, rules, ctx())).toBeNull();
  });

  it('turns blockedTools into deny rules, scoped to the source in a source file', () => {
    expect(blockedToolsToRules(['WebFetch'])).toEqual([{ capability: 'tool', match: 'WebFetch', effect: 'deny', comment: 'blockedTools' }]);
    expect(blockedToolsToRules(['create_issue'], 'linear')).toEqual([{ capability: 'mcp', match: 'create_issue', source: 'linear', effect: 'deny', comment: 'blockedTools' }]);
  });
});

describe('in the permission pipeline', () => {
  it('a deny rule blocks in every mode, including Execute and Explore', async () => {
    writeWorkspacePermissions({ rules: [{ capability: 'shell', match: 'git push *', effect: 'deny' }, { capability: 'shell', match: 'cat *', effect: 'deny' }] });
    for (const mode of ['safe', 'ask', 'guarded', 'allow-all'] as const) {
      const result = await decide('Bash', { command: 'git push origin main' }, mode, true);
      expect({ mode, type: result.type }).toEqual({ mode, type: 'block' });
      if (result.type === 'block') expect(result.reason).toContain('Blocked by a permission rule: deny shell "git push *"');
    }
    // Even a read Explore would allow
    expect((await decide('Bash', { command: 'cat README.md' }, 'safe')).type).toBe('block');
  });

  it('a session that asks nobody is refused at once what others are asked for, in every mode, and keeps what it may do (AUT-6)', () => {
    writeWorkspacePermissions({ rules: [{ capability: 'shell', match: 'npm publish*', effect: 'ask' }] });
    const calls: Array<[string, Record<string, unknown>, PermissionMode]> = [
      ['Bash', { command: 'npm install lodash' }, 'safe'], ['mcp__linear__alerting_manage_routing', {}, 'safe'], ['Bash', { command: 'npm install lodash' }, 'ask'], ['Bash', { command: 'npm publish' }, 'allow-all'],
    ];
    const run = ([name, input, mode]: (typeof calls)[number]) => runPreToolUseChecks(pipelineInput(name, input, mode));
    expect(calls.map((call) => run(call).type)).toEqual(['prompt', 'prompt', 'prompt', 'prompt']);
    setSessionLimits(SESSION, { asksNobody: true });
    try {
      expect(calls.map(run)).toEqual(Array(4).fill({ type: 'block', reason: NOBODY_IS_ASKED }));
      expect(run(['Bash', { command: 'ls' }, 'safe']).type).not.toBe('block');
      expect(run(['mcp__linear__get_alerts', {}, 'safe']).type).not.toBe('block');
    } finally {
      setSessionLimits(SESSION, undefined);
    }
    expect(run(calls[0]!).type).toBe('prompt');
  });

  it('an ask rule prompts in every mode without "Always Allow", and blocks in Plan only where nobody can answer', async () => {
    writeWorkspacePermissions({ rules: [{ capability: 'shell', match: 'npm install *', effect: 'ask' }] });
    for (const mode of ['safe', 'ask', 'guarded', 'allow-all'] as const) {
      const result = await decide('Bash', { command: 'npm install lodash' }, mode, true);
      expect({ mode, type: result.type }).toEqual({ mode, type: 'prompt' });
      if (result.type === 'prompt') {
        expect(result.remember).toBeUndefined();
        expect(result.description).toStartWith('Always asks (rule: ask shell "npm install *")');
      }
    }
    expect(runPreToolUseChecks({ ...pipelineInput('Bash', { command: 'npm install lodash' }, 'safe'), canAsk: () => false }).type).toBe('block');
  });

  // An allow rule answers the question Plan would ask, as it does Manual's; edits still wait for the plan
  it('an allow rule skips the prompt in Plan and Manual and the Guarded screen; Plan still refuses edits', async () => {
    expect((await decide('Bash', { command: 'git push origin main' }, 'ask')).type).toBe('prompt');
    expect((await decide('Bash', { command: 'git push origin main' }, 'guarded')).type).toBe('prompt');
    expect((await decide('Bash', { command: 'git push origin main' }, 'safe')).type).toBe('prompt');
    writeWorkspacePermissions({ rules: [{ capability: 'shell', match: 'git push origin *', effect: 'allow' }] });
    expect(await decide('Bash', { command: 'git push origin main' }, 'ask')).toMatchObject({ type: 'allow', byRule: 'allow shell "git push origin *"' });
    expect((await decide('Bash', { command: 'git push origin main' }, 'guarded')).type).toBe('allow');
    expect(await decide('Bash', { command: 'git push origin main' }, 'safe')).toMatchObject({ type: 'allow', byRule: 'allow shell "git push origin *"' });
    expect((await decide('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'safe')).type).toBe('block');
  });

  it('an allow rule for a connector tool lets it run in Plan, like allowedMcpPatterns', async () => {
    // Without it, Plan asks (and refuses where nobody can answer)
    expect((await decide('mcp__linear__create_issue', { title: 'x' }, 'safe')).type).toBe('prompt');
    expect(runPreToolUseChecks({ ...pipelineInput('mcp__linear__create_issue', { title: 'x' }, 'safe'), canAsk: () => false }).type).toBe('block');
    writeFileSync(getSourcePermissionsPath(workspaceRootPath, 'linear'), JSON.stringify({ rules: [{ capability: 'mcp', match: 'create_issue', effect: 'allow' }] }));
    permissionsConfigCache.clear();
    expect((await decide('mcp__linear__create_issue', { title: 'x' }, 'safe')).type).toBe('allow');
    expect((await decide('mcp__linear__create_issue', { title: 'x' }, 'ask')).type).toBe('allow');
  });

  it('the always-ask class still asks when an allow rule matches', async () => {
    writeWorkspacePermissions({ rules: [{ capability: 'shell', match: '*', effect: 'allow' }] });
    const result = await decide('Bash', { command: 'rm -rf build' }, 'ask');
    expect(result).toMatchObject({ type: 'prompt', alwaysAsk: 'deletion' });
  });

  it('blockedTools in permissions.json are enforced (workspace and source)', async () => {
    writeWorkspacePermissions({ blockedTools: ['WebFetch'] });
    writeFileSync(getSourcePermissionsPath(workspaceRootPath, 'linear'), JSON.stringify({ blockedTools: ['create_issue'] }));
    permissionsConfigCache.clear();
    expect((await decide('WebFetch', { url: 'https://example.com', prompt: 'x' }, 'allow-all')).type).toBe('block');
    expect((await decide('mcp__linear__create_issue', {}, 'allow-all')).type).toBe('block');
    expect((await decide('mcp__linear__update_issue', {}, 'allow-all')).type).toBe('allow');
  });

  it('allowedMcpPatterns keep working', async () => {
    writeFileSync(getSourcePermissionsPath(workspaceRootPath, 'linear'), JSON.stringify({ allowedMcpPatterns: ['search'] }));
    permissionsConfigCache.clear();
    expect((await decide('mcp__linear__search_issues', {}, 'safe')).type).toBe('allow');
  });

  it('strict refuses a forced push however it is written, and asks for a plain one', async () => {
    writeWorkspacePermissions({ preset: 'strict' });
    for (const [command, wanted] of [
      ...['--force', '-f origin main', 'origin main --force-with-lease=main', '--force-w', '-uf origin main', '-fu origin main', 'origin +main',
        'origin +HEAD:main', '--mirror', '-o ci.skip -f'].map(args => [`git push ${args}`, 'block']),
      ...['git -C ../b push --force', 'git -c a.b=c push -f', '/usr/bin/git push --force', 'cd b && git push -f'].map(command => [command, 'block']),
      ...['', 'origin main', '--follow-tags', '-u origin fix', '-u origin my-fix', 'origin a+b', '-ofast origin main', 'origin :old'].map(args => [`git push ${args}`.trim(), 'prompt']),
      ['git -C ../b push origin main', 'prompt'],
      ['git -C ../b status', 'allow'],
    ] as Array<[string, 'block' | 'prompt' | 'allow']>) {
      expect({ command, type: (await decide('Bash', { command }, 'allow-all')).type }).toEqual({ command, type: wanted });
    }
  });

  it('a preset applies (balanced asks before git push even in Execute)', async () => {
    expect((await decide('Bash', { command: 'git push origin main' }, 'allow-all')).type).toBe('allow');
    writeWorkspacePermissions({ preset: 'balanced' });
    expect((await decide('Bash', { command: 'git push origin main' }, 'allow-all')).type).toBe('prompt');
    expect((await decide('Bash', { command: 'npm test' }, 'allow-all')).type).toBe('allow');
    writeWorkspacePermissions({ preset: 'strict' });
    expect((await decide('Bash', { command: 'git push --force origin main' }, 'allow-all')).type).toBe('block');
    writeWorkspacePermissions({ preset: 'trusted' });
    expect((await decide('Bash', { command: 'npm install lodash' }, 'ask')).type).toBe('allow');
    expect((await decide('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'ask')).type).toBe('allow');
  });
});

describe('"Always Deny"', () => {
  it('suggests a rule for each kind of prompt', () => {
    expect(suggestDenyRule('Bash', { command: 'git push origin main' }, ctx())).toEqual({ capability: 'shell', match: 'git push *', effect: 'deny' });
    expect(suggestDenyRule('Bash', { command: 'sudo rm -rf /x' }, ctx())).toEqual({ capability: 'shell', match: 'rm *', effect: 'deny' });
    // The options before the subcommand are not the command: never suggest blocking all of git
    expect(suggestDenyRule('Bash', { command: 'git -C ../b push origin main' }, ctx())).toEqual({ capability: 'shell', match: 'git push *', effect: 'deny' });
    expect(suggestDenyRule('Bash', { command: 'curl -X POST https://x' }, ctx())).toEqual({ capability: 'shell', match: 'curl *', effect: 'deny' });
    // Navigation and output in front are skipped: never suggest blocking `cd`
    expect(suggestDenyRule('Bash', { command: 'cd /tmp/x && npm publish --dry-run' }, ctx())).toEqual({ capability: 'shell', match: 'npm publish *', effect: 'deny' });
    expect(suggestDenyRule('Bash', { command: 'echo start; git push origin main' }, ctx())).toEqual({ capability: 'shell', match: 'git push *', effect: 'deny' });
    expect(suggestDenyRule('mcp__linear__delete_issue', {}, ctx())).toEqual({ capability: 'mcp', source: 'linear', match: 'delete_issue', effect: 'deny' });
    expect(suggestDenyRule('api_stripe', { method: 'POST', path: '/v1/refunds' }, ctx())).toEqual({ capability: 'api', source: 'stripe', match: 'POST /v1/refunds', effect: 'deny' });
    expect(suggestDenyRule('Write', { file_path: join(project, 'src', 'a.ts') }, ctx())).toEqual({ capability: 'file_write', match: 'src/a.ts', effect: 'deny' });
  });

  it('a saved deny rule blocks the next run in every mode', async () => {
    // Prompts offer Claude Code's "Yes, and don't ask again" (an allow rule), not "Always Deny"
    const test = await decide('Bash', { command: 'npm test' }, 'ask');
    expect(test).toMatchObject({ type: 'prompt', allowRule: { capability: 'shell', match: 'npm test *', effect: 'allow' } });
    // A push is never remembered: its prompt offers only a one-time "Yes"
    const first = await decide('Bash', { command: 'git push origin main' }, 'ask');
    expect(first.type === 'prompt' && first.allowRule).toBeUndefined();
    const denyRule = suggestDenyRule('Bash', { command: 'git push origin main' }, ctx())!;
    expect(addPermissionRule(workspaceRootPath, denyRule)).toBe(true);
    expect(addPermissionRule(workspaceRootPath, denyRule)).toBe(false); // no duplicate
    const saved = JSON.parse(readFileSync(getWorkspacePermissionsPath(workspaceRootPath), 'utf-8'));
    expect(saved.rules).toEqual([{ capability: 'shell', match: 'git push *', effect: 'deny' }]);

    for (const mode of ['ask', 'guarded', 'allow-all'] as const) {
      expect((await decide('Bash', { command: 'git push upstream dev' }, mode)).type).toBe('block');
    }
  });

  it('keeps other settings in the file and refuses to overwrite a broken one', () => {
    writeWorkspacePermissions({ allowedBashPatterns: ['^make\\b'] });
    addPermissionRule(workspaceRootPath, { capability: 'tool', match: 'WebFetch', effect: 'deny' });
    const saved = JSON.parse(readFileSync(getWorkspacePermissionsPath(workspaceRootPath), 'utf-8'));
    expect(saved.allowedBashPatterns).toEqual(['^make\\b']);
    writeFileSync(getWorkspacePermissionsPath(workspaceRootPath), '{ not json');
    expect(() => addPermissionRule(workspaceRootPath, { capability: 'tool', match: 'X', effect: 'deny' })).toThrow();
    expect(readFileSync(getWorkspacePermissionsPath(workspaceRootPath), 'utf-8')).toBe('{ not json');
  });

  it('removes a saved rule (Settings → Saved rules), keeping the rest of the file', async () => {
    writeWorkspacePermissions({ allowedBashPatterns: ['^make\\b'] });
    const rule: PermissionRule = { capability: 'shell', match: 'rm *', effect: 'deny' };
    addPermissionRule(workspaceRootPath, rule);
    addPermissionRule(workspaceRootPath, { capability: 'tool', match: 'WebFetch', effect: 'deny' });
    expect((await decide('Bash', { command: 'rm notes.txt' }, 'allow-all')).type).toBe('block');

    expect(removePermissionRule(workspaceRootPath, { ...rule })).toEqual([{ capability: 'tool', match: 'WebFetch', effect: 'deny' }]);
    expect(removePermissionRule(workspaceRootPath, rule)).toBe(false);
    const saved = JSON.parse(readFileSync(getWorkspacePermissionsPath(workspaceRootPath), 'utf-8'));
    expect(saved.allowedBashPatterns).toEqual(['^make\\b']);
    expect(saved.rules).toEqual([{ capability: 'tool', match: 'WebFetch', effect: 'deny' }]);
    expect((await decide('Bash', { command: 'rm notes.txt' }, 'allow-all')).type).not.toBe('block');

    writeFileSync(getWorkspacePermissionsPath(workspaceRootPath), '{ not json');
    expect(() => removePermissionRule(workspaceRootPath, rule)).toThrow();
  });
});

describe('per-tool connector settings and presets', () => {
  it('sets, replaces and clears the rule for one tool', async () => {
    setConnectorToolRule(workspaceRootPath, 'linear', 'mcp', 'create_issue', 'deny');
    expect((await decide('mcp__linear__create_issue', {}, 'allow-all')).type).toBe('block');
    setConnectorToolRule(workspaceRootPath, 'linear', 'mcp', 'create_issue', 'ask');
    expect((await decide('mcp__linear__create_issue', {}, 'allow-all')).type).toBe('prompt');
    const saved = JSON.parse(readFileSync(getSourcePermissionsPath(workspaceRootPath, 'linear'), 'utf-8'));
    expect(saved.rules).toEqual([{ capability: 'mcp', match: 'create_issue', effect: 'ask' }]);
    setConnectorToolRule(workspaceRootPath, 'linear', 'mcp', 'create_issue', null);
    expect((await decide('mcp__linear__create_issue', {}, 'allow-all')).type).toBe('allow');
  });

  it('a new rule for a connector also holds where the work has commands or a shell of its own', () => {
    for (const own of [{}, { readCommands: ['make check'] }, { shell: 'powershell' as const }, { readCommands: ['make check'], shell: 'bash' as const }]) {
      const rules = () => permissionsConfigCache.getMergedConfig({ workspaceRootPath, activeSourceSlugs: ['github', 'linear'], ...own }).rules.filter(({ rule }) => rule.match === 'create_issue');
      expect(rules()).toHaveLength(0);
      setConnectorToolRule(workspaceRootPath, 'linear', 'mcp', 'create_issue', 'deny');
      expect(rules()).toHaveLength(1);
      setConnectorToolRule(workspaceRootPath, 'linear', 'mcp', 'create_issue', null);
    }
  });

  it('sets and clears the workspace preset', () => {
    setWorkspacePermissionPreset(workspaceRootPath, 'strict');
    expect(JSON.parse(readFileSync(getWorkspacePermissionsPath(workspaceRootPath), 'utf-8')).preset).toBe('strict');
    expect(permissionsConfigCache.getMergedConfig({ workspaceRootPath }).preset).toBe('strict');
    setWorkspacePermissionPreset(workspaceRootPath, null);
    expect(JSON.parse(readFileSync(getWorkspacePermissionsPath(workspaceRootPath), 'utf-8')).preset).toBeUndefined();
    expect(existsSync(getWorkspacePermissionsPath(workspaceRootPath))).toBe(true);
  });
});
