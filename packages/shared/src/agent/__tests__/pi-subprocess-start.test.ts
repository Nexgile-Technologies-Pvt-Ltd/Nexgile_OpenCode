/**
 * The Pi subprocess starts once, whoever asks first. spawnSubprocess sets `subprocess` only after
 * its awaits (credentials, provider env), and a second caller in that time used to start a second
 * process: the chat's emoji reaction asks the session's agent just as its turn starts (#561), so a
 * chat's first turn, or its first after a Stop, ran two processes and its prompt and the reaction
 * went to different ones (the takeover test's next turn never called its tool on the Linux runner).
 */
import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { PiAgent } from '../pi-agent.ts';
import type { BackendConfig } from '../backend/types.ts';

function createConfig(): BackendConfig {
  return {
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/craft-agent-test' } as any,
    session: { id: 'session-test', workspaceRootPath: '/tmp/craft-agent-test', createdAt: Date.now(), lastUsedAt: Date.now() } as any,
    isHeadless: true,
  };
}

/** A spawn that takes `ms` before the process exists, as the real one awaits credentials first */
function slowSpawn(agent: PiAgent, ms: number, outcome: 'ok' | 'fail' = 'ok'): { spawns: () => number } {
  let count = 0;
  (agent as any).spawnSubprocess = async function (this: PiAgent) {
    count++;
    const n = count;
    this.subprocessReady = new Promise<void>(resolve => setTimeout(resolve, ms));
    await new Promise(resolve => setTimeout(resolve, ms));
    if (outcome === 'fail') throw new Error(`spawn ${n} failed`);
    this.subprocess = { pid: n } as any;
    await this.subprocessReady;
    // Once ready, the start makes its own requests (auto-compaction), which ensure the process too
    await this.ensureSubprocess();
  };
  return { spawns: () => count };
}

describe('PiAgent.ensureSubprocess', () => {
  it('callers that ask while the process is starting wait for that start instead of starting another', async () => {
    const agent = new PiAgent(createConfig());
    const spawn = slowSpawn(agent, 30);
    await Promise.all([agent.ensureSubprocess(), agent.ensureSubprocess(), agent.ensureSubprocess()]);
    expect(spawn.spawns()).toBe(1);
    expect((agent as any).subprocess).toEqual({ pid: 1 });
    // Once it runs, nothing starts again
    await agent.ensureSubprocess();
    expect(spawn.spawns()).toBe(1);
  });

  it('a start ahead of the first message is the start that the message waits for', async () => {
    const agent = new PiAgent(createConfig());
    const spawn = slowSpawn(agent, 30);
    await Promise.all([agent.startAhead(), agent.ensureSubprocess()]);
    expect(spawn.spawns()).toBe(1);
  });

  it('leaves no process behind when the agent is ended while it starts', async () => {
    for (const end of [(agent: PiAgent) => agent.destroy(), (agent: PiAgent) => agent.disposeForRestart()]) {
      const program = join(import.meta.dir, 'pi-subprocess-start.test.ts');
      const agent = new PiAgent({ ...createConfig(), runtime: { paths: { piServer: program, node: process.execPath } } } as never);
      let read!: () => void;
      (agent as any).getPiAuth = () => new Promise(resolve => { read = () => resolve(null); });
      (agent as any).getApiKey = async () => undefined;
      const starting = agent.startAhead();
      starting.catch(() => {});
      await end(agent);
      read();
      await expect(starting).rejects.toThrow('The agent was ended while its process started');
      expect((agent as any).subprocess).toBeNull();
    }
  });

  it('a start that fails fails every caller that waited for it, and the next call starts again', async () => {
    const agent = new PiAgent(createConfig());
    const spawn = slowSpawn(agent, 10, 'fail');
    const results = await Promise.allSettled([agent.ensureSubprocess(), agent.ensureSubprocess()]);
    expect(results.map(result => result.status)).toEqual(['rejected', 'rejected']);
    expect(spawn.spawns()).toBe(1);
    await expect(agent.ensureSubprocess()).rejects.toThrow('spawn 2 failed');
    expect(spawn.spawns()).toBe(2);
  });
});
