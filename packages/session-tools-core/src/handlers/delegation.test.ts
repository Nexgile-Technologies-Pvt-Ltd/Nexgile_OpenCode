import { describe, expect, it } from 'bun:test';
import { handleAttemptCompletion, handleMessageTask, handleNewParallelTasks, handleNewTask, MAX_PARALLEL_CHILDREN, parseMarkdownChecklist } from './delegation.ts';
import type { DelegationTaskInput, SessionToolContext } from '../context.ts';
import { getSessionToolDefs, getSessionSafeAllowedToolNames } from '../tool-defs.ts';

const text = (result: { content: Array<{ type: string; text?: string }> }) => result.content.map(c => c.text ?? '').join('');

function delegationCtx() {
  const single: DelegationTaskInput[] = [];
  const batches: Array<{ tasks: DelegationTaskInput[]; team?: boolean; background?: boolean }> = [];
  const ctx = {
    delegation: {
      newTask: async (task: DelegationTaskInput) => { single.push(task); return { ok: true as const, text: 'Subtask s1 completed.\n\nResult:\ndone' }; },
      newParallelTasks: async (input: { tasks: DelegationTaskInput[]; team?: boolean; background?: boolean }) => { batches.push(input); return { ok: true as const, text: '# Parallel batch complete' }; },
    },
  } as unknown as SessionToolContext;
  return { ctx, single, batches };
}

describe('new_task (MSH-07)', () => {
  it('delegates one sub-task and answers with its result', async () => {
    const { ctx, single } = delegationCtx();
    const result = await handleNewTask(ctx, { mode: 'code', message: 'Add a header', todos: '- [ ] write it\n- [x] plan it' });
    expect(result.isError).toBeFalsy();
    expect(text(result)).toContain('Result:\ndone');
    expect(single).toEqual([{ mode: 'code', message: 'Add a header', todos: '- [ ] write it\n- [x] plan it' }]);
  });

  it('needs a mode and a message, and refuses todos that are no checklist', async () => {
    const { ctx, single } = delegationCtx();
    expect(text(await handleNewTask(ctx, { mode: ' ', message: 'x' }))).toContain("'mode'");
    expect(text(await handleNewTask(ctx, { mode: 'code', message: '' }))).toContain("'message'");
    expect(text(await handleNewTask(ctx, { mode: 'code', message: 'x', todos: 'just prose' }))).toContain('Invalid todos format');
    expect(single).toHaveLength(0);
  });

  it('drops a null todos', async () => {
    const { ctx, single } = delegationCtx();
    await handleNewTask(ctx, { mode: 'tester', message: 'Test it', todos: null });
    expect(single[0]).toEqual({ mode: 'tester', message: 'Test it' });
  });

  it('is unavailable without the backend callbacks', async () => {
    expect((await handleNewTask({} as SessionToolContext, { mode: 'code', message: 'x' })).isError).toBe(true);
  });
});

describe('new_parallel_tasks (MSH-07)', () => {
  it('starts every child in one call', async () => {
    const { ctx, batches } = delegationCtx();
    const result = await handleNewParallelTasks(ctx, {
      tasks: [{ mode: 'tester', message: 'Test', name: 'tester' }, { mode: 'reviewer', message: 'Review', name: null }],
    });
    expect(result.isError).toBeFalsy();
    expect(batches).toEqual([{ tasks: [{ mode: 'tester', message: 'Test', name: 'tester' }, { mode: 'reviewer', message: 'Review' }], team: false }]);
  });

  it(`caps a call at ${MAX_PARALLEL_CHILDREN} children and starts none over it`, async () => {
    const { ctx, batches } = delegationCtx();
    const tasks = Array.from({ length: MAX_PARALLEL_CHILDREN + 1 }, (_, i) => ({ mode: 'code', message: `part ${i}` }));
    const result = await handleNewParallelTasks(ctx, { tasks });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(`At most ${MAX_PARALLEL_CHILDREN} children per call`);
    expect(batches).toHaveLength(0);
  });

  it('starts none when one entry is invalid', async () => {
    const { ctx, batches } = delegationCtx();
    const result = await handleNewParallelTasks(ctx, { tasks: [{ mode: 'code', message: 'ok' }, { mode: '', message: 'no mode' }] });
    expect(text(result)).toContain('tasks[1]');
    expect(text(result)).toContain('No sub-task was started');
    expect(batches).toHaveLength(0);
    expect((await handleNewParallelTasks(ctx, { tasks: [] })).isError).toBe(true);
  });
});

