/** What the worker does with the files (STU-6), without the worker, so that a test can call it. */
import { checkPackage } from '@nexgile/agent-spec/check'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { CedarEngine } from '@nexgile/agent-spec/policy'
import type { CheckAnswer, CheckRequest } from './check-client'

/** More than anybody reads, so that the last file of a package with many mistakes still shows its own. */
export const MOST_ANSWERED = 5_000

export function filesAfter(before: PackageFiles, { isNew, set, gone }: Pick<CheckRequest, 'isNew' | 'set' | 'gone'>): PackageFiles {
  const files = new Map(isNew ? [] : before)
  for (const path of gone) files.delete(path)
  for (const [path, bytes] of set) files.set(path, bytes)
  return files
}

export function answerFor(files: PackageFiles, cedar: CedarEngine | null): CheckAnswer {
  const { findings, errors, warnings } = checkPackage(files, { cedar, most: MOST_ANSWERED })
  return { findings, errors, warnings }
}
