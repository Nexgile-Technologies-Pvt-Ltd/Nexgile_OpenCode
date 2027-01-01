/** THR-03 (#144): the coordinator's start_thread and list_threads handlers. */

import { describe, expect, it } from 'bun:test';
import { handleAddFolder, handleAskPerson, handleChangeInstructions, handleListThreads, handleMessageThread, handleRemoveFolder, handleResolveThread, handleStopThread, handlePlanThreads, handleProposeThreads, handleReportToProject, handleStackThreads, handleStartAttempts, handleStartThread, handleTryCommand, handleTryItOut, handleTryResult } from './threads.ts';
import { handleAttemptCompletion } from './delegation.ts';
import type { SessionToolContext, StartThreadToolInput, ThreadsToolCallbacks } from '../context.ts';
import { getSessionToolDefs, SESSION_TOOL_DEFS } from '../tool-defs.ts';

function ctxWith(threads?: Partial<ThreadsToolCallbacks>): SessionToolContext {
  return { threads } as unknown as SessionToolContext;
}

describe('threads handlers', () => {
  it('refuse outside a coordinator', async () => {
    const start = await handleStartThread(ctxWith(), { title: 'a', task: 'b' });
    expect(start.isError).toBe(true);
    expect(start.content[0]!.text).toContain('coordinator');
    const list = await handleListThreads(ctxWith(), {});
    expect(list.isError).toBe(true);
  });

  it('start_thread passes the input and returns the new thread', async () => {
    const seen: StartThreadToolInput[] = [];
    const ctx = ctxWith({
      startThread: async (input) => {
        seen.push(input);
        return { threadId: 'thr_1', state: 'queued', message: 'Thread "Add a health endpoint" is Queued.' };
      },
    });
    const input = { title: 'Add a health endpoint', task: 'Add GET /health returning 200', message_id: 'msg_1', done_when: ['GET /health returns 200'] };
    const result = await handleStartThread(ctx, input);
    expect(result.isError).toBeFalsy();
    expect(seen).toEqual([input]);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ threadId: 'thr_1', state: 'queued' });
  });

  it('start_thread reports a refusal as an error', async () => {
    const result = await handleStartThread(ctxWith({ startThread: async () => { throw new Error('A thread needs a task'); } }), { title: 'x', task: '' });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('start_thread refused: A thread needs a task');
  });

  it('list_threads returns every thread with a total', async () => {
    const result = await handleListThreads(ctxWith({
      listThreads: async () => [{ id: 'thr_1', title: 'A', state: 'queued', folder: '/f', createdAt: '2026-11-10T00:00:00.000Z' }],
    }), {});
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ total: 1, threads: [{ id: 'thr_1', state: 'queued' }] });
  });

  it('are registered: start_thread changes records, list_threads only reads', () => {
    const start = SESSION_TOOL_DEFS.find(d => d.name === 'start_thread');
    const list = SESSION_TOOL_DEFS.find(d => d.name === 'list_threads');
    expect(start?.safeMode).toBe('block');
    expect(start?.readOnly).toBeFalsy();
    expect(list?.safeMode).toBe('allow');
    expect(list?.readOnly).toBe(true);
    expect(start!.inputSchema.safeParse({ title: 'A', task: 'B' }).success).toBe(true);
    expect(start!.inputSchema.safeParse({ title: 'A' }).success).toBe(false);
  });

  it('message_thread, stop_thread and resolve_thread pass the input, and report a refusal as an error', async () => {
    const seen: unknown[] = [];
    const ctx = ctxWith({
      messageThread: async (input) => { seen.push(input); return { threadId: input.thread_id, state: 'working', message: 'Sent.' }; },
      stopThread: async (input) => { seen.push(input); return { threadId: input.thread_id, state: 'stopped', message: 'Stopped.' }; },
      resolveThread: async () => { throw new Error('"A" is working: let it finish'); },
    });
    const sent = await handleMessageThread(ctx, { thread_id: 'thr_1', message: 'Use port 8000.', message_id: 'msg_1' });
    expect(JSON.parse(sent.content[0]!.text)).toMatchObject({ threadId: 'thr_1', state: 'working' });
    const stopped = await handleStopThread(ctx, { thread_id: 'thr_1', reason: 'Duplicate of thr_2.' });
    expect(stopped.isError).toBeFalsy();
    expect(seen).toEqual([{ thread_id: 'thr_1', message: 'Use port 8000.', message_id: 'msg_1' }, { thread_id: 'thr_1', reason: 'Duplicate of thr_2.' }]);
    const resolved = await handleResolveThread(ctx, { thread_id: 'thr_1' });
    expect(resolved.isError).toBe(true);
    expect(resolved.content[0]!.text).toContain('resolve_thread refused: "A" is working');
    // Outside a coordinator they are refused.
    expect((await handleMessageThread(ctxWith(), { thread_id: 'x', message: 'y' })).isError).toBe(true);
    expect((await handleStopThread(ctxWith(), { thread_id: 'x', reason: 'y' })).isError).toBe(true);
  });

  it('message_thread, stop_thread and resolve_thread are registered as changing records, with their inputs checked', () => {
    const def = (name: string) => SESSION_TOOL_DEFS.find(d => d.name === name)!;
    for (const name of ['message_thread', 'stop_thread', 'resolve_thread']) {
      expect(def(name).safeMode).toBe('block');
      expect(def(name).readOnly).toBeFalsy();
    }
    expect(def('message_thread').inputSchema.safeParse({ thread_id: 't', message: 'm' }).success).toBe(true);
    expect(def('message_thread').inputSchema.safeParse({ thread_id: 't', message: 'm', message_id: null, relayed_from: null }).success).toBe(true);
    expect(def('message_thread').inputSchema.safeParse({ thread_id: 't' }).success).toBe(false);
    expect(def('stop_thread').inputSchema.safeParse({ thread_id: 't' }).success).toBe(false);
    expect(def('stop_thread').inputSchema.safeParse({ thread_id: 't', reason: 'x'.repeat(301) }).success).toBe(false);
    expect(def('resolve_thread').inputSchema.safeParse({ thread_id: 't' }).success).toBe(true);
    // Coding profile sessions (the coordinator runs in one) keep them.
    const coding = getSessionToolDefs({ profile: 'coding', hasProject: true }).map(d => d.name);
    expect(coding).toEqual(expect.arrayContaining(['message_thread', 'stop_thread', 'resolve_thread']));
  });

  // THR-04: a thread reports back to its project.
  it('report_to_project records the report in a thread, and refuses elsewhere', async () => {
    const refused = await handleReportToProject({} as SessionToolContext, { outcome: 'finished', summary: 'x', did: '' });
    expect(refused.isError).toBe(true);
    const seen: unknown[] = [];
    const ctx = { threadReport: { report: async (input: unknown) => { seen.push(input); return { message: 'Report recorded (blocked).' }; } } } as unknown as SessionToolContext;
    const input = { outcome: 'blocked' as const, summary: 'Needs a key.', did: 'Read the code.', waits_on: 'STRIPE_KEY' };
    const result = await handleReportToProject(ctx, input);
    expect(result.isError).toBeFalsy();
    expect(result.content[0]!.text).toBe('Report recorded (blocked).');
    expect(seen).toEqual([input]);
  });

  it('offers report_to_project only to a thread session', () => {
    expect(getSessionToolDefs().some(d => d.name === 'report_to_project')).toBe(false);
    expect(getSessionToolDefs({ includeThreadReport: true }).some(d => d.name === 'report_to_project')).toBe(true);
    expect(getSessionToolDefs({ includeThreadReport: true, profile: 'coding', hasProject: true }).some(d => d.name === 'report_to_project')).toBe(true);
    const schema = SESSION_TOOL_DEFS.find(d => d.name === 'report_to_project')!.inputSchema;
    expect(schema.safeParse({ outcome: 'finished', summary: 'Done.', did: 'x' }).success).toBe(true);
    expect(schema.safeParse({ outcome: 'stopped', summary: 'Done.', did: 'x' }).success).toBe(false);
  });

  it('THR-08: propose_threads, plan_threads and ask_person pass their input to the coordinator', async () => {
    const seen: unknown[] = [];
    const ctx = {
      threads: {
        proposeThreads: async (input: unknown) => { seen.push(['propose', input]); return { cardId: 'c1', message: 'posted' }; },
        planThreads: async () => { throw new Error('These threads wait for each other in a circle'); },
        askPerson: async (input: unknown) => { seen.push(['ask', input]); return { cardId: 'q1', message: 'asked' }; },
      },
    } as unknown as SessionToolContext;
    const posted = await handleProposeThreads(ctx, { operation: 'post', threads: [{ key: 'a', title: 'A', task: 'a' }] });
    expect(JSON.parse(posted.content[0]!.text)).toEqual({ cardId: 'c1', message: 'posted' });
    const refused = await handlePlanThreads(ctx, { operation: 'post', threads: [] });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('plan_threads refused: These threads wait');
    await handleAskPerson(ctx, { question: 'Q?', options: [{ label: 'A', consequence: '' }, { label: 'B', consequence: '' }], recommended: 0 });
    expect(seen.map(s => (s as unknown[])[0])).toEqual(['propose', 'ask']);
    expect((await handleAskPerson({} as SessionToolContext, { question: 'Q', options: [], recommended: 0 })).isError).toBe(true);

    const ask = SESSION_TOOL_DEFS.find(d => d.name === 'ask_person')!;
    expect(ask.safeMode).toBe('block');
    expect(ask.inputSchema.safeParse({ question: 'Q?', options: [{ label: 'A', consequence: '' }], recommended: 0 }).success).toBe(false);
    const plan = SESSION_TOOL_DEFS.find(d => d.name === 'plan_threads')!;
    expect(plan.inputSchema.safeParse({ operation: 'post', summary: 's', threads: [{ key: 'a', title: 'A', task: 't', waits_for: ['b'] }] }).success).toBe(true);
  });

  it('PRQ-10: stack_threads passes its input to the coordinator, and says why a stack was refused', async () => {
    const ctx = { threads: { stackThreads: async (input: { operation: string }) => {
      if (input.operation === 'look') throw new Error('There is no branch `big` in this repository.');
      return { cardId: 'c1', message: input.operation };
    } } } as unknown as SessionToolContext;
    expect(JSON.parse((await handleStackThreads(ctx, { operation: 'post', parts: [] })).content[0]!.text)).toEqual({ cardId: 'c1', message: 'post' });
    expect((await handleStackThreads(ctx, { operation: 'look', branch: 'big' })).content[0]!.text).toContain('stack_threads refused: There is no branch `big`');
    expect((await handleStackThreads({} as SessionToolContext, { operation: 'look' })).isError).toBe(true);
    const { inputSchema } = SESSION_TOOL_DEFS.find(d => d.name === 'stack_threads')!;
    expect(inputSchema.safeParse({ operation: 'post', branch: 'big', base: null, parts: [{ key: 'a', title: 'A', task: 't', files: ['src/', 'a.ts#1,3-4'], budget: null }] }).success).toBe(true);
    expect(inputSchema.safeParse({ operation: 'merge' }).success).toBe(false);
  });

  it('PRQ-10: stack_threads passes its input to the coordinator, and says why a stack was refused', async () => {
    const seen: unknown[] = [];
    const ctx = {
      threads: {
        stackThreads: async (input: { operation: string }) => {
          if (input.operation === 'start') throw new Error('The card was dismissed.');
          seen.push(input);
          return { cardId: 's1', message: 'posted' };
        },
      },
    } as unknown as SessionToolContext;
    const args = { operation: 'post' as const, parts: [{ key: 'a', title: 'Table', task: 'Add the table' }, { key: 'b', title: 'Service', task: 'Add the service' }] };
    expect(JSON.parse((await handleStackThreads(ctx, args)).content[0]!.text)).toEqual({ cardId: 's1', message: 'posted' });
    expect(seen).toEqual([args]);
    const refused = await handleStackThreads(ctx, { operation: 'start', card_id: 's1' });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('stack_threads refused: The card was dismissed.');
    expect((await handleStackThreads({} as SessionToolContext, args)).isError).toBe(true);

    const def = SESSION_TOOL_DEFS.find(d => d.name === 'stack_threads')!;
    expect(def.safeMode).toBe('block');
    expect(def.inputSchema.safeParse(args).success).toBe(true);
    expect(def.inputSchema.safeParse({ operation: 'merge' }).success).toBe(false);
  });

  it('THR-17: start_attempts passes its input to the coordinator and says why it was refused', async () => {
    const seen: unknown[] = [];
    const ctx = {
      threads: {
        startAttempts: async (input: { card_id?: string }) => {
          if (input.card_id) throw new Error('The person has not answered the attempts card yet.');
          seen.push(input);
          return { cardId: 'a1', message: 'posted' };
        },
      },
    } as unknown as SessionToolContext;
    const args = { title: 'CSV', task: 'Add CSV export', attempts: [{ profile: 'Work', effort: 'high' as const }, { profile: null, effort: null }] };
    expect(JSON.parse((await handleStartAttempts(ctx, args)).content[0]!.text)).toEqual({ cardId: 'a1', message: 'posted' });
    expect(seen).toEqual([args]);
    const early = await handleStartAttempts(ctx, { card_id: 'a1' });
    expect(early.isError).toBe(true);
    expect(early.content[0]!.text).toContain('start_attempts refused: The person has not answered');
    expect((await handleStartAttempts({} as SessionToolContext, args)).isError).toBe(true);

    const def = SESSION_TOOL_DEFS.find(d => d.name === 'start_attempts')!;
    expect(def.safeMode).toBe('block');
    expect(def.inputSchema.safeParse(args).success).toBe(true);
    expect(def.inputSchema.safeParse({ ...args, attempts: [{ profile: 'Work' }] }).success).toBe(false);
    expect(def.inputSchema.safeParse({ ...args, attempts: [{}, {}, {}, {}, {}] }).success).toBe(false);
  });

  it('THR-03: list_threads asks for detail; change_instructions, add_folder and remove_folder reach the coordinator', async () => {
    const seen: unknown[] = [];
    const ctx = {
      threads: {
        listThreads: async (input: unknown) => { seen.push(['list', input]); return []; },
        changeInstructions: async (input: unknown) => { seen.push(['instructions', input]); return { cardId: 'i1', message: 'posted' }; },
        addFolder: async () => { throw new Error('Only a folder the person named by its full path in their own message can be added'); },
        removeFolder: async (input: unknown) => { seen.push(['remove', input]); return { cardId: 'f1', message: 'posted' }; },
      },
    } as unknown as SessionToolContext;
    await handleListThreads(ctx, { detail: true });
    await handleChangeInstructions(ctx, { text: 'New', why: 'Adds a rule' });
    const refused = await handleAddFolder(ctx, { path: '/somewhere' });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('add_folder refused: Only a folder the person named');
    await handleRemoveFolder(ctx, { path: '/shop' });
    expect(seen).toEqual([['list', { detail: true }], ['instructions', { text: 'New', why: 'Adds a rule' }], ['remove', { path: '/shop' }]]);
    expect((await handleChangeInstructions({} as SessionToolContext, { text: 'x', why: 'y' })).isError).toBe(true);

    const change = SESSION_TOOL_DEFS.find(d => d.name === 'change_instructions')!;
    expect(change.safeMode).toBe('block');
    expect(change.inputSchema.safeParse({ text: 'x'.repeat(16_001), why: 'y' }).success).toBe(false);
    expect(SESSION_TOOL_DEFS.find(d => d.name === 'list_threads')!.inputSchema.safeParse({ detail: true }).success).toBe(true);
  });

  it('CWK-4: try_it_out waits for the other agent and hands its words on; elsewhere it is refused', async () => {
    const seen: unknown[] = [];
    const ctx = { threadReport: { report: async () => ({ message: '' }), tryOut: async (input: unknown) => { seen.push(input); return { message: 'All 3 lines hold.' }; } } } as unknown as SessionToolContext;
    const result = await handleTryItOut(ctx, { start: 'npm run dev', look_at: 'the basket' });
    expect(result.isError).toBeFalsy();
    expect(result.content[0]!.text).toBe('All 3 lines hold.');
    expect(seen).toEqual([{ start: 'npm run dev', look_at: 'the basket' }]);
    expect((await handleTryItOut({ threadReport: { report: async () => ({ message: '' }) } } as unknown as SessionToolContext, {})).isError).toBe(true);
    const failed = await handleTryItOut({ threadReport: { tryOut: async () => { throw new Error('The project is gone.'); } } } as unknown as SessionToolContext, {});
    expect(failed.isError).toBe(true);
    expect(failed.content[0]!.text).toContain('The project is gone.');
  });

  it('CWK-4: try_result and try_command belong to the agent that tries, and a refusal reads as an error', async () => {
    const seen: unknown[] = [];
    const tryOut = {
      result: async (input: unknown) => { seen.push(input); return { ok: seen.length === 1, message: seen.length === 1 ? 'Recorded.' : 'You did nothing in the application.' }; },
      command: async ({ command }: { command: string }) => ({ ok: true, message: `ran ${command}` }),
    };
    const ctx = { tryOut } as unknown as SessionToolContext;
    expect((await handleTryResult(ctx, { line: 1, result: 'holds', sentence: 'It did.' })).isError).toBeFalsy();
    const refused = await handleTryResult(ctx, { also: 'Paid twice', result: 'does_not_hold', sentence: 'Two orders.' });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('You did nothing');
    expect(seen).toHaveLength(2);
    expect((await handleTryCommand(ctx, { command: 'shop --list' })).content[0]!.text).toBe('ran shop --list');
    expect((await handleTryCommand({ tryOut: { result: tryOut.result } } as unknown as SessionToolContext, { command: 'x' })).isError).toBe(true);
    for (const result of [await handleTryResult({} as SessionToolContext, { line: 1, result: 'holds', sentence: 'x' }), await handleTryCommand({} as SessionToolContext, { command: 'x' })]) expect(result.isError).toBe(true);
  });

  it('CWK-4: the agent that tries may not end before it said something about every line', async () => {
    let open: string | undefined = 'Lines 2, 3 have no result yet.';
    const completed: string[] = [];
    const ctx = { tryOut: { result: async () => ({ ok: true, message: '' }), unfinished: () => open }, delegatedCompletion: { complete: async (result: string) => { completed.push(result); return { message: 'Recorded.' }; } } } as unknown as SessionToolContext;
    const held = await handleAttemptCompletion(ctx, { result: 'Tried it.' });
    expect(held.isError).toBe(true);
    expect(held.content[0]!.text).toContain('Lines 2, 3');
    expect(completed).toEqual([]);
    open = undefined;
    expect((await handleAttemptCompletion(ctx, { result: 'Tried it.' })).isError).toBeFalsy();
    expect(completed).toEqual(['Tried it.']);
  });
});
