import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { i18n, setupI18n } from '../../../i18n/index.ts';
import { AgentIgnoreChecker } from '../../../ignore/checker.ts';
import {
  buildPiIgnoreResultFilter,
  checkToolAgainstAgentIgnore,
  filterClaudeSearchToolResponse,
  globLiteralPrefix,
} from '../ignore-guard.ts';
import { shellPathArguments } from '../shell-path-arguments.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';

let dir: string;
let project: string;
let workspace: string;
let checker: AgentIgnoreChecker;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'nexgile-ignore-guard-'));
  project = join(dir, 'project');
  workspace = join(dir, 'workspace');
  mkdirSync(join(project, 'secrets'), { recursive: true });
  mkdirSync(join(project, 'src'), { recursive: true });
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(project, 'secrets', 'token.txt'), 'secret');
  writeFileSync(join(project, 'src', 'a.ts'), 'ok');
  writeFileSync(join(project, '.nexgileignore'), 'secrets/\n*.key\n');
  checker = new AgentIgnoreChecker({
    projectRoot: project,
    sources: [{ label: '.nexgileignore', global: false, content: 'secrets/\n*.key\n' }],
    exemptRoots: [workspace],
    internalPaths: [],
    protectedNames: ['.nexgile'],
    nocase: false,
  });
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  // The pre-tool-use checks below cache the permission rules for the whole process; a later file
  // must read its own (plan-asks.test.ts found none, DSK-13)
  permissionsConfigCache.clear();
});

setupI18n();
const ctx = () => ({ workspaceRootPath: workspace, workingDirectory: project, checker });

describe('checkToolAgainstAgentIgnore', () => {
  it('blocks Claude file tools on ignored paths', () => {
    for (const toolName of ['Read', 'Write', 'Edit', 'MultiEdit']) {
      const result = checkToolAgainstAgentIgnore(toolName, { file_path: join(project, 'secrets', 'token.txt') }, ctx());
      expect(result?.reason).toContain(`${toolName} on \`secrets/token.txt\` is excluded by .nexgileignore`);
    }
    expect(checkToolAgainstAgentIgnore('NotebookEdit', { notebook_path: 'deploy.key' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Read', { file_path: join(project, 'src', 'a.ts') }, ctx())).toBeNull();
  });

  it("blocks Pi's read tool (`path`, relative to the working directory)", () => {
    expect(checkToolAgainstAgentIgnore('Read', { path: 'secrets/token.txt' }, ctx())?.match.pattern).toBe('secrets/');
    expect(checkToolAgainstAgentIgnore('Read', { path: '@id.key' }, ctx())?.match.pattern).toBe('*.key');
    expect(checkToolAgainstAgentIgnore('Read', { path: 'src/a.ts' }, ctx())).toBeNull();
  });

  it('blocks searches inside an ignored folder or with an ignored literal glob prefix', () => {
    expect(checkToolAgainstAgentIgnore('Grep', { pattern: 'x', path: 'secrets' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Ls', { path: 'secrets' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Glob', { pattern: 'secrets/**/*.txt' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Find', { pattern: '*.txt', path: 'secrets' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Glob', { pattern: '**/*.ts' }, ctx())).toBeNull();
    expect(checkToolAgainstAgentIgnore('Grep', { pattern: 'x', path: 'src' }, ctx())).toBeNull();
  });

  it('blocks Bash commands that name an ignored path (best-effort)', () => {
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'cat secrets/token.txt' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'grep -r token secrets' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'cp a.txt "server.key"' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'echo x > secrets/out.txt' }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'ls src && cat $(ls secrets/token.txt)' }, ctx())).not.toBeNull();
    // An unquoted shell word names a Windows path with `/` (bash reads `\` as an escape)
    expect(checkToolAgainstAgentIgnore('Bash', { command: `head ${join(project, 'secrets', 'token.txt').replaceAll('\\', '/')}` }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Bash', { command: `head "${join(project, 'secrets', 'token.txt')}"` }, ctx())).not.toBeNull();
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'ls -la src && git status' }, ctx())).toBeNull();
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'echo secrets are fine' }, ctx())).toBeNull(); // echo prints text
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'wc -l secrets' }, ctx())).not.toBeNull(); // an existing ignored folder
    expect(checkToolAgainstAgentIgnore('Bash', { command: 'git commit -m "rotate keys"' }, ctx())).toBeNull();
  });

  it('does not see into a script the command runs, and Settings says so (#1266)', () => {
    expect(checkToolAgainstAgentIgnore('Bash', { command: './print-every-file.sh' }, ctx())).toBeNull();
    expect(i18n.t('settings.agentIgnore.description')).toContain('A script or a test that the agent runs can still read them');
  });

  it('ignores other tools', () => {
    expect(checkToolAgainstAgentIgnore('WebFetch', { url: 'https://x/secrets/a' }, ctx())).toBeNull();
    expect(checkToolAgainstAgentIgnore('mcp__x__read', { path: 'secrets/token.txt' }, ctx())).toBeNull();
  });
});

