import { afterEach, describe, expect, it } from 'bun:test';
import { PiAgent } from '../pi-agent.ts';
import { AbortReason } from '../backend/types.ts';
import { nothingToCompactNote } from '../pi-agent/chat.ts';

const agents: PiAgent[] = [];
function makeAgent(): any {
  const agent = new PiAgent({
    provider: 'pi', isHeadless: true,
    workspace: { id: 'pi-compact-test', name: 'Test', rootPath: '/tmp/pi-compact-test' } as any,
  });
  agents.push(agent);
  (agent as any).ensureSubprocess = async () => {};
  return agent;
}
afterEach(() => { for (const agent of agents.splice(0)) agent.destroy(); });
async function collect(stream: AsyncIterable<any>) {
  const events: any[] = [];
  for await (const event of stream) events.push(event);
  return events;
}
const result = {
  summary: 'summary', firstKeptEntryId: 'kept', tokensBefore: 419_000,
  estimatedTokensAfter: 12_000,
  contextUsage: { tokens: null, contextWindow: 500_000 },
  compactionSettings: { enabled: true, reserveTokens: 31_000 },
};

describe('Pi manual compaction RPC', () => {
  it('waits for real completion then emits fresh occupancy, one manual success, complete', async () => {
    const agent = makeAgent();
    let finish!: () => void;
    const ready = new Promise<void>(resolve => {
      agent.send = (msg: any) => {
        if (msg.type !== 'compact') return;
        // SDK emits its manual end first; the RPC generator owns notification.
        agent.handleSubprocessEvent({ type: 'compaction_end', reason: 'manual', result, aborted: false });
        finish = () => agent.handleCompactResult({ type: 'compact_result', id: msg.id, success: true, result });
        resolve();
      };
    });
    const events: any[] = [];
    const done = (async () => { for await (const e of agent.chatImpl('/compact')) events.push(e); })();
    await ready;
    expect(events.some(e => e.type === 'info')).toBe(false);
    finish();
    await done;
    expect(events.map(e => e.type)).toEqual(['status', 'context_usage', 'info', 'complete']);
    // "Compacting" makes the host treat the line as compaction progress
    expect(events[0].message).toBe('Compacting conversation...');
    expect(events[1].contextUsage).toMatchObject({ usedTokens: 12_000, limitTokens: 469_000 });
    expect(events[2].compactionTrigger).toBe('manual');
  });

  it('treats an empty successful response as failure, not successful plan acceptance', async () => {
    const agent = makeAgent();
    agent.send = (msg: any) => {
      if (msg.type === 'compact') agent.handleCompactResult({ id: msg.id, success: true });
    };
    const events = await collect(agent.chatImpl('/compact'));
    expect(events.map(e => e.type)).toEqual(['status', 'compaction_failed', 'error', 'complete']);
  });

  it('emits compaction_failed before an RPC error and completion', async () => {
    const agent = makeAgent();
    agent.send = (msg: any) => {
      if (msg.type === 'compact') agent.handleCompactResult({ id: msg.id, success: false, errorMessage: 'Summary failed' });
    };
    const events = await collect(agent.chatImpl('/compact'));
    expect(events.map(e => e.type)).toEqual(['status', 'compaction_failed', 'error', 'complete']);
  });

  it.each([
    ['Nothing to compact (session too small)', 'Nothing to compact yet'],
    ['Already compacted', 'Already compacted:'],
  ])('answers "%s" with a calm note instead of an error', async (errorMessage, start) => {
    const agent = makeAgent();
    agent.send = (msg: any) => {
      if (msg.type === 'compact') agent.handleCompactResult({ id: msg.id, success: false, errorMessage });
    };
    const events = await collect(agent.chatImpl('/compact'));
    // compaction_failed still clears a pending Accept & Compact
    expect(events.map(e => e.type)).toEqual(['status', 'compaction_failed', 'info', 'complete']);
    expect(events[2].message.startsWith(start)).toBe(true);
    // Not a success: "Compacted" would mark the compaction done
    expect(/^compacted/i.test(events[2].message)).toBe(false);
    expect(events[2].compactionTrigger).toBeUndefined();
  });

  it('host timeout cancels the child compaction and reports the failure (#1060)', async () => {
    const agent = makeAgent();
    agent.compactTimeoutMs = 20;
    const sent: any[] = [];
    agent.send = (msg: any) => { sent.push(msg); };
    const events = await collect(agent.chatImpl('/compact'));
    // The deadline both rejects locally and tells the subprocess to abort.
    expect(sent.map((m) => m.type)).toEqual(['compact', 'abort']);
    expect(agent.pendingCompactions.size).toBe(0);
    expect(events.map((e) => e.type)).toEqual(['status', 'compaction_failed', 'error', 'complete']);
    expect(events[2].message).toContain('timed out');
    expect(events[2].message).toContain('cancelled');
    // A late success from the child no longer has a pending request to land on.
    agent.handleCompactResult({ id: sent[0].id, success: true, result });
    expect(agent.pendingCompactions.size).toBe(0);
  });

  it('refuses to steer while a manual compaction owns the turn and reports it in flight (#1058)', async () => {
    const agent = makeAgent();
    const sent: any[] = [];
    let requestId!: string;
    let ready!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    agent.send = (msg: any) => { sent.push(msg); if (msg.type === 'compact') { requestId = msg.id; ready(); } };
    expect(agent.isCompactionInFlight()).toBe(false);
    const done = collect(agent.chatImpl('/compact'));
    await started;
    expect(agent.isCompactionInFlight()).toBe(true);

    expect(agent.redirect('follow-up question')).toBe(false);
    // No steer was sent into a turn with no agent loop, and the compaction was not aborted.
    expect(sent.map((m) => m.type)).toEqual(['compact']);
    expect(agent.pendingCompactions.size).toBe(1);

    agent.handleSubprocessEvent({ type: 'compaction_end', reason: 'manual', result, aborted: false });
    agent.handleCompactResult({ id: requestId, success: true, result });
    const events = await done;
    expect(events.at(-1).type).toBe('complete');
    expect(agent.isCompactionInFlight()).toBe(false);
  });

  it.each(['abort', 'forceAbort', 'destroy'])('cancels pending manual RPC on %s and ignores its late success', async (method) => {
    const agent = makeAgent();
    let requestId!: string;
    let ready!: () => void;
    const sent = new Promise<void>(resolve => { ready = resolve; });
    agent.send = (msg: any) => { if (msg.type === 'compact') { requestId = msg.id; ready(); } };
    const done = collect(agent.chatImpl('/compact'));
    await sent;
    if (method === 'forceAbort') agent.forceAbort(AbortReason.UserStop);
    else await agent[method]();
    expect(agent.pendingCompactions.size).toBe(0);
    agent.handleCompactResult({ id: requestId, success: true, result });
    const events = await done;
    expect(events.map(e => e.type).slice(0, 2)).toEqual(['status', 'compaction_failed']);
    expect(events.some(e => e.type === 'info' || e.type === 'context_usage')).toBe(false);
  });
});

