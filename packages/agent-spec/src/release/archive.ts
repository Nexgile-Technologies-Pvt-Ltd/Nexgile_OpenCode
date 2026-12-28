/** Files to an archive, and back. Whether somebody has signed it is for `verifyRelease`. */
import type { FileProblem, PackageFiles } from '../files/index.ts'
import { isNotePath, withoutNotes } from '../schema/index.ts'
import { inOrder, releasePathProblem, releaseProblems } from './digest.ts'
import { ArchiveError, entriesOf, gzip, tarOf } from './tar.ts'

/** What stands in an archive beside the files of the package. A path with a dot at its beginning is never one of a package. */
export const STATEMENT_PATH = '.release/statement.dsse.json'
export const REPORT_PATH = '.release/test-report.json'

/** The most bytes of what stands beside the package. */
export const RELEASE_LIMITS = {
  statementBytes: 64 * 1024,
  /** The report of a test holds the result of every case (EVL-3). */
  reportBytes: 10 * 1024 * 1024,
  signatures: 10,
} as const
export const BESIDE: Readonly<Record<string, number>> = { [STATEMENT_PATH]: RELEASE_LIMITS.statementBytes, [REPORT_PATH]: RELEASE_LIMITS.reportBytes }

/** What makes a package a release: the signed statement as it was signed, and the test report that it names. */
export interface ReleaseParts {
  /** The bytes of `.release/statement.dsse.json`. */
  statement: Uint8Array
  /** The bytes of `.release/test-report.json`. */
  report?: Uint8Array
}

export type PackResult = { ok: true; archive: Uint8Array } | { ok: false; problems: FileProblem[] }
export type UnpackResult = { ok: true; files: Map<string, Uint8Array>; release?: ReleaseParts } | { ok: false; problems: FileProblem[] }

export const problemOf = ({ file, message }: ArchiveError): FileProblem => ({ file, path: [], code: 'wrong_value', message })

/**
 * Packs the files of a package, always into the same bytes, without the notes of people. It does not look into them. With `release`, the
 * statement and the report are packed too: `signRelease` does this, or you, when the signature was made somewhere else.
 */
export function packPackage(all: PackageFiles, release?: ReleaseParts): PackResult {
  const files = withoutNotes(all)
  const problems = releaseProblems(files)
  const beside: [string, Uint8Array | undefined][] = [[STATEMENT_PATH, release?.statement], [REPORT_PATH, release?.report]]
  for (const [file, bytes] of beside) if (bytes && bytes.length > BESIDE[file]!) problems.push({ file, path: [], code: 'too_large', message: `This file has ${bytes.length} bytes. At most ${BESIDE[file]} are possible.` })
  if (problems.length > 0) return { ok: false, problems }
  const entries = [...beside.filter((entry): entry is [string, Uint8Array] => entry[1] !== undefined), ...inOrder(files)]
  return { ok: true, archive: gzip(tarOf(entries.map(([path, bytes]) => ({ path, bytes })))) }
}

/**
 * Unpacks an archive that `packPackage` has made. An archive that is too large is stopped while it is unpacked. **It says nothing about
 * who made the archive.** What runs, or what is stored to run later, has to come from `verifyRelease`.
 */
export function unpackPackage(archive: Uint8Array): UnpackResult {
  const files = new Map<string, Uint8Array>()
  const beside = new Map<string, Uint8Array>()
  try {
    for (const { path, bytes } of entriesOf(archive, { beside: BESIDE })) {
      if (Object.hasOwn(BESIDE, path)) {
        beside.set(path, bytes)
        continue
      }
      // the digest does not count them, so a note in an archive is one that nobody has signed
      const wrong = isNotePath(path) ? 'A release has no notes of people. Pack the package again with a program of today.' : releasePathProblem(path)
      if (wrong) throw new ArchiveError(wrong, path)
      files.set(path, bytes)
    }
  } catch (error) {
    if (error instanceof ArchiveError) return { ok: false, problems: [problemOf(error)] }
    throw error
  }
  const [statement, report] = [beside.get(STATEMENT_PATH), beside.get(REPORT_PATH)]
  if (report && !statement) return { ok: false, problems: [{ file: REPORT_PATH, path: [], code: 'wrong_value', message: 'This archive has a test report, but no statement that names it.' }] }
  return { ok: true, files, ...(statement ? { release: { statement, ...(report ? { report } : {}) } } : {}) }
}
