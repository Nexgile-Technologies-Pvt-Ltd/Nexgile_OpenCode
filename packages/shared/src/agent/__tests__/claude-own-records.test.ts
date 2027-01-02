import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { query, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { removeFolderNow } from '../../utils/remove-folder.ts';
import { getDefaultOptions, getTextCompletionOptions } from '../options.ts';
import { keepsRecords, removeOldRecords, removeRecord } from '../claude-agent/own-records.ts';

const ID = (n: number) => `${String(n).repeat(8)}-1111-4222-8333-444444444444`;
const before = process.env.CLAUDE_CONFIG_DIR;
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'records-'));
  process.env.CLAUDE_CONFIG_DIR = home;
});
afterEach(() => {
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before;
  removeFolderNow(home);
});

const write = (path: string, daysAgo = 0) => {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '{}\n');
  const at = Date.now() / 1000 - daysAgo * 86_400;
  utimesSync(file, at, at);
};
const isThere = (path: string) => existsSync(join(home, path));

describe("how long Claude Code keeps the record of the app's chats", () => {
  it('a year, and not the 30 days after which it throws them away by itself', () => {
    expect(keepsRecords()).toEqual({ cleanupPeriodDays: 365 });
    expect(getDefaultOptions().settings).toMatchObject({ cleanupPeriodDays: 365 });
  });

  it('as long as the person says, where their settings say it', () => {
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 7 }));
    expect(keepsRecords()).toEqual({});
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ model: 'opus' }));
    expect(keepsRecords()).toEqual({ cleanupPeriodDays: 365 });
  });

  it('leaves a file of settings that is broken to Claude Code, which then removes nothing', () => {
    writeFileSync(join(home, 'settings.json'), '{ "cleanupPeriodDays": 7');
    expect(keepsRecords()).toEqual({});
  });

  it('a title leaves no record at all', () => {
    expect(getTextCompletionOptions().persistSession).toBe(false);
  });
});

describe('the record of a chat goes with the chat', () => {
  it('with its helpers and what lies beside it, and no other one', async () => {
    for (const n of [1, 2]) {
      for (const path of [`projects/-data-shop/${ID(n)}.jsonl`, `projects/-data-shop/${ID(n)}/subagents/a.jsonl`, `file-history/${ID(n)}/a@v1`, `debug/${ID(n)}.txt`]) write(path);
    }
    write('projects/-data-shop/memory/MEMORY.md');
    await removeRecord(ID(1));
    expect(readdirSync(join(home, 'projects/-data-shop')).sort()).toEqual([ID(2), `${ID(2)}.jsonl`, 'memory'].sort());
    expect(isThere(`file-history/${ID(1)}`)).toBe(false);
    expect(isThere(`debug/${ID(1)}.txt`)).toBe(false);
    expect(isThere(`file-history/${ID(2)}/a@v1`)).toBe(true);
  });

  it('never takes away what is not the name of a record', async () => {
    write('projects/-data-shop/memory/MEMORY.md');
    for (const id of ['memory', '..', '../..', '', undefined, '*']) await removeRecord(id);
    expect(isThere('projects/-data-shop/memory/MEMORY.md')).toBe(true);
  });
});

describe('a full disk takes old records', () => {
  it('the oldest first, until there is room, and none of this month', async () => {
    write(`projects/-data-shop/${ID(1)}.jsonl`, 90);
    write(`projects/-data-shop/${ID(1)}/subagents/a.jsonl`, 90);
    write(`projects/-data-docs/${ID(2)}.jsonl`, 60);
    write(`projects/-data-shop/${ID(3)}.jsonl`, 40);
    write(`projects/-data-shop/${ID(4)}.jsonl`, 20);
    write('projects/-data-shop/memory/MEMORY.md', 90);
    let asked = 0;
    expect(await removeOldRecords(() => asked++ === 2)).toBe(2);
    expect(isThere(`projects/-data-shop/${ID(1)}.jsonl`) || isThere(`projects/-data-shop/${ID(1)}`) || isThere(`projects/-data-docs/${ID(2)}.jsonl`)).toBe(false);
    expect(isThere(`projects/-data-shop/${ID(3)}.jsonl`)).toBe(true);
    expect(await removeOldRecords(() => false)).toBe(1);
    expect(isThere(`projects/-data-shop/${ID(4)}.jsonl`)).toBe(true);
    expect(isThere('projects/-data-shop/memory/MEMORY.md')).toBe(true);
  });
});

describe('the program itself', () => {
  /** One answer of a made-up model. */
  const startModel = async () => {
    const asked: string[] = [];
    const model = createServer((request, response) => {
      let body = '';
      request.on('data', (part) => { body += part; }).on('end', () => {
        if (!request.url?.includes('/messages')) return void response.writeHead(404).end('{}');
        asked.push(body);
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const say = (type: string, more: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
        say('message_start', { message: { id: 'message-1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
        say('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        say('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Fine.' } });
        say('content_block_stop', { index: 0 });
        say('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } });
        say('message_stop', {});
        response.end();
      });
    });
    await new Promise<void>(done => model.listen(0, '127.0.0.1', done));
    return { model, asked, env: { ANTHROPIC_API_KEY: 'sk-made-up', ANTHROPIC_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } };
  };
  const OLD = `projects/-data-shop/${ID(1)}.jsonl`;
  /** Runs a chat with these options until the program has cleaned up, which it says with a file, and then ends it. */
  const chat = async (options: Partial<Options>) => {
    let end = () => {};
    const isOver = new Promise<void>((resolve) => { end = resolve; });
    async function* said(): AsyncGenerator<SDKUserMessage> {
      yield { type: 'user', message: { role: 'user', content: 'Hello' }, parent_tool_use_id: null, session_id: '' } as SDKUserMessage;
      await isOver;
    }
    const answers: string[] = [];
    for await (const message of query({ prompt: said(), options: { ...options, cwd: home, model: 'claude-haiku-5-5' } })) {
      if (message.type !== 'result') continue;
      answers.push(message.subtype);
      for (let n = 0; n < 200 && !isThere('.last-cleanup'); n++) await new Promise(done => setTimeout(done, 100));
      end();
    }
    return answers;
  };

  it('throws away what nobody used for 30 days, and not what the app keeps', async () => {
    const { model, asked, env } = await startModel();
    try {
      write(OLD, 40);
      const kept = getDefaultOptions(env);
      expect(await chat(kept)).toEqual(['success']);
      // The answer, and no title beside it: the app has one made already
      expect(asked).toHaveLength(1);
      expect(isThere('.last-cleanup')).toBe(true);
      expect(isThere(OLD)).toBe(true);
      // Without our word the same program takes it away, so this test would see it
      removeFolderNow(join(home, '.last-cleanup'));
      const { cleanupPeriodDays: _, ...settings } = kept.settings as Record<string, unknown>;
      expect(await chat({ ...kept, settings })).toEqual(['success']);
      expect(isThere(OLD)).toBe(false);
    } finally {
      model.close();
    }
  }, 60_000);

  it('writes nothing down of a title', async () => {
    const { model, env } = await startModel();
    try {
      for await (const _ of query({ prompt: 'A title for this?', options: { ...getTextCompletionOptions(env), cwd: home, model: 'claude-haiku-5-5', maxTurns: 1 } })) { /* to its end */ }
      const records = readdirSync(home, { recursive: true }).map(String).filter(name => name.endsWith('.jsonl') && name.startsWith('projects'));
      expect(records).toEqual([]);
    } finally {
      model.close();
    }
  }, 60_000);
});
