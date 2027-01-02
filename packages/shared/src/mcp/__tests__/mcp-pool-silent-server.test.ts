/**
 * A tool server that never answers its handshake (#1113): the first message waits for it once and the
 * chat can say so; no later message waits for it again, and it joins when it does answer.
 */

import { describe, expect, test } from 'bun:test';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { McpClientPool } from '../mcp-pool.ts';
import type { PoolClient } from '../client.ts';
import type { SdkMcpServerConfig } from '../../agent/backend/types.ts';

const server = (url: string): SdkMcpServerConfig => ({ type: 'http', url });
const settle = () => Bun.sleep(5);

class TestPool extends McpClientPool {
  protected override waitingNoticeMs = 1;
  started: string[] = [];
  closed: string[] = [];
  /** How each start of a server ends; without an entry it answers at once */
  answers = new Map<string, Array<Promise<void>>>();

  override async connect(slug: string, config: SdkMcpServerConfig, stillWanted?: () => boolean): Promise<void> {
    this.started.push(slug);
    const answer = this.answers.get(slug)?.shift();
    const client: PoolClient = {
      listTools: async () => { await answer; return [{ name: 'read', inputSchema: { type: 'object' } }]; },
      callTool: async () => ({ content: [] }),
      close: async () => { this.closed.push(slug); },
    };
    if (await this.registerClient(slug, client, stillWanted)) this.activeConfigs.set(slug, config);
  }
}

const timedOut = () => Bun.sleep(20).then(() => { throw new McpError(ErrorCode.RequestTimeout, 'Request timed out'); });

describe('a chat that nobody came back to', () => {
  test('ends the programs on this computer, and its next message starts them again', async () => {
    const pool = new TestPool();
    const program = { type: 'stdio' as const, command: 'clock' };
    const servers = { clock: program, desk: server('https://desk.example.test/mcp') };
    await pool.sync(servers);
    await pool.addEditorServer('mine', { type: 'stdio', command: 'mine' });

    expect(await pool.restPrograms()).toEqual(['clock']);
    expect(pool.closed).toEqual(['clock']);
    // What the editor brought stays: no sync would start it again
    expect(pool.getConnectedSlugs().sort()).toEqual(['desk', 'mine']);
    expect(await pool.restPrograms()).toEqual([]);

    expect(await pool.sync(servers)).toEqual([]);
    expect(pool.getConnectedSlugs().sort()).toEqual(['clock', 'desk', 'mine']);
    expect(pool.started.filter(slug => slug === 'desk')).toHaveLength(1);
  });

  test('a program that did not answer yet does not come after all', async () => {
    const pool = new TestPool();
    let answerNow = () => {};
    pool.answers.set('clock', [timedOut(), new Promise<void>(resolve => { answerNow = resolve; })]);
    const servers = { clock: { type: 'stdio' as const, command: 'clock' } };
    await pool.sync(servers);
    await pool.sync(servers);
    await pool.restPrograms();
    answerNow();
    await settle();
    expect(pool.getConnectedSlugs()).toEqual([]);
  });
});

describe('a tool server that does not answer', () => {
  test('is waited for once; later messages go on without it, and get its tools once it answers', async () => {
    const pool = new TestPool();
    let answerNow = () => {};
    pool.answers.set('clock', [timedOut(), new Promise<void>(resolve => { answerNow = resolve; })]);
    const servers = { clock: server('https://clock.example.test/mcp'), desk: server('https://desk.example.test/mcp') };

    expect(await pool.sync(servers)).toEqual(['clock']);
    expect(pool.getConnectedSlugs()).toEqual(['desk']);

    // The second message: a start that has not ended yet does not hold it up, nor is it started twice
    expect(await pool.sync(servers)).toEqual(['clock']);
    expect(await pool.sync(servers)).toEqual(['clock']);
    expect(pool.started.filter(slug => slug === 'clock')).toHaveLength(2);

    answerNow();
    await settle();
    expect(pool.getConnectedSlugs().sort()).toEqual(['clock', 'desk']);
    expect(await pool.sync(servers)).toEqual([]);
  });

  test('is waited for again when its configuration changed', async () => {
    const pool = new TestPool();
    pool.answers.set('clock', [timedOut()]);
    await pool.sync({ clock: server('https://clock.example.test/mcp') });
    expect(await pool.sync({ clock: server('https://clock.example.test/v2/mcp') })).toEqual([]);
    expect(pool.isConnected('clock')).toBe(true);
  });

  test('is closed when it answers after it was turned off, or after the session ended', async () => {
    for (const end of [(pool: TestPool) => pool.sync({}), (pool: TestPool) => pool.disconnectAll()]) {
      const pool = new TestPool();
      let answerNow = () => {};
      pool.answers.set('clock', [timedOut(), new Promise<void>(resolve => { answerNow = resolve; })]);
      const servers = { clock: server('https://clock.example.test/mcp') };
      await pool.sync(servers);
      await pool.sync(servers);
      await end(pool);
      answerNow();
      await settle();
      expect(pool.isConnected('clock')).toBe(false);
      expect(pool.closed).toEqual(['clock']);
    }
  });

  test('an error that comes at once is tried again with the next message', async () => {
    const pool = new TestPool();
    const refused = Promise.reject(new Error('spawn nope ENOENT'));
    refused.catch(() => {});
    pool.answers.set('clock', [refused]);
    const servers = { clock: server('https://clock.example.test/mcp') };
    expect(await pool.sync(servers)).toEqual(['clock']);
    expect(await pool.sync(servers)).toEqual([]);
  });
});

describe('what a message waits for', () => {
  test('is told after a moment, shorter with each server that starts, and empty at the end', async () => {
    const pool = new TestPool();
    const told: string[][] = [];
    pool.onWaiting = slugs => told.push(slugs);
    pool.answers.set('clock', [timedOut()]);
    pool.answers.set('desk', [Bun.sleep(10)]);
    await pool.sync({ clock: server('https://clock.example.test/mcp'), desk: server('https://desk.example.test/mcp') });
    expect(told).toEqual([['clock', 'desk'], ['clock'], []]);
  });

  test('is not told when every server starts at once', async () => {
    const pool = new TestPool();
    const told: string[][] = [];
    pool.onWaiting = slugs => told.push(slugs);
    await pool.sync({ desk: server('https://desk.example.test/mcp') });
    await settle();
    expect(told).toEqual([]);
  });
});
