/**
 * Where the processes of a cloud workspace's runner keep folders of their own (#2305): the `/tmp` of a chat's commands with the program that leads them out, and
 * what an agent's process loads at its start. All chats share the machine, and an agent's file tools are not in a sandbox. So these folders lie in one place that is
 * closed to every file tool (`agent/core/cloud-path-guard.ts`), with one folder for each chat or shell in it. The commands have a `/tmp` of their own, without it.
 */
import { lstatSync, mkdirSync } from 'node:fs';
import { posix } from 'node:path';
import { sessionGitName } from './session-git.ts';

/** The user of the runner's image (`infra/Dockerfile.runner`), the only one of its container. */
const USER_OF_THE_IMAGE = 10001;

/**
 * Where a machine has more than one user, each has a place of its own: whoever comes second could open no folder in the first one's, and no command of theirs would start.
 * Short: the path of a Unix socket in there has at most about 100 characters.
 */
export function workFoldersOf(user: number | undefined): string {
  return user === undefined || user === USER_OF_THE_IMAGE ? '/tmp/.nexgile-work' : `/tmp/.nexgile-work-${user}`;
}
export const WORK_FOLDERS = workFoldersOf(process.getuid?.());

/** The one of a chat or a shell, which is there when this answers. `top`: for tests. */
export function workFolder(id: string, top: string = WORK_FOLDERS): string {
  const folder = posix.join(top, sessionGitName(id));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // Everybody on a machine may make a folder in `/tmp`, also one with this name, and whoever owns it swaps what lies in it: an agent's process loads programs from there
  const made = lstatSync(top);
  const isOwn = made.isDirectory() && (process.getuid === undefined || made.uid === process.getuid());
  if (!isOwn) throw new Error(`${top} belongs to somebody else on this machine. Nothing starts until it is taken away: sudo rm -r ${top}`);
  return folder;
}
