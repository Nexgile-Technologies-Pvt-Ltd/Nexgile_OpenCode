import { describe, expect, it } from 'bun:test';
import { hookMatchesEvent, runAgentHooks, type HookShellRunner, type RunnableAgentHook } from '../runtime.ts';

const shell = (id: string, trigger: string, command: string, extra: Partial<RunnableAgentHook> = {}): RunnableAgentHook =>
  ({ id, name: id, trigger, action: { type: 'shell', command }, ...extra });
const agent = (id: string, trigger: string, prompt: string): RunnableAgentHook =>
  ({ id, name: id, trigger, action: { type: 'agent', prompt } });

/** Fake runner: `exit N output` exits with N and prints output; `sleep` times out. */
const fakeShell: HookShellRunner = async (hook) => {
  const [verb, code, ...rest] = hook.action.command.split(' ');
  if (verb === 'sleep') return { exitCode: null, stdout: '', stderr: '', timedOut: true };
  if (verb === 'throw') throw new Error('spawn failed');
  return Number(code) === 0
    ? { exitCode: 0, stdout: rest.join(' '), stderr: '' }
    : { exitCode: Number(code), stdout: '', stderr: rest.join(' ') };
};

const base = { sessionId: 's1', projectRoot: '/p' };

describe('hookMatchesEvent (KR-84 matchers)', () => {
  it('matches trigger, enabled flag and tool patterns', () => {
    const h = shell('h', 'preToolUse', 'x', { matcher: ['write', 'shell'] });
    expect(hookMatchesEvent(h, { ...base, trigger: 'preToolUse', toolName: 'Edit' })).toBe(true);
    expect(hookMatchesEvent(h, { ...base, trigger: 'preToolUse', toolName: 'Bash' })).toBe(true);
    expect(hookMatchesEvent(h, { ...base, trigger: 'preToolUse', toolName: 'Read' })).toBe(false);
    expect(hookMatchesEvent(h, { ...base, trigger: 'postToolUse', toolName: 'Edit' })).toBe(false);
    expect(hookMatchesEvent({ ...h, enabled: false }, { ...base, trigger: 'preToolUse', toolName: 'Edit' })).toBe(false);
    expect(hookMatchesEvent(shell('a', 'preToolUse', 'x'), { ...base, trigger: 'preToolUse', toolName: 'Read' })).toBe(true);
    expect(hookMatchesEvent(shell('m', 'preToolUse', 'x', { matcher: ['@mcp'] }), { ...base, trigger: 'preToolUse', toolName: 'mcp__github__x' })).toBe(true);
    // Hook-file matcher rules: Pi spellings, web/spec categories, @mcp.<server>, regexes
    expect(hookMatchesEvent(h, { ...base, trigger: 'preToolUse', toolName: 'bash' })).toBe(true);
    const web = shell('w', 'preToolUse', 'x', { matcher: 'web' });
    expect(hookMatchesEvent(web, { ...base, trigger: 'preToolUse', toolName: 'WebFetch' })).toBe(true);
    expect(hookMatchesEvent(shell('s', 'preToolUse', 'x', { matcher: 'spec' }), { ...base, trigger: 'preToolUse', toolName: 'mcp__session__spec_update_task' })).toBe(true);
    expect(hookMatchesEvent(shell('g', 'preToolUse', 'x', { matcher: '@mcp.github' }), { ...base, trigger: 'preToolUse', toolName: 'mcp__linear__x' })).toBe(false);
    expect(hookMatchesEvent(shell('r', 'postToolUse', 'x', { matcher: '^Write$' }), { ...base, trigger: 'postToolUse', toolName: 'Write' })).toBe(true);
  });
});

describe('runAgentHooks', () => {
  it('adds shell output and agent prompts to the context (KR-88, KR-80)', async () => {
    const outcome = await runAgentHooks([
      shell('status', 'promptSubmit', 'exit 0 clean tree'),
      agent('style', 'promptSubmit', 'Answer briefly.'),
      shell('other', 'agentStop', 'exit 0 nope'),
    ], { ...base, trigger: 'promptSubmit', prompt: 'hi' }, fakeShell);
    expect(outcome.blocked).toBe(false);
    expect(outcome.context).toBe('<hook_output hook="status" trigger="promptSubmit">\nclean tree\n</hook_output>\n<hook_output hook="style" trigger="promptSubmit">\nAnswer briefly.\n</hook_output>');
    expect(outcome.runs).toHaveLength(2);
  });

  it('blocks a prompt or tool call on a non-zero exit and stops there (KR-80, KR-84, KR-88)', async () => {
    const outcome = await runAgentHooks([
      shell('guard', 'preToolUse', 'exit 2 secrets are off limits', { matcher: 'read' }),
      shell('later', 'preToolUse', 'exit 0 never runs'),
    ], { ...base, trigger: 'preToolUse', toolName: 'Read', toolInput: { file_path: '.env' } }, fakeShell);
    expect(outcome.blocked).toBe(true);
    expect(outcome.blockReason).toBe('Blocked by hook "guard" (exit code 2):\nsecrets are off limits');
    expect(outcome.runs.map(r => r.hook.id)).toEqual(['guard']);

    const timeout = await runAgentHooks([shell('slow', 'promptSubmit', 'sleep', { timeout: 2 })], { ...base, trigger: 'promptSubmit' }, fakeShell);
    expect(timeout.blocked).toBe(true);
    expect(timeout.blockReason).toContain('timed out');

    const thrown = await runAgentHooks([shell('bad', 'promptSubmit', 'throw')], { ...base, trigger: 'promptSubmit' }, fakeShell);
    expect(thrown.blockReason).toContain('spawn failed');
  });

  it('turns agentStop / postToolUse failures and agentStop prompts into a follow-up (KR-81, KR-85)', async () => {
    const stop = await runAgentHooks([
      shell('tests', 'agentStop', 'exit 1 2 tests failed'),
      agent('docs', 'agentStop', 'Update the changelog.'),
    ], { ...base, trigger: 'agentStop' }, fakeShell);
    expect(stop.blocked).toBe(false);
    expect(stop.followUp).toBe('The "tests" hook failed (exit code 1). Fix the problem it reports, then continue:\n2 tests failed\n\nUpdate the changelog.');

    const post = await runAgentHooks([shell('lint', 'postToolUse', 'exit 1 lint error', { matcher: 'write' })], { ...base, trigger: 'postToolUse', toolName: 'Write', toolOutput: 'ok' }, fakeShell);
    expect(post.followUp).toContain('lint error');
    expect(post.blocked).toBe(false);
  });

  it('never blocks session start or compaction (KR-82, KR-83)', async () => {
    for (const trigger of ['sessionStart', 'preCompact', 'postCompact'] as const) {
      const outcome = await runAgentHooks([shell('x', trigger, 'exit 1 failed'), shell('y', trigger, 'exit 0 kept')], { ...base, trigger }, fakeShell);
      expect(outcome.blocked).toBe(false);
      expect(outcome.context).toContain('failed="true"');
      expect(outcome.context).toContain('kept');
    }
  });
});
