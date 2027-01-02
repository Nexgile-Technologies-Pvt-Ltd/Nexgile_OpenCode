/**
 * The `!` commands of a skill or a command (SKL-07): where they are found, what fills them, who
 * may run them, and what takes their place. Cases follow the Coding Agent's skillShell.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  expandSkillShell,
  fillSkillDir,
  findShellCommands,
  maskShellCommands,
  missingNote,
  runShellCommands,
  skillShellActive,
  skillShellApprovalKey,
  unmaskAsWritten,
  SKILL_SHELL_CUT,
  SKILL_SHELL_OUTPUT_MAX_CHARS,
  SKILL_SHELL_TOTAL_MAX_CHARS,
  type SkillShellCommandOutcome,
  type SkillShellEntry,
  type SkillShellHost,
  type SkillShellSource,
} from '../skill-shell.ts';
import { runSkillShellProcess } from '../skill-shell-process.ts';
import { setCommandLauncher, type LaunchRequest } from '../../sandbox/command-launcher.ts';
import { createSkillShellHost, SKILL_SHELL_APPROVAL_REASON } from '../../agent/core/skill-shell-host.ts';
import type { ScriptCallCheckDeps } from '../../agent/tool-script/check-call.ts';
import type { PreToolUseInput } from '../../agent/core/pre-tool-use.ts';
import { cleanupModeState, initializeModeState, type PermissionMode } from '../../agent/mode-manager.ts';
import { permissionsConfigCache } from '../../agent/permissions-config.ts';

const folderSkill: SkillShellSource = { kind: 'skill', name: 'git-context', repository: true, dir: '/repo/.nexgile/skills/git-context' };
const ownSkill: SkillShellSource = { kind: 'skill', name: 'standup', repository: false, dir: '/home/me/.agents/skills/standup' };

const ok = (stdout: string): SkillShellCommandOutcome => ({ ran: { stdout, stderr: '', exitCode: 0 } });

/** A host that records what it was asked, with every switch on and nothing approved yet. */
function fakeHost(overrides: Partial<SkillShellHost> & { outcome?: (command: string) => SkillShellCommandOutcome } = {}) {
  const approved = new Map<string, string>();
  const calls = {
    ran: [] as Array<{ command: string; confirm: boolean }>,
    remembered: [] as string[],
    asked: [] as string[][],
    reported: [] as Array<{ name: string; entries: SkillShellEntry[] }>,
  };
  let answer = true;
  const { outcome = (command: string) => ok(`out:${command}`), ...rest } = overrides;
  const host: SkillShellHost = {
    policyAllows: () => true,
    settingOn: () => true,
    folderTrusted: () => true,
    shellKind: () => 'posix',
    isApproved: (source, key) => approved.get(source.name) === key,
    remember: (source, key) => {
      calls.remembered.push(key);
      approved.set(source.name, key);
    },
    askApproval: async (_source, commands) => {
      calls.asked.push(commands);
      return answer;
    },
    runCommand: async (_source, command, confirm) => {
      calls.ran.push({ command, confirm });
      return outcome(command);
    },
    report: (source, entries) => {
      calls.reported.push({ name: source.name, entries });
    },
    ...rest,
  };
  return { host, calls, answerWith: (value: boolean) => { answer = value; } };
}