describe('attempt_completion (MSH-07)', () => {
  it('hands the result to the delegating chat', async () => {
    const results: string[] = [];
    const ctx = { delegatedCompletion: { complete: async (r: string) => { results.push(r); return { message: 'End your reply now.' }; } } } as unknown as SessionToolContext;
    const result = await handleAttemptCompletion(ctx, { result: '  All tests pass.  ' });
    expect(result.isError).toBeFalsy();
    expect(results).toEqual(['All tests pass.']);
    expect((await handleAttemptCompletion(ctx, { result: ' ' })).isError).toBe(true);
  });

  it('ends a chat nobody delegated with its result as the answer', async () => {
    const completed: string[] = [];
    const ctx = { completeTask: async (r: string) => { completed.push(r); return { message: 'Shown.' }; } } as unknown as SessionToolContext;
    const result = await handleAttemptCompletion(ctx, { result: ' Done. ' });
    expect(result.isError).toBeFalsy();
    expect(text(result)).toBe('Shown.');
    expect(completed).toEqual(['Done.']);
    expect((await handleAttemptCompletion({} as SessionToolContext, { result: 'done' })).isError).toBe(true);
  });

  it('refuses a result its checks refuse, and hands on nothing', async () => {
    const completed: string[] = [];
    const ctx = {
      checkCompletion: async (r: string) => (r.includes('npm test') ? 'Not completed: your result describes these commands as run' : undefined),
      completeTask: async (r: string) => { completed.push(r); return { message: 'Shown.' }; },
    } as unknown as SessionToolContext;
    const refused = await handleAttemptCompletion(ctx, { result: '`npm test` passed.' });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('Not completed: your result describes these commands as run');
    expect(completed).toEqual([]);
    expect((await handleAttemptCompletion(ctx, { result: 'Fixed the typo.' })).isError).toBeFalsy();
    expect(completed).toEqual(['Fixed the typo.']);
  });

  it('is offered to every chat, as in the Coding Agent; new_task and new_parallel_tasks too', () => {
    const names = (opts?: Parameters<typeof getSessionToolDefs>[0]) => getSessionToolDefs(opts).map(def => def.name);
    expect(names()).toEqual(expect.arrayContaining(['new_task', 'new_parallel_tasks', 'attempt_completion']));
    expect(names({ includeAttemptCompletion: false })).not.toContain('attempt_completion');
    expect(names({ profile: 'coding' })).toEqual(expect.arrayContaining(['new_task', 'new_parallel_tasks', 'attempt_completion']));
    // Explore runs them (the approval prompt is the permission pipeline's)
    expect([...getSessionSafeAllowedToolNames({ includeAttemptCompletion: true })]).toEqual(expect.arrayContaining(['new_task', 'new_parallel_tasks', 'attempt_completion']));
  });
});

