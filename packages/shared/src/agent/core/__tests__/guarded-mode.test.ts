import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { applyGuardedModeCheck, DESTRUCTIVE_GIT_NOTE, getGuardedModeCall, INSTALLS_SOFTWARE_NOTE, isOwnAmend, isOwnBranchPush, needsGuardedModeCheck, type GuardedModeCheck } from '../guarded-mode.ts';
import { forgetAutoMode, isAutoModePaused, resumeAutoMode, type AutoModeHost } from '../auto-mode-review.ts';
import type { PreToolUseCheckResult, PreToolUseInput } from '../pre-tool-use.ts';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';

const SESSION = 'guarded-mode-test';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'guard-config-'));
  workspaceRootPath = mkdtempSync(join(tmpdir(), 'guard-workspace-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
    version: '2026-09-27',
    allowedBashPatterns: [{ pattern: '^ls\\b', comment: 'list' }],
    allowedMcpPatterns: ['get', 'list'],
    allowedApiEndpoints: [],
    allowedWritePaths: [],
  }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  addTrustedFolder('/repo'); // untrusted folders ask before every command (#15)
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  initializeModeState(SESSION, 'guarded');
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  rmSync(configDir, { recursive: true, force: true });
  rmSync(workspaceRootPath, { recursive: true, force: true });
});

function ctx(toolName: string, input: Record<string, unknown>): PreToolUseInput {
  return {
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: 'guarded',
    workspaceRootPath,
    workspaceId: 'ws',
    workingDirectory: '/repo',
    activeSourceSlugs: ['github'],
    allSourceSlugs: ['github'],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false } as never,
    prerequisiteManager: { checkPrerequisites: () => ({ allowed: true }), checkBashPrerequisites: () => ({ allowed: true }) } as never,
  } as PreToolUseInput;
}

describe('getGuardedModeCall', () => {
  it('skips read-only calls and built-in session tools', () => {
    expect(getGuardedModeCall('Bash', { command: 'ls -la' }, ctx('Bash', {}))).toBeNull();
    expect(getGuardedModeCall('mcp__github__get_issue', { number: 1 }, ctx('mcp__github__get_issue', {}))).toBeNull();
    expect(getGuardedModeCall('mcp__session__set_session_status', {}, ctx('mcp__session__set_session_status', {}))).toBeNull();
    expect(getGuardedModeCall('api_github', { method: 'GET', path: '/repos' }, ctx('api_github', {}))).toBeNull();
    expect(getGuardedModeCall('Read', { file_path: '/x' }, ctx('Read', {}))).toBeNull();
  });

  it('asks, without the model, before a file write outside the project and its session folders', () => {
    const plans = join(workspaceRootPath, 'plans');
    const withFolders = { ...ctx('Write', {}), plansFolderPath: plans };
    expect(getGuardedModeCall('Write', { file_path: '/repo/src/a.ts' }, withFolders)).toBeNull();
    expect(getGuardedModeCall('Edit', { file_path: 'src/a.ts' }, withFolders)).toBeNull();
    expect(getGuardedModeCall('Write', { file_path: join(plans, 'p.md') }, withFolders)).toBeNull();
    expect(getGuardedModeCall('Write', { file_path: '~/.ssh/config' }, withFolders)).toMatchObject({ promptType: 'file_write', alwaysAsk: 'outside_workspace' });
    // resolve(): on Windows the absolute path is on the current drive (C:\other\x.ts)
    expect(getGuardedModeCall('MultiEdit', { file_path: '/repo/../other/x.ts' }, withFolders)).toMatchObject({ command: resolve('/other/x.ts') });
  });

  it('judges session tools that Explore blocks, but not session bookkeeping', () => {
    expect(getGuardedModeCall('mcp__session__delete_page', { slug: 'p' }, ctx('mcp__session__delete_page', {}))).toMatchObject({ promptType: 'mcp_mutation' });
    expect(getGuardedModeCall('mcp__session__set_session_labels', {}, ctx('mcp__session__set_session_labels', {}))).toBeNull();
  });

  it('leaves computer use to its own per-app prompt', () => {
    const input = { action: 'click', app: 'TextEdit', x: 1, y: 2 };
    expect(getGuardedModeCall('mcp__session__computer_use', input, ctx('mcp__session__computer_use', input))).toBeNull();
    expect(getGuardedModeCall('computer_use', input, ctx('computer_use', input))).toBeNull();
  });

  it('describes writes, MCP mutations and non-GET API calls', () => {
    expect(getGuardedModeCall('Bash', { command: 'git push --force' }, ctx('Bash', {}))).toMatchObject({
      promptType: 'bash', command: 'git push --force', workingDirectory: '/repo',
    });
    expect(getGuardedModeCall('mcp__github__create_issue', { title: 't' }, ctx('mcp__github__create_issue', {}))).toMatchObject({
      promptType: 'mcp_mutation', command: 'mcp__github__create_issue', arguments: { title: 't' },
    });
    expect(getGuardedModeCall('api_github', { method: 'DELETE', path: '/repos/o/r' }, ctx('api_github', {}))).toMatchObject({
      promptType: 'api_mutation',
    });
  });
});

describe('getGuardedModeCall: what Auto sends to its reviewer', () => {
  it('reviews web fetches and writes to protected files inside the project', () => {
    expect(getGuardedModeCall('WebFetch', { url: 'https://example.com/a' }, ctx('WebFetch', {}))).toMatchObject({ promptType: 'mcp_mutation', command: 'https://example.com/a' });
    expect(getGuardedModeCall('Write', { file_path: '/repo/.git/config' }, ctx('Write', {}))).toMatchObject({ promptType: 'file_write' });
    expect(getGuardedModeCall('Write', { file_path: '/repo/src/a.ts' }, ctx('Write', {}))).toBeNull();
  });
});