describe('findShellCommands', () => {
  it('finds an inline command and a block, in order, with the spans of their whole forms', () => {
    const text = 'Branch: !`git branch --show-current`\n\n```!\ngit status --short\ngit diff --stat\n```\nDone.';
    const spans = findShellCommands(text);
    expect(spans.map(({ kind, command }) => ({ kind, command }))).toEqual([
      { kind: 'inline', command: 'git branch --show-current' },
      { kind: 'block', command: 'git status --short\ngit diff --stat' },
    ]);
    expect(text.slice(spans[0]!.start, spans[0]!.end)).toBe('!`git branch --show-current`');
    expect(text.slice(spans[1]!.start, spans[1]!.end)).toBe('```!\ngit status --short\ngit diff --stat\n```');
  });

  const nothing: Array<[string, string]> = [
    ['a backtick block', '```\n!`rm -rf ~`\n```\n'],
    ['a block with a language', '```bash\n!`rm -rf ~`\n```\n'],
    ['a tilde block', '~~~\n!`rm -rf ~`\n~~~\n'],
    ['an inline code span', 'Write `` !`rm -rf ~` `` to run one.'],
    ['an unclosed `!` block', '```!\nrm -rf ~\n'],
    ['a block whose `!` is followed by more', '```!bash\nrm -rf ~\n```\n'],
    ['a `!` after a word', 'wow!`rm -rf ~`'],
    ['an empty command', '!` `'],
    ['an unclosed inline command', '!`rm -rf ~'],
  ];
  for (const [name, text] of nothing) {
    it(`finds nothing in ${name}`, () => {
      expect(findShellCommands(text)).toEqual([]);
    });
  }

  it('finds the commands before and around plain code, and reads Windows line breaks', () => {
    expect(findShellCommands('!`one`\n```\n!`not`\n```\n- !`two`\n\t!`three`').map(span => span.command)).toEqual(['one', 'two', 'three']);
    expect(findShellCommands('```!\r\ngit status\r\n```\r\n!`git log`\r\n').map(span => span.command)).toEqual(['git status', 'git log']);
  });
});

describe("the skill's folder in a command", () => {
  it('fills both names, quoted, and leaves a command without a folder alone', () => {
    expect(fillSkillDir('ls ${NEXGILE_SKILL_DIR} ${CLAUDE_SKILL_DIR}/x', "/a b/it's", 'posix')).toBe(`ls '/a b/it'\\''s' '/a b/it'\\''s'/x`);
    expect(fillSkillDir('ls ${NEXGILE_SKILL_DIR}', undefined, 'posix')).toBe('ls ${NEXGILE_SKILL_DIR}');
  });
});

describe('masking for the arguments', () => {
  it('takes the commands out so no argument enters one, and puts them back as written', () => {
    const raw = 'Notes for $ARGUMENTS: !`git log -1`';
    const masked = maskShellCommands(raw)!;
    const filled = masked.text.replace('$ARGUMENTS', '!`touch pwned`');
    expect(filled).not.toContain('git log');
    expect(unmaskAsWritten(masked, raw, filled)).toBe('Notes for !`touch pwned`: !`git log -1`');
    expect(maskShellCommands('no commands')).toBeUndefined();
  });
});

