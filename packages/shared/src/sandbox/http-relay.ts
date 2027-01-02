/**
 * A plain HTTP request relayed over a stream (RUN-17).
 *
 * The cloud runner's browser proxy answers a page's plain HTTP request for one of the workspace's dev servers
 * (`GET http://localhost:5173/src/main.ts`) over the port router's stream to that dev server's sandbox. Bun's
 * `http.request` ignores `createConnection`, so the request is written onto the stream by hand and the answer read
 * back by this small HTTP/1.1 reader:
 *
 * - The request: its method, the path and query, the client's headers as they came (the `Host` the page used, so a
 *   dev server's host check sees `localhost:5173`), without hop-by-hop and proxy headers (RFC 9110 7.6.1, `Expect`
 *   too: the client's server side already answered it), plus `Connection: close`: one request per stream. A body
 *   goes with its length, or chunked when the client sent it chunked.
 * - The answer: interim `1xx` answers are skipped; the status, reason and headers are passed on without hop-by-hop
 *   ones; the body is read by its length, chunk by chunk (decoded: the client's own connection frames it again), or
 *   to the end of the stream. `HEAD`, `204` and `304` have none.
 * - A stream that ends or fails before the answer's head gives `502` with `failedText`; one that ends inside the
 *   body ends the client's connection, so the page sees a cut answer, not a short one. A head over 64 KiB is a 502.
 *
 * - Neither side is read faster than the other takes it: a large upload or download waits in the sender, not here.
 *
 * Upgrades are not relayed: a browser sends WebSockets through a proxy as `CONNECT`, which is piped as it is.
 *
 * SHW-1's preview door (the cloud runner's `previews.ts`) relays with headers of its own (`headers`, `mapHead`) and
 * says in its own words that there was no answer (`failed`).
 */
import type http from 'http';
import type { Duplex } from 'stream';

/** Headers no proxy passes on, either way (and `expect`, which the client's side already answered). */
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect',
]);

/** The largest answer head read (status line and headers). */
export const RELAY_MAX_HEAD_BYTES = 64 * 1024;

export interface RelayOptions {
  /** The path and query to ask for (`/src/main.ts?t=1`). */
  path: string;
  /** Called on every chunk either way (the proxy's idle timer). */
  onActivity?(): void;
  /** The text of the 502 when the stream gives no answer. */
  failedText?: string;
  /** The request's headers instead of the client's own; hop-by-hop ones are left out of them too. */
  headers?: ReadonlyArray<readonly [string, string]>;
  /** The headers that the client gets instead of the answer's (names in lower case, without hop-by-hop ones). */
  mapHead?(status: number, headers: Record<string, string | string[]>): Record<string, string | string[]>;
  /** Answers the client when the stream gives no answer (default: a 502 with `failedText`). */
  failed?(res: http.ServerResponse): void;
}

export interface RelayResult {
  /** The dev server's status; null when it gave no answer. */
  status: number | null;
  bytesUp: number;
  bytesDown: number;
  /** The answer came whole (its body as long as it said, or to the stream's end). */
  complete: boolean;
}

/** Names the `Connection` header lists, which go no further than this hop either. */
function connectionTokens(values: Array<string | undefined>): Set<string> {
  const tokens = new Set<string>();
  for (const value of values) {
    for (const token of (value ?? '').split(',')) {
      const name = token.trim().toLowerCase();
      if (name) tokens.add(name);
    }
  }
  return tokens;
}

function rawPairs(req: http.IncomingMessage): Array<[string, string]> {
  const raw = req.rawHeaders;
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i + 1 < raw.length; i += 2) pairs.push([raw[i]!, raw[i + 1]!]);
  return pairs;
}

/** The request's headers to send: as the client wrote them (or `headers`), less hop-by-hop ones. */
function requestHead(req: http.IncomingMessage, path: string, chunked: boolean, headers?: RelayOptions['headers']): string {
  const listed = connectionTokens([req.headers.connection, req.headers['proxy-connection'] as string | undefined]);
  const lines = [`${req.method ?? 'GET'} ${path} HTTP/1.1`];
  for (const [name, value] of headers ?? rawPairs(req)) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower) || listed.has(lower)) continue;
    // A chunked body is framed again below; a length would contradict it
    if (chunked && lower === 'content-length') continue;
    lines.push(`${name}: ${value.replace(/[\r\n]/g, ' ')}`);
  }
  if (chunked) lines.push('Transfer-Encoding: chunked');
  lines.push('Connection: close');
  return `${lines.join('\r\n')}\r\n\r\n`;
}

