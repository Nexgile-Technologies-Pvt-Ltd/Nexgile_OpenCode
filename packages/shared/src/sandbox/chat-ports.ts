/**
 * In the cloud each command, each dev server and the terminal of a chat have a network of their own. So that they reach each other's ports at `localhost`,
 * as the programs of one computer do, the runner keeps a folder for each chat with a file for each port that the chat's servers listen on, and a socket that
 * leads there (`apps/cloud-runner/src/chat-ports.ts`). The bridge in a sandbox follows it, as it follows the ports of Docker and of the phones.
 *
 * A server has a folder of its own, without its own ports: it could not start again on a port that leads to itself.
 *
 * The runner names the folder of these folders in its environment, so the sandboxes of its whole process tree do the same. Each sandbox makes the folder that
 * it follows, since it may run for days before the chat's first server.
 */
import { mkdirSync } from 'node:fs';
import { posix } from 'node:path';
import { sessionGitName } from './session-git.ts';

/** The folder of the chats' folders. */
export const CHATS_PORTS_ENV = 'NEXGILE_SANDBOX_CHATS_PORTS';
/** Tells the bridge (and the `bwrap` of the Claude CLI) which one is its own. */
export const SANDBOX_CHAT_PORTS_ENV = 'NEXGILE_SANDBOX_CHAT_PORTS';

/** Whose ports a sandbox has: those of a chat, or of one server beside the others (by the folder of its inbound socket). */
export type ChatPortsOf = { chat: string } | { server: string };

export const chatPortsFolder = (root: string, of: ChatPortsOf): string => posix.join(root, sessionGitName('chat' in of ? `chat ${of.chat}` : `server ${of.server}`));

/** The folder, there from now on; null where no runner keeps one. */
export function ownChatPorts(of: ChatPortsOf, root: string | undefined = process.env[CHATS_PORTS_ENV]): string | null {
  if (!root || !posix.isAbsolute(root)) return null;
  const folder = chatPortsFolder(root, of);
  try {
    mkdirSync(folder, { mode: 0o755 });
  } catch (error) {
    // The runner made the folder of the folders: without it nobody fills this one
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null;
  }
  return folder;
}
