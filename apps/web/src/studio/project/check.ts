/** What is wrong with the files of a project, for every view of it: the check that a release has to pass too. */
import type { Finding } from '@nexgile/agent-spec/check'
import type { PackageFiles, ReadResult } from '@nexgile/agent-spec/files'
import { answerFor, type KnownApps } from '../code/checking'
import { MEMORY, readFiles } from './read'

export interface CheckedFiles {
  read: ReadResult
  /** Of all files: a step of a picture without a finding looks right. */
  findings: readonly Finding[]
}

/** `apps`: what `useApps` or `appsOf` of `./apps` gave for these files. */
export function checkFiles(files: PackageFiles, apps: KnownApps): CheckedFiles {
  const read = readFiles(files)
  return { read, findings: answerFor(read, null, apps, MEMORY).findings }
}
