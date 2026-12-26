/** What is wrong with the files of a project, for every view of it: the check that a release has to pass too. */
import { checkPackage, type Finding } from '@nexgile/agent-spec/check'
import { PackageMemory, readPackage, type PackageFiles, type ReadResult } from '@nexgile/agent-spec/files'
import { MOST_ANSWERED } from '../code/checking'

export interface CheckedFiles {
  read: ReadResult
  /** Of all files: a step of a picture without a finding looks right. */
  findings: readonly Finding[]
}

/** After a change nearly all files are as they were: only the others are read again (#1555). */
const MEMORY = new PackageMemory()

export const readFiles = (files: PackageFiles): ReadResult => readPackage(files, MEMORY)

export function checkFiles(files: PackageFiles): CheckedFiles {
  const read = readFiles(files)
  return { read, findings: checkPackage(read, { memory: MEMORY, most: MOST_ANSWERED }).findings }
}
