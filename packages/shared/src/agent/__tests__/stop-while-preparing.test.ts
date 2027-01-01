/**
 * A Stop that comes before the model was asked: the chat says "Response interrupted" at once, so the turn must not begin any more. The subprocess
 * of a chat takes up to a few seconds to start, and until then there is no run that an abort could end (found with CLI-3: an editor that was
 * closed in the first second left an agent at work that nobody saw).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@nexgile/core/types';
import { ensureConfigDir } from '../../config/storage.ts';
import type { BackendConfig } from '../backend/types.ts';
import { AbortReason } from '../core/index.ts';
import { cleanupModeState, initializeModeState } from '../mode-manager.ts';
import { PiAgent } from '../pi-agent.ts';

const root = mkdtempSync(join(tmpdir(), 'stop-preparing-'));
const CHAT = 'stopped-early';
beforeAll(() => { ensureConfigDir(); });
afterAll(() => { cleanupModeState(CHAT); rmSync(root, { recursive: true, force: true }); });

function preparing() {
  initializeModeState(CHAT, 'allow-all');
  const agent = new PiAgent({
    provider: 'pi', isHeadless: true,
    workspace: { id: 'ws-test', name: 'Test', rootPath: root },
    session: { id: CHAT, workspaceRootPath: root, createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: root },
  } as unknown as BackendConfig);
  const sent: Array<{ type: string; message?: string }> = [];
  const starts: Array<() => void> = [];
  Object.assign(agent, {
    send: (message: { type: string }) => { sent.push(message); },
    emitAutomationEvent: async () => {},
    ensureSubprocess: () => new Promise<void>((done) => { starts.push(done); }),
  });
  const turn = async (message: string) => {
    const events: AgentEvent[] = [];
    for await (const event of agent.chat(message)) events.push(event);
    return events;
  };
  const starting = async (n: number) => { while (starts.length < n) await Bun.sleep(1); return starts[n - 1]!; };
  return { agent, sent, turn, starting, prompts: () => sent.filter((one) => one.type === 'prompt').map((one) => one.message) };
}

describe('a Stop while the turn is prepared', () => {
  it.each(['forceAbort', 'abort'] as const)('%s: the model is never asked, and the next message is', async (how) => {
    const { agent, turn, starting, prompts } = preparing();
    const first = turn('The first message');
    const start = await starting(1);
    if (how === 'abort') await agent.abort();
    else agent.forceAbort(AbortReason.UserStop);
    start();
    expect((await first).filter((event) => event.type === 'error' || event.type === 'typed_error')).toEqual([]);
    expect(prompts()).toEqual([]);

    const second = turn('The second message');
    (await starting(2))();
    while (!prompts().length) await Bun.sleep(1);
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]).toContain('The second message');
    agent.forceAbort(AbortReason.UserStop);
    await second;
  });

  it('a Stop of an earlier turn is none of this one', async () => {
    const { agent, turn, starting, prompts } = preparing();
    agent.forceAbort(AbortReason.UserStop);
    const only = turn('The only message');
    (await starting(1))();
    while (!prompts().length) await Bun.sleep(1);
    agent.forceAbort(AbortReason.UserStop);
    await only;
    expect(prompts()).toHaveLength(1);
  });
});