describe('helpers', () => {
  it('globLiteralPrefix', () => {
    expect(globLiteralPrefix('secrets/**/*.txt')).toBe('secrets');
    expect(globLiteralPrefix('a/b/c.txt')).toBe('a/b/c.txt');
    expect(globLiteralPrefix('**/*.ts')).toBeNull();
    expect(globLiteralPrefix('*.ts')).toBeNull();
    expect(globLiteralPrefix('/abs/*.ts')).toBe('/abs');
  });

  it('shellPathArguments skips options, the command name and runtime values', () => {
    expect(shellPathArguments('cat -n ./a.txt --file=b.txt "$VAR/x" https://e.com/a', project).map((p) => p.path)).toEqual(['./a.txt', 'b.txt']);
    expect(shellPathArguments('X=secrets/a ./run.sh', project).map((p) => p.path)).toContain('secrets/a');
  });
});

describe('result filters', () => {
  it('filters Claude Glob / Grep tool responses, keeping their shape', () => {
    const glob = filterClaudeSearchToolResponse('Glob', {
      filenames: [join(project, 'src', 'a.ts'), join(project, 'secrets', 'token.txt')],
      numFiles: 2, durationMs: 1, truncated: false,
    }, checker, project);
    expect(glob).toEqual({ filenames: [join(project, 'src', 'a.ts')], numFiles: 1, durationMs: 1, truncated: false });

    const grep = filterClaudeSearchToolResponse('Grep', {
      mode: 'content', numFiles: 0, filenames: [], content: 'src/a.ts:1:ok\nsecrets/token.txt:1:secret', numLines: 2,
    }, checker, project);
    expect(grep).toMatchObject({ content: 'src/a.ts:1:ok', numLines: 1 });

    expect(filterClaudeSearchToolResponse('Glob', { filenames: ['src/a.ts'], numFiles: 1 }, checker, project)).toBeNull();
    expect(filterClaudeSearchToolResponse('Read', { filenames: ['secrets/x'] }, checker, project)).toBeNull();
  });

  it('builds the Pi result filter for search / list tools only', () => {
    const filter = buildPiIgnoreResultFilter('Grep', { pattern: 'x' }, ctx());
    expect(filter).toMatchObject({ kind: 'grep', baseDir: project });
    expect(filter?.snapshot.sources[0]?.label).toBe('.nexgileignore');
    expect(buildPiIgnoreResultFilter('Ls', { path: 'src' }, ctx())).toMatchObject({ kind: 'entries', baseDir: join(project, 'src') });
    expect(buildPiIgnoreResultFilter('Find', { pattern: '*.ts' }, ctx())).toMatchObject({ kind: 'paths' });
    expect(buildPiIgnoreResultFilter('Grep', { pattern: 'x', path: 'src/a.ts' }, ctx())).toMatchObject({ baseDir: join(project, 'src') });
    expect(buildPiIgnoreResultFilter('Read', { path: 'src/a.ts' }, ctx())).toBeUndefined();
  });
});

describe('runPreToolUseChecks (both backends share it)', () => {
  const input = (toolName: string, toolInput: Record<string, unknown>): PreToolUseInput => ({
    toolName,
    input: toolInput,
    sessionId: 'ignore-guard-test',
    permissionMode: 'allow-all',
    workspaceRootPath: workspace,
    workspaceId: 'ws',
    workingDirectory: project,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: {
      isCommandWhitelisted: () => false,
      getBaseCommand: (command: string) => command.split(' ')[0] ?? '',
      isDomainWhitelisted: () => false,
    },
  });

  it('blocks a Read of a path excluded by the project .nexgileignore (KR-103)', () => {
    const result = runPreToolUseChecks(input('Read', { path: 'secrets/token.txt' }));
    expect(result.type).toBe('block');
    expect(result.type === 'block' && result.reason).toContain('excluded by .nexgileignore');
  });

  it('allows a Read of a normal file', () => {
    const result = runPreToolUseChecks(input('Read', { file_path: join(project, 'src', 'a.ts') }));
    expect(result.type).not.toBe('block');
  });
});
