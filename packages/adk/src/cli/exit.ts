/** How a command ends. Build servers and scripts decide by these numbers, so they never change. */
export const EXIT = {
  ok: 0,
  /** The package, or what was asked for, has a problem. */
  problem: 1,
  /** The command was not called as it should be. */
  wrongUse: 2,
  /** The Runtime does not know who calls, or does not let them. */
  notAllowed: 3,
  /** The Runtime cannot be reached, or cannot answer now. */
  notReachable: 4,
  /** Somebody pressed Ctrl+C. Shells expect 128 and the number of the signal. */
  stopped: 130,
} as const
export type ExitCode = (typeof EXIT)[keyof typeof EXIT]

/** Ends a command. The message is a whole sentence for a person, and never has a secret in it. */
export class CommandError extends Error {
  override readonly name = 'CommandError'
  constructor(
    readonly exit: Exclude<ExitCode, 0>,
    /** A word for programs, such as `wrong_use`. */
    readonly code: string,
    message: string,
    /** What else a program should know, printed beside the code with `--json`. */
    readonly more: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

export const wrongUse = (message: string): CommandError => new CommandError(EXIT.wrongUse, 'wrong_use', message)

const WORDS: Record<string, string> = {
  EACCES: 'you may not do that there',
  EPERM: 'you may not do that there',
  EROFS: 'this disk can only be read',
  ENOSPC: 'the disk is full',
  EDQUOT: 'your part of the disk is full',
  EIO: 'the disk is broken',
  ENOENT: 'there is no such file or folder',
  ENOTDIR: 'a part of the path is no folder',
  EISDIR: 'this is a folder',
  EEXIST: 'the file is there already',
  ENAMETOOLONG: 'the name is too long',
}
/** Why the system refused it, with its code. */
export function systemWords(err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code ?? 'unknown error'
  return `${WORDS[code] ?? 'the system refused it'} (${code})`
}

/** What the system said when a file could not be read or written, in words. */
export const fileError = (err: unknown, path: string, doing: 'read' | 'write'): CommandError =>
  new CommandError(EXIT.problem, doing === 'read' ? 'cannot_read' : 'cannot_write', `Cannot ${doing} ${path}: ${systemWords(err)}.`)
