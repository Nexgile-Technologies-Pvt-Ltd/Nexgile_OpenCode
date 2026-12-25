/** What is wrong with the files of a project, for every view of it. The check of a whole package (PKG-4 #1362) takes this place. */
import { placeIn, readPackage, type FileProblem, type PackageFiles, type ReadResult } from '@nexgile/agent-spec/files'
import { checkExpressions } from '@nexgile/agent-spec/places'

export interface CheckedFiles {
  read: ReadResult
  findings: readonly FileProblem[]
}

export function checkFiles(files: PackageFiles): CheckedFiles {
  const read = readPackage(files)
  if (!read.ok) return { read, findings: read.problems }
  const findings = checkExpressions(read.package.model).filter(({ severity }) => severity === 'error').map(({ file, path, message }): FileProblem => {
    const problem = { file, path, message, code: 'wrong_value' } as const
    return { ...problem, ...placeIn(files, problem) }
  })
  return { read, findings }
}