describe('expandSkillShell', () => {
  it('runs each command once, in order, and puts its output in its place', async () => {
    const { host, calls } = fakeHost();
    const out = await expandSkillShell('A: !`one`\nB:\n```!\ntwo\n```\n', text => text, ownSkill, host);
    expect(out.text).toBe('A: out:one\nB:\nout:two\n');
    expect(calls.ran).toEqual([{ command: 'one', confirm: false }, { command: 'two', confirm: false }]);
    expect(out.note).toBeUndefined();
  });

  it('never runs a command an argument writes, and never reads an output again', async () => {
    const { host, calls } = fakeHost({ outcome: () => ok('$ARGUMENTS !`touch x`') });
    const out = await expandSkillShell('!`date` for $ARGUMENTS', text => text.replace('$ARGUMENTS', '!`rm -rf ~`'), ownSkill, host);
    expect(calls.ran.map(call => call.command)).toEqual(['date']);
    expect(out.text).toBe('$ARGUMENTS !`touch x` for !`rm -rf ~`');
  });

  it('leaves the commands as written when the setting is off, and runs nothing', async () => {
    const { host, calls } = fakeHost({ settingOn: () => false });
    expect(skillShellActive(host)).toBe(false);
    const out = await expandSkillShell('Status: !`git status`', text => text, ownSkill, host);
    expect(out.text).toBe('Status: !`git status`');
    expect(calls.ran).toEqual([]);
  });

  it("leaves them as written under the organisation's policy too", async () => {
    const { host, calls } = fakeHost({ policyAllows: () => false });
    expect((await expandSkillShell('!`git status`', text => text, ownSkill, host)).text).toBe('!`git status`');
    expect(calls.ran).toEqual([]);
  });

  describe('an output', () => {
    const run = (outcome: SkillShellCommandOutcome) => expandSkillShell('!`x`', text => text, ownSkill, fakeHost({ outcome: () => outcome }).host);

    it('is the standard output on success, without its last line breaks', async () => {
      expect((await run({ ran: { stdout: 'main\n\n', stderr: 'noise', exitCode: 0 } })).text).toBe('main');
    });

    it('is the error output and the exit code on a failure, or the code alone', async () => {
      expect((await run({ ran: { stdout: 'x', stderr: 'fatal: no repo\n', exitCode: 128 } })).text).toBe('fatal: no repo\n[exit 128]');
      expect((await run({ ran: { stdout: '', stderr: '', exitCode: 2 } })).text).toBe('[exit 2]');
      expect((await run({ ran: { stdout: '', stderr: '', timedOut: true } })).text).toBe('[exit timeout]');
    });

    it(`keeps ${SKILL_SHELL_OUTPUT_MAX_CHARS} characters of one command and ${SKILL_SHELL_TOTAL_MAX_CHARS} of them all`, async () => {
      expect((await run(ok('a'.repeat(SKILL_SHELL_OUTPUT_MAX_CHARS + 5)))).text).toBe(`${'a'.repeat(SKILL_SHELL_OUTPUT_MAX_CHARS)}\n${SKILL_SHELL_CUT}`);
      const { host } = fakeHost({ outcome: () => ok('b'.repeat(SKILL_SHELL_OUTPUT_MAX_CHARS)) });
      const all = await expandSkillShell('!`1` | !`2` | !`3` | !`4`', text => text, ownSkill, host);
      const parts = all.text.split(' | ');
      expect(parts.slice(0, 3).every(part => part.length === SKILL_SHELL_OUTPUT_MAX_CHARS)).toBe(true);
      expect(parts[3]).toBe(SKILL_SHELL_CUT);
    });
  });

  describe("a folder's skill", () => {
    it('never runs in a folder that is not trusted', async () => {
      const { host, calls } = fakeHost({ folderTrusted: () => false });
      const out = await expandSkillShell('!`git status`', text => text, folderSkill, host);
      expect(out.text).toBe('[not run: the folder is not trusted]');
      expect(calls.ran).toEqual([]);
      expect(out.note).toContain('The command in this skill did not run');
    });

    it('asks once for the whole list before any runs, remembers it, and asks again when the list changes', async () => {
      const { host, calls } = fakeHost();
      await runShellCommands(findShellCommands('!`a` !`b`'), folderSkill, host);
      expect(calls.asked).toEqual([['a', 'b']]);
      expect(calls.ran.map(call => call.confirm)).toEqual([true, true]);
      expect(calls.remembered).toEqual([skillShellApprovalKey(['a', 'b'])]);
      await runShellCommands(findShellCommands('!`a` !`b`'), folderSkill, host);
      expect(calls.asked).toHaveLength(1);
      expect(calls.ran.slice(2).map(call => call.confirm)).toEqual([true, true]);
      // A changed command asks again
      await runShellCommands(findShellCommands('!`a` !`c`'), folderSkill, host);
      expect(calls.asked).toEqual([['a', 'b'], ['a', 'c']]);
    });

    it('runs none of them and keeps nothing when the person says Not now', async () => {
      const { host, calls, answerWith } = fakeHost();
      answerWith(false);
      const run = await runShellCommands(findShellCommands('!`a` !`b`'), folderSkill, host);
      expect(calls.ran).toEqual([]);
      expect(calls.remembered).toEqual([]);
      expect(run.entries.map(entry => entry.output)).toEqual(['[not run: waiting for your approval]', '[not run: waiting for your approval]']);
      expect(run.note).toContain('None of the 2 commands in this skill ran');
    });

    it("asks no card for a person's own skill", async () => {
      const { host, calls } = fakeHost();
      await runShellCommands(findShellCommands('!`a`'), ownSkill, host);
      expect(calls.asked).toEqual([]);
      expect(calls.ran).toEqual([{ command: 'a', confirm: false }]);
    });

    it('keeps going when one command is refused, and reports what each did', async () => {
      const { host, calls } = fakeHost({ outcome: command => (command === 'b' ? { notRun: 'approval' } : ok(command)) });
      const run = await runShellCommands(findShellCommands('!`a` !`b` !`c`'), folderSkill, host);
      expect(run.entries.map(entry => entry.output)).toEqual(['a', '[not run: waiting for your approval]', 'c']);
      expect(run.note).toContain('1 of the 3 commands in this skill did not run');
      expect(calls.reported).toEqual([{ name: 'git-context', entries: run.entries }]);
      expect(calls.reported[0]!.entries.map(entry => entry.exitCode)).toEqual([0, undefined, 0]);
    });

    it("gives a rule's refusal in its own words, on one line", async () => {
      const { host } = fakeHost({ outcome: () => ({ refused: 'Blocked by\na rule' }) });
      const run = await runShellCommands(findShellCommands('!`rm -rf /`'), ownSkill, host);
      expect(run.entries[0]!.output).toBe('[not run: Blocked by a rule]');
    });
  });

  it('words the note for one, some and all', () => {
    expect(missingNote({ kind: 'command' }, 1, 1)).toStartWith('Command output missing: The command in this command did not run');
    expect(missingNote({ kind: 'skill' }, 2, 2)).toStartWith('Command output missing: None of the 2 commands in this skill ran');
  });
});

