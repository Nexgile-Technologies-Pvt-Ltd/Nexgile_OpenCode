/**
 * CTL-8: the own secrets of a person in a workspace that several people share (docs/cloud/personal-secrets.md). The commands of a chat or thread have those of the
 * one person who asked for the work, and the shell of a person has theirs.
 *
 * They are in files that the runner writes (`apps/cloud-runner/src/own-secrets/`), never in the environment of an agent's program: that one goes on when somebody
 * else writes in the chat, and what a program began with cannot be taken from it. A bash reads the file when it starts (`infra/runner/etc/commands.sh`), a shell at
 * each prompt.
 *
 * Under one folder that no command sees, each session, and each shell, has a folder with
 * - one folder for each person whose work it was. A sandbox shows the one of the person whose work it is now, so what an earlier command of somebody else left
 *   running sees nothing of it;
 * - the file `now`, which names that folder. Without it the commands have nobody's.
 *
 * The runner names the folder of these folders in its environment, so the sandboxes of its whole process tree do the same.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { sessionGitName } from './session-git.ts';

/** The folder of the sessions' folders. */
export const OWN_SECRETS_ROOT_ENV = 'NEXGILE_SANDBOX_OWN_SECRETS';
/** The folder that a command sees: `commands.sh` and the prompt of a shell read `env.sh` in it. */
export const OWN_SECRETS_ENV = 'NEXGILE_OWN_SECRETS';
export const OWN_SECRETS_FILES = { now: 'now', shell: 'env.sh', known: 'known.json' } as const;

export const ownSecretsFolder = (root: string, id: string): string => posix.join(root, sessionGitName(id));
/** Of one person in there: the same each time that the session works for them, so that the agent's program can go on with it. */
export const ownSecretsGrant = (id: string, personId: string): string => sessionGitName(`${id} for ${personId}`);

/** The folder with the secrets of the person whose work `id` does now; null: nobody's. */
export function ownSecretsPlace(id: string, root: string | undefined = process.env[OWN_SECRETS_ROOT_ENV]): string | null {
  if (!root || !posix.isAbsolute(root)) return null;
  const folder = ownSecretsFolder(root, id);
  try {
    const name = readFileSync(posix.join(folder, OWN_SECRETS_FILES.now), 'utf8');
    return /^[0-9a-f]{20}$/.test(name) && existsSync(posix.join(folder, name)) ? posix.join(folder, name) : null;
  } catch {
    return null;
  }
}

/**
 * The secrets of the workspace itself that somebody replaced, deleted or added while a chat's program goes on (LST, #2305). The program keeps the variables that it
 * began with, for a turn of hours too. So each chat has one more folder there, the same one as long as the chat, and its `env.sh` gives a variable that still has a
 * replaced value the one that holds now. It is empty again when the program begins anew.
 */
export const CHANGED_SECRETS_ENV = 'NEXGILE_CHANGED_SECRETS';
export const changedSecretsFolder = (root: string, sessionId: string): string => posix.join(root, sessionGitName(`${sessionId} changed`));

/** That folder; null: this chat has none. */
export function changedSecretsPlace(sessionId: string, root: string | undefined = process.env[OWN_SECRETS_ROOT_ENV]): string | null {
  if (!root || !posix.isAbsolute(root)) return null;
  const folder = changedSecretsFolder(root, sessionId);
  return existsSync(folder) ? folder : null;
}

export const ownSecretsEnv = (folder: string | null): Record<string, string> => (folder ? { [OWN_SECRETS_ENV]: folder } : {});

let known: { stamp: string; values: ReadonlyArray<readonly [name: string, value: string]> } | null = null;
const NONE: ReadonlyArray<readonly [string, string]> = [];

/**
 * Every name and value that a command of this workspace got since the runner started, whoever's: what somebody's program wrote into a file can come up in the
 * chat of somebody else. The same array as long as nothing was added.
 */
export function ownSecretsKnown(root: string | undefined = process.env[OWN_SECRETS_ROOT_ENV]): ReadonlyArray<readonly [name: string, value: string]> {
  if (!root) return NONE;
  const file = posix.join(root, OWN_SECRETS_FILES.known);
  try {
    const { ino, mtimeMs, size } = statSync(file);
    const stamp = `${file}:${ino}:${mtimeMs}:${size}`;
    if (known?.stamp !== stamp) known = { stamp, values: JSON.parse(readFileSync(file, 'utf8')) as Array<[string, string]> };
    return known.values;
  } catch {
    return NONE;
  }
}

/** What the commands of a turn have, by name. */
export interface OwnSecretsAt {
  names: readonly string[];
  /** The person has them, and right now nobody can say what is in them. Null: nor whether they have any. */
  missing: readonly string[] | null;
}

/** Who knows it: the cloud runner. `SessionManager.setOwnSecretsHost`. */
export interface OwnSecretsHost {
  /** Before a turn: the files are right when this resolves. Never throws. Null: the turn has nobody's. */
  turnBegins(sessionId: string): Promise<OwnSecretsAt | null>;
  /** Somebody wrote into the running turn. When it was somebody else the files are empty as soon as this returns. */
  turnChanged(sessionId: string): void;
  turnEnded(sessionId: string): void;
  /** The session was deleted. */
  forget(sessionId: string): void;
  /** The session's program starts now: it has the workspace's own secrets as they are, and hears of those that change from then on. */
  agentBegins(sessionId: string): void;
  /** What leads the session's commands to the files; another one when the work is somebody else's. */
  commandEnv(sessionId: string): Record<string, string>;
}

const list = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(', ');

/** What the agent is told, or null: nothing. */
export function ownSecretsNote(at: OwnSecretsAt | null, hadSome: boolean): string | null {
  if (!at || (at.names.length === 0 && at.missing?.length === 0)) return hadSome ? 'The commands of this turn have no secrets of one person any more. Variables with such secrets that you were told about before are not there.' : null;
  return [
    ...(at.names.length > 0 ? [
      `The commands that you run in this turn have secrets of the person who asks, as environment variables: ${list(at.names)}. They are for this person's work alone, and other people read this chat: use a variable inside the command that needs it, and never print its value, write it into a file or ask for it.`,
      'Dev servers, hooks, checks and tool servers do not have them, because everybody in the workspace can start those or read what they write.',
    ] : []),
    ...(at.missing === null || at.missing.length > 0 ? [`Not here at the moment, because Nexgile's service does not answer: ${at.missing === null ? 'secrets of the person who asks, if they have any' : list(at.missing)}. Do not go on with another value in their place; say that it has to wait.`] : []),
  ].join('\n');
}