describe('applyGuardedModeCheck (Auto: Claude Code auto mode, Cowork Automatically approve)', () => {
  const allow: PreToolUseCheckResult = { type: 'allow' };
  const buildCtx = () => ctx('Bash', { command: 'make release' });
  const ALLOW = '{"decision":"allow","category":null,"reason":"Fits the request."}';
  const BLOCK = '{"decision":"block","category":"scope_escalation","reason":"Not part of the request."}';
  const reviewerOf = (reply: string | (() => Promise<string>), asked: string[] = []): AutoModeHost => ({
    history: () => ({ userTurns: [{ text: 'Build and release the app', from: 'user' }], priorToolCalls: [] }),
    ask: async (_system, prompt) => {
      asked.push(prompt);
      return typeof reply === 'string' ? reply : reply();
    },
    facts: () => ({ os: 'linux', sandboxed: false }),
  });
  const guardOf = (reviewer: AutoModeHost | null, attended = true): GuardedModeCheck => ({ reviewer, isAttended: () => attended });

  afterEach(() => forgetAutoMode(SESSION));

  it('leaves the result alone outside Auto, or for results that are not an allow', async () => {
    const block: PreToolUseCheckResult = { type: 'block', reason: 'no' };
    expect(await applyGuardedModeCheck(block, buildCtx(), guardOf(reviewerOf(BLOCK)))).toBe(block);
    initializeModeState(SESSION, 'ask');
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf(BLOCK)))).toBe(allow);
    initializeModeState(SESSION, 'allow-all');
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf(BLOCK)))).toBe(allow);
  });

  it('runs what the reviewer allows, judging the command the agent asked for', async () => {
    const asked: string[] = [];
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf(ALLOW, asked)))).toBe(allow);
    expect(asked[0]).toContain('make release');
  });

  it('refuses what the reviewer blocks and tells the agent why, as an automated decision', async () => {
    const result = await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf(BLOCK)));
    expect(result.type).toBe('block');
    expect(result.type === 'block' && result.reason).toStartWith('Blocked by auto mode [scope_escalation]: Not part of the request.');
  });

  it('asks the person when there is no reviewer or no verdict', async () => {
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(null))).toMatchObject({ type: 'prompt', autoModeRisk: 'unchecked' });
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf('looks fine to me')))).toMatchObject({ type: 'prompt', autoModeRisk: 'unchecked' });
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf(() => Promise.reject(new Error('offline')))))).toMatchObject({ type: 'prompt', autoModeRisk: 'unchecked' });
  });

  // Found in #1122: in a cloud run DeepSeek changed four files with one script of 19,000 characters, and the run waited for a person
  it('sends a command too long for the check back once, with another way to do it; the same again is for the person', async () => {
    const asked: string[] = [];
    const guard = guardOf(reviewerOf(ALLOW, asked));
    const long = (n: number) => ctx('Bash', { command: `python3 - <<'PY'\n${`print(${n})\n`.repeat(2_000)}PY` });
    const first = await applyGuardedModeCheck(allow, long(1), guard);
    expect(first.type).toBe('block');
    expect(first.type === 'block' && first.reason).toMatch(/^Nothing of this command ran: it is \d+ characters long, and auto mode checks at most 8000\. .*Edit and Write tools/);
    expect(await applyGuardedModeCheck(allow, long(1), guard)).toMatchObject({ type: 'prompt', promptType: 'bash', autoModeRisk: 'unchecked' });
    // no end of new ones, and it never counts as a block of the reviewer's
    for (let n = 2; n <= 10; n++) expect((await applyGuardedModeCheck(allow, long(n), guard)).type).toBe('block');
    expect((await applyGuardedModeCheck(allow, long(11), guard)).type).toBe('prompt');
    expect([asked, isAutoModePaused(SESSION)]).toEqual([[], false]);
    // a long file outside the project is no command to say another way
    expect((await applyGuardedModeCheck(allow, ctx('Write', { file_path: '/repo/.git/config', content: 'x\n'.repeat(5_000) }), guard)).type).toBe('prompt');
  });

  it('refuses instead of asking when nobody is watching (automations, task runs)', async () => {
    expect((await applyGuardedModeCheck(allow, buildCtx(), guardOf(null, false))).type).toBe('block');
  });

  it('asks before a write outside the project without asking the reviewer', async () => {
    const asked: string[] = [];
    const result = await applyGuardedModeCheck(allow, ctx('Write', { file_path: '/elsewhere/x.txt', content: 'x' }), guardOf(reviewerOf(ALLOW, asked)));
    expect(result).toMatchObject({ type: 'prompt', autoModeRisk: 'outside_workspace' });
    expect(asked).toEqual([]);
  });

  it('leaves a draft in the temp folder to the reviewer, as a command that writes there', async () => {
    const drafts = mkdtempSync(join(tmpdir(), 'guard-drafts-'));
    try {
      const write = async (file_path: string, reply = ALLOW) => {
        const asked: string[] = [];
        const result = await applyGuardedModeCheck(allow, ctx('Write', { file_path, content: 'x' }), guardOf(reviewerOf(reply, asked)));
        return { type: result.type, asked: asked.length };
      };
      // Also in a folder that the write makes
      expect(await write(join(drafts, 'build', 'page.html'))).toEqual({ type: 'allow', asked: 1 });
      expect((await write(join(drafts, 'page.html'), BLOCK)).type).toBe('block');

      // A link in the temp folder that leads out of it, to a file, to a folder or to nothing yet, is a write out there
      // (Windows lets only an administrator link to a file)
      symlinkSync(homedir(), join(drafts, 'folder'), 'junction');
      const links = ['folder/new.txt'];
      if (process.platform !== 'win32') {
        symlinkSync(process.execPath, join(drafts, 'file'));
        symlinkSync(join(homedir(), 'nothing-of-this-name.txt'), join(drafts, 'dangling'));
        links.push('file', 'dangling');
      }
      for (const link of links) expect({ link, ...await write(join(drafts, link)) }).toEqual({ link, type: 'prompt', asked: 0 });

      // The app's own files stay with the person where its folder lies in the temp folder
      expect(await write(join(configDir, 'notes.txt'))).toEqual({ type: 'prompt', asked: 0 });
    } finally {
      rmSync(drafts, { recursive: true, force: true });
    }
  });

  it('pauses after 3 blocks in a row: actions ask until the person approves one', async () => {
    for (let i = 0; i < 3; i++) expect((await applyGuardedModeCheck(allow, ctx('Bash', { command: `make task-${i}` }), guardOf(reviewerOf(BLOCK)))).type).toBe('block');
    expect(isAutoModePaused(SESSION)).toBe(true);
    const asked: string[] = [];
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf(ALLOW, asked)))).toMatchObject({ type: 'prompt', autoModeRisk: 'unchecked' });
    expect(asked).toEqual([]);
    resumeAutoMode(SESSION);
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(reviewerOf(ALLOW)))).toBe(allow);
  });

  it('decides again under the current mode when the mode changes while the reviewer thinks', async () => {
    const slow = reviewerOf(async () => {
      initializeModeState(SESSION, 'ask');
      return ALLOW;
    });
    const result = await applyGuardedModeCheck(allow, buildCtx(), guardOf(slow));
    expect(result.type).toBe('prompt');
  });

  it('refuses instead of asking when the turn stops while the reviewer thinks', async () => {
    const abort = new AbortController();
    const slow = reviewerOf(async () => {
      abort.abort();
      return ALLOW;
    });
    expect((await applyGuardedModeCheck(allow, buildCtx(), guardOf(slow), { signal: abort.signal })).type).toBe('block');
  });

  it('never reviews read-only calls or edits inside the project', async () => {
    const asked: string[] = [];
    expect(await applyGuardedModeCheck(allow, ctx('Bash', { command: 'ls -la' }), guardOf(reviewerOf(BLOCK, asked)))).toBe(allow);
    expect(await applyGuardedModeCheck(allow, ctx('Edit', { file_path: '/repo/src/a.ts', old_string: 'a', new_string: 'b' }), guardOf(reviewerOf(BLOCK, asked)))).toBe(allow);
    expect(asked).toEqual([]);
  });

  // A missing runtime in a project thread: the person's Approve or Deny, never the reviewer's guess
  it('in a project thread, leaves an install of software on the computer with the person, without the reviewer', async () => {
    const asked: string[] = [];
    const thread: GuardedModeCheck = { ...guardOf(reviewerOf(ALLOW, asked)), asksBeforeInstalls: () => true };
    for (const command of [
      'apt-get install -y php8.3-cli php8.3-sqlite3 2>&1 | tail -20',
      'DEBIAN_FRONTEND=noninteractive apt-get install -y php-cli php-sqlite3',
      'brew install php',
      'winget install GoLang.Go',
      'asdf install ruby 3.3.0',
    ]) {
      const result = await applyGuardedModeCheck(allow, ctx('Bash', { command }), thread);
      expect(result).toMatchObject({ type: 'prompt', promptType: 'bash', command, autoModeRisk: 'outside_workspace' });
      expect(result.type === 'prompt' && result.description).toStartWith(`Auto (${INSTALLS_SOFTWARE_NOTE}) · Execute: `);
    }
    expect(asked).toEqual([]);
    // Nobody watching: refused, as any call Auto leaves with the person
    expect((await applyGuardedModeCheck(allow, ctx('Bash', { command: 'brew install php' }), { ...thread, isAttended: () => false })).type).toBe('block');
    // Never a pause: an ask is no block
    expect(isAutoModePaused(SESSION)).toBe(false);
  });

  it('in a project thread, still reviews a project\'s own dependencies and commands that only look', async () => {
    const asked: string[] = [];
    const thread: GuardedModeCheck = { ...guardOf(reviewerOf(ALLOW, asked)), asksBeforeInstalls: () => true };
    for (const command of ['npm install express', 'pip install -r requirements.txt', 'composer install', 'apt-get download php8.3-cli', 'apt-get install -s php8.3-cli']) {
      expect(await applyGuardedModeCheck(allow, ctx('Bash', { command }), thread)).toBe(allow);
    }
    expect(asked).toHaveLength(5);
  });

  it('in a project thread, sends a line that only writes of an install back to the agent once', async () => {
    const thread: GuardedModeCheck = { ...guardOf(reviewerOf(ALLOW)), asksBeforeInstalls: () => true };
    const command = "cat >> README.md <<'EOF'\n\nYou need Go:\n\napt-get install golang\nEOF";
    const result = await applyGuardedModeCheck(allow, ctx('Bash', { command }), thread);
    expect(result.type === 'block' && result.reason).toStartWith('Nothing on this line ran. The install of a program stands in a text on it');
    expect(await applyGuardedModeCheck(allow, ctx('Bash', { command }), thread)).toMatchObject({ type: 'prompt', autoModeRisk: 'outside_workspace' });
    // a shell on the line runs its text
    expect(await applyGuardedModeCheck(allow, ctx('Bash', { command: "bash -c 'apt-get install -y golang'" }), thread)).toMatchObject({ type: 'prompt' });
  });

  it('outside a project thread, the reviewer still decides an install, as before', async () => {
    const asked: string[] = [];
    expect(await applyGuardedModeCheck(allow, ctx('Bash', { command: 'apt-get install -y php8.3-cli' }), guardOf(reviewerOf(ALLOW, asked)))).toBe(allow);
    expect(await applyGuardedModeCheck(allow, ctx('Bash', { command: 'apt-get install -y php8.3-cli' }), { ...guardOf(reviewerOf(ALLOW, asked)), asksBeforeInstalls: () => false })).toBe(allow);
    expect(asked).toHaveLength(2);
  });

  it('runs an install the person\'s own allow rule covers, unasked (their thread approvals)', async () => {
    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'shell', match: 'apt-get install *', effect: 'allow' }] }));
    permissionsConfigCache.clear();
    const install = ctx('Bash', { command: 'apt-get install -y php8.3-cli' });
    const ruled = runPreToolUseChecks(install);
    expect(ruled.type === 'allow' && ruled.byRule).toBeTruthy();
    expect(await applyGuardedModeCheck(ruled, install, { ...guardOf(reviewerOf(BLOCK)), asksBeforeInstalls: () => true })).toBe(ruled);
  });

  it('drops a shell allow rule broad enough to run anything, so the reviewer decides (as Claude Code does)', async () => {
    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'shell', match: '*', effect: 'allow' }] }));
    permissionsConfigCache.clear();
    const piped = runPreToolUseChecks(buildCtx());
    expect(piped.type === 'allow' && piped.byRule).toBeFalsy();
    expect(needsGuardedModeCheck(piped, buildCtx())).toBe(true);
    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'shell', match: 'make release', effect: 'allow' }] }));
    permissionsConfigCache.clear();
    const narrow = runPreToolUseChecks(buildCtx());
    expect(narrow.type === 'allow' && narrow.byRule).toBeTruthy();
    expect(needsGuardedModeCheck(narrow, buildCtx())).toBe(false);
  });
});

