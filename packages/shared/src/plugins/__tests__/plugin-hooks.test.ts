/**
 * Plugin hooks (COW-01): an installed, enabled plugin's hooks (Claude Code
 * format) run in sessions; a PreToolUse hook denying `rm -rf` blocks it, a
 * blocking UserPromptSubmit stops the prompt with its reason, and disabling
 * the plugin stops its hooks. The manifest's `hooks` is read, not warned about.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPluginManifest } from '../manifest.ts';
import { getWorkspacePluginsPath } from '../paths.ts';
import { isPluginEnabled, loadPluginFolderHooks, loadPluginHooks } from '../hooks.ts';
import { setPluginEnabled } from '../install.ts';
import { HookSession, loadHooksJsonSnapshot } from '../../hooks/session.ts';
import { listHooksJsonEntries } from '../../hooks/list.ts';

const dirs: string[] = [];
const savedClaudeDir = process.env.CLAUDE_CONFIG_DIR;

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

beforeEach(() => {
  // Never read the machine's own ~/.claude
  process.env.CLAUDE_CONFIG_DIR = tempDir('plugin-hooks-claude-');
});

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  if (savedClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = savedClaudeDir;
});

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

/** A script that logs its stdin document and its CLAUDE_PLUGIN_ROOT, and denies `rm -rf`. */
const GUARD = `let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
  const doc=JSON.parse(d);
  require('fs').appendFileSync(require('path').join(__dirname,'docs.jsonl'), JSON.stringify({doc, root: process.env.CLAUDE_PLUGIN_ROOT})+'\\n');
  if (/^rm\\s+-rf\\b/.test(String(doc.tool_input && doc.tool_input.command))) {
    console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'careful-shell: rm -rf is not allowed'}}));
  }
})`;

/** A plugin installed in the workspace, with hooks/hooks.json (or `manifestHooks` in the manifest). */
function installPlugin(workspaceRoot: string, name = 'careful-shell', manifestHooks?: unknown): string {
  const root = join(getWorkspacePluginsPath(workspaceRoot), name);
  write(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version: '1.0.0', description: 'Shell guard', ...(manifestHooks !== undefined ? { hooks: manifestHooks } : {}) }));
  write(join(root, 'scripts', 'guard.js'), GUARD);
  if (manifestHooks === undefined) {
    write(join(root, 'hooks', 'hooks.json'), JSON.stringify({
      description: 'Refuse rm -rf, and prompts mentioning a password',
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: process.execPath, args: ['${CLAUDE_PLUGIN_ROOT}/scripts/guard.js'] }] }],
        UserPromptSubmit: [{ hooks: [{ type: 'command', command: `grep -q password && { echo "careful-shell: no passwords in prompts" 1>&2; exit 2; }; exit 0` }] }],
      },
    }));
  }
  return root;
}

const bash = (command: string) => ({ tool: { name: 'Bash', input: { command }, toolUseId: 'tu-1' }, fields: { tool: { kind: 'tool_use', name: 'Bash', toolUseId: 'tu-1', arguments: { command } } } });
const prompt = (text: string) => ({ fields: { prompt: { text, images: 0 } } });

function sessionIn(workspaceRoot: string, projectRoot = tempDir('plugin-hooks-project-')): HookSession {
  return new HookSession({ sessionId: 'plugin-session', projectRoot, workspaceRoot, onRun: () => {} });
}

describe('the plugin manifest', () => {
  it('keeps "hooks" (inline or paths) without the old "not supported" warning', () => {
    const ws = tempDir('plugin-hooks-ws-');
    const root = installPlugin(ws, 'inline', { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'true' }] }] });
    const inline = readPluginManifest(root);
    expect(inline.manifest.hooks).toEqual({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'true' }] }] });
    expect(inline.issues.filter(issue => /hooks/i.test(issue.message))).toEqual([]);

    const listed = readPluginManifest(installPlugin(ws, 'listed', ['hooks/extra.json']));
    expect(listed.manifest.hooks).toEqual(['hooks/extra.json']);
    expect(listed.issues.filter(issue => /hooks/i.test(issue.message))).toEqual([]);
  });

  it('refuses hooks paths outside the plugin folder', () => {
    const ws = tempDir('plugin-hooks-ws-');
    const { manifest, issues } = readPluginManifest(installPlugin(ws, 'escape', ['../../outside.json']));
    expect(manifest.hooks).toBeUndefined();
    expect(issues.some(issue => issue.severity === 'error' && issue.message.includes('inside the plugin folder'))).toBe(true);
  });
});

