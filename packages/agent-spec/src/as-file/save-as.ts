/** A package as one file that a person can keep, send and take in again (FLW-8). The same files always give the same bytes. */
import { zipSync, type Zippable } from 'fflate'
import type { PackageFiles } from '../files/index.ts'
import { inOrder, releaseProblems } from '../release/digest.ts'
import { gzip, tarOf } from '../release/tar.ts'
import type { FileProblem } from '../files/index.ts'

export const PACKAGE_FILE_KINDS = ['zip', 'tar.gz'] as const
export type PackageFileKind = (typeof PACKAGE_FILE_KINDS)[number]

/** The first day that a zip file can say. The clock of nobody goes into the file. */
const NO_DAY = new Date(1980, 0, 1)

export function packAsFile(files: PackageFiles, kind: PackageFileKind): { ok: true; file: Uint8Array } | { ok: false; problems: FileProblem[] } {
  const problems = releaseProblems(files)
  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, file: archiveOf(files, kind) }
}

/** Any files as one archive. The caller knows that their names can stand in one. */
export function archiveOf(files: PackageFiles, kind: PackageFileKind): Uint8Array {
  const entries = inOrder(files)
  return kind === 'tar.gz' ? gzip(tarOf(entries.map(([path, bytes]) => ({ path, bytes })))) : zipSync(Object.fromEntries(entries) as Zippable, { level: 6, mtime: NO_DAY })
}
