/**
 * The program's log: one JSON object a line on the standard output. A line names routes, parts and ids. It never has the text of an
 * error, a request or an answer in it, because those can hold a secret or personal data; an administrator finds the rest in the record.
 */
import { keyNotHere } from '@nexgile/agent-runtime/keys'
import { StoreError } from '@nexgile/agent-runtime/store'
import { type LinesOptions, logLines } from './standard-output.ts'

export type LogFields = Record<string, string | number | boolean | null | undefined> & { time?: never; level?: never; event?: never }

export interface Log {
  info(event: string, fields?: LogFields): void
  warn(event: string, fields?: LogFields): void
  error(event: string, fields?: LogFields): void
}

type Level = 'info' | 'warn' | 'error'
const logOf = (put: (level: Level, event: string, fields: LogFields) => void): Log => ({ info: (event, fields = {}) => put('info', event, fields), warn: (event, fields = {}) => put('warn', event, fields), error: (event, fields = {}) => put('error', event, fields) })

export const jsonLog = (write: (line: string) => void, now: () => Date = () => new Date()): Log =>
  logOf((level, event, fields) => write(`${JSON.stringify({ time: now().toISOString(), level, event, ...fields })}\n`))

/** The log of a program that goes on for long. It goes on without its log too, and says afterwards what is missing. */
export function programLog(options: Omit<LinesOptions, 'onBack'> = {}): Log {
  const log = jsonLog(logLines({ ...options, onBack: (lines, since) => log.warn('log_lines_lost', { lines, since }) }), options.now)
  return log
}

/** A log whose lines also go to somebody else. */
export const alsoTo = (log: Log, add: (line: { level: Level; event: string; fields: LogFields }) => void): Log =>
  logOf((level, event, fields) => {
    log[level](event, fields)
    add({ level, event, fields })
  })

/** What can be said of an error: its kind, its code, why the object store did not do it, and where in our code it came from. Never its text. */
export function errorWords(err: unknown): LogFields {
  const code = (err as { code?: unknown } | null)?.code
  const place = err instanceof Error ? /\((?:.*[/\\])?((?:apps|packages)[/\\][^()]+?:\d+):\d+\)/.exec(err.stack ?? '')?.[1] : undefined
  return { error: err instanceof Error ? err.name : typeof err, ...(typeof code === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(code) ? { code } : {}), ...(err instanceof StoreError && err.objectStore !== undefined ? { objectStore: err.objectStore } : {}), ...(keyNotHere(err) ? { key: keyNotHere(err)!.keyId } : {}), ...(place ? { at: place.replaceAll('\\', '/') } : {}) }
}
