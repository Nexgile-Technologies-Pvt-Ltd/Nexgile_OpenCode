/** What is in an archive of any program, for whoever takes in other things than a package: the entries by their names, and the bytes of one only when somebody asks for them. */
import type { ArchiveEntry } from './entries.ts'
import { entriesOfTar, isGzip, isTar } from './untar.ts'
import { entriesOfZip, isZip } from './unzip.ts'

/** Null: it is no archive. Throws `NoArchive` when it is one that cannot be opened. `most`: entries that it may have, when they are more than those of a package. */
export function entriesIn(file: Uint8Array, most?: number): ArchiveEntry[] | null {
  if (isZip(file)) return entriesOfZip(file, most)
  return isGzip(file) || isTar(file) ? entriesOfTar(file, most) : null
}
