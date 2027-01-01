/**
 * What a repository holds at one commit, before an agent reads any of it (SCN-2, `security:surveyRepository`): the program in
 * `@nexgile/shared/security-scan/survey` goes through a detached checkout, made and removed as that of an agent job (agent-job-checkout.ts).
 * No model is asked, and nothing of the code leaves but paths, line numbers and the names of the ways in.
 */
import { join } from 'node:path'
import { RULE_FILE_MAX_BYTES, ruleFilesOf } from '@nexgile/shared/codebase-index/repository-rules'
import { surveyRepository, type SurveyAnswer, type SurveyRequest, type SurveySource } from '@nexgile/shared/security-scan/survey'
import { hasCommit, prepareAgentJobCheckout, removeAgentJobCheckout, type AgentJobCheckoutDeps, type JobsAtWork } from './agent-job-checkout.ts'
import type { CodeIndexGit } from './repo-code-indexes.ts'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

export const SURVEY_MAX_FILES = 300_000
const GIT_TIMEOUT_MS = 120_000
const GIT_MAX_BYTES = 128 * 1024 * 1024

const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8_000).includes(0)

/** Every file of the commit with its size; no link and no submodule. Null: it cannot be listed. */
async function filesOf(git: CodeIndexGit, repo: string, commit: string): Promise<Array<{ path: string; size: number }> | null> {
  const listed = await git(['-C', repo, 'ls-tree', '-r', '-l', '-z', commit], { timeoutMs: GIT_TIMEOUT_MS, maxStdoutBytes: GIT_MAX_BYTES })
  if (listed.code !== 0 || listed.cut) return null
  return listed.stdout.split('\0').flatMap((line) => {
    const found = /^100\d{3} blob [0-9a-f]+ +(\d+)\t([\s\S]+)$/.exec(line)
    return found ? [{ path: found[2]!, size: Number(found[1]) }] : []
  })
}

/** What is another file at `commit` than at `since`; null when the clone does not have that commit and does not get it. */
async function changesOf(deps: AgentJobCheckoutDeps, repo: string, since: string, commit: string): Promise<SurveySource['since']> {
  if (!(await hasCommit(deps.git, repo, since))) {
    // by itself, without a ref: a branch that was written anew does not lead to it any more
    await deps.git(['-C', repo, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', since], { timeoutMs: GIT_TIMEOUT_MS })
    if (!(await hasCommit(deps.git, repo, since))) return null
  }
  const listed = await deps.git(['-C', repo, 'diff', '--name-status', '--no-renames', '-z', since, commit], { timeoutMs: GIT_TIMEOUT_MS, maxStdoutBytes: GIT_MAX_BYTES })
  if (listed.code !== 0 || listed.cut) return null
  const words = listed.stdout.split('\0')
  const changed: string[] = []
  const gone: string[] = []
  for (let i = 0; i + 1 < words.length; i += 2) if (words[i]) (words[i] === 'D' ? gone : changed).push(words[i + 1]!)
  return { commit: since, changed, gone }
}

export async function surveyOf(deps: AgentJobCheckoutDeps, request: SurveyRequest, active?: JobsAtWork): Promise<Exclude<SurveyAnswer, { state: 'working' }>> {
  const { jobId, repositoryPath, ref, commit, since, search } = request
  const checkout = await prepareAgentJobCheckout(deps, jobId, { repositoryPath, ref, ...(commit === undefined ? {} : { commit }) }, active)
  if (!checkout.ok) {
    deps.log?.(`SECURITY_SURVEY: job ${jobId} checkout failed: ${checkout.error} (${checkout.detail})`)
    return { state: 'failed', error: checkout.error }
  }
  try {
    const files = await filesOf(deps.git, checkout.repositoryPath, checkout.commit)
    if (!files) return { state: 'failed', error: 'failed' }
    if (files.length > SURVEY_MAX_FILES) return { state: 'failed', error: 'too_many' }
    const read = async (path: string): Promise<string | null> => {
      try {
        const bytes = await readProjectFile(join(checkout.path, path))
        return isBinary(bytes) ? null : bytes.toString('utf8')
      } catch {
        return null
      }
    }
    const ruleFiles: Array<{ path: string; text: string }> = []
    const sizes = new Map(files.map((file) => [file.path, file.size]))
    for (const path of ruleFilesOf(sizes.keys())) {
      const text = sizes.get(path)! <= RULE_FILE_MAX_BYTES ? await read(path) : null
      if (text !== null) ruleFiles.push({ path, text })
    }
    const survey = await surveyRepository({
      ...(search === undefined ? {} : { search }), commit: checkout.commit, files, ruleFiles, read,
      since: since === undefined ? null : await changesOf(deps, checkout.repositoryPath, since, checkout.commit),
    })
    return { state: 'done', survey }
  } finally {
    await removeAgentJobCheckout(deps, jobId, checkout.repositoryPath)
  }
}
