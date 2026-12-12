/**
 * Agent Stop hooks with `confirm` (E7-5, KR-90): they wait for the user's
 * choice, then run with it.
 */
import { afterEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  agentHookConfirmRequest,
  agentHookExtraEnv,
  applyConfirmChoiceToPrompt,
  runAgentHooks,
  type HookShellRunner,
  type RunnableAgentHook,
} from '../runtime.ts';
import { loadAgentEventHookFiles, runConfirmedAgentStopHook } from '../sources.ts';
import { getHooksHistoryPath } from '../../hooks/storage.ts';
import { approveAllProjectHooks } from '../../hooks/storage.ts';
import { resolveHookConfirm } from '../../hooks/types.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

const base = { sessionId: 's1', projectRoot: '/p' };
const ran: string[] = [];
const fakeShell: HookShellRunner = async (hook, event) => {
  ran.push(`${hook.id}:${event.confirmChoice?.value ?? '-'}`);
  return { exitCode: 0, stdout: `ok ${event.confirmChoice?.value ?? ''}`.trim(), stderr: '' };
};

const dirs: string[] = [];
afterEach(() => {
  ran.length = 0;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('resolveHookConfirm', () => {
  it('fills in the default question and option', () => {
    expect(resolveHookConfirm(undefined, 'Tests')).toBeNull();
    expect(resolveHookConfirm(false, 'Tests')).toBeNull();
    expect(resolveHookConfirm(true, 'Tests')).toEqual({ message: 'Run "Tests"?', options: [{ label: 'Run', value: 'run' }] });
    expect(resolveHookConfirm({ message: '  Which suite? ' }, 'Tests')).toEqual({ message: 'Which suite?', options: [{ label: 'Run', value: 'run' }] });
    expect(resolveHookConfirm({ options: [{ label: 'Unit', value: 'unit' }] }, 'Tests')).toEqual({ message: 'Run "Tests"?', options: [{ label: 'Unit', value: 'unit' }] });
  });
});

describe('Agent Stop hooks that ask first', () => {
  const asks: RunnableAgentHook = {
    id: 'tests', name: 'Tests', trigger: 'agentStop',
    action: { type: 'shell', command: 'x' },
    confirm: { message: 'Run the tests?', options: [{ label: 'Unit', value: 'unit' }, { label: 'All', value: 'all' }] },
  };
  const plain: RunnableAgentHook = { id: 'lint', name: 'Lint', trigger: 'agentStop', action: { type: 'shell', command: 'x' } };

  it('are held back when the turn ends; the others run', async () => {
    const outcome = await runAgentHooks([asks, plain], { ...base, trigger: 'agentStop' }, fakeShell);
    expect(ran).toEqual(['lint:-']);
    expect(outcome.runs.map(r => r.hook.id)).toEqual(['lint']);
    expect(outcome.confirms).toEqual([{ hook: asks, message: 'Run the tests?', options: asks.confirm && typeof asks.confirm === 'object' ? asks.confirm.options! : [] }]);
    expect(outcome.followUp).toBeNull();
  });

  it('run with the chosen option once the user picked it', async () => {
    const outcome = await runAgentHooks([asks], { ...base, trigger: 'agentStop', confirmChoice: { label: 'Unit', value: 'unit' } }, fakeShell);
    expect(ran).toEqual(['tests:unit']);
    expect(outcome.confirms).toEqual([]);
    expect(outcome.runs[0]?.ok).toBe(true);
  });

  it('only ask on Agent Stop; other triggers run straight away', async () => {
    const onPrompt = { ...asks, trigger: 'promptSubmit' };
    expect(agentHookConfirmRequest(onPrompt, 'promptSubmit')).toBeNull();
    const outcome = await runAgentHooks([onPrompt], { ...base, trigger: 'promptSubmit', prompt: 'hi' }, fakeShell);
    expect(ran).toEqual(['tests:-']);
    expect(outcome.confirms).toEqual([]);
  });

  it('pass the choice to agent prompts and shell commands', async () => {
    const choice = { label: 'All tests', value: 'all' };
    expect(applyConfirmChoiceToPrompt('Run {{confirm.value}} ({{ confirm.label }}) and fix failures.', choice)).toBe('Run all (All tests) and fix failures.');
    expect(applyConfirmChoiceToPrompt('Review the diff.', choice)).toBe('Review the diff.\n\nThe user chose: All tests (all)');
    expect(applyConfirmChoiceToPrompt('Review the diff.', undefined)).toBe('Review the diff.');
    expect(agentHookExtraEnv({ ...base, trigger: 'agentStop', confirmChoice: choice })).toEqual({ NEXGILE_CONFIRM_VALUE: 'all', NEXGILE_CONFIRM_LABEL: 'All tests' });

    const review: RunnableAgentHook = { id: 'r', name: 'Review', trigger: 'agentStop', action: { type: 'agent', prompt: 'Check {{confirm.value}}' }, confirm: true };
    const outcome = await runAgentHooks([review], { ...base, trigger: 'agentStop', confirmChoice: choice }, fakeShell);
    expect(outcome.followUp).toBe('Check all');
  });
});

describe('runConfirmedAgentStopHook', () => {
  // A shell action runs through cmd.exe on Windows (hooks/runner.ts), which reads %VAR%, not $VAR
  const onWindows = process.platform === 'win32';

  function project(hooks: Record<string, unknown>): string {
    const root = mkdtempSync(join(tmpdir(), 'nexgile-confirm-hooks-'));
    dirs.push(root);
    mkdirSync(join(root, '.nexgile', 'hooks'), { recursive: true });
    for (const [id, hook] of Object.entries(hooks)) {
      writeFileSync(join(root, '.nexgile', 'hooks', `${id}.json`), JSON.stringify(hook));
    }
    approveAllProjectHooks(root); // MSH-15: project hooks run once approved
    return root;
  }

  it('loads confirm from the hook file and runs it with NEXGILE_CONFIRM_VALUE, recording the run', async () => {
    const root = project({
      tests: {
        name: 'Tests',
        trigger: 'agentStop',
        confirm: { message: 'Run the tests?', options: [{ label: 'Unit', value: 'unit' }] },
        action: { type: 'shell', command: onWindows ? 'echo suite=%NEXGILE_CONFIRM_VALUE% label=%NEXGILE_CONFIRM_LABEL%' : 'echo "suite=$NEXGILE_CONFIRM_VALUE label=$NEXGILE_CONFIRM_LABEL"' },
      },
      off: { name: 'Off', trigger: 'agentStop', enabled: false, confirm: true, action: { type: 'shell', command: 'echo no' } },
    });
    expect(loadAgentEventHookFiles(root).find(h => h.id === 'tests')?.confirm).toEqual({ message: 'Run the tests?', options: [{ label: 'Unit', value: 'unit' }] });

    const outcome = await runConfirmedAgentStopHook({ scope: 'project', id: 'tests' }, { label: 'Unit', value: 'unit' }, { projectRoot: root, sessionId: 's9', workspaceRootPath: root });
    expect(outcome?.runs[0]).toMatchObject({ ok: true, output: 'suite=unit label=Unit' });
    expect(outcome?.followUp).toBeNull();
    const history = readFileSync(getHooksHistoryPath(root), 'utf-8').trim().split('\n').map(line => JSON.parse(line));
    expect(history.at(-1)).toMatchObject({ hookId: 'tests', trigger: 'agentStop', ok: true, sessionId: 's9' });

    // Gone or turned off: nothing runs
    expect(await runConfirmedAgentStopHook({ scope: 'project', id: 'off' }, { label: 'Run', value: 'run' }, { projectRoot: root, sessionId: 's9', workspaceRootPath: root })).toBeNull();
    expect(await runConfirmedAgentStopHook({ scope: 'project', id: 'missing' }, { label: 'Run', value: 'run' }, { projectRoot: root, sessionId: 's9', workspaceRootPath: root })).toBeNull();
  });

  it('runs like an event hook: a clean environment, Stop and the choice as JSON on stdin', async () => {
    process.env.NEXGILE_TEST_FAKE_SECRET = 'sk-should-not-leak';
    try {
      // A Bun script in a file, so the same command runs through cmd.exe on Windows and sh elsewhere
      const script = join(mkdtempSync(join(tmpdir(), 'nexgile-confirm-dump-')), 'dump.js');
      dirs.push(join(script, '..'));
      writeFileSync(script, [
        'let input = "";',
        'process.stdin.on("data", chunk => { input += chunk; }).on("end", () => {',
        '  process.stdout.write(`secret=[${process.env.NEXGILE_TEST_FAKE_SECRET ?? ""}] event=${process.env.NEXGILE_HOOK_EVENT}\n${input}`);',
        '});',
      ].join('\n'));
      const root = project({
        dump: { name: 'Dump', trigger: 'agentStop', confirm: true, action: { type: 'shell', command: `"${process.execPath}" "${script}"` } },
      });
      const outcome = await runConfirmedAgentStopHook({ scope: 'project', id: 'dump' }, { label: 'Unit', value: 'unit' }, { projectRoot: root, sessionId: 's9', workspaceRootPath: root });
      const [first, payload] = outcome!.runs[0]!.output.split('\n');
      expect(first).toBe('secret=[] event=Stop');
      expect(JSON.parse(payload!)).toMatchObject({ event: 'Stop', session: { taskId: 's9' }, stop: { reason: 'completion' }, confirm: { value: 'unit', label: 'Unit' } });
    } finally {
      delete process.env.NEXGILE_TEST_FAKE_SECRET;
    }
  });

  it('turns a failing command into a follow-up for the agent', async () => {
    const root = project({
      tests: { name: 'Tests', trigger: 'agentStop', confirm: true, action: { type: 'shell', command: onWindows ? 'echo 2 failed>&2& exit 1' : 'echo "2 failed" >&2; exit 1' } },
    });
    const outcome = await runConfirmedAgentStopHook({ scope: 'project', id: 'tests' }, { label: 'Run', value: 'run' }, { projectRoot: root, sessionId: 's', workspaceRootPath: root });
    expect(outcome?.runs[0]?.ok).toBe(false);
    expect(outcome?.followUp).toContain('The "Tests" hook failed (exit code 1)');
    expect(outcome?.followUp).toContain('2 failed');
  });
});
