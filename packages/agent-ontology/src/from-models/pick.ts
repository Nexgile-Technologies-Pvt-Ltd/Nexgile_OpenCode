/**
 * From what a person chose to the files of a model (DRF-4): single files, a folder, or an archive with a folder in it. An archive is read where it is: nothing of it is written anywhere, so a name
 * in it leads nowhere, and no more is unpacked than a model may have.
 */
import { entriesIn, MOST_FILE_BYTES, NoArchive, type ArchiveEntry, type NoArchiveWhy } from '@nexgile/agent-spec/as-file'
import { startOf } from '@nexgile/agent-spec/cut'
import { isModelFile } from './format.ts'
import type { ModelFile } from './model.ts'

/** What all files of a model hold together, and how many there are. A folder of a repository has the same limits (`COMPANY_MODEL_LIMITS`). */
export const PICK_LIMITS = { bytes: 25 * 1024 * 1024, files: 3_000, archive: MOST_FILE_BYTES } as const

export interface Chosen {
  /** With the folders that it was in, `/` between them. */
  path: string
  bytes: Uint8Array
}
export type NotPicked =
  | NoArchiveWhy
  | 'too_large'
  | 'too_many_files'
  /** A name in the archive leads out of its folder. */
  | 'leaves'
  /** A report of Power BI with its data. Nobody but Power BI reads the model in it. */
  | 'power_bi_report'
  /** Nothing in it can hold a model. */
  | 'nothing'
export type Picked =
  | { ok: true; files: ModelFile[]; /** So many files hold no model. */ others: number; /** Files that are no text, by their paths. */ left: string[] }
  | { ok: false; code: NotPicked; file?: string }

/** Null: these bytes are no text. Power BI writes some of its files as UTF-16. */
export function textOf(bytes: Uint8Array): string | null {
  const [first, second] = bytes
  const is16 = (first === 0xff && second === 0xfe) || (first !== undefined && first !== 0 && second === 0 && bytes.byteLength % 2 === 0)
  try {
    const text = new TextDecoder(is16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes)
    return text.includes('\0') ? null : text
  } catch {
    return null
  }
}

/** A template of Power BI (`.pbit`) has its model as a text. A report (`.pbix`) has it in a form of its own. */
const SCHEMA = 'DataModelSchema'
const REPORT = 'DataModel'

const leaves = (name: string): boolean => name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').includes('..')

interface Wanted {
  path: string
  size: number
  read(): Uint8Array
}

/** What of an archive can hold a model. A string: why it cannot be read. */
function ofArchive(name: string, entries: readonly ArchiveEntry[]): { wanted: Wanted[]; others: number } | Extract<Picked, { ok: false }> {
  const schema = entries.find((one) => one.name === SCHEMA && one.kind === 'file')
  if (schema) return { wanted: [{ path: `${name.replace(/\.[^./]*$/, '')}.bim`, size: schema.size, read: schema.read }], others: 0 }
  if (entries.some((one) => one.name === REPORT)) return { ok: false, code: 'power_bi_report', file: name }
  const out = entries.find((one) => leaves(one.name))
  if (out) return { ok: false, code: 'leaves', file: startOf(out.name, 200) }
  // a link is a name of another place, and nobody goes there
  const files = entries.filter(({ kind }) => kind !== 'folder')
  const wanted = files.filter((one) => one.kind === 'file' && isModelFile(one.name))
  return { wanted: wanted.map((one) => ({ path: one.name.replace(/^(?:\.\/)+/, ''), size: one.size, read: one.read })), others: files.length - wanted.length }
}

export function pickModel(chosen: readonly Chosen[]): Picked {
  const wanted: Wanted[] = []
  let others = 0
  const isFolder = chosen.some(({ path }) => path.includes('/'))
  // whoever chose one file means it, whatever it is called, and nobody means an archive that lies somewhere in a folder
  const isMeant = (path: string): boolean => chosen.length === 1 || isModelFile(path) || (!isFolder && /\.sql$/i.test(path))
  try {
    for (const { path, bytes } of chosen) {
      const entries = isFolder ? null : entriesIn(bytes)
      if (entries === null) {
        if (isMeant(path)) wanted.push({ path, size: bytes.byteLength, read: () => bytes })
        else others++
        continue
      }
      const found = ofArchive(path, entries)
      if ('code' in found) return found
      for (const one of found.wanted) wanted.push(one)
      others += found.others
    }
    if (wanted.length === 0) return { ok: false, code: 'nothing' }
    if (wanted.length > PICK_LIMITS.files) return { ok: false, code: 'too_many_files' }
    if (wanted.reduce((sum, { size }) => sum + size, 0) > PICK_LIMITS.bytes) return { ok: false, code: 'too_large' }
    const files: ModelFile[] = []
    const left: string[] = []
    for (const one of wanted.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
      const text = textOf(one.read())
      if (text === null) left.push(one.path)
      else files.push({ path: one.path, text })
    }
    return files.length === 0 ? { ok: false, code: 'nothing' } : { ok: true, files, others, left }
  } catch (error) {
    if (error instanceof NoArchive) return { ok: false, code: error.why }
    throw error
  }
}
