/**
 * MCH-9 (#2334): the program's log, one JSON object a line on the standard output. It names workspaces, runners and machines by their ids. No line
 * holds a token, a key, an environment variable, a command of a person, or anything that a workspace wrote.
 */
export type LogFields = Record<string, string | number | boolean | null | undefined> & { time?: never; level?: never; event?: never }
export interface Log {
  info(event: string, fields?: LogFields): void
  warn(event: string, fields?: LogFields): void
}

function write(level: string, event: string, fields: LogFields = {}): void {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`)
}

export const consoleLog: Log = {
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
}

/** What an administrator can do something with: the kind of the error, its code and its first line, which is ours or the operating system's. */
export function errorWords(err: unknown): LogFields {
  const code = (err as { code?: unknown } | null)?.code
  const message = err instanceof Error ? err.message.split('\n')[0]!.slice(0, 300) : ''
  return { error: err instanceof Error ? err.name : typeof err, ...(typeof code === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(code) ? { code } : {}), ...(message ? { message } : {}) }
}
