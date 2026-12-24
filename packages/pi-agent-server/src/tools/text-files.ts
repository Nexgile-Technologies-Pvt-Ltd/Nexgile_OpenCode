/**
 * The agent's `read`, `edit` and `write` on text files that are not UTF-8 (a Java properties file or a COBOL copybook
 * from before it, a Windows resource file in UTF-16). Pi's own tools take every file as UTF-8: the model reads `Pr�fung`,
 * and an edit of one line writes the whole file back with every such character lost.
 *
 * - `read` gives the text in the file's own character set, and names the set.
 * - `edit` writes the file back in the set it was in. It refuses what would lose something: a character the set does not
 *   have, a file whose characters are broken already, and a file that is no text.
 * - `write` over such a file keeps the set too.
 */
import { constants } from 'node:fs';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import {
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { formLabel, missingCharacters, readTextBytes, writeTextBytes, type TextFileRead } from '../../../shared/src/utils/text-file.ts';

/** `read` looks into files up to this size for their character set; larger ones are read as Pi reads them. */
const LOOK_INTO_BYTES = 5 * 1024 * 1024;

const isPlainUtf8 = (read: TextFileRead): boolean => read.form.charset === 'utf-8';

async function writeKeepingCharset(path: string, content: string): Promise<void> {
  const before = await readFile(path).then(readTextBytes, () => null);
  if (!before || isPlainUtf8(before)) return writeFile(path, content, 'utf-8');
  const missing = missingCharacters(content, before.form);
  if (missing.length > 0) {
    throw new Error(
      `Nothing was written: ${path} is in ${formLabel(before.form)}, which has no ${missing.join(' ')}. `
      + 'Write these characters another way (an escape of the language, or plain letters). Change the character set of the file only when the person wants that.',
    );
  }
  await writeFile(path, writeTextBytes(content, before.form));
}

export function createTextEditTool(cwd: string): ToolDefinition<any, any> {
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
      writeFile: writeKeepingCharset,
    },
  });
}

export function createTextWriteTool(cwd: string): ToolDefinition<any, any> {
  return createWriteToolDefinition(cwd, {
    operations: { writeFile: writeKeepingCharset, mkdir: folder => mkdir(folder, { recursive: true }).then(() => {}) },
  });
}

export function createTextReadTool(cwd: string): ToolDefinition<any, any> {
  const pi = createReadToolDefinition(cwd) as ToolDefinition<any, any>;
  const otherCharset = async (path: string): Promise<TextFileRead | null> => {
    const info = await stat(path);
    if (!info.isFile() || info.size > LOOK_INTO_BYTES) return null;
    const read = readTextBytes(await readFile(path));
    return read && !isPlainUtf8(read) ? read : null;
  };
  return {
    ...pi,
    async execute(id: string, input: any, signal: any, onUpdate: any, ctx: any) {
      let found: TextFileRead | null = null;
      const own = createReadToolDefinition(cwd, {
        operations: {
          access: path => access(path, constants.R_OK),
          readFile: async (path) => {
            found = await otherCharset(path);
            // Pi reads everything else itself: pictures, and large files as a stream
            if (!found) throw new NotOurs();
            return Buffer.from(found.text, 'utf-8');
          },
        },
      }) as ToolDefinition<any, any>;
      let result;
      try {
        result = await own.execute(id, input, signal, onUpdate, ctx);
      } catch (error) {
        if (found) throw error;
        return pi.execute(id, input, signal, onUpdate, ctx);
      }
      const note = `\n\n[The file is in ${formLabel(found!.form)}, not in UTF-8. The edit tool keeps that; a script has to name it.]`;
      return { ...result, content: [...result.content, { type: 'text', text: note }] };
    },
  } as ToolDefinition<any, any>;
}

/** The file is one that Pi's own tool reads. */
class NotOurs extends Error {}
