/**
 * A package as one file, out and in again, and what a person can take in beside it (FLW-8, docs/agents/package-as-file.md).
 *
 *   const packed = packAsFile(files, 'zip')
 *   const taken = takeIn('refund-1.4.0.zip', bytes)
 *   if (taken.ok && taken.kind === 'package') taken.files      // the same bytes as before
 */
export { entriesIn } from './archive.ts'
export { MOST_FILE_BYTES, NoArchive } from './entries.ts'
export type { ArchiveEntry, NoArchiveWhy } from './entries.ts'
export { archiveOf, packAsFile, PACKAGE_FILE_KINDS } from './save-as.ts'
export type { PackageFileKind } from './save-as.ts'
export { takeIn } from './take-in.ts'
export type { LeftOut, NotTaken, TakenDrawing, TakenIn, TakenPackage } from './take-in.ts'
export type { OtherKind } from './kinds.ts'
