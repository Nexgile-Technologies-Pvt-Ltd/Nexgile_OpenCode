/**
 * Claude Code hooks (MSH-16): Claude Code's settings files and shape, read as
 * hooks.json hooks with Claude Code's payload and answers, under the same
 * trust and approval rules; and hooks declared in a skill's front matter.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildClaudeHookDocument,
  claudeShellCommand,
  loadClaudeSettingsHookSource,
  parseClaudeHooksObject,
  translateClaudeToolMatcher,
} from '../claude-format.ts';
import { loadHooksJsonFile } from '../hooks-file.ts';
import { HookSession, loadHooksJsonSnapshot } from '../session.ts';
import { loadProjectSkillHooks, loadSkillHooks } from '../skill-hooks.ts';
import { loadSkillsFromDir } from '../../skills/storage.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { approveListedProjectHooks, listApprovableProjectHooks } from '../../agent-hooks/sources.ts';

const NODE = process.execPath;
const dirs: string[] = [];
let claudeHome = '';
const savedClaudeDir = process.env.CLAUDE_CONFIG_DIR;

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

beforeEach(() => {
  // Never read the machine's own ~/.claude
  claudeHome = tempDir('claude-home-');
  process.env.CLAUDE_CONFIG_DIR = claudeHome;
});

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    removeTrustedFolder(dir);
    rmSync(dir, { recursive: true, force: true });
  }
  if (savedClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = savedClaudeDir;
});

/** A hook script that logs its stdin document, and denies `rm` with Claude Code's answer. */
function denyRmScript(dir: string): string {
  const path = join(dir, 'guard.js');
  writeFileSync(path, `let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
    const doc=JSON.parse(d);
    require('fs').appendFileSync(${JSON.stringify(join(dir, 'docs.jsonl'))}, JSON.stringify(doc)+'\\n');
    if (/^rm\\b/.test(String(doc.tool_input && doc.tool_input.command))) {
      console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'rm is not allowed here'}}));
    }
  })`);
  return path;
}

function claudeSettings(root: string, file: 'settings.json' | 'settings.local.json', hooks: unknown): void {
  mkdirSync(join(root, '.claude'), { recursive: true });
  writeFileSync(join(root, '.claude', file), JSON.stringify({ permissions: { allow: [] }, hooks }, null, 2));
}

function sessionFor(root: string): HookSession {
  return new HookSession({ sessionId: 'task-7', projectRoot: root, onRun: () => {} });
}

const bash = (command: string) => ({ tool: { name: 'Bash', input: { command }, toolUseId: 'tu-1' }, fields: { tool: { kind: 'tool_use', name: 'Bash', toolUseId: 'tu-1', arguments: { command } } } });

