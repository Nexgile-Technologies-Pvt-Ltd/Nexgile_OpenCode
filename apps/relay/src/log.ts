/**
 * SRC-10 (#913): the relay's log, one JSON object a line on the standard output. It names orders and sources by the words of the
 * relay's own file. The name of a document, a person or a host is in no line, and no error's text is: it can hold one.
 */
/** None may have the name of what each line begins with. */
export type LogFields = Record<string, string | number | boolean | null | undefined> & { time?: never; level?: never; event?: never }
export interface Log {
  info(event: string, fields?: LogFields): void
  warn(event: string, fields?: LogFields): void
}

export const consoleLog: Log = {
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
}

function write(level: string, event: string, fields: LogFields = {}): void {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`)
}

/** What can be said of an error: its kind and its code, never its text. */
export function errorWords(err: unknown): LogFields {
  const code = (err as { code?: unknown } | null)?.code
  return { error: err instanceof Error ? err.name : typeof err, ...(typeof code === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(code) ? { code } : {}) }
}
