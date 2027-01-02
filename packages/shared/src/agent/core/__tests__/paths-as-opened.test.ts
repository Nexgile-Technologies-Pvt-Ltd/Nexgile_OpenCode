/** Every rule about a file holds for each way to write its path, for the links on the way to it, and for the tools that open it by themselves. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import type { PermissionMode } from '../../mode-types.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { CLOUD_PATH_REFUSAL, setCloudDenyList } from '../cloud-path-guard.ts';
import { isInFolderScope } from '../folder-scope.ts';
import { filesHandedOver } from '../handed-over.ts';
import { PermissionManager } from '../permission-manager.ts';
import { runPreToolUseChecks, type PreToolUseCheckResult, type PreToolUseInput } from '../pre-tool-use.ts';

const SESSION = 'paths-as-opened';
const before = { config: process.env.NEXGILE_CONFIG_DIR, sandbox: process.env.NEXGILE_SANDBOX_REQUIRED };
const isWindows = process.platform === 'win32';

let root = '';
let project = '';
let workspaceRootPath = '';
let manager: PermissionManager;
const secret = (...names: string[]) => join(root, 'secret', ...names);
const own = (...names: string[]) => join(project, ...names);

beforeAll(() => {
  // In the home folder: every chat may use the one for temporary files, and a test cannot move the home folder
  root = realpathSync(mkdtempSync(join(homedir(), 'paths-as-opened-')));
  project = join(root, 'work');
  workspaceRootPath = join(root, 'config', 'workspaces', 'ws');
  for (const folder of [own('.git', 'hooks'), own('docs'), secret(), join(workspaceRootPath, 'sessions', SESSION, 'data'), join(root, 'config', 'agents')]) mkdirSync(folder, { recursive: true });
  for (const file of [secret('key.txt'), own('a.txt'), own('hidden.key'), own('.git', 'config'), join(workspaceRootPath, 'sessions', SESSION, 'data', 'own.txt')]) writeFileSync(file, 'x');
  writeFileSync(own('.nexgileignore'), '*.key\n');
  if (isWindows) return;
  symlinkSync(secret(), own('link'));
  symlinkSync(secret('later.txt'), own('later'));
  symlinkSync(join(root, 'nowhere'), own('gone'));
  symlinkSync(own('.git', 'hooks'), own('tools'));
  symlinkSync('hidden.key', own('notes.txt'));
  symlinkSync(join(root, 'config'), own('settings'));
  symlinkSync('docs', own('papers'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  process.env.NEXGILE_CONFIG_DIR = join(root, 'config');
  rmSync(join(workspaceRootPath, 'permissions.json'), { force: true });
  addTrustedFolder(project);
  permissionsConfigCache.clear();
  manager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: project });
});
afterEach(() => {
  for (const [name, value] of [['NEXGILE_CONFIG_DIR', before.config], ['NEXGILE_SANDBOX_REQUIRED', before.sandbox]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  setCloudDenyList(null);
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
});

function judge(toolName: string, input: Record<string, unknown>, mode: PermissionMode = 'allow-all', more: Partial<PreToolUseInput> = {}): PreToolUseCheckResult {
  initializeModeState(SESSION, mode);
  return runPreToolUseChecks({
    toolName, input, sessionId: SESSION, permissionMode: mode, workspaceRootPath, workspaceId: 'ws', workingDirectory: project,
    activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false, permissionManager: manager, ...more,
  });
}

/** The ways to write the path of `file`, seen from the project. `a://` is a folder "a:" everywhere but on Windows, where it is drive A. */
function waysTo(file: string): string[] {
  const up = relative(project, file);
  return [
    file, up, pathToFileURL(file).href, `  ${file}`, `\u00a0${up}`, `docs/../${up}`, `\`x\`/../${up}`, `$(x)/../${up}`, `-x/../${up}`, ...(isWindows ? [] : [`a://../${up}`]), `$HOME/../${up}`, `~x/../${up}`,
  ];
}