describe('reading Claude Code hooks', () => {
  it('turns each handler into a hook named claude-<event>-<group>-<handler>', () => {
    const { hooks, issues } = parseClaudeHooksObject({
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/guard.js'], timeout: 5 }] }],
        Stop: [{ hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/check.sh' }, { type: 'command', command: 'echo two', onFailure: 'block' }] }],
      },
    }, { scope: 'project', filePath: '/p/.claude/settings.json', platform: 'linux' });
    expect(issues).toEqual([]);
    expect(hooks.map(h => h.hook.id)).toEqual(['claude-pretooluse-0-0', 'claude-stop-0-0', 'claude-stop-0-1']);
    const [pre, stop, second] = hooks;
    expect(pre!.hook).toMatchObject({ event: 'PreToolUse', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/guard.js'], timeoutMs: 5000, matcher: { tools: ['Bash'] } });
    expect(pre!.origin).toEqual({ format: 'claude', claudeEvent: 'PreToolUse' });
    // Shell form runs through a shell, the string unedited
    expect(stop!.hook).toMatchObject({ event: 'Stop', command: 'sh', args: ['-c', '"$CLAUDE_PROJECT_DIR"/.claude/hooks/check.sh'] });
    expect(stop!.origin.shellForm).toBe(true);
    expect(second!.hook.failureMode).toBe('block');
  });

  it('maps Claude Code events and matchers to their counterparts here', () => {
    const { hooks, issues } = parseClaudeHooksObject({
      hooks: {
        SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'a' }] }, { matcher: 'clear', hooks: [{ type: 'command', command: 'b' }] }],
        TaskCreated: [{ hooks: [{ type: 'command', command: 'c' }] }],
        Notification: [{ matcher: 'permission_prompt|idle_prompt', hooks: [{ type: 'command', command: 'd' }] }],
        PreModelSwitch: [{ hooks: [{ type: 'command', command: 'e' }] }],
      },
    }, { scope: 'global', filePath: 'settings.json', platform: 'linux' });
    expect(hooks.map(h => [h.hook.id, h.hook.event, h.hook.matcher.subjects])).toEqual([
      ['claude-sessionstart-0-0', 'TaskStart', ['new']],
      ['claude-taskcreated-0-0', 'TeamTaskCreated', undefined],
      ['claude-notification-0-0', 'Notification', ['permission', 'question']],
    ]);
    expect(issues.map(i => i.message)).toEqual([
      'SessionStart matcher "clear" never occurs here and was dropped',
      'matcher "clear" names nothing here; the group is skipped',
      'Claude Code event "PreModelSwitch" has no counterpart here; its hooks are skipped',
    ]);
  });

  it('translates tool matchers and drops what has no counterpart', () => {
    const warnings: string[] = [];
    const warn = (m: string) => warnings.push(m);
    expect(translateClaudeToolMatcher('*', warn)).toBeNull();
    expect(translateClaudeToolMatcher('', warn)).toBeNull();
    expect(translateClaudeToolMatcher('Edit|Write', warn)).toEqual(['Edit', 'Write']);
    expect(translateClaudeToolMatcher('^(Edit|Write)$', warn)).toEqual(['Edit', 'Write']);
    expect(translateClaudeToolMatcher('mcp__github__.*', warn)).toEqual(['mcp:github/*']);
    expect(translateClaudeToolMatcher('mcp__github__create_issue', warn)).toEqual(['mcp:github/create_issue']);
    expect(translateClaudeToolMatcher('mcp__.*', warn)).toEqual(['mcp:*']);
    expect(translateClaudeToolMatcher('Edit.*', warn)).toEqual([]);
    expect(warnings).toEqual(['matcher "Edit.*" has no counterpart here and was dropped']);
  });

  it('skips handlers it cannot honour and says why; the rest still loads', () => {
    const { hooks, issues } = parseClaudeHooksObject({
      hooks: {
        PreToolUse: [{
          matcher: 'Bash',
          hooks: [
            { type: 'command', command: 'guard', if: 'Bash(git *)' },
            { type: 'telepathy', prompt: 'Is this safe?' },
            { type: 'command', command: 'ok', async: false },
            { type: 'command', command: 'later', once: true },
          ],
        }],
      },
    }, { scope: 'project', filePath: 's.json', platform: 'linux' });
    expect(hooks.map(h => h.hook.id)).toEqual(['claude-pretooluse-0-2']);
    expect(issues.map(i => `${i.hookId}: ${i.message}`)).toEqual([
      'claude-pretooluse-0-0: Handler field "if" not supported here; the handler is skipped',
      'claude-pretooluse-0-1: Handlers of type "telepathy" have no counterpart here; skipped',
      'claude-pretooluse-0-3: Handler field "once" not supported here; the handler is skipped',
    ]);
  });

  it('reads prompt, agent, http and mcp_tool handlers as prompt, verifier, http and mcp_tool hooks (MSH-13)', () => {
    const { hooks, issues } = parseClaudeHooksObject({
      hooks: {
        PreToolUse: [{
          matcher: 'Bash',
          hooks: [
            { type: 'prompt', prompt: 'Is this command safe? $ARGUMENTS', model: 'claude-haiku', continueOnBlock: true },
            { type: 'http', url: 'http://127.0.0.1:8080/policy', headers: { Authorization: 'Bearer $POLICY_TOKEN' }, allowedEnvVars: ['POLICY_TOKEN'], timeout: 5, onFailure: 'block' },
            { type: 'mcp_tool', server: 'linear', tool: 'add_comment', input: { body: '${tool_input.command}' } },
          ],
        }],
        Stop: [{ hooks: [{ type: 'agent', prompt: 'Did the agent leave a TODO in src/?', timeout: 90 }] }],
      },
    }, { scope: 'project', filePath: 's.json', platform: 'linux' });
    expect(hooks.map(h => [h.hook.id, h.hook.type, h.hook.event])).toEqual([
      ['claude-pretooluse-0-0', 'prompt', 'PreToolUse'],
      ['claude-pretooluse-0-1', 'http', 'PreToolUse'],
      ['claude-pretooluse-0-2', 'mcp_tool', 'PreToolUse'],
      ['claude-stop-0-0', 'verifier', 'Stop'],
    ]);
    const [prompt, http, mcp, verifier] = hooks.map(h => h.hook);
    expect(prompt!.prompt).toBe('Is this command safe? $ARGUMENTS');
    expect(prompt!.timeoutMs).toBe(30_000);
    expect(prompt!.matcher).toEqual({ tools: ['Bash'] });
    expect(http).toMatchObject({ url: 'http://127.0.0.1:8080/policy', headers: { Authorization: 'Bearer $POLICY_TOKEN' }, allowedEnvVars: ['POLICY_TOKEN'], timeoutMs: 5_000, failureMode: 'block' });
    expect(mcp).toMatchObject({ server: 'linear', tool: 'add_comment', input: { body: '${tool_input.command}' } });
    expect(verifier).toMatchObject({ prompt: 'Did the agent leave a TODO in src/?', timeoutMs: 90_000 });
    // Each reads Claude Code's document
    expect(hooks.every(h => h.origin.format === 'claude')).toBe(true)
    expect(issues.map(i => `${i.hookId}: ${i.message}`)).toEqual([
      'claude-pretooluse-0-0: "model" "claude-haiku" is ignored: prompt hooks use the model of Settings > AI > Model for prompt hooks',
    ]);
  });

  it('a plugin\'s Claude Code hooks run commands only', () => {
    const { hooks, issues } = parseClaudeHooksObject({
      hooks: { Stop: [{ hooks: [{ type: 'prompt', prompt: 'ok?' }, { type: 'command', command: 'x' }] }] },
    }, { scope: 'global', filePath: 'p.json', origin: { plugin: 'acme' }, platform: 'linux' });
    expect(hooks.map(h => h.hook.type)).toEqual(['command']);
    expect(issues[0]!.message).toContain('A plugin\'s hooks run commands only');
  });

  it('a file with disableAllHooks contributes nothing', () => {
    expect(parseClaudeHooksObject({ disableAllHooks: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] } }, { scope: 'global', filePath: 's' }).hooks).toEqual([]);
  });

  it('reads a hooks.json written in Claude Code\'s shape', () => {
    const root = tempDir('claude-shape-');
    mkdirSync(join(root, '.nexgile'));
    const file = join(root, '.nexgile', 'hooks.json');
    writeFileSync(file, JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Write|Edit', hooks: [{ type: 'command', command: 'npx', args: ['prettier', '--write'] }] }] } }));
    const loaded = loadHooksJsonFile(file, 'project');
    expect(loaded.issues).toEqual([]);
    expect(loaded.hooks).toHaveLength(1);
    expect(loaded.hooks[0]!).toMatchObject({ scope: 'project', origin: { format: 'claude', claudeEvent: 'PostToolUse' }, hook: { id: 'claude-posttooluse-0-0', matcher: { tools: ['Write', 'Edit'] } } });
  });

  it('runs a shell-form command through Git Bash on Windows and pwsh when asked', () => {
    expect(claudeShellCommand('echo hi', undefined, 'linux')).toEqual({ command: 'sh', args: ['-c', 'echo hi'] });
    expect(claudeShellCommand('echo hi', 'bash', 'darwin')).toEqual({ command: 'bash', args: ['-c', 'echo hi'] });
    expect(claudeShellCommand('Write-Host hi', 'powershell', 'linux')).toEqual({ command: 'pwsh', args: ['-NoProfile', '-NonInteractive', '-Command', 'Write-Host hi'] });
    expect(claudeShellCommand('Write-Host hi', 'powershell', 'win32').command).toBe('powershell');
    expect(claudeShellCommand('echo hi', undefined, 'win32').command).toMatch(/bash(\.exe)?$/);
  });
});

