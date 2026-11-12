/**
 * hooks.json SessionEnd and TaskAbort around a chat's life (MSH-12), in the Pi backend (whose
 * subprocess is stubbed) and the shared BaseAgent:
 * - deleting a Pi chat runs SessionEnd once, as a Claude chat does;
 * - a user Stop runs TaskAbort with `user_stop`, also when Pi's hard abort ends the turn without
 *   a complete event; a turn handed to the UI or restarted runs none.
 */

import { afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@nexgile/core/types';
import { ensureConfigDir } from '../../config/storage/config-file.ts';
import { PiAgent } from '../pi-agent.ts';
import { cleanupModeState, initializeModeState } from '../mode-manager.ts';
import { AbortReason, type BackendConfig } from '../backend/types.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { approveListedProjectHooks } from '../../agent-hooks/sources.ts';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';

beforeAll(() => ensureConfigDir());

const dirs: string[] = [];
const sessions: string[] = [];
afterEach(() => {
  for (const id of sessions.splice(0)) cleanupModeState(id);
  for (const dir of dirs.splice(0)) {
    removeTrustedFolder(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A hook that appends {event, stdin} to <root>/log.jsonl. */
function recorder(root: string, id: string, event: string) {
  return {
    id,
    event,
    command: process.execPath,
    args: ['-e', 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>require("fs").appendFileSync(process.argv[1], JSON.stringify({event:process.env.NEXGILE_HOOK_EVENT,payload:JSON.parse(d)})+"\\n"))', join(root, 'log.jsonl')],
  };
}

function project(hooks: (root: string) => unknown[]): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-json-lifecycle-')));
  dirs.push(root);
  mkdirSync(join(root, '.nexgile'));
  writeFileSync(join(root, '.nexgile', 'hooks.json'), JSON.stringify({ version: 1, hooks: hooks(root) }, null, 2));
  approveListedProjectHooks(root);
  addTrustedFolder(root);
  return root;
}

function logged(root: string): Array<{ event: string; payload: Record<string, any> }> {
  const file = join(root, 'log.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
}

async function waitFor(check: () => boolean, ms = 8000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 25));
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function piAgentIn(root: string, sessionId: string) {
  sessions.push(sessionId);
  initializeModeState(sessionId, 'allow-all');
  const agent = new PiAgent({
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: root },
    session: { id: sessionId, workspaceRootPath: root, createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: root },
    isHeadless: true,
  } as unknown as BackendConfig);
  const sent: Array<Record<string, unknown>> = [];
  (agent as any).send = (message: Record<string, unknown>) => { sent.push(message); };
  (agent as any).emitAutomationEvent = async () => {};
  (agent as any).ensureSubprocess = async () => {};
  return { agent, sent };
}

async function collect(iterator: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of iterator) events.push(event);
  return events;
}

/** Start a Pi turn, let it stream a little, then stop it the way `stop` says. */
async function stoppedPiTurn(root: string, sessionId: string, stop: (agent: PiAgent) => void, options: { completeFirst?: boolean } = {}) {
  const { agent, sent } = piAgentIn(root, sessionId);
  const done = collect(agent.chat('write a long answer'));
  await waitFor(() => sent.some(m => m.type === 'prompt'));
  (agent as any).eventQueue.enqueue({ type: 'text_delta', text: 'Once upon a time' });
  if (options.completeFirst) (agent as any).eventQueue.enqueue({ type: 'complete' });
  stop(agent);
  const events = await done;
  return { agent, events };
}

describe('SessionEnd when a chat ends (issue 3)', () => {
  it('deleting a Pi chat runs SessionEnd once', async () => {
    const root = project(r => [recorder(r, 'end', 'SessionEnd')]);
    const { agent } = piAgentIn(root, 'pi-session-end');
    expect(agent.hasHooksJsonEvent('SessionEnd')).toBe(true);
    agent.destroy();
    await waitFor(() => logged(root).length === 1);
    expect(logged(root)[0]).toMatchObject({ event: 'SessionEnd', payload: { event: 'SessionEnd', sessionEnd: { reason: 'other' } } });
    // A second destroy runs nothing more
    agent.destroy();
    await sleep(500);
    expect(logged(root).length).toBe(1);
  }, 15_000);

  it('a restart of the Pi subprocess is not the end of the chat', async () => {
    const root = project(r => [recorder(r, 'end', 'SessionEnd')]);
    const { agent } = piAgentIn(root, 'pi-restart');
    expect(agent.hasHooksJsonEvent('SessionEnd')).toBe(true);
    await agent.disposeForRestart();
    await sleep(800);
    expect(logged(root).length).toBe(0);
    agent.destroy();
    await waitFor(() => logged(root).length === 1);
  }, 15_000);

  it('a Pi chat without SessionEnd hooks ends quietly, and its MCP pool is closed', async () => {
    const root = project(() => []);
    let disconnected = 0;
    const { agent } = piAgentIn(root, 'pi-no-hooks');
    (agent as any).config.mcpPool = { disconnectAll: async () => { disconnected++; } };
    agent.destroy();
    await sleep(50);
    expect(disconnected).toBe(1);
    expect(logged(root).length).toBe(0);
  });
});

describe('SessionEnd when the app quits with the chat open', () => {
  it('runs SessionEnd once with reason app_quit, waits for it, and a later destroy runs none', async () => {
    const root = project(r => [recorder(r, 'end', 'SessionEnd')]);
    const { agent } = piAgentIn(root, 'pi-quit');
    expect(agent.hasHooksJsonEvent('SessionEnd')).toBe(true);
    await agent.endSessionHooks('app_quit', 5_000);
    // Awaited: the hook has finished by the time the call resolves
    expect(logged(root)).toHaveLength(1);
    expect(logged(root)[0]).toMatchObject({ event: 'SessionEnd', payload: { event: 'SessionEnd', sessionEnd: { reason: 'app_quit' } } });
    await agent.endSessionHooks('app_quit', 5_000);
    agent.destroy();
    await sleep(500);
    expect(logged(root)).toHaveLength(1);
  }, 15_000);

  it('a slow SessionEnd hook is stopped at the budget, so quitting never waits longer', async () => {
    const root = project(r => [{
      id: 'slow',
      event: 'SessionEnd',
      command: process.execPath,
      args: ['-e', 'setTimeout(()=>require("fs").writeFileSync(process.argv[1], "late"), 4000)', join(r, 'late.txt')],
    }]);
    const { agent } = piAgentIn(root, 'pi-quit-slow');
    expect(agent.hasHooksJsonEvent('SessionEnd')).toBe(true);
    const start = Date.now();
    await agent.endSessionHooks('app_quit', 400);
    expect(Date.now() - start).toBeLessThan(2_500);
    // The hook's process was stopped: it never got to write
    await sleep(4_500);
    expect(existsSync(join(root, 'late.txt'))).toBe(false);
    agent.destroy();
  }, 15_000);

  it('a chat without SessionEnd hooks resolves at once', async () => {
    const root = project(() => []);
    const { agent } = piAgentIn(root, 'pi-quit-none');
    expect(agent.hasHooksJsonEvent('SessionEnd')).toBe(false);
    const start = Date.now();
    await agent.endSessionHooks('app_quit', 5_000);
    expect(Date.now() - start).toBeLessThan(500);
    agent.destroy();
  });
});

describe('TaskAbort when the user presses Stop (issue 4)', () => {
  it('a Pi turn stopped by the user runs TaskAbort with user_stop, with no complete event', async () => {
    const root = project(r => [recorder(r, 'abort', 'TaskAbort'), recorder(r, 'done', 'TaskComplete')]);
    const { agent, events } = await stoppedPiTurn(root, 'pi-stop', a => a.forceAbort(AbortReason.UserStop));
    expect(events.some(e => e.type === 'complete')).toBe(false);
    const runs = logged(root);
    expect(runs.map(r => r.event)).toEqual(['TaskAbort']);
    expect(runs[0]!.payload.abort).toEqual({ reason: 'user_stop' });
    agent.destroy();
  }, 20_000);

  it('a stopped turn whose complete event arrived first runs TaskAbort once', async () => {
    const root = project(r => [recorder(r, 'abort', 'TaskAbort')]);
    const { agent, events } = await stoppedPiTurn(root, 'pi-stop-complete', a => a.forceAbort(AbortReason.UserStop), { completeFirst: true });
    expect(events.at(-1)?.type).toBe('complete');
    expect(logged(root).length).toBe(1);
    agent.destroy();
  }, 20_000);

  for (const reason of [AbortReason.PlanSubmitted, AbortReason.AuthRequest, AbortReason.Redirect, AbortReason.SourceActivated]) {
    it(`a turn stopped for ${reason} is not aborted: no TaskAbort`, async () => {
      const root = project(r => [recorder(r, 'abort', 'TaskAbort')]);
      const { agent } = await stoppedPiTurn(root, `pi-${reason}`, a => a.forceAbort(reason), { completeFirst: true });
      await sleep(500);
      expect(logged(root).length).toBe(0);
      agent.destroy();
    }, 20_000);
  }

  it('the next turn after a stopped one starts clean', async () => {
    const root = project(r => [recorder(r, 'abort', 'TaskAbort'), recorder(r, 'done', 'TaskComplete')]);
    const { agent, sent } = piAgentIn(root, 'pi-next-turn');
    const first = collect(agent.chat('one'));
    await waitFor(() => sent.filter(m => m.type === 'prompt').length === 1);
    agent.forceAbort(AbortReason.UserStop);
    await first;
    const second = collect(agent.chat('two'));
    await waitFor(() => sent.filter(m => m.type === 'prompt').length === 2);
    (agent as any).eventQueue.enqueue({ type: 'text_complete', text: 'done' });
    (agent as any).eventQueue.enqueue({ type: 'complete' });
    (agent as any).eventQueue.complete();
    await second;
    expect(logged(root).map(r => r.event)).toEqual(['TaskAbort', 'TaskComplete']);
    agent.destroy();
  }, 20_000);

  it('BaseAgent: a user Stop after the complete event still runs TaskAbort once (Claude path)', async () => {
    const root = project(r => [recorder(r, 'abort', 'TaskAbort')]);
    const agent = new TestAgent(createMockBackendConfig({
      workspace: createMockWorkspace({ rootPath: root }),
      session: createMockSession({ id: 'base-stop', workspaceRootPath: root, workingDirectory: root }),
    }));
    agent['chatImpl'] = async function* () {
      (agent as any).markTurnInterrupted(AbortReason.UserStop);
      yield { type: 'complete' } as AgentEvent;
    };
    await collect(agent.chat('hi'));
    expect(logged(root).map(r => r.payload.abort)).toEqual([{ reason: 'user_stop' }]);
    agent.destroy();
  }, 15_000);
});