/** What is said about a call, without the path in it. */
function saidAbout(result: PreToolUseCheckResult): unknown {
  if (result.type === 'block') return ['block', result.reason.split('\n')[0]!.replace(/`.*`|".*"/g, '…')];
  if (result.type === 'prompt') return ['prompt', result.alwaysAsk, result.description.split(/[(:]/)[0]];
  return ['runs'];
}
const pathThatRuns = (result: PreToolUseCheckResult, given: string): unknown => {
  const input = result.type === 'modify' ? result.input : result.type === 'prompt' ? result.modifiedInput : undefined;
  return input?.file_path ?? input?.notebook_path ?? input?.path ?? given;
};

const FILE_TOOLS: [tool: string, field: string][] = [
  ['Read', 'file_path'], ['Read', 'path'], ['Write', 'file_path'], ['Edit', 'file_path'], ['MultiEdit', 'file_path'], ['NotebookEdit', 'notebook_path'], ['NotebookRead', 'notebook_path'],
  ['Glob', 'path'], ['Grep', 'path'], ['LS', 'path'], ['Ls', 'path'], ['Find', 'path'],
];

describe('a file outside of the folder of the chat', () => {
  it.each(FILE_TOOLS)('%s (%s) asks, however its path is written', (tool, field) => {
    for (const way of waysTo(secret('key.txt'))) {
      const result = judge(tool, { [field]: way, pattern: 'x' });
      expect({ way, type: result.type }).toEqual({ way, type: 'prompt' });
      // Who says yes has seen the path that is opened
      expect([way, pathThatRuns(result, way)]).toEqual([way, secret('key.txt')]);
    }
  });

  it.skipIf(!isWindows)('is a file of another drive when its path begins with the letter of one, whatever comes behind it', () => {
    for (const way of ['a://../../own/a.txt', 'a:/own/a.txt', 'a:\\x\\..\\own\\a.txt', 'A:own\\a.txt']) {
      const result = judge('Write', { file_path: way, content: 'x' });
      expect([way, result.type, String(pathThatRuns(result, way)).toLowerCase().replaceAll('/', '\\')]).toEqual([way, 'prompt', 'a:\\own\\a.txt']);
    }
  });

  it('is not asked about in the folder, and the call runs with the path that was judged', () => {
    for (const way of waysTo(own('a.txt'))) {
      const result = judge('Read', { file_path: way });
      expect({ way, type: ['allow', 'modify'].includes(result.type) }).toEqual({ way, type: true });
      if (result.type === 'modify') expect([own('a.txt'), 'a.txt']).toContain(pathThatRuns(result, way) as string);
    }
  });

  it('asks for the folder that a pattern names', () => {
    for (const pattern of [`${secret()}/*`, '../secret/*', '$(x)/../../secret/*', '`x`/../../secret/*', '-x/../../secret/*']) expect({ pattern, type: judge('Glob', { pattern }).type }).toEqual({ pattern, type: 'prompt' });
    for (const pattern of ['**/*.ts', 'src/$id.tsx', '[id]/*']) expect({ pattern, type: judge('Glob', { pattern }).type }).toEqual({ pattern, type: 'allow' });
  });

  it('asks in Plan too, and is refused where nobody answers', () => {
    expect(judge('Read', { file_path: pathToFileURL(secret('key.txt')).href }, 'safe').type).toBe('prompt');
    expect(judge('Read', { file_path: pathToFileURL(secret('key.txt')).href }, 'safe', { canAsk: () => false }).type).toBe('block');
  });
});

describe('the other rules about files', () => {
  /** A file, and a tool that the plain path is refused or asked for. */
  const RULED: [name: string, tool: string, file: () => string, said: RegExp][] = [
    ['a hook of git', 'Write', () => own('.git', 'hooks', 'pre-commit'), /protected_path/],
    ['the settings of git', 'Edit', () => own('.git', 'config'), /protected_path/],
    ['an agent of the app', 'Write', () => join(root, 'config', 'agents', 'x.md'), /protected_path/],
    ['the rules of the workspace', 'Write', () => join(workspaceRootPath, 'permissions.json'), /protected_path/],
    ['an ignored file', 'Read', () => own('hidden.key'), /block/],
  ];
  it.each(RULED)('hold for each way to write %s', (_name, tool, file, said) => {
    // Bypass leaves a protected file to whoever chose it
    const plain = saidAbout(judge(tool, { file_path: file() }, 'accept-edits'));
    expect(JSON.stringify(plain)).toMatch(said);
    for (const way of waysTo(file())) expect([way, saidAbout(judge(tool, { file_path: way }, 'accept-edits'))]).toEqual([way, plain]);
  });

  it('hold for the own files of a computer in the cloud', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1';
    setCloudDenyList([{ path: secret(), pathClass: 'run', kind: 'tree' }]);
    for (const way of waysTo(secret('key.txt'))) {
      for (const [tool, input] of [['Read', { file_path: way }], ['Ls', { path: way }], ['Grep', { path: way, pattern: 'x' }], ['Write', { file_path: way, content: '' }]] as const) {
        expect([way, tool, judge(tool, input)]).toEqual([way, tool, { type: 'block', reason: CLOUD_PATH_REFUSAL }]);
      }
    }
  });

  it('a name that begins with a sign is not taken for the name without it', () => {
    writeFileSync(own('.nexgileignore'), '*.key\n@private/\n');
    try {
      expect(judge('Read', { file_path: '@private/a.txt' }).type).toBe('block');
      expect(judge('Read', { file_path: '@public/a.txt' }).type).toBe('allow');
    } finally {
      writeFileSync(own('.nexgileignore'), '*.key\n');
    }
  });
});