describe('nothingToCompactNote', () => {
  it('leaves real failures as errors', () => {
    expect(nothingToCompactNote('Summary failed')).toBeNull();
    expect(nothingToCompactNote('Compaction timed out after 300s and was cancelled')).toBeNull();
    expect(nothingToCompactNote('402: Insufficient Balance')).toBeNull();
  });
});

describe('what the agent is told once, in a chat that is shortened in the middle of a run', () => {
  it('is given to the process that asks for it, and the line says that it stands in the chat', async () => {
    const agent = makeAgent();
    const sent: any[] = [];
    agent.send = (message: any) => { sent.push(message); };
    agent.contextAfterSummary = async (maxChars: number) => `The rules, in ${maxChars} characters.`;
    agent.handleLine(JSON.stringify({ type: 'after_summary_request', requestId: 'r1', maxChars: 25_000 }));
    await Bun.sleep(0);
    expect(sent).toEqual([{ type: 'after_summary_response', requestId: 'r1', text: 'The rules, in 25000 characters.' }]);
    const line = (event: object) => [...agent.adapter.adaptEvent({ type: 'compaction_end', reason: 'threshold', result, aborted: false, ...event })].find((one: any) => one.type === 'info');
    expect(line({ isSaidAgain: true })).toMatchObject({ compactionTrigger: 'auto', isSaidAgain: true });
    expect(line({})).not.toHaveProperty('isSaidAgain');
  });
});
