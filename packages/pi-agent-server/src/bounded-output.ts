/**
 * How much of what one command prints is kept (LST-4, #2404). Pi writes all of it into a file under the temp folder, for the agent to read, and nobody
 * takes those files away. In a cloud workspace that folder is a gigabyte of memory that all chats share: a few threads that each printed 100 MB filled
 * it, and then no command of the workspace ran any more.
 *
 * So the beginning and the end are kept, with a line between them that says what is missing, and a last line that says it once more: the agent sees the
 * end only. Everything that the command prints is still read, so it never waits for us.
 */
import type { BashOperations } from '@earendil-works/pi-coding-agent';

/** Of the beginning. More than anybody reads, and a log of a long build is still whole. */
export const HEAD_BYTES = 16 * 1024 * 1024;
/** Of the end, which is what the agent is shown. */
export const TAIL_BYTES = 1024 * 1024;
const NEWLINE = 0x0a;

const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;

/** Where a character begins, at `at` or a little before it. */
function characterAt(data: Buffer, at: number): number {
  let start = at;
  while (start > 0 && at - start < 4 && (data[start]! & 0xc0) === 0x80) start--;
  return start;
}

export class BoundedOutput {
  private total = 0;
  private passed = 0;
  private isFull = false;
  private isAtLine = true;
  private readonly tail: Buffer[] = [];
  private tailBytes = 0;

  constructor(private readonly pass: (data: Buffer) => void, private readonly headBytes = HEAD_BYTES, private readonly mostTail = TAIL_BYTES) {}

  write = (data: Buffer): void => {
    this.total += data.length;
    if (!this.isFull) {
      const room = this.headBytes - this.passed;
      if (data.length <= room) {
        this.passed += data.length;
        if (data.length > 0) this.isAtLine = data.at(-1) === NEWLINE;
        this.pass(data);
        return;
      }
      this.isFull = true;
      // at the end of a line, where there is one
      const line = data.subarray(0, room).lastIndexOf(NEWLINE);
      const cut = line !== -1 ? line + 1 : this.isAtLine ? 0 : characterAt(data, room);
      this.passed += cut;
      if (cut > 0) this.pass(data.subarray(0, cut));
      this.pass(Buffer.from(`${line === -1 && !this.isAtLine ? '\n' : ''}[This command prints more than ${megabytes(this.headBytes)}. The end of it comes when it is over.]\n`));
      data = data.subarray(cut);
    }
    this.tail.push(data);
    this.tailBytes += data.length;
    while (this.tail.length > 1 && this.tailBytes - this.tail[0]!.length >= this.mostTail) this.tailBytes -= this.tail.shift()!.length;
  };

  /** The command is over: what was held back comes now. */
  end(): void {
    if (!this.isFull) return;
    let end = Buffer.concat(this.tail);
    if (end.length > this.mostTail) {
      const from = end.length - this.mostTail;
      const line = end.indexOf(NEWLINE, from);
      // one line without an end: from a whole character
      end = end.subarray(line === -1 || line - from > this.mostTail / 2 ? characterAt(end, from) : line + 1);
    }
    const missing = this.total - this.passed - end.length;
    this.tail.length = 0;
    if (missing > 0) this.pass(Buffer.from(`[${megabytes(missing)} were left out here.]\n`));
    this.pass(end);
    if (missing > 0) this.pass(Buffer.from(`${end.at(-1) === NEWLINE ? '' : '\n'}[This command printed ${megabytes(this.total)}. ${megabytes(missing)} in the middle were not kept.]\n`));
  }
}

export function withBoundedOutput(operations: BashOperations, headBytes?: number, tailBytes?: number): BashOperations {
  return {
    ...operations,
    exec: async (command, cwd, options) => {
      const output = new BoundedOutput(options.onData, headBytes, tailBytes);
      try {
        return await operations.exec(command, cwd, { ...options, onData: output.write });
      } finally {
        // also when it was stopped or took too long: its last words say why
        output.end();
      }
    },
  };
}