describe.skipIf(isWindows)('a link', () => {
  it('leads out of the folder also when nothing is there yet', () => {
    for (const file_path of ['link/new.txt', 'later', 'gone', 'gone/a/b.txt']) {
      expect({ file_path, type: judge('Write', { file_path, content: 'x' }).type }).toEqual({ file_path, type: 'prompt' });
      expect({ file_path, type: judge('Bash', { command: `echo x > ${file_path}` }).type }).toEqual({ file_path, type: 'prompt' });
    }
    expect(judge('Read', { file_path: 'link/key.txt' }).type).toBe('prompt');
    expect(judge('Write', { file_path: 'papers/new.md', content: 'x' }).type).toBe('allow');
    expect(existsSync(secret('later.txt'))).toBe(false);
  });

  it('does not lead around the question before a protected file', () => {
    for (const file_path of ['tools/pre-commit', 'settings/agents/x.md', 'settings/config.json', 'settings/workspaces/ws/permissions.json', 'settings/workspaces/ws/config.json']) {
      for (const [tool, input] of [['Write', { file_path, content: 'x' }], ['Bash', { command: `cp a.txt ${file_path}` }], ['Bash', { command: `echo x > ${file_path}` }]] as const) {
        const result = judge(tool, input, 'accept-edits');
        expect({ file_path, said: JSON.stringify(saidAbout(result)) }).toEqual({ file_path, said: expect.stringMatching(/protected_path/) });
      }
    }
    expect(judge('Bash', { command: 'cat tools/pre-commit' }).type).toBe('allow');
  });

  it('does not lead around an ignored file', () => {
    expect(judge('Read', { file_path: 'notes.txt' }).type).toBe('block');
    expect(judge('Bash', { command: 'cat notes.txt' }).type).toBe('block');
  });

  it('does not lead around a rule of the workspace, or out of the folder that one allows', () => {
    const withRules = (...permissionRules: object[]) => {
      writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: permissionRules }));
      permissionsConfigCache.clear();
    };
    withRules({ capability: 'file_write', match: 'docs/**', effect: 'deny' });
    expect(judge('Write', { file_path: 'docs/a.md', content: 'x' }).type).toBe('block');
    expect(judge('Write', { file_path: 'papers/a.md', content: 'x' }).type).toBe('block');
    expect(judge('Write', { file_path: 'a.md', content: 'x' }).type).toBe('allow');
    withRules({ capability: 'file_write', match: 'link/**', effect: 'allow' }, { capability: 'file_write', match: 'docs/**', effect: 'allow' });
    expect(judge('Write', { file_path: 'docs/a.md', content: 'x' }, 'ask')).toMatchObject({ type: 'allow', byRule: expect.any(String) });
    expect(judge('Write', { file_path: 'link/a.md', content: 'x' }, 'ask').type).toBe('prompt');
  });
});

