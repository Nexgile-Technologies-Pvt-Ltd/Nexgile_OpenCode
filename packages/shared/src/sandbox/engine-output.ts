/**
 * Where the Claude engine keeps what the commands of a chat print, in the cloud (CTL-8, #2388). It writes it as it is, with the values of secrets in it: they are
 * hidden in the answer that the agent gets. All chats of a workspace share the machine, so without more somebody else's agent could look there.
 *
 * - What a command in the background prints goes below a folder for temporary files. Each chat has its own one here; the commands and the file tools of all others do
 *   not see it.
 * - The course of a chat, and answers that are too long for it, lie in `~/.claude/projects`. No command sees that folder.
 *
 * A file tool that reads what the engine wrote answers with the values hidden (`isEngineOutput`, agent/core/engine-output.ts). The engine for all other models hides
 * them before it writes a file (`MaskedStream`). On the desktop everything stays as it is: there the computer is the person's.
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSandboxForced } from './settings.ts';

/** The CLI's own variable for it. */
export const ENGINE_TEMP_ENV = 'CLAUDE_CODE_TMPDIR';

/** The folder of all chats' folders. The runner makes it when it starts, so that every sandbox hides it. */
export const engineTempRoot = (): string => join(tmpdir(), '.nexgile-claude');

/** The folder of one chat, which is there when this answers; null on the desktop, where the engine has the computer's, and where none can be made: the engine says so itself. */
export function engineTempFolder(sessionId: string): string | null {
  const name = sessionId.replace(/[^A-Za-z0-9_-]/g, '');
  if (!isSandboxForced() || !name) return null;
  const folder = join(engineTempRoot(), name);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  } catch {
    return null;
  }
}
