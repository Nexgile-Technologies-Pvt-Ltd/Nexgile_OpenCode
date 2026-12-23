/**
 * An export as files (DBR-1): one for each object, in folders by schema and kind, and `manifest.json`.
 *
 *   SALES/tables/ORDERS.sql
 *   SALES/triggers/CHECK_CREDIT.sql
 *   _database/linked-databases/OLDSHOP.sql
 *   manifest.json
 *
 * A path is made of the object's own name only, so a second export writes the same object to the same place. Letters
 * that a system refuses in a file name become `_`, with a short sign of the whole name behind them, so that two names
 * never share a file, also where the file system does not tell `Orders` from `ORDERS`.
 */
import { ALWAYS_SKIPPED_DIRS } from '../codebase-index/file-rules.ts'
import type { DbExport, DbObject } from './read.ts'

export interface DbExportFile {
  path: string
  text: string
}

export const DB_EXPORT_MANIFEST = 'manifest.json'
/** The folder of what belongs to no schema. */
const NO_SCHEMA = '_database'
const MAX_PART = 100

/** FNV-1a over the name's code units: short, the same everywhere, and no secret hangs on it. */
function sign(name: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** Names that Windows keeps for its devices, with any ending. */
const DEVICE_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i

/** One part of a path. Never `.`, `..`, empty, hidden, or a name that Git or Windows refuses, or of a folder that the index of a repository never enters. */
function pathPart(name: string): string {
  let safe = name.normalize('NFC').replace(/[^\p{L}\p{N}\p{M}_$#@(),. +=-]/gu, '_').replace(/^[. -]+|[. ]+$/g, '_')
  if (safe.length > MAX_PART) safe = safe.slice(0, MAX_PART).replace(/[\ud800-\udbff]$|[. ]+$/, '_')
  if (DEVICE_RE.test(safe) || safe.toLowerCase() === NO_SCHEMA || ALWAYS_SKIPPED_DIRS.has(safe)) safe = `_${safe}`
  return safe === name ? safe : `${safe}~${sign(name)}`
}

const folderOfKind = (kind: string): string => {
  const slug = kind.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'object'
  return slug.endsWith('body') ? `${slug.slice(0, -1)}ies` : /[sx]$/.test(slug) ? `${slug}es` : `${slug}s`
}

/** Where each object stands, in the order of the export. */
export function objectPaths(objects: readonly DbObject[]): string[] {
  const folders = objects.map(object => `${object.schema === null ? NO_SCHEMA : pathPart(object.schema)}/${folderOfKind(object.kind)}`)
  // routines that share a name, and triggers of two tables that do, are told apart by their arguments or their table
  const same = new Map<string, number>()
  const keyOf = (i: number) => `${folders[i]}\0${objects[i]!.name}`
  objects.forEach((_, i) => same.set(keyOf(i), (same.get(keyOf(i)) ?? 0) + 1))
  const taken = new Set<string>()
  return objects.map((object, i) => {
    const label = same.get(keyOf(i)) === 1 ? object.name : object.on !== undefined ? `${object.name} (${object.on})` : `${object.name}(${object.arguments ?? ''})`
    let path = `${folders[i]}/${pathPart(label)}`
    if (taken.has(path.toLowerCase())) path += `~${sign(label)}`
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = path.replace(/(?:~\d+)?$/, `~${n}`)
    taken.add(path.toLowerCase())
    return `${path}.sql`
  })
}

/** What stands in the file of an object whose text the database does not give. */
export const unreadableNote = (object: DbObject): string => `-- ${object.kind} ${object.schema === null ? '' : `${object.schema}.`}${object.name}: not readable (${object.unreadable})`.replace(/[\r\n]+/g, ' ')

/** The files of an export, `manifest.json` last. `redact` may change a text before it becomes a file. */
export function dbExportFiles(exported: DbExport, redact: (text: string, path: string) => string = text => text): DbExportFile[] {
  const paths = objectPaths(exported.objects)
  const files = exported.objects.map((object, i): DbExportFile => {
    const text = object.unreadable !== undefined && object.text === '' ? unreadableNote(object) : object.text
    return { path: paths[i]!, text: `${redact(text, paths[i]!)}\n` }
  })
  const manifest = {
    format: 'nexgile-db-export',
    version: 1,
    database: exported.database,
    server: exported.server,
    name: exported.name,
    time: exported.time,
    counts: exported.counts,
    inside: exported.inside,
    missing: exported.missing,
    unreadable: exported.objects.flatMap((object, i) => (object.unreadable === undefined ? [] : [{ path: paths[i]!, reason: object.unreadable }])),
  }
  return [...files, { path: DB_EXPORT_MANIFEST, text: `${JSON.stringify(manifest, null, 2)}\n` }]
}
