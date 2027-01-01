/**
 * Where the processes of a cloud workspace's runner keep folders of their own (#2305): the `/tmp` of a chat's commands with the program that leads them out, and
 * what an agent's process loads at its start. All chats share the machine, and an agent's file tools are not in a sandbox. So these folders lie in one place that is
 * closed to every file tool (`agent/core/cloud-path-guard.ts`), with one folder for each chat or shell in it. The commands have a `/tmp` of their own, without it.
 */
import { mkdirSync } from 'node:fs';
import { posix } from 'node:path';
import { sessionGitName } from './session-git.ts';

/** Short: the path of a Unix socket in there has at most about 100 characters. */
export const WORK_FOLDERS = '/tmp/.nexgile-work';

/** The one of a chat or a shell, which is there when this answers. */
export function workFolder(id: string): string {
  const folder = posix.join(WORK_FOLDERS, sessionGitName(id));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}