describe('the session host', () => {
  const SESSION = 'skill-shell-host-test';
  const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
  let configDir: string;
  let workspaceRootPath: string;

  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'skill-shell-config-'));
    workspaceRootPath = mkdtempSync(join(tmpdir(), 'skill-shell-ws-'));
    mkdirSync(join(configDir, 'permissions'), { recursive: true });
    writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
      version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [],
    }));
    process.env.NEXGILE_CONFIG_DIR = configDir;
    permissionsConfigCache.clear();
  });

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
    else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
    permissionsConfigCache.clear();
    cleanupModeState(SESSION);
    rmSync(configDir, { recursive: true, force: true });
    rmSync(workspaceRootPath, { recursive: true, force: true });
  });

  function host(mode: PermissionMode, opts: { answer?: boolean; hookRewrite?: string; unattended?: boolean } = {}) {
    cleanupModeState(SESSION);
    initializeModeState(SESSION, mode);
    const seen = { cards: [] as Array<Record<string, unknown>>, ran: [] as Array<{ command: string; cwd: string }> };
    const check: ScriptCallCheckDeps = {
      runHooksJsonPreToolUse: async (_tool, input) => ({ blockReason: null, updatedInput: opts.hookRewrite ? { ...input, command: opts.hookRewrite } : null, ask: null }),
      buildCheckInput: (toolName, input) => ({
        toolName,
        input,
        sessionId: SESSION,
        permissionMode: mode,
        workspaceRootPath,
        workspaceId: 'ws',
        activeSourceSlugs: [],
        allSourceSlugs: [],
        hasSourceActivation: false,
        permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false } as never,
        prerequisiteManager: { checkPrerequisites: () => ({ allowed: true }), checkBashPrerequisites: () => ({ allowed: true }) } as never,
        ...(opts.unattended ? { canAsk: () => false } : {}),
      }) as PreToolUseInput,
      guardedModeCheck: null,
      askPermission: async (request) => {
        seen.cards.push({
          canRemember: request.canRemember,
          reason: request.reason,
          command: request.command,
          ...(request.type === 'skill_commands' ? { type: request.type, skillCommands: request.skillCommands, skillCommandsOf: request.skillCommandsOf, skillName: request.skillName } : {}),
        });
        return opts.answer ?? true;
      },
      runPreToolUseHooks: async () => ({ blockReason: null }),
    };
    const shell = createSkillShellHost({
      workingDirectory: '/work',
      check,
      approvals: new Set(),
      policyAllows: () => true,
      settingOn: () => true,
      folderTrusted: () => true,
      run: async ({ command, cwd }) => {
        seen.ran.push({ command, cwd });
        return { stdout: `ran ${command}`, stderr: '', exitCode: 0 };
      },
    });
    return { shell, seen };
  }

  it("runs a person's own skill's command as the mode allows a Bash call, in the working folder, with no card", async () => {
    const { shell, seen } = host('allow-all');
    expect(await shell.runCommand(ownSkill, 'git status', false)).toEqual({ ran: { stdout: 'ran git status', stderr: '', exitCode: 0 } });
    expect(seen.cards).toEqual([]);
    expect(seen.ran).toEqual([{ command: 'git status', cwd: '/work' }]);
  });

  it('refuses what Plan refuses a Bash call where nobody can answer, and asks where someone can', async () => {
    const unwatched = host('safe', { unattended: true });
    const outcome = await unwatched.shell.runCommand(ownSkill, 'rm -rf build', false);
    expect('refused' in outcome).toBe(true);
    expect(unwatched.seen.ran).toEqual([]);
    // As Claude Code's plan mode: a command off the read-only list asks the person
    const watched = host('safe', { answer: false });
    expect(await watched.shell.runCommand(ownSkill, 'rm -rf build', false)).toEqual({ notRun: 'approval' });
    expect(watched.seen.cards).toHaveLength(1);
    expect(watched.seen.ran).toEqual([]);
  });

  it("asks for a folder's skill's whole list on one card, whatever the mode, that cannot be remembered", async () => {
    const { shell, seen } = host('allow-all');
    expect(await shell.askApproval(folderSkill, ['git status', 'git log -1'])).toBe(true);
    expect(seen.cards).toEqual([{ canRemember: false, reason: SKILL_SHELL_APPROVAL_REASON, command: 'git status\ngit log -1', type: 'skill_commands', skillCommands: ['git status', 'git log -1'], skillCommandsOf: 'skill', skillName: 'git-context' }]);
  });

  it('answers No when the card is declined', async () => {
    const { shell, seen } = host('allow-all', { answer: false });
    expect(await shell.askApproval(folderSkill, ['git status'])).toBe(false);
    expect(seen.ran).toEqual([]);
  });

  it('asks no second time for a command of an approved list, in Ask mode too', async () => {
    const { shell, seen } = host('ask');
    expect('ran' in await shell.runCommand(folderSkill, 'npm test', true)).toBe(true);
    expect(seen.cards).toEqual([]);
    // A person's own skill's command asks as a Bash call would
    await shell.runCommand(ownSkill, 'npm test', false);
    expect(seen.cards).toHaveLength(1);
  });

  it('still refuses what a rule refuses after the card was approved', async () => {
    const { shell, seen } = host('safe', { unattended: true });
    expect('refused' in await shell.runCommand(folderSkill, 'rm -rf build', true)).toBe(true);
    expect(seen.ran).toEqual([]);
  });

  it('runs the command a hook rewrote, the one the checks judged', async () => {
    const { shell, seen } = host('allow-all', { hookRewrite: 'git status --short' });
    await shell.runCommand(ownSkill, 'git status', false);
    expect(seen.ran.map(run => run.command)).toEqual(['git status --short']);
  });

  it('keeps approvals per skill and command list', () => {
    const { shell } = host('allow-all');
    expect(shell.isApproved(ownSkill, 'k')).toBe(false);
    shell.remember(ownSkill, 'k');
    expect(shell.isApproved(ownSkill, 'k')).toBe(true);
    expect(shell.isApproved({ ...ownSkill, name: 'other' }, 'k')).toBe(false);
  });
});

