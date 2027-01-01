/**
 * Reads an uploaded database export and makes a repository's files and Git objects of it (DBR-1.2). It runs on a thread of
 * its own (`worker.ts`): the file comes from outside and may be large.
 *
 * - The file is the text that a script of `scripts/db-export` wrote, or that text in a `.zip` or `.gz`. Of an archive only
 *   the bytes of its one file are read, never a name, so nothing in it can point anywhere; it is unpacked piece by piece
 *   and stopped at the limit, whatever size it says of itself.
 * - A value that looks like a secret (`redactSecretsInText`) is hidden before anything is made of the text. The places are
 *   listed by file and line.
 * - `README.md` says to a reader, and to an agent, what the repository is, and `.gitattributes` to the index and to coverage
 *   that every object counts, also those of a schema named `dist` or `generated`, and the import's own files do not.
 */
import { countDifferences, decodeDbExport, databaseRoutines, DbExportError, dbExportFiles, DB_EXPORT_MANIFEST, objectPaths, readDbExport, type DatabaseRoutine, type DbExport, type DbExportProblem, exportSchemas } from '@nexgile/shared/db-export'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { Gunzip } from 'fflate'
import { decodeText } from '@nexgile/file-readers/encoding'
import { ZipParts } from '@nexgile/file-readers/zip-parts'
import { addCommit, addTree, GitObjects, type GitObject } from './git-objects.ts'

export const README = 'README.md'
export const RULES_FILE = '.gitattributes'
const RULES_TEXT = `* -linguist-generated -linguist-vendored\n/${README} linguist-generated\n/${DB_EXPORT_MANIFEST} linguist-generated\n`
/** Files of an import that no object of the database stands in. */
export const OWN_FILES: ReadonlySet<string> = new Set([README, RULES_FILE, DB_EXPORT_MANIFEST])

export type ReadingFailure = DbExportProblem | 'too_large' | 'too_slow' | 'archive_damaged' | 'archive_files' | 'other_database'

export class ReadingError extends Error {
  constructor(readonly code: ReadingFailure) {
    super(code)
    this.name = 'ReadingError'
  }
}

export interface ReadingInput {
  file: Uint8Array
  /** The most bytes the text may have. */
  maxTextBytes: number
  version: number
  parent: string | null
  at: Date
  /** The server of the versions before: another one is another database's export. */
  database: string | null
  /** The objects that are kept already. */
  known: ReadonlySet<string>
}

export interface MaskedPlace {
  path: string
  line: number
}

export interface ImportFacts {
  database: DbExport['database']
  server: string
  name: string
  time: string
  objects: number
  counts: DbExport['counts']
  missing: DbExport['missing']
  unreadable: { total: number; items: Array<{ path: string; kind: string; name: string; reason: string }> }
  /** In small letters: what a comparison takes away in front of names. */
  schemas: string[]
}

export interface ReadingResult {
  facts: ImportFacts
  masked: { total: number; items: MaskedPlace[] }
  routines: DatabaseRoutine[]
  commitSha: string
  treeSha: string
  files: Array<[path: string, sha: string]>
  objects: GitObject[]
}

/** Entries of each list that are kept; `total` counts them all. */
export const MAX_LISTED = 1_000
/** Bytes given to an unpacker at a time; they can unpack to about a thousand times as many. */
const PIECE = 16 * 1024

function collector(max: number): { add(piece: Uint8Array): void; bytes(): Uint8Array } {
  const pieces: Uint8Array[] = []
  let total = 0
  return {
    add(piece) {
      total += piece.byteLength
      if (total > max) throw new ReadingError('too_large')
      pieces.push(piece.slice())
    },
    bytes: () => new Uint8Array(Buffer.concat(pieces)),
  }
}

/** What a computer adds to an archive by itself. */
const isExtra = (name: string): boolean => name.endsWith('/') || /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|\._)/.test(name)

/** The bytes of the text: the file's own, or those of the one file in the archive. */
export function unpackUpload(file: Uint8Array, max: number): Uint8Array {
  const zip = file[0] === 0x50 && file[1] === 0x4b && (file[2] === 3 || file[2] === 5)
  const gzip = file[0] === 0x1f && file[1] === 0x8b
  if (!zip && !gzip) {
    if (file.byteLength > max) throw new ReadingError('too_large')
    return file
  }
  const out = collector(max)
  try {
    if (gzip) {
      const unpack = new Gunzip((piece) => out.add(piece))
      for (let at = 0; at < file.byteLength; at += PIECE) unpack.push(file.subarray(at, at + PIECE), at + PIECE >= file.byteLength)
    } else {
      const parts = new ZipParts(file)
      const names = parts.names.filter((name) => !isExtra(name))
      if (names.length !== 1) throw new ReadingError('archive_files')
      parts.each(names[0]!, (piece) => out.add(piece))
    }
  } catch (error) {
    throw error instanceof ReadingError ? error : new ReadingError('archive_damaged')
  }
  return out.bytes()
}

const DATABASE_NAMES: Readonly<Record<string, string>> = { oracle: 'Oracle Database', sqlserver: 'SQL Server', postgresql: 'PostgreSQL', db2: 'Db2', mysql: 'MySQL', mariadb: 'MariaDB' }

export const databaseName = (database: string): string => DATABASE_NAMES[database] ?? database