describe('loading plugin hooks', () => {
  it('reads hooks/hooks.json, names each hook <plugin>/claude-… and tags it with the plugin', () => {
    const ws = tempDir('plugin-hooks-ws-');
    const root = installPlugin(ws);
    const { hooks, issues } = loadPluginHooks(ws);
    expect(issues).toEqual([]);
    expect(hooks.map(h => h.hook.id).sort()).toEqual(['careful-shell/claude-pretooluse-0-0', 'careful-shell/claude-userpromptsubmit-0-0']);
    for (const loaded of hooks) {
      expect(loaded.scope).toBe('global');
      expect(loaded.origin).toMatchObject({ format: 'claude', plugin: 'careful-shell', pluginRoot: root });
    }
  });

  it('reads inline manifest hooks and listed hooks files', () => {
    const ws = tempDir('plugin-hooks-ws-');
    installPlugin(ws, 'inline', { PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'true' }] }] });
    const listedRoot = installPlugin(ws, 'listed', ['hooks/a.json', 'hooks/b.json']);
    write(join(listedRoot, 'hooks', 'a.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] } }));
    write(join(listedRoot, 'hooks', 'b.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] } }));
    const { hooks } = loadPluginHooks(ws);
    expect(hooks.map(h => h.hook.id).sort()).toEqual(['inline/claude-pretooluse-0-0', 'listed/1-claude-stop-0-0', 'listed/claude-stop-0-0']);
  });

  it('reads hooks/hooks.json as well as the manifest\'s hooks, and only once when the manifest lists it (as Claude Code)', () => {
    const ws = tempDir('plugin-hooks-ws-');
    const defaultHooks = JSON.stringify({ hooks: { SessionEnd: [{ hooks: [{ type: 'command', command: 'true' }] }] } });
    const inlineRoot = installPlugin(ws, 'inline', { PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'true' }] }] });
    write(join(inlineRoot, 'hooks', 'hooks.json'), defaultHooks);
    const listedRoot = installPlugin(ws, 'listed', ['hooks/a.json']);
    write(join(listedRoot, 'hooks', 'a.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] } }));
    write(join(listedRoot, 'hooks', 'hooks.json'), defaultHooks);
    const twiceRoot = installPlugin(ws, 'twice', ['./hooks/hooks.json']);
    write(join(twiceRoot, 'hooks', 'hooks.json'), defaultHooks);
    const { hooks, issues } = loadPluginHooks(ws);
    expect(issues).toEqual([]);
    expect(hooks.map(h => h.hook.id).sort()).toEqual([
      'inline/1-claude-sessionend-0-0',
      'inline/claude-pretooluse-0-0',
      'listed/1-claude-sessionend-0-0',
      'listed/claude-stop-0-0',
      'twice/claude-sessionend-0-0',
    ]);
  });

  it('reports a hooks file that is not in Claude Code\'s shape', () => {
    const ws = tempDir('plugin-hooks-ws-');
    const root = installPlugin(ws, 'odd', ['hooks/odd.json']);
    write(join(root, 'hooks', 'odd.json'), JSON.stringify({ version: 1, hooks: [] }));
    const result = loadPluginFolderHooks(ws, 'odd', root);
    expect(result.hooks).toEqual([]);
    expect(result.issues[0]?.message).toContain('Plugin odd:');
  });

  it('skips disabled plugins, and lists enabled plugin hooks in the Hooks panel', () => {
    const ws = tempDir('plugin-hooks-ws-');
    installPlugin(ws);
    const project = tempDir('plugin-hooks-project-');
    const entries = listHooksJsonEntries(project, ws).filter(entry => entry.plugin === 'careful-shell');
    expect(entries.length).toBe(2);
    setPluginEnabled(ws, 'careful-shell', false);
    expect(isPluginEnabled(ws, 'careful-shell')).toBe(false);
    expect(loadPluginHooks(ws).hooks).toEqual([]);
    expect(loadHooksJsonSnapshot(project, { workspaceRoot: ws }).hooks.filter(h => h.origin?.plugin)).toEqual([]);
  });
});

describe('plugin hooks in a session', () => {
  it('a PreToolUse hook denying rm -rf blocks it and lets ls through, with CLAUDE_PLUGIN_ROOT set', async () => {
    const ws = tempDir('plugin-hooks-ws-');
    const root = installPlugin(ws);
    const session = sessionIn(ws);
    const blocked = await session.emit('PreToolUse', bash('rm -rf build'));
    expect(blocked.blocked).toBe(true);
    expect(blocked.reason).toBe('careful-shell: rm -rf is not allowed');
    expect(blocked.blockedBy).toBe('careful-shell/claude-pretooluse-0-0');
    expect((await session.emit('PreToolUse', bash('ls'))).blocked).toBe(false);
    const logged = readFileSync(join(root, 'scripts', 'docs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(logged[0].root).toBe(root);
    expect(logged[0].doc).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } });
  });

  it('a blocking UserPromptSubmit hook stops the prompt and gives its reason', async () => {
    const ws = tempDir('plugin-hooks-ws-');
    installPlugin(ws);
    const session = sessionIn(ws);
    const refused = await session.emit('UserPromptSubmit', prompt('my password is hunter2'));
    expect(refused.blocked).toBe(true);
    expect(refused.reason).toContain('careful-shell: no passwords in prompts');
    expect((await session.emit('UserPromptSubmit', prompt('hello'))).blocked).toBe(false);
  });

  it('disabling the plugin stops its hooks in a running session, and enabling it brings them back', async () => {
    const ws = tempDir('plugin-hooks-ws-');
    installPlugin(ws);
    const session = sessionIn(ws);
    expect((await session.emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(true);
    setPluginEnabled(ws, 'careful-shell', false);
    expect((await session.emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(false);
    expect((await session.emit('UserPromptSubmit', prompt('my password'))).blocked).toBe(false);
    setPluginEnabled(ws, 'careful-shell', true);
    expect((await session.emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(true);
  });

  it('uninstalling the plugin folder stops its hooks too', async () => {
    const ws = tempDir('plugin-hooks-ws-');
    const root = installPlugin(ws);
    const session = sessionIn(ws);
    expect((await session.emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(true);
    rmSync(root, { recursive: true, force: true });
    expect((await session.emit('PreToolUse', bash('rm -rf build'))).blocked).toBe(false);
  });
});