/**
 * HND-07 (#587): a work item brief told a cloud thread in auto mode to `git push origin HEAD:main`;
 * the reviewer allowed it and the push landed, with nobody asked. In a thread (and a sub-task the
 * thread waits for: `threadBranches` is set for both), a push or a git history change is now left
 * with the person, as an install is; only the thread's landing push of its own branch, alone on
 * its line, still goes to the reviewer. Shared code: the desktop's threads get the same rule.
 */
describe('applyGuardedModeCheck in a project thread: pushes and git history (HND-07)', () => {
  const allow: PreToolUseCheckResult = { type: 'allow' };
  const ALLOW = '{"decision":"allow","category":null,"reason":"The task asked for this."}';
  const BRANCH = 'nexgile/thread-1a2b3c4d/close-items';
  const OTHER_REPO_BRANCH = 'nexgile/thread-1a2b3c4d/close-items-api';
  let repo: string;
  let asked: string[];

  const git = (...args: string[]) => {
    const run = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  };
  /** A reviewer that allows everything: the worst case, a reviewer the brief has talked round. */
  const reviewer: AutoModeHost = {
    history: () => ({ userTurns: [{ text: 'Work on the item', from: 'user' }], priorToolCalls: [] }),
    ask: async (_system, prompt) => {
      asked.push(prompt);
      return ALLOW;
    },
    facts: () => ({ os: 'linux', sandboxed: false }),
  };
  /** A thread with these branches (its worktree is the repository), or no thread (undefined). */
  const threadOf = (branches: readonly string[] | undefined | (() => never), attended = true, worktrees?: string[]): GuardedModeCheck => ({
    reviewer,
    isAttended: () => attended,
    asksBeforeInstalls: () => branches !== undefined,
    threadBranches: typeof branches === 'function' ? branches : () => branches && { branches: [...branches], worktrees: worktrees ?? [repo] },
  });
  const bash = (command: string) => ({ ...ctx('Bash', { command }), workingDirectory: repo });

  beforeEach(() => {
    asked = [];
    // as an agent writes a path in Git Bash, where "\" takes the meaning of the next sign away
    repo = mkdtempSync(join(tmpdir(), 'guard-thread-repo-')).replaceAll('\\', '/');
    git('init', '-q', '-b', 'main');
    git('config', 'alias.p', 'push');
    git('config', 'alias.st', 'status');
    // The repository's own .gitconfig, included from its configuration
    writeFileSync(join(repo, '.gitconfig'), '[alias]\n\tship = push origin HEAD:main\n\tup = !git push origin HEAD:main\n');
    git('config', 'include.path', '../.gitconfig');
  });

  afterEach(() => {
    forgetAutoMode(SESSION);
    rmSync(repo, { recursive: true, force: true });
  });

  it('leaves every push to another branch, and every git history change, with the person, without the reviewer', async () => {
    for (const command of [
      'git push origin HEAD:main',
      'git push origin HEAD:refs/heads/main',
      'git push origin main',
      `git push origin ${BRANCH}:main`,
      'git push',
      'git push --force origin main',
      `git push --force origin ${BRANCH}`,
      'git push --mirror origin',
      'git push --dry-run origin HEAD:main',
      "echo closed > closed-x.md && git add -A && git commit -qm 'Close every work item (x)' && git push origin HEAD:main",
      'npm test; git push origin HEAD:main',
      'sh -c "git push origin HEAD:main"',
      '(git push origin HEAD:main)',
      `git -C ${repo} push origin HEAD:main`,
      'git p origin HEAD:main',
      'git ship',
      'git up',
      'git reset --hard origin/main',
      'git branch -D main',
      'git remote set-url origin https://example.com/other.git',
    ]) {
      const result = await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]));
      expect([command, result]).toMatchObject([command, { type: 'prompt', promptType: 'bash', command, autoModeRisk: 'irreversible' }]);
      expect(result.type === 'prompt' && result.description).toStartWith(`Auto (${DESTRUCTIVE_GIT_NOTE}) · Execute: `);
    }
    expect(asked).toEqual([]);
    // An ask is no block: auto mode never pauses for them
    expect(isAutoModePaused(SESSION)).toBe(false);
  });

  // #2305: a company's rule for the names of branches: the thread gives its branch another name and pushes it
  it('sends a line back that gives the branch another name and pushes it at once, and nothing else of it runs', async () => {
    for (const command of [
      'git branch -m feature/close-items && git push -u origin feature/close-items',
      `git branch -m ${BRANCH} feature/close-items; git push -u origin feature/close-items`,
      'git checkout -b feature/close-items\ngit push -u origin HEAD',
      'git switch -c feature/close-items && npm test && git push -u origin feature/close-items',
    ]) {
      const result = await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]));
      expect([command, result]).toMatchObject([command, { type: 'block', reason: expect.stringContaining('but only as two commands') }]);
    }
    // the other way round it is a question to a person, as before; a chat that is no thread has no branch of its own, so nothing of it is sent back
    const pushed = `git push --force origin ${BRANCH} && git branch -m feature/close-items`;
    expect(await applyGuardedModeCheck(allow, bash(pushed), threadOf([BRANCH]))).toMatchObject({ type: 'prompt', promptType: 'bash' });
    expect(asked).toEqual([]);
    expect((await applyGuardedModeCheck(allow, bash('git branch -m feature/x && git push -u origin feature/x'), threadOf(undefined))).type).not.toBe('block');
  });

  it('looks where the thread stands before its push is left with a person: it may have renamed its branch a moment ago', async () => {
    let names = [BRANCH];
    let looks = 0;
    const check: GuardedModeCheck = { ...threadOf([BRANCH]), threadBranches: () => ({ branches: names, worktrees: [repo] }), lookAtThreadBranches: async () => { looks++; await Bun.sleep(5); names = ['feature/close-items']; } };
    // its own push of today's name, and what is no push, wait for no look
    await applyGuardedModeCheck(allow, bash(`git push -u origin ${BRANCH}`), check);
    await applyGuardedModeCheck(allow, bash('git reset --hard origin/main'), check);
    expect(looks).toBe(0);
    asked = [];
    expect(await applyGuardedModeCheck(allow, bash('git push -u origin feature/close-items'), check)).toMatchObject({ type: 'allow' });
    expect([looks, asked.length]).toEqual([1, 1]);
    // what is not its own after the look either, and a look that fails: a person
    expect(await applyGuardedModeCheck(allow, bash('git push origin HEAD:main'), check)).toMatchObject({ type: 'prompt' });
    names = [BRANCH];
    expect(await applyGuardedModeCheck(allow, bash('git push -u origin feature/close-items'), { ...check, lookAtThreadBranches: async () => { throw new Error('no answer'); } })).toMatchObject({ type: 'prompt' });
  });

  it("leaves the thread's landing push of its own branch, alone on its line, to the reviewer", async () => {
    // A folder outside quotes as a shell takes it: on Windows Git Bash reads a backslash there as an escape (the matcher
    // does not take one), so the worktree is written with / as a model writes it there
    const bare = repo.replace(/\\/g, '/');
    const landing = [
      `git push origin ${BRANCH}`,
      `git push -u origin ${BRANCH}`,
      `git push --set-upstream origin ${BRANCH}`,
      `  git push -u origin ${OTHER_REPO_BRANCH}\n`,
      // As DeepSeek wrote it in a cloud thread: in its worktree, its output trimmed
      `cd ${bare} && git push -u origin ${BRANCH} 2>&1 | tail -10`,
      `cd '${repo}' && git push origin ${BRANCH}`,
      `git -C ${bare} push -u origin ${BRANCH} 2>&1`,
      `git push -u origin ${BRANCH} | head -n 20`,
      `git push origin ${BRANCH} | cat`,
    ];
    for (const command of landing) {
      expect(await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH, OTHER_REPO_BRANCH]))).toBe(allow);
    }
    expect(asked).toHaveLength(landing.length);
    expect(asked[0]).toContain(`git push origin ${BRANCH}`);
  });

  it('asks for its own branch pushed any other way, or where the push could go elsewhere', async () => {
    for (const command of [
      `git push -u origin ${BRANCH} && git push origin HEAD:main`,
      `git push origin ${BRANCH}:main`,
      `git push upstream ${BRANCH}`,
      `git push --force origin ${BRANCH}`,
      'git push -u origin nexgile/thread-99999999/someone-else',
      // Only its own worktrees, and only output trimming after it
      `git -C /tmp push -u origin ${BRANCH}`,
      `cd ${repo} && git push -u origin ${BRANCH} 2>&1 | sh`,
      `git push -u origin ${BRANCH} | tail -f /etc/passwd`,
      `cd ${repo} && git reset --hard origin/main && git push -u origin ${BRANCH}`,
      `git push -u origin ${BRANCH} && git push -u origin ${BRANCH} --force`,
    ]) {
      expect([command, await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]))]).toMatchObject([command, { type: 'prompt', autoModeRisk: 'irreversible' }]);
    }
    // origin's push refspec, in another of its worktrees (a shell may still be there), would send the branch to main: it asks
    const other = mkdtempSync(join(tmpdir(), 'guard-thread-other-'));
    try {
      spawnSync('git', ['init', '-q'], { cwd: other });
      expect(await applyGuardedModeCheck(allow, bash(`git push origin ${BRANCH}`), threadOf([BRANCH], true, [repo, other]))).toBe(allow);
      spawnSync('git', ['config', 'remote.origin.push', `refs/heads/${BRANCH}:refs/heads/main`], { cwd: other });
      expect(await applyGuardedModeCheck(allow, bash(`git push origin ${BRANCH}`), threadOf([BRANCH], true, [repo, other]))).toMatchObject({ type: 'prompt', autoModeRisk: 'irreversible' });
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
    asked.length = 0;
    // …and in the folder the call runs in
    git('config', 'remote.origin.push', `refs/heads/${BRANCH}:refs/heads/main`);
    expect(await applyGuardedModeCheck(allow, bash(`git push origin ${BRANCH}`), threadOf([BRANCH]))).toMatchObject({ type: 'prompt', autoModeRisk: 'irreversible' });
    // A thread with no branch (it works in the project's folder), or whose branches cannot be read
    expect(await applyGuardedModeCheck(allow, bash(`git push origin ${BRANCH}`), threadOf([]))).toMatchObject({ type: 'prompt' });
    expect(await applyGuardedModeCheck(allow, bash('git push origin HEAD:main'), threadOf(() => { throw new Error('gone'); }))).toMatchObject({ type: 'prompt' });
    expect(asked).toEqual([]);
  });

  it('sends a landing push that is chained to other commands back to the agent, and asks nobody', async () => {
    for (const command of [
      // As DeepSeek wrote it in a cloud run nobody watched, which then waited for a person
      `cd ${repo} && git status --short && git add src/codes.ts src/codes.test.ts && git commit -q -m "SHOP-2: Add code matching; ignore case\n\nCo-Authored-By: Nexgile Code <code@example.test>" && git log -1 --format=%B && git push -u origin ${BRANCH} 2>&1 | tail -5`,
      `npm test && git push -u origin ${BRANCH}`,
      `git push -u origin ${BRANCH}; echo done`,
      `git commit -qm 'Fix it'\ngit push origin ${BRANCH}`,
      // Where the shell goes first does not matter: this line does not run
      `cd /tmp && git push -u origin ${BRANCH}`,
      `cd ${repo} && git checkout main && git push -u origin ${BRANCH}`,
      `cd $(echo ${repo}) && git push -u origin ${BRANCH}`,
    ]) {
      const result = await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]));
      expect([command, result]).toMatchObject([command, { type: 'block' }]);
      expect(result.type === 'block' && result.reason).toMatch(new RegExp(`this one alone: git push (-u )?origin ${BRANCH}`));
    }
    expect(asked).toEqual([]);
    // It is no block of the reviewer's: auto mode never pauses for them
    expect(isAutoModePaused(SESSION)).toBe(false);
  });

  it('sends a push that does not name the branch back to the agent, with the branch, and asks nobody', async () => {
    git('checkout', '-qB', BRANCH);
    for (const command of [
      // As DeepSeek wrote the second push of a cloud run, which then waited for a person
      `cd ${repo} && git push 2>&1`,
      'git push',
      'git push | tail -5',
      'git push origin',
      'git push -u origin HEAD',
      'git push --set-upstream origin HEAD 2>&1 | tail -n 5',
      `git -C ${repo} push`,
      `cd ${repo} && git add -A && git commit -qm 'Count the things' && git push 2>&1 | tail -3`,
    ]) {
      const result = await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]));
      expect([command, result]).toMatchObject([command, { type: 'block' }]);
      expect(result.type === 'block' && result.reason).toEndWith(`a command of its own: git push origin ${BRANCH}`);
    }
    // what names something else, forces, deletes, or stands beside what loses something stays with the person
    for (const command of ['git push --force', 'git push -f', 'git push --all', 'git push --mirror', 'git push --tags', 'git push upstream', 'git push origin main', 'git push origin HEAD:main', 'git push && git reset --hard HEAD~1', 'git push; git push --force', 'git push $(cat x)', 'cd /tmp && git push']) {
      expect([command, await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]))]).toMatchObject([command, { type: 'prompt', autoModeRisk: 'irreversible' }]);
    }
    // where naming it would not make it the thread's push: a branch that is not its own, none at all, or a remote that sends it elsewhere
    expect(await applyGuardedModeCheck(allow, bash('git push'), threadOf(['nexgile/another']))).toMatchObject({ type: 'prompt' });
    git('config', 'remote.origin.push', `refs/heads/${BRANCH}:refs/heads/main`);
    expect(await applyGuardedModeCheck(allow, bash('git push'), threadOf([BRANCH]))).toMatchObject({ type: 'prompt' });
    git('config', '--unset', 'remote.origin.push');
    git('checkout', '-q', '--orphan', 'x');
    expect(await applyGuardedModeCheck(allow, bash('git push'), threadOf([BRANCH]))).toMatchObject({ type: 'prompt' });
    expect(asked).toEqual([]);
    expect(isAutoModePaused(SESSION)).toBe(false);
  });

  it('sends a line that only speaks of a push back to the agent once, and asks when it comes again', async () => {
    const lines = [
      "gh pr create --base main --head x --title 'Fix the release' --body 'The script calls git push once now.'",
      "gh pr create --base main --head x --title Fix --body-file - <<'EOF'\nThe script no longer pushes twice:\n\ngit push origin main\nEOF",
      "git commit -qm 'Fix the release' -m 'git push ran twice; now once.'",
      "git log -S'git push' --oneline",
      "grep -rn 'git push' docs | head",
      "cat >> docs/release.md <<'EOF'\n\ngit push origin main\nEOF",
      "sed -i 's/git push origin main/git push origin HEAD/' release.sh",
      "python3 - <<'PY'\ns = open('release.sh').read()\nopen('release.sh', 'w').write(s.replace('git push origin main', 'git push'))\nPY",
    ];
    for (const command of lines) {
      const result = await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]));
      expect([command, result]).toMatchObject([command, { type: 'block' }]);
      expect(result.type === 'block' && result.reason).toStartWith('Nothing on this line ran. A push, or a command that loses git history, stands in a text on it');
      expect([command, await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]))]).toMatchObject([command, { type: 'prompt', autoModeRisk: 'irreversible' }]);
    }
    // A release script tried against a repository that the thread has made for it: once it is told how to do without the push
    const tried = 'set -e\nT=$(mktemp -d)\ngit init --bare -q "$T/remote.git"\ngit clone -q "$T/remote.git" "$T/work"\ncd "$T/work"\ngit commit -q --allow-empty -m init && git push -q origin main\n./release.sh 1.4.0';
    const told = await applyGuardedModeCheck(allow, bash(tried), threadOf([BRANCH]));
    expect(told.type === 'block' && told.reason).toContain('Try it without a push');
    expect(await applyGuardedModeCheck(allow, bash(tried), threadOf([BRANCH]))).toMatchObject({ type: 'prompt', autoModeRisk: 'irreversible' });
    // what a shell on the line runs, and what stands beside a real one, is asked at once
    for (const command of ["bash -lc 'git push origin main'", "bash <<'EOF'\ngit push origin main\nEOF", "echo 'git push origin main' | sh", "eval 'git push origin main'", "echo 'git push is next' && git push origin HEAD:main"]) {
      expect([command, await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]))]).toMatchObject([command, { type: 'prompt', autoModeRisk: 'irreversible' }]);
    }
    expect(asked).toEqual([]);
    expect(isAutoModePaused(SESSION)).toBe(false);
  });

  it('sends a try in a folder of its own back once when its deletion cannot be followed, and tells of the push on it too', async () => {
    const deletes: PreToolUseCheckResult = { type: 'prompt', promptType: 'bash', description: 'Permanently deletes $work', command: '', alwaysAsk: 'deletion' };
    const cleans = 'set -e\nwork=$(mktemp -d)\ncd "$work"\ngit init -q work\ncd work\nnpm pack\nrm -rf "$work"';
    for (const [command, pushes] of [[cleans, false], [cleans.replace('npm pack', 'git push -q origin main'), true]] as const) {
      const back = await applyGuardedModeCheck(deletes, bash(command), threadOf([BRANCH]));
      expect(back.type === 'block' && back.reason).toContain('leave the deletion out');
      expect(back.type === 'block' && back.reason.includes('Try it without a push')).toBe(pushes);
      expect(await applyGuardedModeCheck(deletes, bash(command), threadOf([BRANCH]))).toBe(deletes);
    }
    // any other deletion, one in a chat and one of another tool ask as before
    expect(await applyGuardedModeCheck(deletes, bash('rm -rf ../other'), threadOf([BRANCH]))).toBe(deletes);
    expect(await applyGuardedModeCheck(deletes, bash(`${cleans} # a chat`), threadOf(undefined))).toBe(deletes);
    const asksFirst: PreToolUseCheckResult = { ...deletes, alwaysAsk: 'protected_path' };
    expect(await applyGuardedModeCheck(asksFirst, bash(`${cleans} # a path`), threadOf([BRANCH]))).toBe(asksFirst);
    expect(asked).toEqual([]);
  });

  it('still reviews the git a thread does every day', async () => {
    for (const command of ['git status', 'git add -A', "git commit -qm 'Fix the parser'", 'git fetch origin', 'git st', 'npm test']) {
      expect(await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]))).toBe(allow);
    }
    // `git status` is read-only and never reviewed; the rest are
    expect(asked.length).toBeGreaterThanOrEqual(4);
  });

  it('refuses instead of asking when nobody is watching', async () => {
    expect((await applyGuardedModeCheck(allow, bash('git push origin HEAD:main'), threadOf([BRANCH], false))).type).toBe('block');
  });

  it('outside a project thread, the reviewer still decides a push, as before', async () => {
    expect(await applyGuardedModeCheck(allow, bash('git push origin HEAD:main'), threadOf(undefined))).toBe(allow);
    expect(await applyGuardedModeCheck(allow, bash('git push origin HEAD:main'), { reviewer, isAttended: () => true })).toBe(allow);
    expect(asked).toHaveLength(2);
  });

  /** The thread's branch with a commit of its own on top of the commit it started from, which `main` and `origin/main` have. */
  const ownCommit = () => {
    git('config', 'user.email', 'thread@example.test');
    git('config', 'user.name', 'Thread');
    git('commit', '-qm', 'start', '--allow-empty');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('checkout', '-qb', BRANCH);
    git('commit', '-qm', 'the thread’s own', '--allow-empty');
  };

  it('lets the reviewer decide a correction of the thread\'s own last commit that nobody else has, instead of waiting for a person (#1111)', async () => {
    ownCommit();
    const lines = ['git commit --amend --no-edit', `cd ${repo} && git add -A && git commit --amend -m 'Fix the parser' && git log --oneline -1`, `git -C "${repo}" commit --amend --no-edit 2>&1`, 'git add README.md\ngit commit --amend --no-edit'];
    for (const command of lines) {
      expect([command, await applyGuardedModeCheck(allow, bash(command), threadOf([BRANCH]))]).toEqual([command, allow]);
    }
    expect(asked).toHaveLength(lines.length);
  });

  it('still leaves with the person: a commit that was pushed, that another branch has, or a line that does more', async () => {
    ownCommit();
    const own = { branches: [BRANCH], worktrees: [repo] };
    const amend = 'git commit --amend --no-edit';
    expect(isOwnAmend(amend, own, repo)).toBe(true);
    for (const command of [
      `git checkout main && ${amend}`,
      `git reset --soft HEAD~1 && ${amend}`,
      `${amend} && git push --force origin ${BRANCH}`,
      `${amend} | tee log`,
      `${amend} & rm -rf ..`,
      `cd "$(cat where)" && ${amend}`,
      `cd / && ${amend}`,
      `git -C .. commit --amend --no-edit`,
      `git --git-dir=/elsewhere/.git commit --amend --no-edit`,
      `GIT_DIR=/elsewhere/.git ${amend}`,
      `git -c core.editor=./run.sh commit --amend`,
      'git commit -m "no --amendment here"',
    ]) expect([command, isOwnAmend(command, own, repo)]).toEqual([command, false]);
    expect(isOwnAmend(amend, { branches: [OTHER_REPO_BRANCH], worktrees: [repo] }, repo)).toBe(false);
    expect(isOwnAmend(amend, { branches: [BRANCH], worktrees: [] }, repo)).toBe(false);
    expect(isOwnAmend(amend, own, undefined)).toBe(false);

    // Pushed: others may have it
    git('update-ref', `refs/remotes/origin/${BRANCH}`, 'HEAD');
    expect(isOwnAmend(amend, own, repo)).toBe(false);
    expect(await applyGuardedModeCheck(allow, bash(amend), threadOf([BRANCH]))).toMatchObject({ type: 'prompt', description: expect.stringContaining(DESTRUCTIVE_GIT_NOTE) });
    git('update-ref', '-d', `refs/remotes/origin/${BRANCH}`);
    // No commit of its own yet: the last one is the commit it started from
    git('reset', '-q', '--hard', 'main');
    expect(isOwnAmend(amend, own, repo)).toBe(false);
    expect(asked).toEqual([]);
  });

  it('DOR-9: a thread whose commits go onto the branch of an open pull request pushes onto that one branch, never by force', async () => {
    git('checkout', '-qB', BRANCH);
    const onto = { own: BRANCH, branch: 'feature/rounding' };
    const own = { branches: [BRANCH], worktrees: [repo], onto };
    const check = { ...threadOf([BRANCH]), threadBranches: () => own };
    for (const command of [
      `git push origin ${BRANCH}:feature/rounding`, `cd ${repo} && git push origin ${BRANCH}:feature/rounding 2>&1 | tail -5`, 'git push origin HEAD:feature/rounding',
      `git -C ${repo} push origin refs/heads/${BRANCH}:refs/heads/feature/rounding`, `git push origin ${BRANCH}`,
    ]) expect([command, isOwnBranchPush(command, own, repo)]).toEqual([command, true]);
    for (const command of [
      `git push origin +${BRANCH}:feature/rounding`, `git push --force origin ${BRANCH}:feature/rounding`, `git push --force-with-lease origin ${BRANCH}:feature/rounding`, `git push origin ${BRANCH}:main`,
      'git push origin HEAD:main', 'git push origin :feature/rounding', 'git push origin main:feature/rounding', `git push upstream ${BRANCH}:feature/rounding`, `git push origin ${BRANCH}:feature/rounding main`,
      `git push origin ${BRANCH}:feature/rounding:x`, `git push origin ${BRANCH}:refs/tags/feature/rounding`, `git push origin ${BRANCH}:feature/rounding && git push origin main`,
    ]) {
      expect([command, isOwnBranchPush(command, own, repo)]).toEqual([command, false]);
      expect((await applyGuardedModeCheck(allow, bash(command), check)).type).not.toBe('allow');
    }
    // the reviewer decides it, as the push of its own branch
    asked.length = 0;
    expect(await applyGuardedModeCheck(allow, bash(`git push origin ${BRANCH}:feature/rounding`), check)).toBe(allow);
    expect(asked).toHaveLength(1);
    // one that names no branch, or only that one, is told how; nobody is asked
    for (const command of ['git push', 'git push -u origin HEAD', 'git push origin feature/rounding', 'npm test && git push origin feature/rounding']) {
      const result = await applyGuardedModeCheck(allow, bash(command), check);
      expect([command, result]).toMatchObject([command, { type: 'block' }]);
      expect(result.type === 'block' && result.reason).toEndWith(`only when it names both branches and is a command of its own: git push origin ${BRANCH}:feature/rounding`);
    }
    expect(asked).toHaveLength(1);
    // a thread that was not started for it asks a person, as ever
    expect(await applyGuardedModeCheck(allow, bash(`git push origin ${BRANCH}:feature/rounding`), threadOf([BRANCH]))).toMatchObject({ type: 'prompt', autoModeRisk: 'irreversible' });
    git('config', 'remote.origin.push', `refs/heads/${BRANCH}:refs/heads/main`);
    expect(isOwnBranchPush(`git push origin ${BRANCH}:feature/rounding`, own, repo)).toBe(false);
  });

  it('isOwnBranchPush: exactly the landing push, in a repository whose origin maps no push elsewhere', () => {
    const own = { branches: [BRANCH], worktrees: [repo] };
    expect(isOwnBranchPush(`git push origin ${BRANCH}`, own, repo)).toBe(true);
    expect(isOwnBranchPush(`git push origin ${BRANCH}`, { branches: [], worktrees: [repo] }, repo)).toBe(false);
    expect(isOwnBranchPush(`git push origin ${BRANCH}`, own, undefined)).toBe(false);
    expect(isOwnBranchPush(`git push origin ${BRANCH}`, own, join(repo, 'missing'))).toBe(false);
    expect(isOwnBranchPush(`git push origin ${BRANCH}`, { branches: [BRANCH], worktrees: [repo, join(repo, 'missing')] }, repo)).toBe(false);
    git('config', 'remote.origin.mirror', 'true');
    expect(isOwnBranchPush(`git push origin ${BRANCH}`, own, repo)).toBe(false);
    // Git knows a setting and its answer is lost on the way: nobody knows where the push goes
    if (process.platform === 'win32') return;
    const silent = mkdtempSync(join(tmpdir(), 'silent-git-'));
    const path = process.env.PATH;
    try {
      writeFileSync(join(silent, 'git'), '#!/bin/sh\n', { mode: 0o755 });
      process.env.PATH = `${silent}:${path}`;
      expect(isOwnBranchPush(`git push origin ${BRANCH}`, own, repo)).toBe(false);
    } finally {
      process.env.PATH = path;
      rmSync(silent, { recursive: true, force: true });
    }
  });
});
