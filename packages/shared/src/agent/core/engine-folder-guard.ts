/**
 * The folder where the running engine says where it answers, with its token (CLI-1, server-core `bootstrap/engine-endpoint.ts`), is of the
 * desktop app and the terminal program only. Whoever has the token can answer an approval in the person's place. So a call of the agent that
 * names the folder is refused in every mode, before any rule or question: a file tool with a path in it, and a command with its name.
 *
 * This keeps the token out of the conversation. It is no boundary for a program that runs with all rights of the person: such a program needs
 * no approval of ours for what it does. The boundary is the sandbox, which hides the whole config folder from commands.
 */
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { ENGINE_DIR_NAME, resolveConfigDir } from '../../config/paths.ts';
import { realPlace } from '../../utils/file-place.ts';
import { expandHome } from './cloud-path-guard.ts';

export const ENGINE_FOLDER_REFUSAL = 'This folder belongs to the running app. The agent cannot open it, and nobody can allow it.';

const PATH_FIELDS = ['file_path', 'notebook_path', 'path'] as const;

/** Why this call is refused, for the agent; null for every other call. */
export function engineFolderRefusal(toolName: string, input: Record<string, unknown>, cwd: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const given = resolve(resolveConfigDir(env), ENGINE_DIR_NAME);
  const folders = [given, realPlace(given)];
  // In a command the folder can be written in many ways: its name, which nothing else has, is in all of them that are no trick
  if (typeof input.command === 'string' && input.command.includes(ENGINE_DIR_NAME)) return ENGINE_FOLDER_REFUSAL;
  for (const field of PATH_FIELDS) {
    const raw = input[field];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const pattern = typeof input.pattern === 'string' && toolName === 'Glob' ? input.pattern : '';
    const path = resolve(cwd, expandHome(raw.trim(), env.HOME || homedir()));
    for (const one of [path, realPlace(path), ...(pattern ? [join(path, pattern)] : [])]) {
      if (folders.some(folder => one === folder || one.startsWith(folder + sep))) return ENGINE_FOLDER_REFUSAL;
    }
  }
  return null;
}
