import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { OutputLogStore, createLineSplitter, appendOutputLog, getOutputLogStore, setOutputLogStore } from '../store.ts';
import { describeAutomationHistoryEntry, logAutomationHistoryEntry } from '../automation-history.ts';
import { redactSecretsInText } from '../../utils/redaction.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'output-logs-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('OutputLogStore', () => {
  it('keeps lines per channel, oldest first, with increasing seq', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    store.append({ channel: 'mcp', source: 'linear', message: 'Connecting' });
    store.append({ channel: 'hooks', source: 'lint', message: 'ran' });
    store.append({ channel: 'mcp', source: 'linear', level: 'error', message: 'boom' });
    const mcp = store.list('mcp');
    expect(mcp.map(e => e.message)).toEqual(['Connecting', 'boom']);
    expect(mcp[1]!.level).toBe('error');
    expect(mcp[1]!.seq).toBeGreaterThan(mcp[0]!.seq);
    expect(store.list('hooks').map(e => e.source)).toEqual(['lint']);
  });

  it('splits multi-line messages and drops blank lines', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    store.append({ channel: 'mcp', source: 's', message: 'one\r\n\ntwo  \n' });
    expect(store.list('mcp').map(e => e.message)).toEqual(['one', 'two']);
  });

  it('caps the in-memory buffer and supports afterSeq and limit', () => {
    const store = new OutputLogStore({ logsDir: dir, maxEntriesPerChannel: 3, flushDelayMs: 0 });
    for (let i = 1; i <= 5; i++) store.append({ channel: 'mcp', source: 's', message: `line ${i}` });
    const all = store.list('mcp');
    expect(all.map(e => e.message)).toEqual(['line 3', 'line 4', 'line 5']);
    expect(store.list('mcp', { afterSeq: all[1]!.seq }).map(e => e.message)).toEqual(['line 5']);
    expect(store.list('mcp', { limit: 1 }).map(e => e.message)).toEqual(['line 5']);
  });

  it('writes JSON lines to output-<channel>.log and reloads them in a new process', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    store.append({ channel: 'hooks', source: 'h', level: 'warn', message: 'persisted' });
    const file = join(dir, 'output-hooks.log');
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf-8').trim())).toMatchObject({ level: 'warn', source: 'h', message: 'persisted' });

    const next = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    next.append({ channel: 'hooks', source: 'h', message: 'new' });
    expect(next.list('hooks').map(e => e.message)).toEqual(['persisted', 'new']);
  });

  it('batches writes until flush when a delay is set', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 10_000 });
    store.append({ channel: 'mcp', source: 's', message: 'queued' });
    expect(existsSync(join(dir, 'output-mcp.log'))).toBe(false);
    store.flush();
    expect(readFileSync(join(dir, 'output-mcp.log'), 'utf-8')).toContain('queued');
  });

  it('rotates the file to .1 past maxFileBytes', () => {
    const store = new OutputLogStore({ logsDir: dir, maxFileBytes: 1024, flushDelayMs: 0 });
    for (let i = 0; i < 40; i++) store.append({ channel: 'mcp', source: 's', message: `x`.repeat(60) });
    expect(existsSync(join(dir, 'output-mcp.log.1'))).toBe(true);
  });

  it('clear empties memory and disk', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    store.append({ channel: 'mcp', source: 's', message: 'gone' });
    writeFileSync(join(dir, 'output-mcp.log.1'), 'old');
    store.clear('mcp');
    expect(store.list('mcp')).toEqual([]);
    expect(readFileSync(join(dir, 'output-mcp.log'), 'utf-8')).toBe('');
    expect(existsSync(join(dir, 'output-mcp.log.1'))).toBe(false);
    expect(new OutputLogStore({ logsDir: dir }).list('mcp')).toEqual([]);
  });

  it('notifies subscribers and survives a throwing listener', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    const seen: string[] = [];
    store.subscribe(() => { throw new Error('bad listener'); });
    const off = store.subscribe(e => seen.push(e.message));
    store.append({ channel: 'mcp', source: 's', message: 'a' });
    off();
    store.append({ channel: 'mcp', source: 's', message: 'b' });
    expect(seen).toEqual(['a']);
  });

  it('redacts credentials before keeping or writing a line', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    store.append({ channel: 'mcp', source: 's', message: 'Authorization: Bearer abcdefghijklmnop token=supersecret1' });
    const line = store.list('mcp')[0]!.message;
    expect(line).not.toContain('abcdefghijklmnop');
    expect(line).not.toContain('supersecret1');
    expect(readFileSync(join(dir, 'output-mcp.log'), 'utf-8')).not.toContain('supersecret1');
  });
});

