/**
 * THR-13 (#154): a thread session cannot read a folder it asked for before the person allows it,
 * nor read outside its own folders and those it was given. The PreToolUse pipeline refuses it in
 * every permission mode, and leaves sessions that are not threads alone.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { getThreadFolderAccess, setThreadFolderAccess, setThreadReportCallbacks } from '../../session-scoped-tool-callback-registry.ts';

const THREAD = 'thread-folder-session';
const OTHER = 'plain-folder-session';
let configDir: string;
let project: string;
let lib: string;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'folder-guard-config-'));
  project = mkdtempSync(join(tmpdir(), 'folder-guard-project-'));
  lib = mkdtempSync(join(tmpdir(), 'folder-guard-lib-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [] }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  permissionsConfigCache.clear();
  initializeModeState(THREAD, 'allow-all');
  initializeModeState(OTHER, 'allow-all');
  setThreadReportCallbacks(THREAD, { report: async () => ({ message: 'ok' }) } as never);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(THREAD);
  cleanupModeState(OTHER);
  setThreadReportCallbacks(THREAD, undefined);
  setThreadFolderAccess(THREAD, undefined);
  for (const d of [configDir, project, lib]) rmSync(d, { recursive: true, force: true });
});

function ctx(sessionId: string, toolName: string, input: Record<string, unknown>): PreToolUseInput {
  return {
    toolName,
    input,
    sessionId,
    permissionMode: 'allow-all',
    workspaceRootPath: configDir,
    workspaceId: 'ws',
    workingDirectory: project,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
  };
}

describe('a thread reads only its own folders and those it was given', () => {
  it('cannot read a folder it asked for until the person allows it', () => {
    setThreadFolderAccess(THREAD, { own: [project], read: [], closed: [lib], always: [configDir] });
    const read = runPreToolUseChecks(ctx(THREAD, 'Read', { file_path: join(lib, 'index.ts') }));
    expect(read.type).toBe('block');
    expect(read.type === 'block' && read.reason).toContain('the person has not allowed it');
    expect(runPreToolUseChecks(ctx(THREAD, 'Bash', { command: `ls ${lib}` })).type).toBe('block');
    expect(runPreToolUseChecks(ctx(THREAD, 'Grep', { pattern: 'x', path: lib })).type).toBe('block');

    // Allow reading: the folder is open to reads.
    setThreadFolderAccess(THREAD, { own: [project], read: [lib], closed: [], always: [configDir] });
    expect(runPreToolUseChecks(ctx(THREAD, 'Read', { file_path: join(lib, 'index.ts') })).type).not.toBe('block');
    expect(getThreadFolderAccess(THREAD)?.read).toEqual([lib]);
  });

  /** The folder check of every session asked once more for what the person had allowed the thread, in their home folder. */
  it('does not ask again for a read in a folder it was allowed to read, and asks for a write there', () => {
    const notes = join(homedir(), 'folder-guard-notes');
    setThreadFolderAccess(THREAD, { own: [project], read: [notes], closed: [], always: [configDir] });
    const type = (tool: string, input: Record<string, unknown>) => runPreToolUseChecks(ctx(THREAD, tool, input)).type;
    expect(type('Read', { file_path: join(notes, 'plan.md') })).not.toBe('prompt');
    expect(type('Read', { file_path: join(notes, 'plan.md') })).not.toBe('block');
    expect(type('Write', { file_path: join(notes, 'plan.md'), content: 'x' })).toBe('prompt');
  });

  it('reads in its own folder, by full or relative path, and never outside without asking', () => {
    setThreadFolderAccess(THREAD, { own: [project], read: [], closed: [], always: [configDir] });
    expect(runPreToolUseChecks(ctx(THREAD, 'Read', { file_path: join(project, 'a.ts') })).type).not.toBe('block');
    expect(runPreToolUseChecks(ctx(THREAD, 'Read', { file_path: 'src/a.ts' })).type).not.toBe('block');
    const outside = runPreToolUseChecks(ctx(THREAD, 'Read', { file_path: join(lib, 'a.ts') }));
    expect(outside.type).toBe('block');
    expect(outside.type === 'block' && outside.reason).toContain('request_folder');
  });

  /** `cat` read the notes beside the repositories of a cloud workspace, and the person was never asked. */
  it('does not read the person\'s files with a command either, and leaves the rest of the computer to it', () => {
    const beside = dirname(lib);
    writeFileSync(join(lib, 'a b.md'), 'notes');
    const access = { own: [project], read: [], closed: [], always: [configDir], personal: [homedir(), beside] };
    setThreadFolderAccess(THREAD, access);
    // A shell takes the \ of a Windows path for an escape, so a line writes it with /
    const run = (command: string) => runPreToolUseChecks(ctx(THREAD, 'Bash', { command: command.replaceAll('\\', '/') }));
    for (const command of [`cat ${lib}/index.ts`, `cd ${lib} && ls -la && cat index.ts`, `git status; git -C ${lib} log -3`, `cat "${lib}/a b.md" | head -3`, 'grep -rn price ~/notes', `timeout 5 cat ${lib}/index.ts`, `bash -c 'head -5 ${lib}/index.ts'`]) {
      const refused = run(command);
      expect([command, refused.type]).toEqual([command, 'block']);
      expect(refused.type === 'block' && refused.reason).toContain('request_folder');
    }
    for (const command of [
      'cat src/a.ts', `cat ${project}/a.ts`, `ls ${configDir}`, 'cat /proc/meminfo', 'ls /usr/lib/jvm', 'ls ~', 'ls ~/.m2/repository', 'mvn -q test', `echo "see ${lib}/index.ts"`,
      `cat > README.md <<'EOF'\nFrom ${lib}/index.ts\nEOF`, `PATH=~/tools/bin:$PATH ~/tools/bin/build --fast`,
    ]) expect([command, run(command).type]).not.toEqual([command, 'block']);

    setThreadFolderAccess(THREAD, { ...access, read: [lib] });
    expect(run(`cat ${lib}/index.ts`).type).not.toBe('block');
  });

  /** A model wrote `/data/config/../../home/.nexgile-opencode/docs/browser-tools.md` for the guide that the prompt names, and heard that it is outside its folders. */
  it("reads the app's own guides also under a home folder that the model made up, and nothing else there", () => {
    mkdirSync(join(configDir, 'docs'));
    writeFileSync(join(configDir, 'docs', 'browser-tools.md'), '# Browser tools');
    setThreadFolderAccess(THREAD, { own: [project], read: [], closed: [], always: [configDir] });
    for (const home of ['/root', '/home', '/data/config/../../home']) {
      const read = runPreToolUseChecks(ctx(THREAD, 'Read', { file_path: `${home}/.nexgile-opencode/docs/browser-tools.md` }));
      expect([home, read.type === 'modify' && read.input.file_path]).toEqual([home, join(configDir, 'docs', 'browser-tools.md')]);
      for (const other of ['docs/no-such-guide.md', 'docs/../config.json', 'config.json']) {
        expect([home, other, runPreToolUseChecks(ctx(THREAD, 'Read', { file_path: `${home}/.nexgile-opencode/${other}` })).type]).toEqual([home, other, 'block']);
      }
    }
  });

  /** Another one looked for it beside its own workspace, `/data/config/workspaces/cloud/.nexgile/docs/browser-tools.md`, heard that there is no such file and searched the disk. */
  it('reads them also at a place in the config folder that the model made up, but not over a file that is there', () => {
    mkdirSync(join(configDir, 'docs'));
    writeFileSync(join(configDir, 'docs', 'browser-tools.md'), '# Browser tools');
    const place = join(configDir, 'workspaces', 'cloud', '.nexgile', 'docs');
    const asked = (file: string) => {
      const read = runPreToolUseChecks(ctx(OTHER, 'Read', { file_path: file }));
      return read.type === 'modify' ? read.input.file_path : file;
    };
    expect(asked(join(place, 'browser-tools.md'))).toBe(join(configDir, 'docs', 'browser-tools.md'));
    expect(asked(join(place, 'no-such-guide.md'))).toBe(join(place, 'no-such-guide.md'));
    expect(asked(join(project, 'docs', 'browser-tools.md'))).toBe(join(project, 'docs', 'browser-tools.md'));
    mkdirSync(place, { recursive: true });
    writeFileSync(join(place, 'browser-tools.md'), 'of the workspace');
    expect(asked(join(place, 'browser-tools.md'))).toBe(join(place, 'browser-tools.md'));
  });

  it('leaves a session that is not a thread alone', () => {
    expect(runPreToolUseChecks(ctx(OTHER, 'Read', { file_path: join(lib, 'a.ts') })).type).not.toBe('block');
  });
});
