/**
 * Reads what the scripts of `scripts/db-export/` write (DBR-1): the definitions of a database's objects, in one text.
 *
 * Each line says by its first characters what it is:
 *
 *   @@ {…}   JSON: first who wrote it, then one record before each object, the counts, and `{"end":true}` as the last
 *   |        a line of the object's text
 *   +        the rest of the line before, where a command line tool cannot print it at once
 *   other    a message of the command line tool, such as Db2's "SQL0551N … does not have the required authorization".
 *            The scripts write an object with one statement, so no message stands between two lines of its text: a line
 *            without a mark there is one that an editor or a mail program broke in two, and the export is refused.
 *
 * One text instead of one file for each object, because a script of SQL can neither make folders nor write a name such as
 * `Größe/Länge` as a file on every system. `layout.ts` does that, in one place for the five databases.
 *
 * Browser-safe and free of Node imports. The text comes from outside: nothing in it is run, and every name and every
 * number is checked before it is used.
 */

export const DB_EXPORT_FORMAT = 'nexgile-db-export'
export const DB_EXPORT_VERSION = 1

export const DB_EXPORT_DATABASES = ['oracle', 'sqlserver', 'postgresql', 'db2', 'mysql', 'mariadb'] as const
export type DbExportDatabase = (typeof DB_EXPORT_DATABASES)[number]

/** One object of the database, such as a table or a trigger. */
export interface DbObject {
  /** In small letters: `table`, `package body`, `scheduled job`. */
  kind: string
  /** null for what belongs to no schema, such as a linked database. */
  schema: string | null
  name: string
  /** Its arguments, for a routine that may share its name with others. */
  arguments?: string
  /** The table of a trigger. */
  on?: string
  /** Why its text is not there: `encrypted`, `wrapped`, or the right that is missing. */
  unreadable?: string
  /** Its definition, with `\n` between the lines and none at the end. */
  text: string
}

/** A kind that the script could not read, or not all of. */
export interface MissingRight {
  what: string
  reason: string
}

export interface DbExport {
  database: DbExportDatabase
  /** The version of the server. */
  server: string
  /** The name of the database. */
  name: string
  /** When it was written, by the database's clock in UTC; the only thing that differs between two exports of the same database. */
  time: string
  objects: DbObject[]
  missing: MissingRight[]
  /** How many of each kind the catalogue has; null where the script could not count. */
  counts: Record<string, number | null>
  /** The same for what is part of a table: columns, keys, checks and indexes. */
  inside: Record<string, number | null>
}

export type DbExportProblem = 'not_an_export' | 'newer_version' | 'cut_off' | 'too_many_objects' | 'damaged'

export class DbExportError extends Error {
  constructor(readonly code: DbExportProblem, message: string) {
    super(message)
    this.name = 'DbExportError'
  }
}

/** The most objects one export may have. */
export const MAX_DB_EXPORT_OBJECTS = 100_000
const MAX_NAME = 512
const MAX_MESSAGES = 200

/** The text of an export's bytes: UTF-8, or the UTF-16 that PowerShell's ">" and sqlcmd's "-u" write. */
export function decodeDbExport(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return new TextDecoder('utf-8').decode(bytes)
}

type JsonRecord = Record<string, unknown>

