/**
 * The log of a hosted Runtime (RDY-8, docs/agents/hosted-runtime.md#what-we-see). It goes to two places:
 *
 * - **Out of the machine**, where those who run it read it: which of our events it was, when, and the few fields of `OUTSIDE`. All of them are words of our own programs or numbers. No name that the customer has given
 *   to anything, no id of a run or a person, and no text.
 * - **To files on the volume**: the whole line. Nobody but an open door of the support reads them (help.ts).
 */
import { closeSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from 'node:fs'
import { constants } from 'node:os'
import { join } from 'node:path'
import { jsonLog, type Log, type LogFields, programLog } from '../log.ts'

/** Names of errors that our programs, Bun and PostgreSQL give. Another one can be of the customer's code. */
const ERRORS: ReadonlySet<string> = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'AggregateError', 'AbortError', 'TimeoutError', 'SystemError', 'PostgresError', 'SQLError', 'ZodError', 'StoreError', 'SettingsError', 'HttpError', 'BucketProblem', 'CopyBroken', 'NotRestored', 'Stuck'])
/** Of the system, of PostgreSQL and of Bun. */
const SYSTEM: ReadonlySet<string> = new Set([...Object.keys(constants.errno), 'ENOTFOUND', 'EAI_AGAIN'])
const CODE = /^(?:[0-9][0-9A-Z]{4}|[A-Z][0-9A-Z][0-9]{3}|ERR_[A-Z_]{1,60})$/

const isNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value)
const like = (form: RegExp) => (value: unknown): boolean => typeof value === 'string' && form.test(value)
/** What may stand in a line that leaves the machine, beside its time, its level and the name of the event. The guide has the same list. */
export const OUTSIDE: Readonly<Record<string, (value: unknown, fields: LogFields) => boolean>> = {
  error: (value) => ERRORS.has(value as string),
  code: (value, { error }) => like(CODE)(value) || SYSTEM.has(value as string) || (error === 'StoreError' && like(/^[a-z_]{1,40}$/)(value)),
  at: like(/^(?:apps|packages)\/[\w./-]{1,200}\.tsx?:\d{1,6}$/),
  status: isNumber, ms: isNumber, generation: isNumber, tries: isNumber, port: isNumber, bytes: isNumber,
  says: (value) => value === 'FATAL' || value === 'PANIC',
  version: like(/^\d+\.\d+\.\d+[\w.+-]{0,40}$/),
}
const EVENT = /^[a-z][a-z0-9_.]{0,79}$/

export const outsideOf = (event: string, fields: LogFields): { event: string; fields: LogFields } => ({
  event: EVENT.test(event) ? event : 'other',
  fields: Object.fromEntries(Object.entries(fields).filter(([name, value]) => Object.hasOwn(OUTSIDE, name) && OUTSIDE[name]!(value, fields))),
})

const MB = 1024 * 1024
const NAME = /^log-(\d{13})\.jsonl$/

export interface HostedLog extends Log {
  /** A piece of the whole log, the newest first. `after`: `next` of the piece before. Null: there is nothing at such a place. */
  read(after: string | null, most: number): { text: string; next: string | null } | null
  close(): void
}

/** `write`: what leaves the machine. `folder`: on the volume. */
export function hostedLog({ folder, write, now = () => new Date(), fileBytes = 10 * MB, files = 10 }: { folder: string; write?: (line: string) => void; now?: () => Date; fileBytes?: number; files?: number }): HostedLog {
  let open: { file: number; bytes: number; name: number } | null = null
  const names = (): number[] => {
    try {
      return readdirSync(folder).flatMap((name) => (NAME.exec(name) ? [Number(NAME.exec(name)![1])] : [])).sort((a, b) => b - a)
    } catch {
      return []
    }
  }
  const fileOf = (name: number): string => join(folder, `log-${String(name).padStart(13, '0')}.jsonl`)
  const begin = (): NonNullable<typeof open> => {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const [last] = names()
    const name = last !== undefined && statSync(fileOf(last)).size < fileBytes ? last : Math.max(now().getTime(), (last ?? 0) + 1)
    const file = openSync(fileOf(name), 'a', 0o600)
    for (const old of names().slice(files)) rmSync(fileOf(old), { force: true })
    return { file, name, bytes: statSync(fileOf(name)).size }
  }
  const close = (): void => {
    if (open) closeSync(open.file)
    open = null
  }
  const keep = (line: string): void => {
    try {
      if (open && open.bytes >= fileBytes) close()
      open ??= begin()
      open.bytes += writeSync(open.file, line)
    } catch {
      // a volume that is full stops no work
    }
  }
  // the same time in both, so a line of the one is found in the other
  let at = now()
  const [whole, outside] = [jsonLog(keep, () => at), write ? jsonLog(write, () => at) : programLog({ now: () => at })]
  const both = (level: 'info' | 'warn' | 'error') => (event: string, fields: LogFields = {}): void => {
    at = now()
    whole[level](event, fields)
    const out = outsideOf(event, fields)
    outside[level](out.event, out.fields)
  }
  return {
    info: both('info'), warn: both('warn'), error: both('error'), close,
    read(after, most) {
      const all = names()
      const [, at, to] = after === null ? [] : (/^(\d{1,13})-(\d{1,15})$/.exec(after) ?? [])
      if (after !== null && at === undefined) return null
      const name = at === undefined ? all[0] : all.find((one) => one <= Number(at))
      if (name === undefined) return { text: '', next: null }
      const size = statSync(fileOf(name)).size
      const end = at !== undefined && name === Number(at) ? Math.min(Number(to), size) : size
      const begins = Math.max(0, end - most)
      const bytes = Buffer.alloc(end - begins)
      const file = openSync(fileOf(name), 'r')
      try {
        readSync(file, bytes, 0, bytes.length, begins)
      } finally {
        closeSync(file)
      }
      // a line that begins before this piece belongs to the next one
      const cut = begins === 0 ? 0 : bytes.indexOf(10) + 1
      const place = begins + cut
      const older = all.find((one) => one < name)
      const text = bytes.subarray(cut).toString('utf8').split('\n').filter(Boolean).toReversed().join('\n')
      return { text, next: begins > 0 && cut > 0 ? `${name}-${place}` : older === undefined ? null : `${older}-${statSync(fileOf(older)).size}` }
    },
  }
}