interface ParsedHead {
  status: number;
  reason: string;
  headers: Array<[string, string]>;
}

function parseHead(text: string): ParsedHead | null {
  const lines = text.split('\r\n');
  const match = /^HTTP\/1\.[01] (\d{3})(?: (.*))?$/.exec(lines[0] ?? '');
  if (!match) return null;
  const headers: Array<[string, string]> = [];
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon <= 0) return null;
    headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return { status: Number(match[1]), reason: match[2] ?? '', headers };
}

/** The answer's headers for the client: hop-by-hop ones dropped, repeated names (`Set-Cookie`) kept as lists. */
function answerHeaders(head: ParsedHead): Record<string, string | string[]> {
  const listed = connectionTokens(head.headers.filter(([name]) => name.toLowerCase() === 'connection').map(([, value]) => value));
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of head.headers) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower) || listed.has(lower)) continue;
    const before = out[lower];
    out[lower] = before === undefined ? value : Array.isArray(before) ? [...before, value] : [before, value];
  }
  return out;
}

function headerValue(head: ParsedHead, name: string): string | null {
  const found = head.headers.filter(([key]) => key.toLowerCase() === name);
  return found.length ? found.map(([, value]) => value).join(', ') : null;
}

type BodyReader =
  | { kind: 'none' }
  | { kind: 'length'; left: number }
  | { kind: 'close' }
  | { kind: 'chunked'; state: 'size' | 'data' | 'data-end' | 'trailers'; left: number; line: string };

/**
 * Relays `req` over `stream` and writes the answer to `res`. Resolves once the answer is written or given up
 * (never rejects); the stream is destroyed either way.
 */