describe('a call that hands a file over', () => {
  const HANDS: [tool: string, input: (path: string) => Record<string, unknown>][] = [
    ['call_llm', path => ({ prompt: 'x', attachments: [path] })],
    ['call_llm', path => ({ prompt: 'x', attachments: [{ path, startLine: 1 }] })],
    ['spawn_session', path => ({ prompt: 'x', attachments: [{ path }] })],
    ['send_agent_message', path => ({ sessionId: 's', message: 'x', attachments: [{ path, name: 'a' }] })],
    ['SubmitPlan', path => ({ planPath: path })],
    ['office_powerpoint', path => ({ action: 'insert_pptx', path })],
  ];
  it.each(HANDS)('%s asks for a file outside of the folder of the chat', (tool, input) => {
    for (const mode of ['allow-all', 'ask', 'safe'] as const) {
      for (const way of waysTo(secret('key.txt'))) {
        const result = judge(`mcp__session__${tool}`, input(way), mode);
        expect({ mode, way, type: result.type }).toEqual({ mode, way, type: 'prompt' });
        if (result.type === 'prompt') expect(result.description).toContain(secret('key.txt'));
      }
    }
  });
  it.each(HANDS)('%s is refused for an ignored file, and runs as before with one of the folder', (tool, input) => {
    expect(judge(`mcp__session__${tool}`, input(own('hidden.key')))).toMatchObject({ type: 'block', reason: expect.stringContaining('hidden.key') });
    for (const path of [own('a.txt'), join(workspaceRootPath, 'sessions', SESSION, 'data', 'own.txt'), 'data/own.txt', 'nowhere.txt']) {
      expect(['allow', 'call_llm_intercept', 'spawn_session_intercept']).toContain(judge(`mcp__session__${tool}`, input(path)).type);
    }
  });

  /** What the app copies or shows out of a file: an agent that may not read one must not get it as an artifact, as a picture, or from the Library. */
  const COPIES: [tool: string, input: (path: string) => Record<string, unknown>][] = [
    ['create_artifact', path => ({ type: 'markdown', name: 'A', description: 'B', icon: 'note', src: path })],
    ['project_library_save', path => ({ path })],
    ['look_at_3d_model', path => ({ path })],
    ['report_to_project', path => ({ outcome: 'finished', summary: 'x', delivered: [own('a.txt'), path] })],
    ['report_to_project', path => ({ outcome: 'finished', summary: 'x', screenshots: [path], delivered: null })],
  ];
  it.each(COPIES)('%s asks for a file outside, is refused for an ignored one, and runs as before with one of the folder', (tool, input) => {
    for (const way of waysTo(secret('key.txt'))) expect([way, judge(`mcp__session__${tool}`, input(way)).type]).toEqual([way, 'prompt']);
    for (const way of waysTo(own('hidden.key'))) expect(judge(`mcp__session__${tool}`, input(way))).toMatchObject({ type: 'block', reason: expect.stringContaining('hidden.key') });
    for (const path of [own('a.txt'), 'a.txt', join(workspaceRootPath, 'sessions', SESSION, 'data', 'own.txt'), 'nowhere.txt']) expect([path, judge(`mcp__session__${tool}`, input(path)).type]).toEqual([path, 'allow']);
  });

  it('asks once for all of them, and remembers a folder only when it is the only one', () => {
    writeFileSync(secret('b.txt'), 'x');
    const one = { prompt: 'x', attachments: [own('a.txt'), secret('key.txt')] };
    const asked = judge('mcp__session__call_llm', one);
    expect(asked).toMatchObject({ type: 'prompt', remember: { kind: 'command', key: `scope-read:${secret()}` } });
    const both = judge('mcp__session__call_llm', { prompt: 'x', attachments: [secret('key.txt'), secret('b.txt')] });
    expect(both).toMatchObject({ type: 'prompt', remember: undefined, command: expect.stringContaining('b.txt') });
    if (asked.type === 'prompt') manager.remember(asked.remember!);
    expect(judge('mcp__session__call_llm', one).type).toBe('call_llm_intercept');
  });

  it('refuses a plan that is no plan in the cloud: everybody in the workspace would read it', () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1';
    setCloudDenyList([{ path: secret(), pathClass: 'proc', kind: 'tree' }]);
    for (const [tool, input] of [...HANDS, ...COPIES]) expect([tool, judge(`mcp__session__${tool}`, input(secret('key.txt')))]).toEqual([tool, { type: 'block', reason: CLOUD_PATH_REFUSAL }]);
  });

  it('a report names what the browser of its chat saved, and nothing of another chat or beside it', () => {
    const browser = join(root, 'config', 'browser');
    const report = (path: string) => judge('mcp__session__report_to_project', { outcome: 'finished', summary: 'x', screenshots: [path], delivered: [path] });
    for (const folder of [join(browser, 'artifacts', SESSION, 'screenshots'), join(browser, 'artifacts', 'another', 'screenshots'), join(browser, 'profiles')]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'a.png'), 'x');
    }
    if (!isWindows) symlinkSync(join(browser, 'profiles', 'a.png'), join(browser, 'artifacts', SESSION, 'linked.png'));
    process.env.NEXGILE_SANDBOX_REQUIRED = '1';
    setCloudDenyList([{ path: browser, pathClass: 'config', kind: 'tree' }]);
    expect(report(join(browser, 'artifacts', SESSION, 'screenshots', 'a.png')).type).toBe('allow');
    const others = [join(browser, 'artifacts', 'another', 'screenshots', 'a.png'), join(browser, 'artifacts', SESSION, '..', 'another', 'screenshots', 'a.png'), join(browser, 'profiles', 'a.png'), ...(isWindows ? [] : [join(browser, 'artifacts', SESSION, 'linked.png')])];
    for (const path of others) expect([path, report(path)]).toEqual([path, { type: 'block', reason: CLOUD_PATH_REFUSAL }]);
    rmSync(browser, { recursive: true });
  });

  it('knows the plan of a mode that plans', () => {
    expect(filesHandedOver('mcp__session__plan_exit', { path: '/x' })).toEqual(['/x']);
  });

  it('leaves calls without files, and the tools of other servers', () => {
    expect(judge('mcp__session__call_llm', { prompt: 'x' }).type).toBe('call_llm_intercept');
    expect(judge('mcp__session__call_llm', { prompt: 'x', attachments: [null, 5, { path: '' }, {}] }).type).toBe('call_llm_intercept');
    expect(judge('mcp__session__spawn_session', { prompt: 'x', attachments: 'a' }).type).toBe('spawn_session_intercept');
  });
});

