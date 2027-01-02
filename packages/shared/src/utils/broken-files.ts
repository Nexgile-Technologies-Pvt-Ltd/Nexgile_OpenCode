/**
 * What the app does with a file of its own that it cannot read (#2305): cut off or full of zeros after a power cut, or with a mistake in it that somebody made by
 * hand. Whoever reads it goes on without it, as ever. But it is noted here, so that the person can be told which one it is, and so that it is kept beside itself
 * before anything is written in its place: the labels of a workspace were replaced by the first new label, and the list of trusted folders by the next one.
 *
 * Whoever reads a file that the app keeps uses `readOwnJson` of `files.ts`, which notes both. `saveFileSync` and `atomicWriteFileSync` keep the copy.
 */
import { basename, relative } from 'node:path';
import { resolveConfigDir } from '../config/paths.ts';
import { stripJsonComments } from '../keybindings/format.ts';
import { copyFileSync, existsSync, readFileSync, statSync } from './guarded-fs.ts';

export interface BrokenFile {
  file: string;
  /** Since when this is known here, in ms. */
  since: number;
  /** Where the file stands as it was, once something took its place. */
  copy?: string;
}

/** With how the file looked when it could not be read: a file that looks otherwise was changed since, and is judged again by whoever reads it next. */
const broken = new Map<string, BrokenFile & { look: string }>();

const lookOf = (file: string): string | null => {
  const stat = statSync(file, { throwIfNoEntry: false });
  return stat ? `${stat.ino}:${stat.size}:${stat.mtimeMs}` : null;
};

/** Files that are there and were not read at the last try: another program has it open, there are too many open files, the disk does not answer. */
const unread = new Set<string>();

/** A file is there and holds something else than what the app writes into it. */
export class BrokenFileError extends Error {}

/** `file` may hold what it should, and nobody knows: it could not be read just now. */
export const noteUnreadFile = (file: string): void => { unread.add(file); };

/** `file` is there, and it is not what the app wrote. */
export function noteBrokenFile(file: string): void {
  unread.delete(file);
  const look = lookOf(file);
  const known = broken.get(file);
  if (look && known?.look !== look) broken.set(file, { file, since: Date.now(), look });
}

/** `file` was not what it should be, nothing has changed it since, and no copy was kept yet. */
export function isNotedBroken(file: string): boolean {
  const known = broken.get(file);
  return known !== undefined && !known.copy && known.look === lookOf(file);
}

/** What could be read of `file` was written again in its place, and it stands as it was at `copy`. */
export function noteReplacedFile(file: string, copy: string): void {
  broken.set(file, { file, since: Date.now(), look: '', copy });
}

/** `file` was read, and is as it should be. */
export function noteWholeFile(file: string): void {
  unread.delete(file);
  // What was written in the place of a broken one is whole, and the person still wants to know where the other one is
  if (broken.size > 0 && !broken.get(file)?.copy) broken.delete(file);
}

/** Files of an earlier version that could not be read when its folder was copied: they are still there, and the app does not have them. */
let leftBehind: readonly string[] = [];
export const noteLeftBehind = (files: readonly string[]): void => { leftBehind = files; };
export const filesLeftBehind = (): string[] => leftBehind.filter((file) => {
  try {
    return statSync(file, { throwIfNoEntry: false }) !== undefined;
  } catch {
    // Its folder cannot be entered, which is why it stayed
    return true;
  }
});

/** The files that could not be read since the app started and are still so, and the ones that something took the place of, each with where it is kept. */
export const brokenFiles = (): BrokenFile[] => [...broken.values()]
  .filter(({ file, copy, look }) => (copy ? existsSync(copy) : lookOf(file) === look))
  .map(({ look: _, ...file }) => file);

/** The name under which a file that cannot be read is kept: beside itself, with the time, and never the name of another one. */
export function brokenName(file: string, now = new Date()): string {
  const name = `${file}.broken-${now.toISOString().slice(0, 19).replaceAll(':', '-')}`;
  for (let n = 1; ; n++) {
    const free = n === 1 ? name : `${name}-${n}`;
    if (!existsSync(free)) return free;
  }
}

/** Files that a person writes too: with comments in them, or with nothing in them yet. */
const ALSO_BY_HAND = new Set(['keybindings.json', 'editor-settings.json', 'mcp.json', '.mcp.json', 'hooks.json', 'settings.json']);

/** Larger ones are not read once more before each save. */
const LOOKED_AT = 1024 * 1024;

/**
 * Whether `file` is a JSON file in the app's own folder that is none any more. Many of them are read where a mistake only counts as "there is nothing", which is
 * right for what was asked. But with the next save the approvals of a person's hooks or servers would be gone for good.
 */
function isOwnAndBroken(file: string): boolean {
  if (!file.endsWith('.json') || relative(resolveConfigDir(), file).startsWith('..')) return false;
  const size = statSync(file, { throwIfNoEntry: false })?.size;
  if (size === undefined || size > LOOKED_AT) return false;
  try {
    const text = readFileSync(file, 'utf-8').replace(/^\uFEFF/, '');
    JSON.parse(ALSO_BY_HAND.has(basename(file)) ? stripJsonComments(text) || '{}' : text);
    return false;
  } catch (error) {
    return error instanceof SyntaxError;
  }
}

/**
 * Before something takes the place of `file`: when it is a broken one, a copy of it goes beside it. One that only could not be read just now is not written over at
 * all: whoever writes began without what it holds, and would put the defaults in its place.
 */
export function keepBrokenFile(file: string): void {
  if (unread.has(file)) throw new Error(`${basename(file)} could not be read a moment ago. Nothing was written, so that what it holds stays. Try it again.`);
  if (!broken.has(file) && isOwnAndBroken(file)) noteBrokenFile(file);
  if (!isNotedBroken(file)) return;
  const copy = brokenName(file);
  copyFileSync(file, copy);
  broken.get(file)!.copy = copy;
}

/**
 * What the text of a file still tells that was cut off, or whose end is full of zeros: everything before the last place where a field or an entry ended, with what
 * was open there closed. Empty when it tells nothing.
 */
export function fieldsBeforeCut(text: string): Record<string, unknown> {
  const open: string[] = [];
  let [end, closing, isText, isEscaped] = [0, '', false, false];
  const ends = (at: number): void => { end = at; closing = open.toReversed().join(''); };
  for (let at = 0; at < text.length && text[at] !== '\0'; at++) {
    const sign = text[at]!;
    if (isText) {
      if (isEscaped) isEscaped = false;
      else if (sign === '\\') isEscaped = true;
      else if (sign === '"') isText = false;
    } else if (sign === '"') isText = true;
    else if (sign === ',') ends(at);
    else if (sign === '{' || sign === '[') { open.push(sign === '{' ? '}' : ']'); ends(at + 1); }
    else if (sign === '}' || sign === ']') { open.pop(); ends(at + 1); if (open.length === 0) break; }
  }
  try {
    const fields = JSON.parse(text.slice(0, end) + closing) as unknown;
    return fields && typeof fields === 'object' && !Array.isArray(fields) ? fields as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** For tests. */
export const forgetBrokenFiles = (): void => { broken.clear(); unread.clear(); };
