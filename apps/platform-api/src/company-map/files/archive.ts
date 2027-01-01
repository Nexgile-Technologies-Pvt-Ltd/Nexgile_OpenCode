/** What somebody sends as the files of a company map: a zip or a tar.gz of any program, with the map at its top or in one folder of it, such as the copy of a repository that a Git host gives. */
import { entriesIn, NoArchive, type ArchiveEntry, type NoArchiveWhy } from '@nexgile/agent-spec/as-file'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { COMPANY_MAP_FILE_LIMITS as L } from '@nexgile/platform-client'
import { HEAD, type FileMistake } from './format.ts'

const WHY: Readonly<Record<NoArchiveWhy, string>> = {
  damaged: 'This archive is damaged, or a part of it is missing. Pack the files again.', locked: 'This archive has a password. Pack the files without one.',
  too_much: `There is more in this archive than ${L.unpackedBytes / 1024 / 1024} MB.`, too_many: `There are more than ${L.archiveEntries.toLocaleString('en-US')} files in this archive.`,
  other_way: 'This archive is packed in a way that is not read here. Pack the files as an ordinary zip, or as tar.gz.',
}
/** Windows and macOS put these beside the files of a person. */
const OF_A_SYSTEM = /^(?:__MACOSX|Thumbs\.db|ehthumbs\.db|desktop\.ini|\$RECYCLE\.BIN|Icon\r)$/i
const isHidden = (path: string): boolean => path.split('/').some((name) => (name.startsWith('.') && name !== '.' && name !== '..') || OF_A_SYSTEM.test(name))
const plainOf = (name: string): string => name.normalize('NFC').replace(/^(?:\.\/)+/, '').replaceAll(/\/{2,}/g, '/')

/** The folder in front of the head or of `ontology/`. Null: this file is none of a map. */
function rootOf(path: string): string | null {
  const names = path.toLowerCase().replace(/\.yml$/, '.yaml').split('/')
  const at = names.findIndex((name, index) => (name === 'ontology' && index < names.length - 1) || (name === HEAD && index === names.length - 1))
  return at < 0 ? null : path.split('/').slice(0, at).map((name) => `${name}/`).join('')
}

export interface Unpacked {
  /** By their paths from the folder of the map. */
  files: Map<string, Uint8Array>
  mistakes: FileMistake[]
  others: string[]
}

export function unpacked(archive: Uint8Array): Unpacked | { why: string } {
  try {
    const entries = entriesIn(archive, L.archiveEntries)
    return entries ? inFolder(entries) : { why: 'These are not the files of a company map. Send them as a zip or as tar.gz.' }
  } catch (error) {
    if (error instanceof NoArchive) return { why: WHY[error.why] }
    throw error
  }
}

function inFolder(entries: readonly ArchiveEntry[]): Unpacked | { why: string } {
  const all = entries.filter(({ kind }) => kind !== 'folder').map((entry) => ({ entry, path: plainOf(entry.name) })).filter(({ path }) => !isHidden(path))
  const mistake = (file: string, message: string): FileMistake => ({ file, line: null, column: null, field: '', message })
  // a name that leads out of its folder is no mistake of a person: such a file is not looked at any further
  const leaving = all.filter(({ path }) => path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').includes('..'))
  if (leaving.length > 0) return { files: new Map(), mistakes: leaving.map(({ path }) => mistake(path, 'This name leads out of its folder.')), others: [] }
  const roots = [...new Set(all.flatMap(({ path }) => rootOf(path) ?? []))]
  if (roots.length === 0) return { why: `There is no company map in this archive: neither a file "${HEAD}" nor a folder "ontology".` }
  const depth = (folder: string) => folder.split('/').length
  const top = Math.min(...roots.map(depth))
  const tops = roots.filter((folder) => depth(folder) === top)
  if (tops.length > 1) return { why: `There is more than one company map in this archive: in ${tops.slice(0, 5).map((folder) => `"${folder}"`).join(', ')}. Send one of them.` }
  const root = tops[0]!
  const result: Unpacked = { files: new Map(), mistakes: [], others: [] }
  let size = 0
  for (const { entry, path: whole } of all) {
    const path = whole.startsWith(root) ? whole.slice(root.length) : whole
    if (!whole.startsWith(root) || rootOf(path) !== '') { result.others.push(path); continue }
    if (entry.kind !== 'file') result.mistakes.push(mistake(path, 'This is a link to another place, and nobody goes there. Put the file itself here.'))
    else if (result.files.has(path)) result.mistakes.push(mistake(path, 'This file is in the archive twice.'))
    else if (entry.size > PACKAGE_LIMITS.fileBytes) result.mistakes.push(mistake(path, `A file has at most ${PACKAGE_LIMITS.fileBytes} bytes (1 MB). This one has ${entry.size}.`))
    else if ((size += entry.size) > L.unpackedBytes) throw new NoArchive('too_much')
    else result.files.set(path, entry.read())
  }
  return result
}
