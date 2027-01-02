/**
 * Claude's own file tools take a file as UTF-8 (or UTF-16 with its mark). An Edit of one line in a file in another
 * character set writes the whole file back with every character that is not ASCII lost, so it is refused, and the agent
 * is told how to change the file. Pi's file tools keep the character set themselves (pi-agent-server, tools/text-files).
 */
import { readFileSync, statSync } from '../../utils/guarded-fs.ts';
import { resolve } from 'node:path';
import type { Charset } from '../../codebase-index/charset.ts';
import { formLabel, readTextBytes, type TextForm } from '../../utils/text-file.ts';

const WRITING_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write']);
/** Larger files are not looked into: Claude's tools do not edit them either. */
const LOOK_INTO_BYTES = 5 * 1024 * 1024;

/** What Python calls the character sets a source is in. */
const PYTHON_NAMES: Partial<Record<Charset, string>> = {
  'windows-1252': 'cp1252', 'iso-8859-1': 'latin-1', shift_jis: 'cp932', gb18030: 'gb18030', 'utf-16le': 'utf-16-le', 'utf-16be': 'utf-16-be',
};

/** The form of a text file; undefined for anything else, and for what cannot be read (the tool says why itself). */
function formOf(path: string): TextForm | undefined {
  try {
    const info = statSync(path);
    return info.isFile() && info.size <= LOOK_INTO_BYTES ? readTextBytes(readFileSync(path))?.form : undefined;
  } catch {
    return undefined;
  }
}

/** Why the tool must not write this file; null when it can. */
export function charsetBlockReason(toolName: string, input: Record<string, unknown>, workingDirectory?: string): string | null {
  const named = input.file_path;
  if (!WRITING_TOOLS.has(toolName) || typeof named !== 'string' || !named) return null;
  const path = resolve(workingDirectory ?? process.cwd(), named);
  const form = formOf(path);
  if (!form || form.charset === 'utf-8' || (form.charset === 'utf-16le' && form.mark)) return null;
  const python = PYTHON_NAMES[form.charset];
  return `Nothing was written: ${named} is in ${formLabel(form)}, not in UTF-8, and ${toolName} would change every character in it that is not ASCII. `
    + `Change it with a command that keeps the character set, for example a Python script that reads and writes the file with open(path, encoding='${python}', newline=''). `
    + 'Change the character set of the file only when the person wants that.';
}
