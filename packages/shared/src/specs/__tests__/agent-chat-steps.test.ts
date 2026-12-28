/** LIV-1: how the steps of an answer are named, which calls are steps, and what is taken of what a runner says. */
import { describe, expect, test } from 'bun:test';
import { AGENT_CHAT_STEP_KINDS, AGENT_CHAT_STEP_LIMITS, AgentChatTodo } from '@nexgile/platform-client';
import { SPECS_MCP_TOOL_NAMES } from '@nexgile/platform-client/mcp-tools';
import { specAgentChatEventOf } from '../agent-chat-runner.ts';
import {
  SPEC_AGENT_STEP_REF_MAX_CHARS,
  SPEC_AGENT_STEP_TOOLS,
  SPEC_AGENT_TODO_LINE_MAX_CHARS,
  SPEC_AGENT_TODO_LINES_MAX,
  specAgentChatStepOf,
  specAgentChatTodoOf,
  specAgentStepName,
  specAgentStepTool,
  stepToolOf,
} from '../agent-chat-steps.ts';

describe('how a step is named', () => {
  test('by its tool and its target: what it does while it goes on, what it did once it is done', () => {
    expect(specAgentStepName('read_spec_document', 'running', 'Saved basket › Requirements')).toBe('Reading Saved basket › Requirements');
    expect(specAgentStepName('read_spec_document', 'done', 'Saved basket › Requirements')).toBe('Read Saved basket › Requirements');
    expect(specAgentStepName('read_spec_document', 'done', null)).toBe('Read a document');
    expect(specAgentStepName('read_knowledge_file', 'done', 'Weekly, 12 December')).toBe('Read Weekly, 12 December');
    expect(specAgentStepName('search_code', 'done', null)).toBe('Searched the code');
    expect(specAgentStepName('ask_questions', 'done', null)).toBe('Asked questions');
    expect([specAgentStepName('read_what_waits', 'running' as never, null), specAgentStepName('read_what_waits', 'done', null)]).toEqual(['Reading what waits for you', 'Read what waits for you']);
    expect(specAgentStepName('suggest_spec_change', 'running', null)).toBe('Suggesting a change in a document');
  });

  test('one that failed or was stopped is not said to be done', () => {
    for (const state of ['failed', 'stopped'] as const) expect(specAgentStepName('read_code_file', state, 'src/basket.ts')).toBe('Reading src/basket.ts');
  });

  test('every tool has its kind and its words, without the name of the tool', () => {
    for (const [name, t] of Object.entries(SPEC_AGENT_STEP_TOOLS)) {
      expect(AGENT_CHAT_STEP_KINDS).toContain(t.kind);
      for (const words of [specAgentStepName(name, 'running', null), specAgentStepName(name, 'done', null)]) {
        expect([name, /^[A-Z][A-Za-z' ,-]+$/.test(words), words.includes('_')]).toEqual([name, true, false]);
      }
    }
  });

  test('every tool of the Specs server is described: a new one gets its words here', () => {
    expect(SPECS_MCP_TOOL_NAMES.filter((name) => !Object.hasOwn(SPEC_AGENT_STEP_TOOLS, name))).toEqual([]);
  });

  test('a tool that nobody described is one of its first word, and never fails', () => {
    expect(stepToolOf('search_minutes')).toMatchObject({ kind: 'search' });
    expect(stepToolOf('list_minutes')).toMatchObject({ kind: 'read' });
    expect(stepToolOf('propose_minutes')).toMatchObject({ kind: 'write' });
    for (const name of ['juggle', '', '__proto__', 'constructor', 'toString']) expect(stepToolOf(name)).toBe(SPEC_AGENT_STEP_TOOLS.other!);
  });
});

describe('which calls are steps', () => {
  test("the tools of the chat's own source by their names, those of the session by ours", () => {
    expect(specAgentStepTool('mcp__specs-chat-1__read_spec_document', 'specs-chat-1')).toBe('read_spec_document');
    expect(specAgentStepTool('mcp__specs-chat-1__a_new_tool', 'specs-chat-1')).toBe('a_new_tool');
    expect(['Read', 'Grep', 'Glob', 'Bash', 'WebSearch', 'mcp__session__code_history', 'mcp__session__nxgraph_calls'].map((n) => specAgentStepTool(n, null))).toEqual(['read_code_file', 'search_code', 'search_code', 'run_command', 'search_web', 'read_code_history', 'follow_code']);
  });

  test('a tool of another source, and one with a name that is none, is the work on the answer', () => {
    expect(specAgentStepTool('mcp__other__read_spec_document', 'specs-chat-1')).toBe('other');
    expect(specAgentStepTool('mcp__specs-chat-1__read_spec_document', null)).toBe('other');
    expect(specAgentStepTool('mcp__specs-chat-1__Drop Table', 'specs-chat-1')).toBe('other');
    expect(specAgentStepTool('constructor', null)).toBe('other');
  });

  test("the agent's own bookkeeping is none", () => {
    for (const n of ['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'ToolSearch']) expect(specAgentStepTool(n, 'specs-chat-1')).toBeNull();
  });
});

describe('what is taken of what a runner says', () => {
  const step = (over: Record<string, unknown> = {}) => ({ id: 's1', state: 'running', tool: 'read_spec_document', target: { kind: 'document', ref: 'saved-basket', part: 'design', project: 'NEX' }, ...over });

  test('a step that starts with its target, and one that ends', () => {
    expect(specAgentChatStepOf(step())).toEqual({ id: 's1', state: 'running', tool: 'read_spec_document', target: { kind: 'document', ref: 'saved-basket', part: 'design', project: 'NEX' } });
    for (const state of ['done', 'failed', 'stopped'] as const) expect(specAgentChatStepOf({ id: 's1', state, tool: 'x', result: 'the text of a document' })).toEqual({ id: 's1', state });
    // nothing else goes on with it
    expect(specAgentChatStepOf(step({ input: { query: 'secret' }, target: { kind: 'code', ref: 'a/b/c.ts', line: 7, text: 'secret' } }))).toEqual({ id: 's1', state: 'running', tool: 'read_spec_document', target: { kind: 'code', ref: 'a/b/c.ts', line: 7 } });
  });

  test('a broken one is none; a broken target is left out of its step', () => {
    for (const bad of [null, 'x', [], {}, step({ id: 'S 1' }), step({ id: undefined }), step({ state: 'paused' }), step({ tool: 'Read File' }), step({ tool: undefined }), step({ tool: 'x'.repeat(61) })]) expect(specAgentChatStepOf(bad)).toBeNull();
    for (const target of [null, 'x', [], { kind: 'planet', ref: 'x' }, { kind: 'document' }, { kind: 'document', ref: '' }, { kind: 'document', ref: 'a\nb' }, { kind: 'code', ref: 'x'.repeat(SPEC_AGENT_STEP_REF_MAX_CHARS + 1) }, { kind: 'toString', ref: 'x' }]) {
      expect(specAgentChatStepOf(step({ target }))).toEqual({ id: 's1', state: 'running', tool: 'read_spec_document' });
    }
    for (const line of [0, -1, 1.5, '3', 1e9]) expect(specAgentChatStepOf(step({ target: { kind: 'code', ref: 'a/b/c.ts', line } }))).toMatchObject({ target: { kind: 'code', ref: 'a/b/c.ts' } });
  });

  const line = (n: number, over: Record<string, unknown> = {}) => ({ id: `t${n}`, words: `Line ${n}`, state: 'open', ...over });
  test('a to-do list of at most 30 lines, each with its id once', () => {
    const all = Array.from({ length: SPEC_AGENT_TODO_LINES_MAX }, (_, i) => line(i + 1));
    expect(specAgentChatTodoOf({ lines: all, more: 4 })).toEqual({ lines: all as never, more: 4 });
    for (const bad of [null, [], {}, { lines: [], more: 0 }, { lines: [...all, line(31)], more: 0 }, { lines: [line(1), line(1)], more: 0 }, { lines: [line(1)], more: -1 }, { lines: [line(1)] }, { lines: [null], more: 0 }]) expect(specAgentChatTodoOf(bad)).toBeNull();
    for (const over of [{ id: 'x1' }, { words: '' }, { words: 'a\nb' }, { words: 'x'.repeat(SPEC_AGENT_TODO_LINE_MAX_CHARS + 1) }, { state: 'perhaps' }, { state: 'constructor' }]) expect(specAgentChatTodoOf({ lines: [line(1, over)], more: 0 })).toBeNull();
  });

  test('the limits are those that the API says', () => {
    expect([SPEC_AGENT_TODO_LINES_MAX, SPEC_AGENT_TODO_LINE_MAX_CHARS]).toEqual([AGENT_CHAT_STEP_LIMITS.todoLines, AGENT_CHAT_STEP_LIMITS.todoLineChars]);
    expect(AgentChatTodo.safeParse(specAgentChatTodoOf({ lines: [line(1, { words: 'x'.repeat(300) })], more: 0 })).success).toBe(true);
  });

  test('the events step and todo; one without what it is about is no event, and a kind nobody knows neither', () => {
    const event = (over: Record<string, unknown>) => ({ chatId: 'c', messageId: 'm', seq: 3, ...over });
    expect(specAgentChatEventOf(event({ kind: 'step', step: step() }))).toMatchObject({ kind: 'step', step: { id: 's1', state: 'running' } });
    expect(specAgentChatEventOf(event({ kind: 'todo', todo: { lines: [line(1)], more: 0 } }))).toMatchObject({ kind: 'todo', todo: { more: 0 } });
    for (const bad of [{ kind: 'step' }, { kind: 'todo' }, { kind: 'step', step: { id: 's1' } }, { kind: 'todo', todo: { lines: [] } }, { kind: 'helper' }]) expect(specAgentChatEventOf(event(bad))).toBeNull();
    expect(specAgentChatEventOf(event({ kind: 'delta', text: 'x' }))).toMatchObject({ kind: 'delta', text: 'x' });
  });
});
