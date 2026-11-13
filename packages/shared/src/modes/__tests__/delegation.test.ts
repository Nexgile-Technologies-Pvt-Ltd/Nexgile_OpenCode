import { describe, expect, it } from 'bun:test';
import {
  delegatedFirstMessage,
  delegatedSessionName,
  delegationDepth,
  depthLimitRefusal,
  formatParallelBatchAggregate,
  formatSubtaskResult,
  isBuiltInExploreHelper,
  MAX_DELEGATION_DEPTH,
  resolveDelegationMode,
} from '../delegation.ts';
import { getModeBySlug } from '../builtin.ts';
import { claudeDisallowedToolsForMode, isToolOfferedInMode } from '../tool-groups.ts';
import { MODE_TOOL_NAMES_NOTE } from '../prompt.ts';
import type { ModeConfig } from '../types.ts';

describe('delegation into modes (MSH-07)', () => {
  it('delegates to listed modes and the Explore helper, never to Coordinator or Greenfield', () => {
    for (const slug of ['code', 'tester', 'reviewer', 'shipper', 'explore', 'ask']) {
      expect(resolveDelegationMode(slug).ok).toBe(true);
    }
    // the legacy slug ask is Chat
    const chat = resolveDelegationMode('ask');
    expect(chat.ok && chat.mode.slug).toBe('chat');
    for (const slug of ['coordinator', 'greenfield']) {
      const refused = resolveDelegationMode(slug);
      expect(refused.ok).toBe(false);
      expect(!refused.ok && refused.error).toContain('cannot be delegated to');
    }
    expect(resolveDelegationMode('nope')).toEqual({ ok: false, error: 'Invalid mode: nope' });
  });

  it('a folder mode called explore replaces the built-in helper', () => {
    const own = { slug: 'explore', name: 'Explore', roleDefinition: 'x', groups: ['read'] } as ModeConfig;
    expect(isBuiltInExploreHelper('explore')).toBe(true);
    expect(isBuiltInExploreHelper('explore', [own])).toBe(false);
  });

  it(`nests sub-agents at most ${MAX_DELEGATION_DEPTH} levels deep`, () => {
    const parents: Record<string, string | undefined> = { c3: 'c2', c2: 'c1', c1: 'root' };
    const parentOf = (id: string) => parents[id];
    expect(delegationDepth('root', parentOf)).toBe(0);
    expect(delegationDepth('c1', parentOf)).toBe(1);
    expect(delegationDepth('c3', parentOf)).toBe(3);
    expect(delegationDepth('a', id => (id === 'a' ? 'b' : 'a'))).toBe(1);
    expect(depthLimitRefusal(3)).toContain('you are 3 delegation levels below');
  });

  it('names a child by its mode and task, and gives it its to-do list', () => {
    const code = getModeBySlug('code')!;
    expect(delegatedSessionName(code, '\nAdd a dark mode toggle to settings\nmore')).toBe('Code: Add a dark mode toggle to settings');
    expect(delegatedSessionName(code, 'x', 'frontend')).toBe('Code: frontend');
    expect(delegatedSessionName(code, 'a'.repeat(80))).toHaveLength('Code: '.length + 60);
    expect(delegatedFirstMessage('Do it', '- [ ] one')).toBe('Do it\n\nStart from this to-do list (keep it current as you work):\n- [ ] one');
    expect(delegatedFirstMessage('Do it')).toBe('Do it');
  });

  it("formats a child's result as the Coding Agent does", () => {
    expect(formatSubtaskResult('s1', 'code', { status: 'completed', result: 'Done.\nFiles changed:\nsrc/a.ts', viaAttemptCompletion: true }))
      .toBe('Subtask s1 completed.\n\nResult:\nDone.\nFiles changed:\nsrc/a.ts');
    expect(formatSubtaskResult('s1', 'code', { status: 'completed', result: 'Last reply', viaAttemptCompletion: false }))
      .toContain('ended without attempt_completion');
    const stopped = formatSubtaskResult('s1', 'tester', { status: 'stopped' });
    expect(stopped).toContain('The **tester** subtask was stopped by the user');
    expect(stopped).toContain('## Verdict\n\ncancelled');
  });

  it('aggregates a parallel batch with one section per child, in call order', () => {
    const text = formatParallelBatchAggregate([
      { id: 's-t', modeSlug: 'tester', outcome: { status: 'completed', result: 'PASS', viaAttemptCompletion: true } },
      { id: 's-r', modeSlug: 'reviewer', outcome: { status: 'completed', result: 'APPROVE', viaAttemptCompletion: true } },
    ], { teamRequested: true });
    expect(text.startsWith('# Parallel batch complete')).toBe(true);
    expect(text).toContain('Agent Teams are not available');
    expect(text.indexOf('## tester (s-t)\n\nPASS')).toBeLessThan(text.indexOf('## reviewer (s-r)\n\nAPPROVE'));
  });

  it('offers new_task and new_parallel_tasks in every mode except the Explore helper', () => {
    const orchestrator = getModeBySlug('orchestrator')!;
    const chat = getModeBySlug('chat')!;
    const explore = getModeBySlug('explore')!;
    for (const mode of [orchestrator, chat, getModeBySlug('code')!]) {
      expect(isToolOfferedInMode(mode, 'mcp__session__new_task')).toBe(true);
      expect(isToolOfferedInMode(mode, 'mcp__session__new_parallel_tasks')).toBe(true);
    }
    expect(isToolOfferedInMode(explore, 'mcp__session__new_task')).toBe(false);
    expect(claudeDisallowedToolsForMode(explore)).toEqual(expect.arrayContaining(['mcp__session__new_task', 'mcp__session__new_parallel_tasks']));
    expect(claudeDisallowedToolsForMode(orchestrator)).not.toContain('mcp__session__new_task');
    expect(isToolOfferedInMode(explore, 'mcp__session__attempt_completion')).toBe(true);
  });

  it("tells the modes that new_task, new_parallel_tasks and attempt_completion are this app's tools", () => {
    expect(MODE_TOOL_NAMES_NOTE).toContain('switch_mode, plan_exit, ask_followup_question, ask_questions, new_task, new_parallel_tasks and message_task are this app\'s tools of the same names');
    expect(MODE_TOOL_NAMES_NOTE).toContain("attempt_completion is this app's attempt_completion tool when you are a sub-task");
    expect(MODE_TOOL_NAMES_NOTE).not.toContain('new_task is spawn_session');
  });
});
