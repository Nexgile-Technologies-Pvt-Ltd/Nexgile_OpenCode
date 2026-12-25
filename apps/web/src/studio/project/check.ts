/** What is wrong with the files of a project, for every view of it: the check that a release has to pass too. */
import { checkPackage, type Finding } from '@nexgile/agent-spec/check'
import { PackageMemory, readPackage, type PackageFiles, type ReadResult } from '@nexgile/agent-spec/files'

export interface CheckedFiles {
  read: ReadResult
  findings: readonly Finding[]
}

/** After a change nearly all files are as they were: only the others are read again (#1555). */
const MEMORY = new PackageMemory()

export const readFiles = (files: PackageFiles): ReadResult => readPackage(files, MEMORY)

export function checkFiles(files: PackageFiles): CheckedFiles {
  const read = readFiles(files)
  return { read, findings: checkPackage(read, { memory: MEMORY }).findings }
}
