/**
 * OutputLogStore — the data behind the Output panel (Settings → Output).
 *
 * Keeps the most recent lines of each channel in memory for the panel, and
 * appends every line to `<CONFIG_DIR>/logs/output-<channel>.log` (JSON lines,
 * rotated to `.1` at `maxFileBytes`) so the history survives a restart and
 * goes into the "Export logs" debug zip.
 *
 * Writes are batched (one append per channel per flush) so a chatty MCP
 * server's stderr does not turn into one fs call per line. Secrets that look
 * like credentials are redacted before a line is kept or written.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { StringDecoder } from 'node:string_decoder';
import { CONFIG_DIR } from '../config/paths.ts';
import { redactSecretsInText } from '../utils/redaction.ts';
import {
  OUTPUT_LOG_CHANNELS,
  type OutputLogChannel,
  type OutputLogEntry,
  type OutputLogInput,
} from './types.ts';

/** Longest message kept (longer ones are cut, with a marker). */
export const OUTPUT_LOG_MAX_MESSAGE_LENGTH = 8_000;

export interface OutputLogStoreOptions {
  /** Folder for `output-<channel>.log`. Default `<CONFIG_DIR>/logs`. */
  logsDir?: string;
  /** Lines kept in memory per channel. Default 2000. */
  maxEntriesPerChannel?: number;
  /** Size at which a channel's file rotates to `.1`. Default 2 MB. */
  maxFileBytes?: number;
  /** Batch window for file writes in ms (0 = write synchronously). Default 200. */
  flushDelayMs?: number;
}

export type OutputLogListener = (entry: OutputLogEntry) => void;

export function getOutputLogFileName(channel: OutputLogChannel): string {
  return `output-${channel}.log`;
}

export class OutputLogStore {
  readonly logsDir: string;
  private readonly maxEntries: number;
  private readonly maxFileBytes: number;
  private readonly flushDelayMs: number;

  private seq = 0;
  private buffers = new Map<OutputLogChannel, OutputLogEntry[]>();
  private loaded = new Set<OutputLogChannel>();
  private pending = new Map<OutputLogChannel, string[]>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<OutputLogListener>();

  constructor(options: OutputLogStoreOptions = {}) {
    this.logsDir = options.logsDir ?? join(CONFIG_DIR, 'logs');
    this.maxEntries = Math.max(1, options.maxEntriesPerChannel ?? 2000);
    this.maxFileBytes = Math.max(1024, options.maxFileBytes ?? 2 * 1024 * 1024);
    this.flushDelayMs = Math.max(0, options.flushDelayMs ?? 200);
  }

  getFilePath(channel: OutputLogChannel): string {
    return join(this.logsDir, getOutputLogFileName(channel));
  }

  /** Add one line (or several, when `message` has newlines) to a channel. */
  append(input: OutputLogInput): OutputLogEntry[] {
    const lines = splitLines(input.message);
    const added: OutputLogEntry[] = [];
    for (const line of lines) {
      const entry: OutputLogEntry = {
        seq: ++this.seq,
        ts: input.ts ?? Date.now(),
        channel: input.channel,
        level: input.level ?? 'info',
        source: input.source || 'app',
        message: clampMessage(redactSecretsInText(line)),
      };
      this.push(entry);
      this.queueWrite(entry);
      added.push(entry);
      for (const listener of this.listeners) {
        try {
          listener(entry);
        } catch {
          // A broken listener must not stop logging
        }
      }
    }
    return added;
  }

  /** Lines of a channel, oldest first. `afterSeq` returns only newer lines. */
  list(channel: OutputLogChannel, options: { limit?: number; afterSeq?: number } = {}): OutputLogEntry[] {
    let entries = this.bufferFor(channel);
    if (options.afterSeq !== undefined) {
      const after = options.afterSeq;
      entries = entries.filter(e => e.seq > after);
    }
    if (options.limit !== undefined && entries.length > options.limit) {
      entries = entries.slice(entries.length - options.limit);
    }
    return entries.slice();
  }

  /** Empty a channel in memory and on disk. */
  clear(channel: OutputLogChannel): void {
    this.buffers.set(channel, []);
    this.loaded.add(channel);
    this.pending.delete(channel);
    const file = this.getFilePath(channel);
    try {
      rmSync(`${file}.1`, { force: true });
      if (existsSync(file)) writeFileSync(file, '', 'utf-8');
    } catch {
      // Best effort
    }
  }

