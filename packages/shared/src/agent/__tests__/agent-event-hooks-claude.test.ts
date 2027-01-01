/**
 * Claude backend wiring of the Post Tool Use hooks (E7-2): the SDK's PostToolUse and
 * PostToolUseFailure events run them, and their output becomes additionalContext.
 */
import { describe, expect, it } from 'bun:test';
import { agentPostToolUseHook } from '../claude-agent/turn-control.ts';

type Call = { toolName: string; input: unknown; output: string; isError: boolean };

function fakeAgent(context: string | null, skillOffer: string | null = null) {
  const calls: Call[] = [];
  const agent = {
    config: {},
    runPostToolUseHooks: async (toolName: string, input: unknown, output: string, isError: boolean) => {
      calls.push({ toolName, input, output, isError });
      return context;
    },
    fileSkillOfferFor: () => skillOffer,
  };
  return { agent, calls };
}

describe('agentPostToolUseHook (KR-85, Claude)', () => {
  it('passes the result to the hooks and returns their output as additionalContext', async () => {
    const { agent, calls } = fakeAgent('<hook_output hook="lint" trigger="postToolUse">\nok\n</hook_output>');
    const result = await agentPostToolUseHook.call(agent as never, {
      hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: 'a.ts' }, tool_response: 'written',
    });
    expect(calls).toEqual([{ toolName: 'Write', input: { file_path: 'a.ts' }, output: 'written', isError: false }]);
    expect(result).toEqual({
      continue: true,
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: '<hook_output hook="lint" trigger="postToolUse">\nok\n</hook_output>' },
    });
  });

  it('adds the skills a touched file brings after the hooks\' output (SKL-06)', async () => {
    const { agent } = fakeAgent('hook says ok', '<skills_offered>\nweb\n</skills_offered>');
    const result = await agentPostToolUseHook.call(agent as never, {
      hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'apps/web/a.ts' }, tool_response: 'x',
    });
    expect(result).toEqual({
      continue: true,
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'hook says ok\n<skills_offered>\nweb\n</skills_offered>' },
    });
  });

  it('runs on failed calls too, and stays quiet without output', async () => {
    const { agent, calls } = fakeAgent(null);
    const result = await agentPostToolUseHook.call(agent as never, {
      hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'false' }, error: 'exit 1',
    });
    expect(calls[0]).toMatchObject({ toolName: 'Bash', output: 'exit 1', isError: true });
    expect(result).toEqual({ continue: true });
    // Other events are ignored
    expect(await agentPostToolUseHook.call(agent as never, { hook_event_name: 'PreToolUse', tool_name: 'Bash' })).toEqual({ continue: true });
    expect(calls).toHaveLength(1);
  });
});
