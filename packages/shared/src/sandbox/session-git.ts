/**
 * PRQ-6: a session's own way to the Git servers, in the cloud. Where commits stand in the name of the person who works, the
 * sessions of a workspace may not share one Git access: each has a folder (the runner's `person-git/`) with a credential socket
 * and Git settings of its own, and a sandbox shows its own folder alone, in place of the socket that all share.
 *
 * The runner names the folder of these folders in its environment, so the sandboxes of its whole process tree do the same. A
 * session without a folder has what all have.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { posix } from 'node:path';

/** `<the folder of the sessions' folders>:<the socket that all share>`. */
export const SESSION_GIT_ENV = 'NEXGILE_SANDBOX_SESSION_GIT';
/** Where the credential helper and `gh` find the socket (`infra/runner/bin/`). */
export const CREDENTIAL_SOCKET_ENV = 'NEXGILE_GIT_CREDENTIAL_SOCKET';

export const SESSION_GIT_FILES = { credentials: 'credentials.sock', gitHub: 'github.sock', signing: 'signing.sock', gitHubConfig: 'gh', global: 'gitconfig', command: 'command' } as const;

/** For commands of no session, once sessions have folders of their own. */
export const OTHER_COMMANDS = 'other commands';
const SHELL_OF = 'shell of ';
/** For the shell of a session, where a person types: what they do is theirs, not that of whoever the session works for. */
export const shellOf = (sessionId: string): string => `${SHELL_OF}${sessionId}`;
/** The session of such a shell; undefined: it is none. */
export const sessionOfShell = (id: string): string | undefined => (id.startsWith(SHELL_OF) ? id.slice(SHELL_OF.length) : undefined);

/** A name of one length without a character of the id: the path of a Unix socket has at most about 100. */
export const sessionGitName = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 20);

export interface SessionGitPlace {
  /** With what the commands get. */
  folder: string;
  /** What they do not get then. */
  sharedSocket: string;
}

/** Null: the commands of `id` have what all have. */
export function sessionGitPlace(id: string, setting: string | undefined = process.env[SESSION_GIT_ENV]): SessionGitPlace | null {
  const [root = '', sharedSocket = ''] = setting?.split(':') ?? [];
  if (!posix.isAbsolute(root)) return null;
  for (const name of [id, OTHER_COMMANDS]) {
    const folder = posix.join(root, sessionGitName(name));
    if (existsSync(posix.join(folder, SESSION_GIT_FILES.credentials))) return { folder, sharedSocket };
  }
  return null;
}

/** The two that hold for every command in the folder's sandbox. */
export const sessionGitPlaces = (folder: string): Record<string, string> => ({
  [CREDENTIAL_SOCKET_ENV]: posix.join(folder, SESSION_GIT_FILES.credentials),
  GIT_CONFIG_GLOBAL: posix.join(folder, SESSION_GIT_FILES.global),
});

/**
 * The folder's settings as settings of the command: they count more than what a checkout has in its own file. `env` is what the command
 * has so far (a thread's hooks are such a setting, too).
 */
export function gitSettingsEnv(folder: string, env: Readonly<Record<string, string | undefined>> = {}): Record<string, string> {
  const count = Number.parseInt(env.GIT_CONFIG_COUNT ?? '', 10);
  const index = Number.isInteger(count) && count > 0 ? count : 0;
  return {
    GIT_CONFIG_COUNT: String(index + 1),
    [`GIT_CONFIG_KEY_${index}`]: 'include.path',
    [`GIT_CONFIG_VALUE_${index}`]: posix.join(folder, SESSION_GIT_FILES.command),
  };
}

/** Those, and the places that hold for every command in the folder's sandbox. */
export const sessionGitEnv = (folder: string, env: Readonly<Record<string, string | undefined>> = {}): Record<string, string> => ({ ...sessionGitPlaces(folder), ...gitSettingsEnv(folder, env) });
