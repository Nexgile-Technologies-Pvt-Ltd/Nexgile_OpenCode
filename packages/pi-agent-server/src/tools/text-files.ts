/**
 * The agent's `read`, `edit` and `write` on text files that are not UTF-8 (a Java properties file or a COBOL copybook
 * from before it, a Windows resource file in UTF-16). Pi's own tools take every file as UTF-8: the model reads `Pr�fung`,
 * and an edit of one line writes the whole file back with every such character lost.
 *
 * - `read` gives the text in the file's own character set, and names the set. Of a file without text it says what it is and what reads it (`no-text.ts`).
 * - `edit` writes the file back in the set it was in. It refuses what would lose something: a character the set does not
 *   have, a file whose characters are broken already, and a file that is no text.
 * - `write` over such a file keeps the set too. Over any file it keeps the byte order mark and the Windows line endings,
 *   as Pi's `edit` does: without them every line of a file from an older .NET project would show as changed.
 *
 * - `write` does not take away what somebody else saved there since the model last saw the file (`seen-files.ts`).
 *
 * In a cloud workspace they, and `ls`, go by the file that they have open (#2305, shared `agent/core/project-files.ts`): the path was asked about a moment
 * before, and a command may have put a link to somebody else's file there since.
 */
import { constants, existsSync } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import {
  createEditToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  detectSupportedImageMimeTypeFromFile,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { isFileClosedToTools, isFolderClosedToTools, makeProjectFolder, readProjectFile, readProjectFolder, readProjectPieces, withProjectFile, writeProjectFile } from '../../../shared/src/agent/core/project-files.ts';
import { isSandboxForced } from '../../../shared/src/sandbox/settings.ts';
import { isWrittenByEditor } from '../through-editor.ts';
import { aboutNoText, HEAD_BYTES, isNoText } from './no-text.ts';
import type { SeenFiles } from './seen-files.ts';
import { expandPath } from '../../../shared/src/utils/paths.ts';
import { formLabel, missingCharacters, readTextBytes, writeTextBytes, type TextFileRead } from '../../../shared/src/utils/text-file.ts';

/** `read` looks into files up to this size for their character set; larger ones are read as Pi reads them. */
const LOOK_INTO_BYTES = 5 * 1024 * 1024;

const MARK = '\ufeff';

const readFile = (path: string) => readProjectFile(path, isFileClosedToTools);
const writeFile = async (path: string, content: string | Uint8Array) => writeProjectFile(path, content, isFileClosedToTools);

const isPlainUtf8 = (read: TextFileRead): boolean => read.form.charset === 'utf-8';

/** What a text that replaces a file has to take over from it, and how the agent is told. */
function kept(content: string, before: TextFileRead): { content: string; kept: string[] } {
  const kept: string[] = [];
  const lines = before.text.split('\n').length - 1;
  const windows = before.text.split('\r\n').length - 1;
  if (windows * 2 > lines && content.includes('\n') && !content.includes('\r\n')) {
    content = content.replaceAll('\n', '\r\n');
    kept.push('its Windows line endings (CRLF)');
  }
  // a mark of UTF-16 is part of its form, which `writeTextBytes` keeps
  if (isPlainUtf8(before) && before.form.mark && !content.startsWith(MARK)) {
    content = MARK + content;
    kept.push('its byte order mark');
  }
  return { content, kept };
}

/** Writes the text over what is there, and gives what it kept of that. */
async function writeKeepingForm(path: string, text: string, seen: SeenFiles | undefined, isWholeFile: boolean): Promise<string[]> {
  const bytes = await readFile(path).catch(() => null);
  const write = async (content: string | Uint8Array) => {
    const next = Buffer.from(content as string);
    if (isWholeFile && bytes && !bytes.equals(next)) seen?.mayBeReplaced(path, bytes);
    if (typeof content !== 'string' || !bytes || !await isWrittenByEditor(path, content)) await writeFile(path, content);
    if (isWholeFile) seen?.knows(path, next);
    else seen?.edited(path, bytes, next);
  };
  const before = bytes && readTextBytes(bytes);
  if (!before) {
    await write(text);
    return [];
  }
  const next = kept(text, before);
  if (isPlainUtf8(before)) {
    await write(next.content);
    return next.kept;
  }
  const missing = missingCharacters(next.content, before.form);
  if (missing.length > 0) {
    throw new Error(
      `Nothing was written: ${path} is in ${formLabel(before.form)}, which has no ${missing.join(' ')}. `
      + 'Write these characters another way (an escape of the language, or plain letters). Change the character set of the file only when the person wants that.',
    );
  }
  await write(writeTextBytes(next.content, before.form));
  return next.kept;
}

export function createTextEditTool(cwd: string, seen?: SeenFiles): ToolDefinition<any, any> {
  return createEditToolDefinition(cwd, {
    operations: {
      access: path => access(path, constants.R_OK | constants.W_OK),
      readFile: async (path) => {
        const bytes = await readFile(path);
        const read = readTextBytes(bytes);
        if (!read) throw new Error(`Could not edit file: ${path}. It is not a text file.`);
        if (!read.exact) throw new Error(`Could not edit file: ${path}. It holds bytes that are not valid ${formLabel(read.form) ?? 'UTF-8'}, and an edit would change them. Use a command that works on bytes, such as sed with LC_ALL=C.`);
        return isPlainUtf8(read) ? bytes : Buffer.from(read.text, 'utf-8');
      },
      writeFile: async (path, content) => void (await writeKeepingForm(path, content, seen, false)),
    },
  });
}

/** The same question as `write` asks at the end, for a call that somebody may have to allow first: they would be shown a change that is then refused. */
export async function mayReplace(cwd: string, input: Record<string, unknown>, seen: SeenFiles): Promise<void> {
  const named = input.path ?? input.file_path;
  if (typeof named !== 'string' || typeof input.content !== 'string') return;
  const path = expandPath(named, cwd);
  const bytes = await readFile(path).catch(() => null);
  if (bytes && !bytes.equals(Buffer.from(input.content))) seen.mayBeReplaced(path, bytes);
}

/** The files that a command puts whole texts into (`written-texts.ts`): `mayReplaceByCommand` before it runs, `isWrittenByCommand` after it. */
export async function mayReplaceByCommand(paths: readonly string[], seen: SeenFiles): Promise<void> {
  for (const path of paths) {
    const bytes = await readFile(path).catch(() => null);
    if (bytes) seen.mayBeReplaced(path, bytes, 'command');
  }
}
export async function isWrittenByCommand(paths: readonly string[], seen: SeenFiles): Promise<void> {
  for (const path of paths) {
    const bytes = await readFile(path).catch(() => null);
    if (bytes) seen.knows(path, bytes);
  }
}

export function createTextWriteTool(cwd: string, seen?: SeenFiles): ToolDefinition<any, any> {
  const pi = createWriteToolDefinition(cwd) as ToolDefinition<any, any>;
  return {
    ...pi,
    async execute(id: string, input: any, signal: any, onUpdate: any, ctx: any) {
      let same: string[] = [];
      const own = createWriteToolDefinition(cwd, {
        operations: {
          writeFile: async (path, content) => { same = await writeKeepingForm(path, content, seen, true); },
          mkdir: async folder => makeProjectFolder(folder, isFileClosedToTools),
        },
      }) as ToolDefinition<any, any>;
      const result = await own.execute(id, input, signal, onUpdate, ctx);
      if (same.length === 0) return result;
      return { ...result, content: [...result.content, { type: 'text', text: `\n\n[The file kept ${same.join(' and ')}. To change that, use a command.]` }] };
    },
  } as ToolDefinition<any, any>;
}

export function createTextReadTool(cwd: string, seen?: SeenFiles): ToolDefinition<any, any> {
  const pi = createReadToolDefinition(cwd, isSandboxForced() ? { operations: {
    access: path => access(path, constants.R_OK),
    readFile,
    createReadStream: path => readProjectPieces(path, isFileClosedToTools),
    detectImageMimeType: path => withProjectFile(path, detectSupportedImageMimeTypeFromFile, isFileClosedToTools),
  } } : undefined) as ToolDefinition<any, any>;
  const bytesOf = async (path: string): Promise<Buffer | null> => {
    const info = await stat(path);
    return info.isFile() && info.size <= LOOK_INTO_BYTES ? readFile(path) : null;
  };
  return {
    ...pi,
    async execute(id: string, input: any, signal: any, onUpdate: any, ctx: any) {
      let found: TextFileRead | null = null;
      let looked: { path: string; bytes: Buffer | null } | null = null;
      const isSeen = (result: any) => {
        if (looked?.bytes) seen?.knows(looked.path, looked.bytes, isAllOf(looked.bytes, input, result));
        else if (looked) seen?.forgets(looked.path);
        return result;
      };
      const own = createReadToolDefinition(cwd, {
        operations: {
          access: path => access(path, constants.R_OK),
          readFile: async (path) => {
            const bytes = await bytesOf(path);
            looked = { path, bytes };
            await refuseNoText(path, bytes);
            const read = bytes && readTextBytes(bytes);
            // Pi reads everything else itself: pictures, and large files as a stream
            if (!read || isPlainUtf8(read)) throw new NotOurs();
            found = read;
            return Buffer.from(read.text, 'utf-8');
          },
        },
      }) as ToolDefinition<any, any>;
      let result;
      try {
        result = isSeen(await own.execute(id, input, signal, onUpdate, ctx));
      } catch (error) {
        if (found || error instanceof NoText) throw error;
        return isSeen(await pi.execute(id, input, signal, onUpdate, ctx));
      }
      const note = `\n\n[The file is in ${formLabel(found!.form)}, not in UTF-8. The edit tool keeps that; a script has to name it.]`;
      return { ...result, content: [...result.content, { type: 'text', text: note }] };
    },
  } as ToolDefinition<any, any>;
}

/** Whether the model got the whole of it, and not some lines or only the beginning. */
function isAllOf(bytes: Buffer, input: any, result: any): boolean {
  if (result.details?.truncation?.truncated || (input.offset ?? 1) > 1) return false;
  return input.limit === undefined || input.limit >= bytes.toString('latin1').split('\n').length;
}

export function createFolderTool(cwd: string): ToolDefinition<any, any> {
  return createLsToolDefinition(cwd, isSandboxForced() ? { operations: { exists: existsSync, stat, readdir: async path => readProjectFolder(path, isFolderClosedToTools) } } : undefined);
}

/** The file is one that Pi's own tool reads. */
class NotOurs extends Error {}
/** The file is none that this tool reads; the message says what does. */
class NoText extends Error {}

/** Throws `NoText`. `bytes`: null for a large file. A picture is shown by Pi's own tool. */
async function refuseNoText(path: string, bytes: Buffer | null): Promise<void> {
  const head = bytes?.subarray(0, HEAD_BYTES) ?? await beginningOf(path);
  if (!isNoText(head) || await withProjectFile(path, detectSupportedImageMimeTypeFromFile, isFileClosedToTools)) return;
  throw new NoText(aboutNoText(head, path, bytes?.length ?? (await stat(path)).size));
}

async function beginningOf(path: string): Promise<Buffer> {
  const pieces: Buffer[] = [];
  let length = 0;
  for await (const piece of readProjectPieces(path, isFileClosedToTools)) {
    pieces.push(Buffer.from(piece as Buffer));
    length += (piece as Buffer).length;
    if (length >= HEAD_BYTES) break;
  }
  return Buffer.concat(pieces).subarray(0, HEAD_BYTES);
}