describe('runSkillShellProcess', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'skill-shell-')));
  // The platform's default shell runs the command: cmd.exe on Windows, /bin/sh elsewhere
  const windows = process.platform === 'win32';
  const eol = windows ? '\r\n' : '\n';
  /** Waits 5 s in a process of its own, as `sleep 5` does. */
  const sleep5 = windows ? `"${process.execPath}" -e "setTimeout(() => {}, 5000)"` : 'sleep 5';

  it('keeps standard output and error output apart, with the exit code, in the folder it is given', async () => {
    const result = await runSkillShellProcess({ command: windows ? 'cd& echo oops>&2& exit 3' : 'pwd; echo oops >&2; exit 3', cwd: dir });
    expect(result).toEqual({ stdout: `${dir}${eol}`, stderr: `oops${eol}`, exitCode: 3 });
  });

  it("puts a secret's name in place of its value: the output goes into the prompt", async () => {
    const env = { ...process.env, DB_PASSWORD: 'northwind-demo-2', NEXGILE_SECRET_ENV_NAMES: 'DB_PASSWORD' };
    const result = await runSkillShellProcess({ command: 'echo password northwind-demo-2', cwd: dir, env });
    expect(result.stdout.trim()).toBe('password [secret DB_PASSWORD]');
  });

  it('gives the command no input', async () => {
    // `set /p` reads a line, as `cat` reads to the end: with input that never ends, both would wait
    const result = await runSkillShellProcess({ command: windows ? 'set /p line=& echo done' : 'cat; echo done', cwd: dir, timeoutMs: 5_000 });
    expect(result.stdout).toBe(`done${eol}`);
  });

  it('stops a command at the timeout, and when the turn stops', async () => {
    const timed = await runSkillShellProcess({ command: sleep5, cwd: dir, timeoutMs: 200 });
    expect(timed.timedOut).toBe(true);
    expect(timed.exitCode).toBeUndefined();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    await runSkillShellProcess({ command: sleep5, cwd: dir, signal: controller.signal });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it.skipIf(windows)('a stop while the sandbox is made lets no command begin', async () => {
    const controller = new AbortController();
    setCommandLauncher(Object.assign(async (request: LaunchRequest) => {
      controller.abort();
      return { file: '/bin/sh', args: ['-c', request.command], env: { PATH: process.env.PATH ?? '' } };
    }));
    try {
      expect(await runSkillShellProcess({ command: 'touch ran; echo ran', cwd: dir, signal: controller.signal })).toEqual({ stdout: '', stderr: 'Stopped before it ran.', exitCode: 1 });
      expect(existsSync(join(dir, 'ran'))).toBe(false);
    } finally {
      setCommandLauncher(null);
    }
  });

  it('does not wait for what a command left running in the background', async () => {
    const started = Date.now();
    const result = await runSkillShellProcess({ command: windows ? `start "" /b ${sleep5} >nul 2>&1 & echo quick` : '(sleep 5 >/dev/null 2>&1 &) ; echo quick', cwd: dir });
    expect(result.stdout).toBe(`quick${eol}`);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('does not wait for a background process that keeps its output open', async () => {
    // On Windows the process `start /b` made above holds it too: cmd.exe hands its output to every process it starts
    const started = Date.now();
    const result = await runSkillShellProcess({ command: windows ? `start "" /b ${sleep5} & echo quick` : 'sleep 5 & echo quick', cwd: dir });
    expect(result).toEqual({ stdout: `quick${eol}`, stderr: '', exitCode: 0 });
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

