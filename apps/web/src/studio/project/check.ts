/** What is wrong with the files of a project, for every view of it: the check that a release has to pass too. */
import { checkPackage, type Finding } from '@nexgile/agent-spec/check'
import { readPackage, type PackageFiles, type ReadResult } from '@nexgile/agent-spec/files'

export interface CheckedFiles {
  read: ReadResult
  findings: readonly Finding[]
}

export function checkFiles(files: PackageFiles): CheckedFiles {
  const read = readPackage(files)
  return { read, findings: checkPackage(read).findings }
}
