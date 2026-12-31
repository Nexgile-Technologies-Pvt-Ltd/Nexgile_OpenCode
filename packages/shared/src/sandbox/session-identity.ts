/**
 * MCH-13: a session's own way into the cloud accounts of its organisation (docs/cloud/cloud-sign-in.md). Each session, and the shell of each session, has a
 * folder that the runner fills (`apps/cloud-runner/src/cloud-sign-in/`): the socket that the command `nexgile identity` asks, a file with a token for each
 * sign-in, renewed in its place, and the variables with which the clouds' own tools find it. A sandbox shows its own folder alone, and to nobody a token of
 * somebody else's work.
 *
 * The runner names the folder of these folders in its environment, so the sandboxes of its whole process tree do the same. Work that may sign in nowhere has none.
 */
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { sessionGitName } from './session-git.ts';

/** The folder of the sessions' folders. */
export const SESSION_IDENTITY_ENV = 'NEXGILE_SANDBOX_CLOUD_SIGN_IN';
/** Where `nexgile identity` finds the socket (`infra/runner/bin/nexgile`). */
export const IDENTITY_SOCKET_ENV = 'NEXGILE_IDENTITY_SOCKET';
export const SESSION_IDENTITY_FILES = { socket: 'identity.sock', env: 'env.json', tokens: 'tokens' } as const;

export const sessionIdentityFolder = (root: string, id: string): string => posix.join(root, sessionGitName(id));

/** Null: the commands of `id` sign in nowhere. */
export function sessionIdentityPlace(id: string, root: string | undefined = process.env[SESSION_IDENTITY_ENV]): string | null {
  if (!root || !posix.isAbsolute(root)) return null;
  const folder = sessionIdentityFolder(root, id);
  return existsSync(posix.join(folder, SESSION_IDENTITY_FILES.socket)) ? folder : null;
}

/** What the commands get: where the socket is, and what the clouds' tools read. The runner leaves out what a saved secret already says. */
export function sessionIdentityEnv(folder: string): Record<string, string> {
  let env: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(readFileSync(posix.join(folder, SESSION_IDENTITY_FILES.env), 'utf8'));
    if (typeof value === 'object' && value !== null) env = value as Record<string, unknown>;
  } catch {
    // no sign-in that a tool could use by itself
  }
  return { ...Object.fromEntries(Object.entries(env).filter((one): one is [string, string] => typeof one[1] === 'string')), [IDENTITY_SOCKET_ENV]: posix.join(folder, SESSION_IDENTITY_FILES.socket) };
}

/** One sign-in that the work of a turn has. */
export interface SignedInAt {
  name: string;
  cloud: 'aws' | 'google' | 'azure' | 'vault' | 'other';
  audience: string;
  /** The variables of its cloud are set. */
  isUsedByItself: boolean;
  /** What signs the command line of the cloud in, where it does not do so by itself. */
  first?: string;
}

/** Who knows it: the cloud runner. `SessionManager.setCloudSignInHost`. */
export interface CloudSignInHost {
  /** Before a turn: its tokens are there when this resolves, or the platform did not answer in time. Never throws. */
  turnBegins(sessionId: string): Promise<SignedInAt[]>;
  /** Somebody else wrote into the running turn. */
  turnChanged(sessionId: string): void;
  turnEnded(sessionId: string): void;
  /** The session was deleted. */
  forget(sessionId: string): void;
  /** What leads the session's commands there; the same as long as the sign-ins are. */
  commandEnv(sessionId: string): Record<string, string>;
}

/** What the agent is told, or null: it is signed in nowhere. */
export function cloudSignInNote(at: readonly SignedInAt[]): string | null {
  if (at.length === 0) return null;
  const how = ({ name, cloud, isUsedByItself, first }: SignedInAt): string => {
    if (!isUsedByItself) return cloud === 'other' ? `\`nexgile identity token --name ${name}\` prints a token.` : `\`eval "$(nexgile identity env ${name})"\` sets what its tools read.`;
    if (cloud === 'aws') return '`aws` and the SDKs use it by themselves.';
    return `${cloud === 'vault' ? '' : 'The SDKs use it by themselves. '}The command line signs in with: \`${first}\``;
  };
  return [
    'The commands of this work are signed in to cloud accounts of the organisation, with tokens that last minutes and are renewed by themselves. No key is needed: do not ask for one, and do not save one.',
    ...at.map((one) => `- "${one.name}" (${one.cloud}, audience ${one.audience}): ${how(one)}`),
    'What a command prints of a token is hidden from you, so use it inside the command that needs it: `$(nexgile identity token …)`.',
    '`nexgile identity list` shows what is there now. An administrator allows more under Settings, Cloud sign-in.',
  ].join('\n');
}
