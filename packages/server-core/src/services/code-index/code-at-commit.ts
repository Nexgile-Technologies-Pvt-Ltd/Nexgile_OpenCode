/**
 * Files of one exact commit out of the clone, without a checkout (SCN-2, `security:readCode`). A link gives what it says and is not followed, so nothing
 * outside the commit is read.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { READ_CODE_LIMITS, type ReadCodeAnswer, type ReadCodeFile, type ReadCodeRequest } from '@nexgile/shared/security-scan/survey'
import { connectedRepositoryOf, fetchCommit, type AgentJobCheckoutDeps } from './agent-job-checkout.ts'

const TIMEOUT_MS = 30_000

export async function codeOf(deps: AgentJobCheckoutDeps, request: ReadCodeRequest, jobId: string): Promise<ReadCodeAnswer> {
  const repo = connectedRepositoryOf(deps, request.repositoryPath)
  if (!repo || !existsSync(join(repo, '.git'))) return { state: 'failed', error: 'ref_not_found' }
  const missing = await fetchCommit(deps, repo, jobId, request.ref, request.commit)
  if (missing) return { state: 'failed', error: missing.error }
  const files: ReadCodeFile[] = []
  let left: number = READ_CODE_LIMITS.answerBytes
  for (const path of request.paths) {
    const run = await deps.git(['-C', repo, 'cat-file', 'blob', `${request.commit}:${path}`], { timeoutMs: TIMEOUT_MS, maxStdoutBytes: READ_CODE_LIMITS.fileBytes })
    if (run.timedOut) return { state: 'failed', error: 'failed' }
    // git ends with an error when nobody reads the rest of a file that is too large
    if (run.cut || run.stdout.slice(0, 8_000).includes('\0')) files.push({ path, why: 'no_text' })
    else if (run.code !== 0) files.push({ path, why: 'absent' })
    else if (Buffer.byteLength(run.stdout) > left && files.length > 0) files.push({ path, why: 'no_room' })
    else {
      files.push({ path, text: run.stdout })
      left -= Buffer.byteLength(run.stdout)
    }
  }
  return { state: 'done', files }
}
