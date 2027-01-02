/** What is read of a file to begin with. The first line of nearly every chat ends within it. */
const FIRST_BYTES = 8 * 1024;
const MOST_AT_ONCE = 1024 * 1024;
/** A file whose first line is longer than this has none that anybody wrote. */
const LONGEST_LINE = 32 * 1024 * 1024;

export interface FirstLine { line: Buffer; /** Where the second line begins; -1: there is none. */ next: number }

/**
 * The first line of an open file, however long it is (#2305). The first line of a chat holds what the list shows of it, and also what a person had typed and the
 * summary of the chat it goes on from: readers that took 8 KB and no more left such a chat out of the list. It asks for what it reads, so a reader that waits and
 * one that does not are the same: `const { into, at } = …` of each turn, and the number of bytes that came back into it.
 */
export function* firstLine(): Generator<{ into: Buffer; at: number }, FirstLine, number> {
  const parts: Buffer[] = [];
  for (let at = 0, size = FIRST_BYTES; at < LONGEST_LINE; size = Math.min(size * 4, MOST_AT_ONCE)) {
    const into = Buffer.allocUnsafe(size);
    const read = yield { into, at };
    if (read === 0) break;
    const end = into.subarray(0, read).indexOf(0x0a);
    parts.push(into.subarray(0, end === -1 ? read : end));
    if (end !== -1) return { line: Buffer.concat(parts), next: at + end + 1 };
    at += read;
  }
  return { line: Buffer.concat(parts), next: -1 };
}

/** `firstLine` of a file that `read` reads at once. */
export function firstLineSync(read: (into: Buffer, at: number) => number): FirstLine {
  const reading = firstLine();
  let turn = reading.next();
  while (!turn.done) turn = reading.next(read(turn.value.into, turn.value.at));
  return turn.value;
}

/** `firstLine` of a file that `read` takes its time for. */
export async function firstLineAsync(read: (into: Buffer, at: number) => Promise<number>): Promise<FirstLine> {
  const reading = firstLine();
  let turn = reading.next();
  while (!turn.done) turn = reading.next(await read(turn.value.into, turn.value.at));
  return turn.value;
}