describe('the files of a browser that an agent steers', () => {
  const address = (path: string) => pathToFileURL(path).href;
  const WITH: [what: string, command: (path: string) => string | string[]][] = [
    ['a page', path => `navigate ${address(path)}`],
    ['a page, as a list', path => ['navigate', address(path)]],
    ['a page, as a list in a text', path => JSON.stringify(['Navigate', `  ${address(path).replace('file:', 'FILE:')}`])],
    ['a page on a phone', path => `navigate ${address(path)} --device phone`],
    ['a page after others', path => `snapshot; navigate ${address(path)}`],
    ['a file for a field', path => `upload @e3 "${path}"`],
    ['the second file for a field', path => ['upload', '@e3', own('a.txt'), path]],
    ['the file that a page asks for', path => `upload ${path}`],
    ['a file dropped on a page', path => `drop @e4 --data text/plain=x --path ${path}`],
  ];
  it.each(WITH)('asks before %s from outside of the folder of the chat, and refuses an ignored one', (_, command) => {
    for (const tool of ['browser_tool', 'mcp__session__browser_tool']) {
      for (const mode of ['allow-all', 'guarded', 'accept-edits', 'ask', 'safe'] as const) {
        const asked = judge(tool, { command: command(secret('key.txt')) }, mode);
        expect([tool, mode, asked.type]).toEqual([tool, mode, 'prompt']);
        if (asked.type === 'prompt') expect(asked.description).toContain(secret('key.txt'));
      }
      expect(judge(tool, { command: command(own('hidden.key')) })).toMatchObject({ type: 'block', reason: expect.stringContaining('hidden.key') });
      expect(judge(tool, { command: command(own('a.txt')) }).type).toBe('allow');
    }
  });
  it.skipIf(isWindows)('looks behind a link', () => {
    for (const [, command] of WITH) expect(judge('browser_tool', { command: command(own('link', 'key.txt')) }).type).toBe('prompt');
  });
  it('asks nothing about pages of the web, and about words that only look like a file', () => {
    for (const command of ['navigate https://example.com/file:///etc/passwd', `type ${secret('key.txt')}`, `fill @e1 file://${secret('key.txt')}`, 'upload --cancel', 'upload @e3', 'drop @e4 --data text/plain=x',
      'navigate file:///x --device watch', 'snapshot', '', ['evaluate', `"navigate ${secret('key.txt')}"`]]) expect([command, judge('browser_tool', { command }).type]).toEqual([command, 'allow']);
  });
});