describe('background sub-tasks and message_task (Coding Agent G3, G4)', () => {
  it('new_task passes background: true on, and nothing for false or null', async () => {
    const { ctx, single } = delegationCtx();
    await handleNewTask(ctx, { mode: 'code', message: 'Build', background: true });
    await handleNewTask(ctx, { mode: 'code', message: 'Build', background: null });
    await handleNewTask(ctx, { mode: 'code', message: 'Build', background: false });
    expect(single).toEqual([{ mode: 'code', message: 'Build', background: true }, { mode: 'code', message: 'Build' }, { mode: 'code', message: 'Build' }]);
  });

  it('new_parallel_tasks passes background: true on', async () => {
    const { ctx, batches } = delegationCtx();
    await handleNewParallelTasks(ctx, { tasks: [{ mode: 'tester', message: 'Test' }], background: true });
    await handleNewParallelTasks(ctx, { tasks: [{ mode: 'tester', message: 'Test' }], background: null });
    expect(batches).toEqual([{ tasks: [{ mode: 'tester', message: 'Test' }], team: false, background: true }, { tasks: [{ mode: 'tester', message: 'Test' }], team: false }]);
  });

  it('message_task sends to the sub-task by id and answers with what came back', async () => {
    const sent: Array<{ taskId: string; message: string }> = [];
    const ctx = { delegation: { messageTask: async (input: { taskId: string; message: string }) => { sent.push(input); return input.taskId === 'bad' ? { ok: false as const, error: 'No task has the id "bad"' } : { ok: true as const, text: 'Subtask t1 completed.' }; } } } as unknown as SessionToolContext;
    expect(text(await handleMessageTask(ctx, { task_id: ' t1 ', message: 'Make it blue' }))).toBe('Subtask t1 completed.');
    const refused = await handleMessageTask(ctx, { task_id: 'bad', message: 'x' });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('No task has the id "bad"');
    expect(text(await handleMessageTask(ctx, { task_id: '', message: 'x' }))).toContain("'task_id'");
    expect(text(await handleMessageTask(ctx, { task_id: 't1', message: ' ' }))).toContain("'message'");
    expect(sent).toEqual([{ taskId: 't1', message: 'Make it blue' }, { taskId: 'bad', message: 'x' }]);
    expect((await handleMessageTask({} as SessionToolContext, { task_id: 't1', message: 'x' })).isError).toBe(true);
  });

  it('attempt_completion waits for background sub-tasks first: what they sent refuses it, unchecked', async () => {
    const completed: string[] = [];
    let checks = 0;
    let waiting: string | undefined = 'Results or messages reached you before you finished (they follow this result), so your result was NOT sent.';
    const ctx = {
      delegation: { waitForBackground: async () => { const w = waiting; waiting = undefined; return w; } },
      checkCompletion: async () => { checks++; return undefined; },
      completeTask: async (r: string) => { completed.push(r); return { message: 'Shown.' }; },
    } as unknown as SessionToolContext;
    const refused = await handleAttemptCompletion(ctx, { result: 'Done.' });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain('so your result was NOT sent');
    expect(checks).toBe(0);
    expect(completed).toEqual([]);
    expect(text(await handleAttemptCompletion(ctx, { result: 'Done.' }))).toBe('Shown.');
    expect(completed).toEqual(['Done.']);
  });

  it('message_task is offered with the other delegation tools, and new_task describes background', () => {
    const defs = getSessionToolDefs();
    expect(defs.map(def => def.name)).toContain('message_task');
    expect(getSessionToolDefs({ profile: 'coding' }).map(def => def.name)).toContain('message_task');
    expect([...getSessionSafeAllowedToolNames({ includeAttemptCompletion: true })]).toContain('message_task');
    expect(defs.find(def => def.name === 'new_task')!.description).toContain('background');
  });
});

describe('parseMarkdownChecklist', () => {
  it('reads the Coding Agent checklist marks', () => {
    expect(parseMarkdownChecklist('- [ ] a\n- [x] b\n* [-] c\n1. [ ] d\nprose\n- e')).toEqual([
      { content: 'a', status: 'pending' },
      { content: 'b', status: 'completed' },
      { content: 'c', status: 'in_progress' },
      { content: 'd', status: 'pending' },
      { content: 'e', status: 'pending' },
    ]);
  });
});
