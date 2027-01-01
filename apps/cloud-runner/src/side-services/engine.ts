/** What a kind of database does for the workspace (MCH-6): `postgres.ts`, `mysql.ts` and `redis.ts` are the three, `service.ts` uses them. */
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'

/** The runner's own connection to a server ends after so long without a question: it takes megabytes there. The next question opens another. */
export const OWN_IDLE_S = 20

export interface EngineOptions {
  launch: CommandLauncher
  /** The folder of the programs (`DATABASES_HOME`). */
  home: string
  version: string
  /** Its files on the volume. They are not there before `create`. */
  data: string
  /** The folder of its socket, which commands see. */
  run: string
  /** Of `app`, which the commands are. */
  password: string
  /** Of the runner's own role. */
  adminPassword: string
  /** A folder that commands do not see, for files with a password. */
  own: string
  /** A line that the server or a program beside it printed. */
  say: (line: string) => void
  /** It ended by itself, or one of its processes did. */
  crashed: (why: string) => void
}

export interface Engine {
  readonly isRunning: boolean
  /** Makes its files, with an empty main database, and starts it. */
  create(): Promise<void>
  /** Resolves when it answers. `database`: where each has a server of its own, the one of this database; else there is one for all. */
  start(database?: string): Promise<void>
  /** Ends it with everything written. */
  stop(limitMs?: number): Promise<void>
  /** Ends the server of this database alone, where it has one of its own. */
  stopOne?(database: string): Promise<void>
  /** At once: for files that go anyway. */
  kill(): Promise<void>
  /** Gives its roles the passwords of this workspace; the files came from another one. */
  setPasswords(): Promise<void>
  /** Where a command that works with this database connects. */
  socketOf(database: string): string
  /** It is there. */
  has(database: string): Promise<boolean>
  /** Makes it, as the main one is now. */
  copyMain(database: string, signal?: AbortSignal): Promise<void>
  drop(database: string): Promise<void>
  /** The main one is there and empty. The others stay as they are. */
  emptyMain(): Promise<void>
  /** Nobody made anything in the main one. */
  isEmpty(): Promise<boolean>
  /** Runs a file into the main one; throws with the line where it stopped. */
  fill(file: string, folder: string, signal: AbortSignal): Promise<void>
  /** Makes its files with everything that the server of another version has, and runs. Only where there is more than one version. */
  takeFrom?(old: Engine, signal?: AbortSignal): Promise<void>
}

/** Every server has words of its own for a full disk. */
export function noSpace(text: string): string | null {
  return /no space left on device|errno: ?28\b|errcode: ?28\b|disk (?:is )?full|The table '[^']*' is full/i.test(text) ? NO_SPACE : null
}
export const NO_SPACE = 'The disk of the workspace is full. Delete what nobody needs, or choose a larger size for the workspace.'

/** The names are ours (`sideDatabaseName`): letters, digits and lines. */
export function quotedName(name: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) throw new Error('not the name of a database')
  return `"${name}"`
}
