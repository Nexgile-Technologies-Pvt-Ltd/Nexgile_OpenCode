/**
 * What the model last saw of each file. `write` puts a whole text in the place of a file, and the model writes it from what it read or wrote before: a minute ago, or yesterday in the same
 * chat. What a person saved in the editor since, what another agent wrote, or what somebody took back in the review would be gone without a word. So a file that this chat has read or
 * written is only replaced while it is as the chat knows it: else the model is told to read it again. An `edit` changes its own lines only and always goes on. A file that the chat never
 * looked at is replaced as ever.
 *
 * It is kept beside what the model has heard (`.pi-sessions`), and so goes on after the engine was started again, and goes back with it when a checkpoint is restored.
 */
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from '../../../shared/src/utils/guarded-fs.ts';

/** The files that were used last; of one that fell out it is as if the chat had never looked. */
const MAX_FILES = 300;
const KEPT_IN = join('.pi-sessions', 'seen-files.json');

const printOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export class SeenFiles {
  private readonly prints = new Map<string, string>();
  /** The model was told that it has to look again. */
  private readonly told = new Set<string>();
  private readonly file: string | null;

  /** `parentPath`: the chat that this one goes on from, when it begins. */
  constructor(sessionPath?: string, parentPath?: string) {
    this.file = sessionPath ? join(sessionPath, KEPT_IN) : null;
    const from = [this.file, parentPath ? join(parentPath, KEPT_IN) : null].find((path) => path && existsSync(path));
    for (const [place, print] of from ? keptIn(from) : []) this.prints.set(place, print);
  }

  /** The model read or wrote these bytes of `path`. A part of them alone does not say what else is new there, unless it was told that something is. */
  knows(path: string, bytes: Uint8Array, isWhole = true): void {
    const place = placeOf(path);
    const print = printOf(bytes);
    if (isWhole || !this.prints.has(place) || this.told.has(place)) this.know(place, print);
  }

  /** The model looked at a file that is too large to keep in mind: from now on it is one that it never looked at, and is replaced as ever. */
  forgets(path: string): void {
    const place = placeOf(path);
    this.told.delete(place);
    if (this.prints.delete(place)) this.keep();
  }

  /** Throws when `bytes`, which stand there now, are not what the model saw last. */
  mayBeReplaced(path: string, bytes: Uint8Array, by: 'write' | 'command' = 'write'): void {
    const place = placeOf(path);
    const print = this.prints.get(place);
    if (print === undefined || print === printOf(bytes)) return;
    this.told.add(place);
    throw new Error(
      `${by === 'write' ? 'Nothing was written' : 'The command was not run'}: ${path} has changed since you last read or wrote it. A person, another agent or a command did that, and your text would take it away. `
      + 'Read the file again with the read tool, keep what is new in it, and write it then. An edit of only the lines in question is safer.',
    );
  }

  /** The model changed some lines. What came beside them it has not seen. */
  edited(path: string, before: Uint8Array | null, after: Uint8Array): void {
    const place = placeOf(path);
    const print = this.prints.get(place);
    if (!before || print === undefined || print === printOf(before)) this.know(place, printOf(after));
  }

  private know(place: string, print: string): void {
    this.told.delete(place);
    if (this.prints.get(place) === print) return;
    this.prints.delete(place);
    this.prints.set(place, print);
    for (const oldest of this.prints.keys()) {
      if (this.prints.size <= MAX_FILES) break;
      this.prints.delete(oldest);
    }
    this.keep();
  }

  private keep(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.prints)));
    } catch {
      // a full disk, say: it holds for as long as this process lives
    }
  }
}

function keptIn(path: string): Array<[string, string]> {
  try {
    const all: unknown = JSON.parse(readFileSync(path, 'utf-8'));
    if (!all || typeof all !== 'object') return [];
    return Object.entries(all).filter((one): one is [string, string] => typeof one[1] === 'string').slice(-MAX_FILES);
  } catch {
    return [];
  }
}

/** The same file under each of its names. */
function placeOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}
