/**
 * THR-22 (#163): a thread's **Thread approvals** (Project settings) work as permission rules of its
 * session: edits inside its own folder, the commands listed and a push of its own branch run
 * without asking; merging, force-pushing, deleting a branch and writes outside its folder still
 * ask, and the person's own ask/deny rules still win. Other sessions are not touched.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { mergeSessionScopedToolCallbacks, setThreadApprovals, setThreadReportCallbacks, unregisterSessionScopedToolCallbacks } from '../../session-scoped-tool-callback-registry.ts';
import { threadApprovalRules, threadAutoModeRefusal, threadBackgroundRefusal } from '../thread-approval-rules.ts';
import { applyGuardedModeCheck } from '../guarded-mode.ts';
import { forgetAutoMode, isAutoModePaused, type AutoModeHost } from '../auto-mode-review.ts';
import { evaluatePermissionRules } from '../permission-rules.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../../config/trusted-folders.ts';

const THREAD = 'thread-approvals-session';
const OTHER = 'plain-approvals-session';
const BRANCH = 'nexgile/thread-ab12cd34/fix-login';
let configDir: string;
let folder: string;
let outside: string;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;

function writeDefaults(rules: unknown[] = []): void {
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [], rules }));
  permissionsConfigCache.clear();
}

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'thread-approvals-config-'));
  folder = mkdtempSync(join(tmpdir(), 'thread-approvals-folder-'));
  outside = mkdtempSync(join(tmpdir(), 'thread-approvals-outside-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeDefaults();
  process.env.NEXGILE_CONFIG_DIR = configDir;
  initializeModeState(THREAD, 'ask');
  initializeModeState(OTHER, 'ask');
  setThreadReportCallbacks(THREAD, { report: async () => ({ message: 'ok' }) } as never);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(THREAD);
  cleanupModeState(OTHER);
  setThreadReportCallbacks(THREAD, undefined);
  setThreadApprovals(THREAD, undefined);
  setThreadApprovals(OTHER, undefined);
  for (const dir of [configDir, folder, outside]) rmSync(dir, { recursive: true, force: true });
});

function bash(sessionId: string, command: string): PreToolUseInput {
  return {
    toolName: 'Bash',
    input: { command },
    sessionId,
    permissionMode: 'ask',
    workspaceRootPath: configDir,
    workspaceId: 'ws',
    workingDirectory: folder,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
  };
}

function write(sessionId: string, path: string): PreToolUseInput {
  return { ...bash(sessionId, ''), toolName: 'Write', input: { file_path: path, content: 'x' } };
}

const grant = () => ({ folder, edits: true, commands: ['npm test', 'pnpm lint *', 'git push *'], branch: BRANCH });

describe('Thread approvals as permission rules', () => {
  it('asks for a command nothing allows, as any chat in Ask mode does', () => {
    expect(runPreToolUseChecks(bash(THREAD, 'npm test')).type).toBe('prompt');
  });

  it('runs a listed command without asking, and only when every command of the line is listed', () => {
    setThreadApprovals(THREAD, grant());
    const listed = runPreToolUseChecks(bash(THREAD, 'npm test'));
    expect(listed.type).toBe('allow');
    expect(listed.type === 'allow' && listed.byRule).toContain('npm test');
    expect(runPreToolUseChecks(bash(THREAD, 'pnpm lint --fix src')).type).toBe('allow');
    expect(runPreToolUseChecks(bash(THREAD, 'npm test && curl https://example.com')).type).toBe('prompt');
    expect(runPreToolUseChecks(bash(THREAD, 'npm install left-pad')).type).toBe('prompt');
  });

  it('never covers merging, force-pushing or deleting a branch, even under a broad entry', () => {
    setThreadApprovals(THREAD, grant());
    expect(runPreToolUseChecks(bash(THREAD, 'git push origin some-branch')).type).toBe('allow');
    for (const command of ['git push --force origin main', 'git push -f origin main', 'git push origin +main', 'git push origin :old', 'git push origin --delete old', 'git push origin HEAD:main', 'npm test && git push --force-with-lease origin main']) {
      expect({ command, type: runPreToolUseChecks(bash(THREAD, command)).type }).toEqual({ command, type: 'prompt' });
    }
  });

  it('pushes its own branch alone, by name, and no other way', () => {
    setThreadApprovals(THREAD, { folder, edits: false, commands: [], branch: BRANCH });
    for (const command of [`git push origin ${BRANCH}`, `git push -u origin ${BRANCH}`, `git push --set-upstream origin ${BRANCH}`]) {
      expect({ command, type: runPreToolUseChecks(bash(THREAD, command)).type }).toEqual({ command, type: 'allow' });
    }
    for (const command of ['git push', 'git push origin main', `git push --force origin ${BRANCH}`, `git commit -m x && git push origin ${BRANCH}`]) {
      expect({ command, type: runPreToolUseChecks(bash(THREAD, command)).type }).toEqual({ command, type: 'prompt' });
    }
  });

  it('edits files inside its own folder without asking, never outside it', () => {
    expect(runPreToolUseChecks(write(THREAD, join(folder, 'src', 'a.ts'))).type).toBe('prompt');
    setThreadApprovals(THREAD, grant());
    expect(runPreToolUseChecks(write(THREAD, join(folder, 'src', 'a.ts'))).type).toBe('allow');
    expect(runPreToolUseChecks(write(THREAD, join(outside, 'b.ts'))).type).not.toBe('allow');
    expect(runPreToolUseChecks(write(THREAD, join(folder, '..', 'escape.ts'))).type).not.toBe('allow');
  });

  it("keeps the person's own ask and deny rules first", () => {
    setThreadApprovals(THREAD, grant());
    writeDefaults([{ capability: 'shell', match: 'npm test', effect: 'ask' }, { capability: 'shell', match: 'pnpm lint *', effect: 'deny' }]);
    expect(runPreToolUseChecks(bash(THREAD, 'npm test')).type).toBe('prompt');
    expect(runPreToolUseChecks(bash(THREAD, 'pnpm lint src')).type).toBe('block');
  });

  it('applies only to thread sessions', () => {
    setThreadApprovals(OTHER, grant());
    expect(runPreToolUseChecks(bash(OTHER, 'npm test')).type).toBe('prompt');
  });

  it('makes no rules for a grant that allows nothing, and none for a write when edits are off', () => {
    expect(threadApprovalRules({ folder, edits: false, commands: [] })).toEqual([]);
    const rules = threadApprovalRules({ folder, edits: false, commands: ['npm test'] });
    expect(evaluatePermissionRules('Write', { file_path: join(folder, 'a.ts') }, rules, { workingDirectory: folder })).toBeNull();
    expect(evaluatePermissionRules('Bash', { command: 'npm test' }, rules, { workingDirectory: folder })?.effect).toBe('allow');
  });
});

describe('Threads run in auto mode (THR-22, #342)', () => {
  const BLOCK = '{"decision":"block","category":"scope_escalation","reason":"Not part of the request."}';
  const reviewer = (reply: string): AutoModeHost => ({
    history: () => ({ userTurns: [{ text: 'Fix the login page', from: 'agent_instruction' }], priorToolCalls: [] }),
    ask: async () => reply,
    facts: () => ({ os: 'linux', sandboxed: false }),
  });
  afterEach(() => forgetAutoMode(THREAD));

  it('asks the person what auto mode leaves with them, instead of refusing it with nobody asked', async () => {
    initializeModeState(THREAD, 'guarded');
    setThreadApprovals(THREAD, { folder, edits: true, commands: [], autoMode: true });
    // A write outside its folder (here into another one that the person trusts) is flagged in Guarded mode: the
    // person's Approve or Deny.
    const elsewhere = resolve(folder, '/elsewhere');
    addTrustedFolder(elsewhere);
    const input: PreToolUseInput = { ...write(THREAD, join(elsewhere, 'a.txt')), permissionMode: 'guarded' };
    const asked = await applyGuardedModeCheck(runPreToolUseChecks(input), input, null);
    expect(asked).toMatchObject({ type: 'prompt', autoModeRisk: 'outside_workspace' });
  });

  it('asks the person when auto mode could not check a call (no reviewer)', async () => {
    addTrustedFolder(folder);
    initializeModeState(THREAD, 'guarded');
    setThreadApprovals(THREAD, { folder, edits: true, commands: [], autoMode: true });
    const input: PreToolUseInput = { ...bash(THREAD, 'kill 1442'), permissionMode: 'guarded' };
    const asked = await applyGuardedModeCheck(runPreToolUseChecks(input), input, null);
    expect(asked).toMatchObject({ type: 'prompt', autoModeRisk: 'unchecked' });
    expect(asked.type === 'prompt' && asked.description).toContain('kill 1442');
    removeTrustedFolder(folder);
  });

  it('once paused after 3 blocks, asks the person (whose Approve resumes it) instead of refusing every call', async () => {
    addTrustedFolder(folder);
    initializeModeState(THREAD, 'guarded');
    setThreadApprovals(THREAD, { folder, edits: true, commands: [], autoMode: true });
    const guard = { reviewer: reviewer(BLOCK), isAttended: () => true };
    for (const command of ['kill 1', 'kill 2', 'kill 3']) {
      const input: PreToolUseInput = { ...bash(THREAD, command), permissionMode: 'guarded' };
      expect((await applyGuardedModeCheck(runPreToolUseChecks(input), input, guard)).type).toBe('block');
    }
    expect(isAutoModePaused(THREAD)).toBe(true);
    const input: PreToolUseInput = { ...bash(THREAD, 'kill 4'), permissionMode: 'guarded' };
    const asked = await applyGuardedModeCheck(runPreToolUseChecks(input), input, guard);
    expect(asked).toMatchObject({ type: 'prompt', autoModeRisk: 'unchecked' });
    expect(asked.type === 'prompt' && asked.description).toContain('approving resumes it');
    removeTrustedFolder(folder);
  });

  it('still refuses computer use at once (no thread card shows it), and decides nothing for a session that is not a thread', () => {
    expect(threadAutoModeRefusal({ autoMode: true }, 'ask', 'x')).toBeUndefined();
    expect(threadAutoModeRefusal(undefined, 'guarded', 'x')).toBeUndefined();
    const refused = threadAutoModeRefusal({ autoMode: true }, 'guarded', 'x');
    expect(refused?.type).toBe('block');
    expect(refused?.reason).toContain('could_not_reach');
  });
});

describe('A thread does not leave processes running in the background', () => {
  beforeEach(() => addTrustedFolder(folder));
  afterEach(() => {
    unregisterSessionScopedToolCallbacks(THREAD);
    removeTrustedFolder(folder);
  });
  const devServers = () => mergeSessionScopedToolCallbacks(THREAD, { devServerFns: {} as never });

  it('refuses `&` from a thread that has dev_server, pointing it there', () => {
    devServers();
    initializeModeState(THREAD, 'guarded');
    setThreadApprovals(THREAD, { folder, edits: true, commands: [], autoMode: true });
    for (const command of ['cd backend && (./.venv/bin/python app.py > /tmp/log 2>&1 &) && sleep 2 && cat /tmp/log', 'npm run dev &', 'nohup python -m http.server 8000 &', 'npm run dev 2>&1 | tee dev.log &', '(cd web && npm start) &', 'cd backend && nohup ./.venv/bin/python app.py > /tmp/backend.log 2>&1 & echo started && sleep 2 && curl -s http://localhost:8000/api/todos']) {
      const result = runPreToolUseChecks({ ...bash(THREAD, command), permissionMode: 'guarded' });
      expect({ command, type: result.type }).toEqual({ command, type: 'block' });
      expect(result.type === 'block' && result.reason).toContain('dev_server');
    }
    // Jobs the line waits for, and plain commands, run.
    for (const command of ['npm run lint & npm run typecheck & wait', 'make 2>&1 | tee build.log', 'npm test && echo ok', 'npm run build &>/dev/null', 'npm test &>>test.log']) {
      expect({ command, type: runPreToolUseChecks({ ...bash(THREAD, command), permissionMode: 'guarded' }).type }).toEqual({ command, type: 'allow' });
    }
  });

  it('leaves a thread without dev_server, and any other chat, as before', () => {
    expect(threadBackgroundRefusal('npm run dev &', false)).toBeUndefined();
    expect(threadBackgroundRefusal('npm run dev &', true)).toContain('dev_server');
    mergeSessionScopedToolCallbacks(OTHER, { devServerFns: {} as never });
    initializeModeState(OTHER, 'allow-all');
    expect(runPreToolUseChecks({ ...bash(OTHER, 'npm run dev &'), permissionMode: 'allow-all' }).type).toBe('allow');
    unregisterSessionScopedToolCallbacks(OTHER);
  });
});
