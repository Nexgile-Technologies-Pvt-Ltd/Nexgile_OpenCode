/**
 * Reads a stream that has one message on each line, as the agent's process and the app speak with each other.
 *
 * `node:readline` is not made for that: under Bun it also ends a line at U+2028 and U+2029, which `JSON.stringify` writes as
 * they are. A message that held one of them, such as a file that the agent had read, came as two pieces that no parser
 * takes, and an answer whose last message was lost that way never ended.
 */
import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';

export interface LineReader {
  /** No more lines come, also not of what was read already. */
  close(): void;
}

/** Calls `onLine` with each line of `input` without its line end; only `\n` and `\r\n` end one. `onEnd` follows the last line. */
export function readLines(input: Readable, onLine: (line: string) => void, onEnd?: () => void): LineReader {
  const decoder = new StringDecoder('utf8');
  // a message can be megabytes long and comes in many pieces: they are joined once, when its end is there
  let pieces: string[] = [];
  let closed = false;

  const line = (last: string) => {
    const text = pieces.length === 0 ? last : pieces.join('') + last;
    pieces = [];
    onLine(text.endsWith('\r') ? text.slice(0, -1) : text);
  };
  const read = (text: string) => {
    let from = 0;
    for (let at = text.indexOf('\n'); at !== -1 && !closed; at = text.indexOf('\n', from)) {
      line(text.slice(from, at));
      from = at + 1;
    }
    if (from < text.length) pieces.push(text.slice(from));
  };
  const onData = (data: Buffer | string) => {
    if (!closed) read(typeof data === 'string' ? data : decoder.write(data));
  };
  const finish = () => {
    if (closed) return;
    read(decoder.end());
    if (!closed && pieces.length > 0) line('');
    if (closed) return;
    close();
    onEnd?.();
  };
  const close = () => {
    closed = true;
    pieces = [];
    input.off('data', onData);
    input.off('end', finish);
  };

  input.on('data', onData);
  input.on('end', finish);
  return { close };
}