describe('the settings files', () => {
  it('reads ~/.claude/settings.json, .claude/settings.json and .claude/settings.local.json', () => {
    const root = tempDir('claude-settings-');
    writeFileSync(join(claudeHome, 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }));
    claudeSettings(root, 'settings.json', { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard' }] }] });
    claudeSettings(root, 'settings.local.json', { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'mine' }] }] });
    const { hooks } = loadClaudeSettingsHookSource(root, { projectTrusted: true });
    // Separators as the platform writes them: `/` here whatever the OS
    expect(hooks.map(h => [h.scope, h.hook.id, h.filePath.replace(root, '<root>').replace(claudeHome, '<claude>').replaceAll('\\', '/')])).toEqual([
      ['global', 'claude-stop-0-0', '<claude>/settings.json'],
      ['project', 'claude-pretooluse-0-0', '<root>/.claude/settings.json'],
      ['project', 'local-claude-pretooluse-0-0', '<root>/.claude/settings.local.json'],
    ]);
    // Listed beside the hooks.json hooks, untrusted while the folder is not trusted
    const untrusted = loadHooksJsonSnapshot(root, { projectTrusted: false }).hooks.filter(h => h.origin.format === 'claude');
    expect(untrusted.map(h => [h.hook.id, !!h.untrusted])).toEqual([['claude-stop-0-0', false], ['claude-pretooluse-0-0', true], ['local-claude-pretooluse-0-0', true]]);
  });

  it('a Bash PreToolUse hook denying rm blocks the call, with Claude Code\'s document on stdin', async () => {
    const root = tempDir('claude-deny-');
    const guard = denyRmScript(root);
    claudeSettings(root, 'settings.json', { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: NODE, args: [guard] }] }] });
    addTrustedFolder(root);
    expect(approveListedProjectHooks(root)).toBe(1);

    const session = sessionFor(root);
    const blocked = await session.emit('PreToolUse', bash('rm -rf build'));
    expect(blocked.blocked).toBe(true);
    expect(blocked.reason).toBe('rm is not allowed here');
    expect(blocked.blockedBy).toBe('claude-pretooluse-0-0');
    const allowed = await session.emit('PreToolUse', bash('ls'));
    expect(allowed.blocked).toBe(false);
    // Another tool is not this matcher's
    expect(session.hooksFor('PreToolUse', { tool: { name: 'Write', input: {} } })).toHaveLength(0);

    const [doc] = readFileSync(join(root, 'docs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(doc).toMatchObject({ session_id: 'task-7', cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf build' }, tool_use_id: 'tu-1' });
    expect(doc.nexgile).toMatchObject({ event: 'PreToolUse', hook_event_name: 'PreToolUse', tool: { name: 'Bash', arguments: { command: 'rm -rf build' } } });
  });

  it('runs nothing from an untrusted folder or before approval, and a changed file needs approval again', async () => {
    const root = tempDir('claude-trust-');
    const guard = denyRmScript(root);
    claudeSettings(root, 'settings.json', { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: NODE, args: [guard] }] }] });

    expect((await sessionFor(root).emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(false); // folder not trusted
    addTrustedFolder(root);
    expect((await sessionFor(root).emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(false); // not approved
    expect(listApprovableProjectHooks(root).map(h => h.id)).toEqual(['hooks.json:claude-pretooluse-0-0']);
    approveListedProjectHooks(root);
    expect((await sessionFor(root).emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(true);
    writeFileSync(guard, 'process.exit(0)');
    expect((await sessionFor(root).emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(false); // the script changed
  });

  it('a hook in ~/.claude/settings.json runs without approval and gets CLAUDE_PROJECT_DIR', async () => {
    const root = tempDir('claude-user-');
    const out = join(root, 'env.txt');
    writeFileSync(join(claudeHome, 'settings.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `printf '%s' "$CLAUDE_PROJECT_DIR" > '${out}'; echo "Remember the style guide."` }] }] } }));
    const outcome = await sessionFor(root).emit('UserPromptSubmit', { fields: { prompt: { text: 'hello', images: 0 } } });
    expect(readFileSync(out, 'utf8')).toBe(root);
    // Plain stdout of a Claude Code UserPromptSubmit hook is context for the agent
    expect(outcome.agentContext.join('\n')).toContain('Remember the style guide.');
  });

  it('a Claude Code SessionStart hook cannot stop the task', async () => {
    writeFileSync(join(claudeHome, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo no >&2; exit 2' }] }] } }));
    const outcome = await sessionFor(tempDir('claude-start-')).emit('TaskStart', { subject: 'new', fields: { start: { reason: 'new' } } });
    expect(outcome.blocked).toBe(false);
  });
});

describe('the stdin document', () => {
  const nexgile = (fields: Record<string, unknown>) => ({ version: 1, event: 'x', ...fields });
  it('carries each event\'s Claude Code fields', () => {
    const ctx = { sessionId: 's', cwd: '/w' };
    expect(buildClaudeHookDocument('Stop', nexgile({ stop: { reason: 'completion', lastAssistantMessage: 'Done.', stopHookActive: true } }), ctx))
      .toMatchObject({ hook_event_name: 'Stop', stop_hook_active: true, last_assistant_message: 'Done.' });
    expect(buildClaudeHookDocument('SessionStart', nexgile({ start: { reason: 'resume' } }), ctx)).toMatchObject({ source: 'resume' });
    expect(buildClaudeHookDocument('UserPromptSubmit', nexgile({ prompt: { text: 'hi' } }), ctx)).toMatchObject({ prompt: 'hi' });
    // SessionEnd: quitting the app is the user leaving; a deleted chat is `other`
    expect(buildClaudeHookDocument('SessionEnd', nexgile({ sessionEnd: { reason: 'app_quit' } }), ctx)).toMatchObject({ reason: 'prompt_input_exit' });
    expect(buildClaudeHookDocument('SessionEnd', nexgile({ sessionEnd: { reason: 'other' } }), ctx)).toMatchObject({ reason: 'other' });
    expect(buildClaudeHookDocument('Notification', nexgile({ notification: { reason: 'permission', message: 'Waiting' } }), ctx)).toMatchObject({ notification_type: 'permission_prompt', title: 'Nexgile Code', message: 'Waiting' });
    expect(buildClaudeHookDocument('PostToolUseFailure', nexgile({ tool: { name: 'Bash', arguments: { command: 'false' } }, result: { error: 'exit 1' } }), ctx)).toMatchObject({ tool_name: 'Bash', error: 'exit 1', is_interrupt: false });
    // A relative path is joined to the folder the platform's way (`\w\src\a.ts` on Windows)
    expect(buildClaudeHookDocument('PostToolUse', nexgile({ tool: { name: 'Write', arguments: { path: 'src/a.ts', content: 'x' } } }), ctx)).toMatchObject({ tool_input: { file_path: join('/w', 'src/a.ts') }, tool_response: {} });
    expect(buildClaudeHookDocument('FileChanged', nexgile({ file: { path: '.env', absolutePath: '/w/.env', change: 'change' } }), ctx)).toMatchObject({ file_path: '/w/.env', event: 'change' });
    expect(buildClaudeHookDocument('CwdChanged', nexgile({ cwdChange: { oldCwd: '/a', newCwd: '/b' } }), ctx)).toMatchObject({ old_cwd: '/a', new_cwd: '/b', cwd: '/b' });
  });
});

describe('hooks in skills', () => {
  function skillDir(root: string, slug: string, frontMatter: string): string {
    const dir = join(root, '.agents', 'skills', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${slug}\ndescription: A skill with hooks\n${frontMatter}---\n\nDo the thing.\n`);
    return dir;
  }

  it('reads a skill\'s front-matter hooks as <skill>/claude-… hooks, once included', () => {
    const root = tempDir('skill-hooks-');
    skillDir(root, 'secure-release', 'hooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: node\n          args: ["scripts/release-guard.js"]\n  Stop:\n    - hooks:\n        - type: command\n          command: ./scripts/notify.sh\n          once: true\n');
    const [skill] = loadSkillsFromDir(join(root, '.agents', 'skills'), 'project');
    const { hooks, issues } = loadSkillHooks(skill!);
    expect(issues).toEqual([]);
    expect(hooks.map(h => [h.scope, h.hook.id, h.hook.once ?? false, h.origin.skill])).toEqual([
      ['project', 'secure-release/claude-pretooluse-0-0', false, 'secure-release'],
      ['project', 'secure-release/claude-stop-0-0', true, 'secure-release'],
    ]);
    // A project skill's hooks wait for approval like the project's own
    expect(loadProjectSkillHooks(root).hooks).toHaveLength(2);
    addTrustedFolder(root);
    expect(listApprovableProjectHooks(root).map(h => h.id)).toEqual(['hooks.json:secure-release/claude-pretooluse-0-0', 'hooks.json:secure-release/claude-stop-0-0']);
  });

  it('run only after the skill is used, and a once hook runs once', async () => {
    const root = tempDir('skill-run-');
    const log = join(root, 'ran.log');
    // `/` in the command: a Windows `\` would be an escape in the YAML string (Git Bash runs it either way)
    const shellLog = log.replaceAll('\\', '/');
    skillDir(root, 'notify', `hooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: "echo stop >> '${shellLog}'"\n          once: true\n  UserPromptSubmit:\n    - hooks:\n        - type: command\n          command: "echo prompt >> '${shellLog}'"\n`);
    addTrustedFolder(root);
    const [skill] = loadSkillsFromDir(join(root, '.agents', 'skills'), 'project');
    approveListedProjectHooks(root);
    const session = sessionFor(root);
    const stop = { subject: 'completion', fields: { stop: { reason: 'completion', lastAssistantMessage: 'ok', stopHookActive: false } } };

    await session.emit('UserPromptSubmit', { fields: { prompt: { text: 'a', images: 0 } } });
    await session.emit('Stop', stop);
    const ranBefore = (() => { try { return readFileSync(log, 'utf8'); } catch { return ''; } })();
    expect(ranBefore).toBe('');

    const { hooks, issues } = loadSkillHooks(skill!);
    expect(session.addSessionHooks(`skill:${skill!.path}`, hooks, issues)).toBe(true);
    expect(session.addSessionHooks(`skill:${skill!.path}`, hooks, issues)).toBe(false);
    await session.emit('UserPromptSubmit', { fields: { prompt: { text: 'b', images: 0 } } });
    await session.emit('Stop', stop);
    await session.emit('Stop', stop);
    await session.emit('UserPromptSubmit', { fields: { prompt: { text: 'c', images: 0 } } });
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['prompt', 'stop', 'prompt']);
  });
});