export function relayHttpOverStream(req: http.IncomingMessage, res: http.ServerResponse, stream: Duplex, options: RelayOptions): Promise<RelayResult> {
  return new Promise((resolve) => {
    const result: RelayResult = { status: null, bytesUp: 0, bytesDown: 0, complete: false };
    let done = false;
    let headBuffer = Buffer.alloc(0);
    let head: ParsedHead | null = null;
    let body: BodyReader = { kind: 'none' };
    let isWaiting = false;
    const touch = () => {
      try {
        options.onActivity?.();
      } catch {
        // a timer hook never breaks the relay
      }
    };

    const finish = (complete: boolean) => {
      if (done) return;
      done = true;
      result.complete = complete;
      stream.removeListener('data', onData);
      stream.destroy();
      if (!res.headersSent && options.failed) {
        options.failed(res);
      } else if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
        res.end(`${options.failedText ?? 'The server closed the connection without answering.'}\n`);
      } else if (complete) {
        res.end();
      } else {
        res.destroy();
      }
      resolve(result);
    };

    const write = (chunk: Buffer) => {
      if (chunk.length === 0) return;
      result.bytesDown += chunk.length;
      // one piece of the stream can hold many chunks of an answer: who waits for the client already waits once
      if (!res.write(chunk) && !isWaiting) {
        isWaiting = true;
        stream.pause();
        res.once('drain', () => {
          isWaiting = false;
          stream.resume();
        });
      }
    };

    /** Feeds body bytes; true once the body is whole. */
    const feedBody = (data: Buffer): boolean => {
      let rest = data;
      while (true) {
        if (body.kind === 'none') return true;
        if (body.kind === 'close') {
          write(rest);
          return false;
        }
        if (body.kind === 'length') {
          const take = rest.subarray(0, body.left);
          write(take);
          body.left -= take.length;
          return body.left === 0;
        }
        // chunked
        if (rest.length === 0) return false;
        if (body.state === 'data') {
          const take = rest.subarray(0, body.left);
          write(take);
          body.left -= take.length;
          rest = rest.subarray(take.length);
          if (body.left === 0) {
            body.state = 'data-end';
            body.line = '';
          }
          continue;
        }
        // size, data-end and trailers read lines
        const end = rest.indexOf('\n');
        const piece = rest.subarray(0, end === -1 ? rest.length : end + 1).toString('latin1');
        rest = rest.subarray(piece.length);
        body.line += piece;
        if (body.line.length > 4096) throw new Error('chunk line too long');
        if (end === -1) return false;
        const line = body.line.replace(/\r?\n$/, '');
        body.line = '';
        if (body.state === 'data-end') {
          if (line !== '') throw new Error('bad chunk end');
          body.state = 'size';
          continue;
        }
        if (body.state === 'trailers') {
          if (line === '') return true;
          continue;
        }
        const size = /^([0-9a-fA-F]{1,12})(?:\s*;.*)?$/.exec(line);
        if (!size) throw new Error('bad chunk size');
        body.left = parseInt(size[1]!, 16);
        body.state = body.left === 0 ? 'trailers' : 'data';
      }
    };

    const startAnswer = (parsed: ParsedHead, rest: Buffer) => {
      head = parsed;
      result.status = parsed.status;
      const method = (req.method ?? 'GET').toUpperCase();
      const transfer = (headerValue(parsed, 'transfer-encoding') ?? '').toLowerCase();
      const length = headerValue(parsed, 'content-length');
      if (method === 'HEAD' || parsed.status === 204 || parsed.status === 304) body = { kind: 'none' };
      else if (/(?:^|,)\s*chunked\s*$/.test(transfer)) body = { kind: 'chunked', state: 'size', left: 0, line: '' };
      else if (length !== null && /^\d+$/.test(length.trim())) body = { kind: 'length', left: Number(length.trim()) };
      else body = { kind: 'close' };
      const own = answerHeaders(parsed);
      const headers = options.mapHead ? options.mapHead(parsed.status, own) : own;
      // A chunked answer is framed by the client's own connection; a length stays as it was
      if (body.kind === 'chunked') delete headers['content-length'];
      if (parsed.reason) res.writeHead(parsed.status, parsed.reason, headers);
      else res.writeHead(parsed.status, headers);
      if (feedBody(rest)) finish(true);
    };

    const onData = (chunk: Buffer) => {
      if (done) return;
      touch();
      try {
        if (head) {
          if (feedBody(chunk)) finish(true);
          return;
        }
        headBuffer = Buffer.concat([headBuffer, chunk]);
        // Interim answers (100, 102, 103) come before the real one: skip them
        while (true) {
          const end = headBuffer.indexOf('\r\n\r\n');
          if (end === -1) {
            if (headBuffer.length > RELAY_MAX_HEAD_BYTES) finish(false);
            return;
          }
          if (end > RELAY_MAX_HEAD_BYTES) {
            finish(false);
            return;
          }
          const parsed = parseHead(headBuffer.subarray(0, end).toString('latin1'));
          const rest = headBuffer.subarray(end + 4);
          if (!parsed) {
            finish(false);
            return;
          }
          if (parsed.status >= 100 && parsed.status < 200) {
            headBuffer = rest;
            continue;
          }
          headBuffer = Buffer.alloc(0);
          startAnswer(parsed, rest);
          return;
        }
      } catch {
        finish(false);
      }
    };

    stream.on('data', onData);
    stream.on('end', () => finish(head !== null && (body.kind === 'close' || body.kind === 'none')));
    stream.on('close', () => finish(head !== null && body.kind === 'close'));
    stream.on('error', () => finish(false));
    res.on('close', () => {
      if (!done) {
        done = true;
        stream.destroy();
        resolve(result);
      }
    });

    // The request
    const chunked = /(?:^|,)\s*chunked\s*$/i.test(String(req.headers['transfer-encoding'] ?? ''));
    stream.write(requestHead(req, options.path, chunked, options.headers));
    // The dev server takes the body slower than the client sends it: the client waits
    stream.on('drain', () => {
      if (!done) req.resume();
    });
    req.on('data', (chunk: Buffer) => {
      if (done || stream.destroyed) return;
      touch();
      result.bytesUp += chunk.length;
      if (chunked) stream.write(`${chunk.length.toString(16)}\r\n`);
      let taken = stream.write(chunk);
      if (chunked) taken = stream.write('\r\n');
      if (!taken) req.pause();
    });
    req.on('end', () => {
      if (chunked && !done && !stream.destroyed) stream.write('0\r\n\r\n');
    });
  });
}