/** What a person wrote may close a code span or start a heading: names are shown as plain words. */
const plain = (text: string): string => text.replace(/[^\p{L}\p{N} .:,_()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)

function readme(e: DbExport, unreadable: number, masked: number): string {
  return [
    `# Definitions of the database ${plain(e.name) || 'without a name'}`,
    '',
    `This repository is a copy of what the database defines, not code that somebody keeps in Git: ${databaseName(e.database)} ${plain(e.server)}${e.time ? `, written ${plain(e.time)}` : ''}. Nobody can push to it; a newer export becomes its next commit.`,
    '',
    '- Each file holds one object: `<schema>/<kind>/<name>.sql`, for example `SALES/triggers/CHECK_CREDIT.sql`. What belongs to no schema is in `_database/`.',
    '- The files say what runs in the database now. When another repository of the project has the same routine with another text, this one is what runs.',
    `- \`${DB_EXPORT_MANIFEST}\` has the version of the server, the counts, and what could not be read.`,
    ...(unreadable > 0 ? [`- ${unreadable} of the objects are encrypted or encoded in the database, so their files say only that.`] : []),
    ...(masked > 0 ? ['- Values that looked like a secret were hidden (`[REDACTED]`) when the export was imported.'] : []),
    '- It holds definitions only, never rows of a table.',
    '',
  ].join('\n')
}

/** The lines of `after` that are not those of `before`; both have as many lines, else every line that is different counts from the top. */
function changedLines(before: string, after: string): number[] {
  if (before === after) return []
  const a = before.split('\n')
  const b = after.split('\n')
  const out: number[] = []
  if (a.length === b.length) a.forEach((line, i) => line !== b[i] && out.push(i + 1))
  // a value of several lines became one mark: the mark's line
  else b.forEach((line, i) => line.includes('[REDACTED]') && !(a[i] ?? '').includes('[REDACTED]') && out.push(i + 1))
  return out
}

/**
 * The text of an export and, where only its bytes told how it writes its letters, the name of that. The scripts ask the tools for UTF-8; whoever
 * leaves that out on Windows gets the letters of the computer, and each `é` would be lost without a word.
 */
function textOf(bytes: Uint8Array): { text: string; guessed: string | null } {
  try {
    return decodeText(bytes)
  } catch {
    // no text, or with signs in it that no text has: what it is is said by who reads it
    return { text: decodeDbExport(bytes), guessed: null }
  }
}

/** What is said of letters that are a guess. Of UTF-8 in which a few are broken, those are lost. */
const lettersOf = (guessed: string): string =>
  `${guessed === 'UTF-8' ? 'Some letters of the file are damaged and stand as \ufffd.' : `The file is not in UTF-8. Letters such as é were read as ${guessed}.`} Where one is wrong, run the script again as its first lines say.`

export function readUpload(input: ReadingInput): ReadingResult {
  let exported: DbExport
  let guessed: string | null
  try {
    const { text, guessed: letters } = textOf(unpackUpload(input.file, input.maxTextBytes))
    guessed = letters
    exported = readDbExport(text)
  } catch (error) {
    throw error instanceof DbExportError ? new ReadingError(error.code) : error
  }
  if (input.database !== null && input.database !== exported.database) throw new ReadingError('other_database')

  const masked: ReadingResult['masked'] = { total: 0, items: [] }
  const paths = objectPaths(exported.objects)
  const files = dbExportFiles(exported, (text, path) => {
    const hidden = redactSecretsInText(text)
    for (const line of changedLines(text, hidden)) {
      masked.total++
      if (masked.items.length < MAX_LISTED) masked.items.push({ path, line })
    }
    return hidden
  })
  const notReadable = exported.objects.flatMap((o, i) => (o.unreadable === undefined ? [] : [{ path: paths[i]!, kind: o.kind, name: o.name, reason: o.unreadable.slice(0, 200) }]))

  const fewer = countDifferences(exported)

  const objects = new GitObjects(input.known)
  const encode = new TextEncoder()
  const tree = new Map<string, string>()
  for (const { path, text } of [...files, { path: README, text: readme(exported, notReadable.length, masked.total) }, { path: RULES_FILE, text: RULES_TEXT }]) tree.set(path, objects.add('blob', encode.encode(text)))
  const treeSha = addTree(objects, tree)
  const commitSha = addCommit(objects, {
    tree: treeSha,
    parent: input.parent,
    at: input.at,
    message: `Version ${input.version}: ${plain(exported.name)} (${databaseName(exported.database)} ${plain(exported.server)})${exported.time ? `, exported ${plain(exported.time)}` : ''}`,
  })
  return {
    facts: {
      database: exported.database,
      server: exported.server.slice(0, 500),
      name: exported.name.slice(0, 200),
      time: exported.time,
      objects: exported.objects.length,
      // what the file has, and beside it what the catalogue counted and the file does not have
      counts: { ...exported.counts, ...Object.fromEntries(fewer.map((d) => [d.kind, d.written])) },
      missing: [
        ...(guessed === null ? [] : [{ what: 'letters', reason: lettersOf(guessed) }]),
        ...fewer.map((d) => ({ what: d.kind, reason: `The database counted ${d.counted}, and the file has ${d.written}.` })),
        ...exported.missing,
      ].slice(0, 200),
      unreadable: { total: notReadable.length, items: notReadable.slice(0, MAX_LISTED) },
      schemas: exportSchemas(exported.objects),
    },
    masked,
    // made from what the database holds, not from what is shown: a hidden value must not look like a difference by itself
    routines: databaseRoutines(exported.objects, paths),
    commitSha,
    treeSha,
    files: [...tree],
    objects: [...objects.made.values()],
  }
}