/** The JSON of a "@@" line. A control character that a script did not escape is escaped here. */
function record(line: string, at: number): JsonRecord {
  try {
    // eslint-disable-next-line no-control-regex -- exactly the characters that JSON does not allow in a text
    const value: unknown = JSON.parse(line.replace(/[\u0000-\u001f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`))
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as JsonRecord
  } catch {
    // said below
  }
  throw new DbExportError('damaged', `Line ${at} is not a record of an export.`)
}

const textOf = (value: unknown, max = MAX_NAME): string => (typeof value === 'string' ? value.slice(0, max) : '')
const countOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null)

/** `SQL0551N …`, `ORA-00942: …`, `Msg 229, Level 14, …`, `ERROR 1142 (42000) …`: what the tools print for a statement that failed. */
const FAILED_RE = /^(?:SQL\d{4,5}N\b|ORA-\d{5}|PLS-\d{5}|SP2-\d{4}|Msg \d+, Level|Sqlcmd: Error|ERROR \d+ \(|psql:.*ERROR)/

/**
 * Reads an export. Throws a DbExportError for a text that is none, that is of a newer version or that ends before its
 * end: half an export would read as a database that lost its other half.
 */
export function readDbExport(source: string): DbExport {
  const objects: DbObject[] = []
  const missing: MissingRight[] = []
  const counts: Record<string, number | null> = {}
  const inside: Record<string, number | null> = {}
  let head: Pick<DbExport, 'database' | 'server' | 'name' | 'time'> | undefined
  let object: DbObject | undefined
  let lines: string[] = []
  /** A message of the tool that says that a statement failed, while its further lines come. */
  let failed: string[] | undefined
  /** The last line without a mark since the object began. */
  let unmarked = 0
  let ended = false

  const checkText = () => {
    if (unmarked > 0) throw new DbExportError('damaged', `Line ${unmarked} stands in the text of an object and has no mark.`)
  }
  const closeObject = () => {
    unmarked = 0
    if (!object) return
    object.text = lines.join('\n').replace(/\s+$/, '')
    objects.push(object)
    object = undefined
    lines = []
  }
  const closeMessage = () => {
    if (failed && missing.length < MAX_MESSAGES) missing.push({ what: '', reason: failed.join(' ').replace(/\s+/g, ' ').slice(0, 1_000) })
    failed = undefined
  }

  let from = source.charCodeAt(0) === 0xfeff ? 1 : 0
  for (let at = 1; from < source.length; at++) {
    let to = source.indexOf('\n', from)
    if (to === -1) to = source.length
    const line = source.slice(from, source.charCodeAt(to - 1) === 13 && to > from ? to - 1 : to)
    from = to + 1

    if (line.startsWith('|')) {
      checkText()
      closeMessage()
      if (object) lines.push(line.slice(1))
      continue
    }
    if (line.startsWith('+')) {
      checkText()
      if (object && lines.length > 0) lines[lines.length - 1] += line.slice(1)
      continue
    }
    if (!line.startsWith('@@ ')) {
      if (FAILED_RE.test(line)) {
        closeMessage()
        failed = [line]
      } else if (line.trim() === '' || line.startsWith('DB20000I')) closeMessage()
      else if (failed) {
        if (failed.length < 10) failed.push(line)
      } else if (object) unmarked = at
      if (!head && at > 200) break
      continue
    }

    closeObject()
    closeMessage()
    const data = record(line.slice(3), at)
    if (!head) {
      if (data.format !== DB_EXPORT_FORMAT) break
      if (data.version !== DB_EXPORT_VERSION) throw new DbExportError('newer_version', 'This export was written by a newer script.')
      const database = DB_EXPORT_DATABASES.find(known => known === data.database)
      if (!database) break
      head = { database, server: textOf(data.server, 200).replace(/\s+/g, ' ').trim(), name: textOf(data.name), time: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(textOf(data.time)) ? textOf(data.time) : '' }
    } else if (data.end === true) {
      ended = true
      for (const [from, to] of [[data.counts, counts], [data.inside, inside]] as const) {
        if (typeof from === 'object' && from !== null) for (const [kind, n] of Object.entries(from)) to[kind] = countOf(n)
      }
      break
    } else if (typeof data.count === 'string') {
      (data.inside === true ? inside : counts)[textOf(data.count)] = countOf(data.objects)
    } else if (typeof data.missing === 'string') {
      missing.push({ what: textOf(data.missing), reason: textOf(data.reason, 1_000) })
    } else if (typeof data.kind === 'string' && typeof data.name === 'string' && data.name !== '') {
      if (objects.length >= MAX_DB_EXPORT_OBJECTS) throw new DbExportError('too_many_objects', `An export has at most ${MAX_DB_EXPORT_OBJECTS} objects.`)
      object = {
        kind: textOf(data.kind).toLowerCase(),
        schema: typeof data.schema === 'string' && data.schema !== '' ? textOf(data.schema) : null,
        name: textOf(data.name),
        ...(typeof data.arguments === 'string' ? { arguments: textOf(data.arguments, 4_000) } : {}),
        ...(typeof data.on === 'string' ? { on: textOf(data.on) } : {}),
        ...(typeof data.unreadable === 'string' ? { unreadable: textOf(data.unreadable, 1_000) } : {}),
        text: '',
      }
    } else throw new DbExportError('damaged', `Line ${at} is not a record of an export.`)
  }

  if (!head) throw new DbExportError('not_an_export', 'This is not an export of a database.')
  if (!ended) throw new DbExportError('cut_off', 'The export ends before its end.')
  return { ...head, objects, missing, counts, inside }
}

/** The kinds of which the export has another number of objects than the catalogue counted. */
export function countDifferences(exported: Pick<DbExport, 'objects' | 'counts'>): Array<{ kind: string; written: number; counted: number }> {
  const written = new Map<string, number>()
  for (const { kind } of exported.objects) written.set(kind, (written.get(kind) ?? 0) + 1)
  const kinds = [...new Set([...Object.keys(exported.counts), ...written.keys()])].sort()
  return kinds.flatMap(kind => {
    const counted = exported.counts[kind]
    const has = written.get(kind) ?? 0
    return counted === null || counted === undefined || counted === has ? [] : [{ kind, written: has, counted }]
  })
}