  subscribe(listener: OutputLogListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Write every queued line now (used before export and on quit). */
  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pending.size === 0) return;
    const batches = [...this.pending.entries()];
    this.pending.clear();
    try {
      mkdirSync(this.logsDir, { recursive: true });
    } catch {
      return;
    }
    for (const [channel, lines] of batches) {
      const data = lines.join('');
      const file = this.getFilePath(channel);
      try {
        this.rotateIfNeeded(file, Buffer.byteLength(data));
        appendFileSync(file, data, 'utf-8');
      } catch {
        // Logging must never throw into callers
      }
    }
  }

  private push(entry: OutputLogEntry): void {
    const buffer = this.bufferFor(entry.channel);
    buffer.push(entry);
    if (buffer.length > this.maxEntries) buffer.splice(0, buffer.length - this.maxEntries);
  }

  private queueWrite(entry: OutputLogEntry): void {
    const line = JSON.stringify({ ts: entry.ts, level: entry.level, source: entry.source, message: entry.message }) + '\n';
    const queue = this.pending.get(entry.channel) ?? [];
    queue.push(line);
    this.pending.set(entry.channel, queue);
    if (this.flushDelayMs === 0) {
      this.flush();
      return;
    }
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flush();
      }, this.flushDelayMs);
      // Don't keep a CLI / test process alive just to flush logs
      (this.flushTimer as { unref?: () => void }).unref?.();
    }
  }

  private rotateIfNeeded(file: string, nextBytes: number): void {
    if (!existsSync(file)) return;
    const size = statSync(file).size;
    if (size + nextBytes <= this.maxFileBytes) return;
    rmSync(`${file}.1`, { force: true });
    renameSync(file, `${file}.1`);
  }

  /** The in-memory buffer, seeded from the file the first time a channel is read. */
  private bufferFor(channel: OutputLogChannel): OutputLogEntry[] {
    let buffer = this.buffers.get(channel);
    if (!buffer) {
      buffer = [];
      this.buffers.set(channel, buffer);
    }
    if (!this.loaded.has(channel)) {
      this.loaded.add(channel);
      const previous = this.readTail(channel);
      if (previous.length > 0) buffer.unshift(...previous);
      if (buffer.length > this.maxEntries) buffer.splice(0, buffer.length - this.maxEntries);
    }
    return buffer;
  }

  /** Lines written by earlier runs (last `maxEntries` of the current file). */
  private readTail(channel: OutputLogChannel): OutputLogEntry[] {
    const file = this.getFilePath(channel);
    let text: string;
    try {
      if (!existsSync(file)) return [];
      text = readFileSync(file, 'utf-8');
    } catch {
      return [];
    }
    const rows = text.split('\n').filter(Boolean).slice(-this.maxEntries);
    const entries: OutputLogEntry[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row) as Partial<OutputLogEntry>;
        if (typeof parsed.message !== 'string') continue;
        entries.push({
          seq: ++this.seq,
          ts: typeof parsed.ts === 'number' ? parsed.ts : 0,
          channel,
          level: parsed.level === 'debug' || parsed.level === 'warn' || parsed.level === 'error' ? parsed.level : 'info',
          source: typeof parsed.source === 'string' ? parsed.source : 'app',
          message: parsed.message,
        });
      } catch {
        // Skip a torn line
      }
    }
    return entries;
  }
}

function splitLines(message: string): string[] {
  const lines = String(message ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .filter(line => line.length > 0);
  return lines;
}

function clampMessage(message: string): string {
  if (message.length <= OUTPUT_LOG_MAX_MESSAGE_LENGTH) return message;
  return `${message.slice(0, OUTPUT_LOG_MAX_MESSAGE_LENGTH)} … [truncated ${message.length - OUTPUT_LOG_MAX_MESSAGE_LENGTH} chars]`;
}

// ============================================================================
// Process-wide store
// ============================================================================

let defaultStore: OutputLogStore | null = null;

/** The store every part of the app logs into (created on first use). */
export function getOutputLogStore(): OutputLogStore {
  if (!defaultStore) defaultStore = new OutputLogStore();
  return defaultStore;
}

/** Replace the process-wide store (tests). Returns the previous one. */
export function setOutputLogStore(store: OutputLogStore | null): OutputLogStore | null {
  const previous = defaultStore;
  defaultStore = store;
  return previous;
}

/** Append to the process-wide store. Never throws. */
export function appendOutputLog(input: OutputLogInput): void {
  try {
    getOutputLogStore().append(input);
  } catch {
    // Logging must never break the caller
  }
}

/** Every channel's file path in the process-wide store. */
export function getOutputLogFilePaths(): string[] {
  const store = getOutputLogStore();
  return OUTPUT_LOG_CHANNELS.map(channel => store.getFilePath(channel));
}

/**
 * Line-buffered writer for a stream of text chunks (child stderr): calls
 * `onLine` once per complete line and keeps the partial tail for the next
 * chunk. `end()` emits a trailing partial line.
 */
export function createLineSplitter(onLine: (line: string) => void): { write: (chunk: Buffer | string) => void; end: () => void } {
  let partial = '';
  // an umlaut can lie on the border of two chunks
  const decoder = new StringDecoder('utf8');
  const MAX_PARTIAL = OUTPUT_LOG_MAX_MESSAGE_LENGTH * 2;
  return {
    write(chunk) {
      partial += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const parts = partial.split(/\r?\n/);
      partial = parts.pop() ?? '';
      if (partial.length > MAX_PARTIAL) {
        parts.push(partial);
        partial = '';
      }
      for (const line of parts) {
        if (line.trim()) onLine(line);
      }
    },
    end() {
      if (partial.trim()) onLine(partial);
      partial = '';
    },
  };
}