describe('appendOutputLog (process-wide store)', () => {
  it('goes to the store set with setOutputLogStore', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    const previous = setOutputLogStore(store);
    try {
      appendOutputLog({ channel: 'mcp', source: 'x', message: 'hello' });
      expect(getOutputLogStore()).toBe(store);
      expect(store.list('mcp').map(e => e.message)).toEqual(['hello']);
    } finally {
      setOutputLogStore(previous);
    }
  });
});

describe('createLineSplitter', () => {
  it('emits complete lines across chunks and the tail on end', () => {
    const lines: string[] = [];
    const splitter = createLineSplitter(l => lines.push(l));
    splitter.write('first li');
    splitter.write(Buffer.from('ne\nsecond\r\nthi'));
    expect(lines).toEqual(['first line', 'second']);
    splitter.end();
    expect(lines).toEqual(['first line', 'second', 'thi']);
  });

  it('keeps a letter whose bytes lie in two chunks', () => {
    const lines: string[] = [];
    const splitter = createLineSplitter(l => lines.push(l));
    for (const byte of Buffer.from('Grüße aus 京都 👍\nfertig')) splitter.write(Buffer.from([byte]));
    splitter.end();
    expect(lines).toEqual(['Grüße aus 京都 👍', 'fertig']);
  });
});

describe('redactSecretsInText', () => {
  it('redacts common credential shapes and keeps the rest', () => {
    const out = redactSecretsInText(
      'GET https://user:pw123@host/x?api_key=abc123 sk-ant-abcdefghijklmnopqrstu ghp_abcdefghijklmnopqrstuvwxyz password: hunter2 ok',
    );
    for (const secret of ['pw123', 'abc123', 'abcdefghijklmnopqrstu', 'ghp_abcdefghijklmnopqrstuvwxyz', 'hunter2']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('ok');
    expect(out).toContain('https://user:');
  });
});

describe('automation history → hooks channel', () => {
  it('describes webhook, script and prompt runs', () => {
    expect(describeAutomationHistoryEntry({ id: 'a1', ok: true, webhook: { method: 'POST', url: 'https://x.test/h', statusCode: 200, durationMs: 12 } }))
      .toEqual({ level: 'info', message: 'Webhook POST https://x.test/h → 200 (12 ms)' });
    expect(describeAutomationHistoryEntry({ id: 'a1', ok: false, webhook: { url: 'https://x.test/h', statusCode: 0, durationMs: 5, error: 'ECONNREFUSED' } }).level).toBe('error');
    expect(describeAutomationHistoryEntry({ id: 'a2', ok: false, script: { script: 'scripts/x.ts', exitCode: 1, durationMs: 40, error: 'oops' } }))
      .toEqual({ level: 'error', message: 'Script scripts/x.ts exited 1 (40 ms): oops' });
    expect(describeAutomationHistoryEntry({ id: 'a3', ok: true, sessionId: 's1', prompt: 'Summarize' }).message).toBe('Prompt started session s1 "Summarize"');
    expect(describeAutomationHistoryEntry({ id: 'a3', ok: true, threadId: 'thr_1', prompt: 'Summarize' }).message).toBe('Prompt started thread thr_1 "Summarize"');
    expect(describeAutomationHistoryEntry({ id: 'a3', ok: true, skipped: 'condition not met' }).message).toBe('Prompt skipped: condition not met');
  });

  it('logs into the hooks channel with the automation id as source', () => {
    const store = new OutputLogStore({ logsDir: dir, flushDelayMs: 0 });
    const previous = setOutputLogStore(store);
    try {
      logAutomationHistoryEntry({ id: 'abc123', ts: 1000, ok: true, sessionId: 's9' }, 'my-workspace');
      const [entry] = store.list('hooks');
      expect(entry).toMatchObject({ source: 'automation abc123 (my-workspace)', ts: 1000, level: 'info' });
    } finally {
      setOutputLogStore(previous);
    }
  });
});