describe('the folder of another agent', () => {
  it.each([['spawn_session', 'workingDirectory'], ['spawn_session', 'worktreePath'], ['create_task', 'workingDirectory']])('%s (%s) asks for one that is not of this chat', (tool, field) => {
    const call = (folder: string, more: Partial<PreToolUseInput> = {}) => judge(`mcp__session__${tool}`, { prompt: 'x', title: 'x', [field]: folder }, 'allow-all', more);
    for (const folder of [secret(), '../secret', pathToFileURL(secret()).href, join(root, 'elsewhere')]) expect({ folder, type: call(folder).type }).toEqual({ folder, type: 'prompt' });
    for (const folder of [project, own('docs'), join(root, 'config', 'worktrees', 'x')]) expect({ folder, type: call(folder).type }).not.toEqual({ folder, type: 'prompt' });
    expect(call(secret(), { canAsk: () => false }).type).toBe('block');
    const asked = call(secret());
    if (asked.type === 'prompt') manager.remember(asked.remember!);
    expect(call(secret()).type).not.toBe('prompt');
  });
});

describe('the folder of a dev server', () => {
  const start = (command: string, cwd?: string, more: Partial<PreToolUseInput> = {}) => judge('dev_server', { action: 'start', command, ...(cwd === undefined ? {} : { cwd }) }, 'allow-all', more);
  it('counts for what its command writes', () => {
    const isAsked = (command: string, cwd?: string) => start(command, cwd).type === 'prompt';
    expect(isAsked('echo x > new.txt', secret())).toBe(true);
    expect(isAsked('echo x > new.txt', '../secret')).toBe(true);
    expect(isAsked('echo x > new.txt', "../it's here")).toBe(true);
    expect(isAsked('echo x > new.txt')).toBe(false);
    for (const cwd of [project, '.', 'docs', '']) expect({ cwd, isAsked: isAsked('echo x > new.txt', cwd) }).toEqual({ cwd, isAsked: false });
    const shown = start('npm run dev', '../secret');
    expect(shown).toMatchObject({ type: 'prompt', description: 'Start a dev server: cd ../secret && npm run dev' });
  });
});

describe('a folder on another computer', () => {
  it('is asked for before anybody looks there, unless it belongs to the chat', () => {
    const platform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      const ctx = { workingDirectory: '//server/share/project', workspaceRootPath };
      const isOpen = (path: string, access: 'read' | 'write', more = {}) => isInFolderScope(path, access, { ...ctx, ...more }, ['//server/share/project']);
      expect(isOpen('//other/share/a.txt', 'read')).toBe(false);
      expect(isOpen('//other/share/a.txt', 'write')).toBe(false);
      expect(isOpen('//server/share/other/a.txt', 'read')).toBe(false);
      expect(isOpen('//server/share/project/a.txt', 'read')).toBe(true);
      expect(isOpen('//other/share/a.txt', 'read', { readableFolders: ['//other/share'] })).toBe(true);
    } finally {
      Object.defineProperty(process, 'platform', { value: platform });
    }
  });
});
