/**
 * The files that a scanner leaves in a pipeline (SCN-3): SARIF among the results of GitHub Actions (https://docs.github.com/en/rest/actions/artifacts) or of a
 * job of GitLab CI (https://docs.gitlab.com/api/job_artifacts/). The newest result on the default branch is read once. Its files are not kept.
 *
 * Any other pipeline sends its file itself: `POST /api/v1/orgs/:orgId/security/file`.
 */
import { unzipSync } from 'fflate'
import { safeFetch, SafeFetchError } from '../../http/safe-fetch.ts'
import type { FetchRules } from '../../modules/git/gitlab.ts'
import { fetchOut } from '../../modules/installation/gate.ts'
import { waitUntil } from './http.ts'
import { at, list, SourceTrouble, text } from './scanner.ts'

export const PIPELINE_LIMITS = {
  /** Bytes of the packed results, and of each file in them. */
  packed: 50 * 1024 * 1024,
  file: 20 * 1024 * 1024,
  files: 50,
  /** Of all files together. */
  unpacked: 100 * 1024 * 1024,
} as const
const PAGE = '100'
const SECONDS = 120

export interface PipelineResult {
  /** Which one it was: the same one is not read again. */
  ref: string
  branch: string
  commit: string | null
  files: Uint8Array[]
}

/** Where the results are, and what they are called. */
export interface PipelinePlace {
  /** The default branch. */
  branch: string
  /** The name of the artifact at GitHub, of the job at GitLab. */
  name: string
  /** The one that was read last. */
  last: string | null
}

export interface PipelineReader {
  /** Null: there is nothing newer than `last`. */
  newest(place: PipelinePlace): Promise<PipelineResult | null>
}

type Get = (path: string, query?: Record<string, string>) => Promise<unknown>

/** The files that hold SARIF: by their names, and only as large as they say that they are. */
export function sarifFilesIn(zip: Uint8Array): Uint8Array[] {
  let [n, all] = [0, 0]
  let isTooMuch = false
  let found: Record<string, Uint8Array>
  try {
    found = unzipSync(zip, {
      filter: ({ name, originalSize }) => {
        if (!/\.sarif(?:\.json)?$/i.test(name)) return false
        n++
        all += originalSize
        if (originalSize > PIPELINE_LIMITS.file || n > PIPELINE_LIMITS.files || all > PIPELINE_LIMITS.unpacked) isTooMuch = true
        return !isTooMuch
      },
    })
  } catch {
    throw new SourceTrouble('file_unreadable', 'unpack')
  }
  if (isTooMuch) throw new SourceTrouble('too_many', 'unpack')
  const files = Object.values(found)
  if (files.length === 0) throw new SourceTrouble('no_file', 'unpack')
  return files
}

export function gitHubPipeline({ apiUrl, repository, token, get, rules, now, fetchDirect = fetchOut('git_host') }: {
  apiUrl: string; repository: string; token: () => Promise<string>; get: Get; rules: FetchRules; now: () => number; fetchDirect?: (url: string, init: RequestInit) => Promise<Response>
}): PipelineReader {
  const base = `/repos/${repository.split('/').map(encodeURIComponent).join('/')}`
  return {
    async newest({ branch, name, last }) {
      const rows = list(await get(`${base}/actions/artifacts`, { name, per_page: PAGE }), 'artifacts')
      const usable = rows.filter((row) => at(row, 'expired') !== true && text(row, 'workflow_run', 'head_branch') === branch).sort((a, b) => Number(text(b, 'id')) - Number(text(a, 'id')))
      const newest = usable[0]
      const id = text(newest, 'id')
      if (!id) throw new SourceTrouble('no_file', 'artifacts')
      if (id === last) return null
      if (Number(text(newest, 'size_in_bytes') ?? 0) > PIPELINE_LIMITS.packed) throw new SourceTrouble('too_many', 'artifact')
      const key = await token()
      // it answers with an address of a store, which holds for a minute and wants no key
      const answer = await direct('artifact', () => fetchDirect(`${apiUrl}${base}/actions/artifacts/${encodeURIComponent(id)}/zip`, {
        headers: { authorization: `Bearer ${key}`, accept: 'application/vnd.github+json', 'user-agent': 'nexgile-platform' }, redirect: 'manual', signal: AbortSignal.timeout(SECONDS * 1_000),
      }))
      const location = answer.headers.get('location')
      await answer.body?.cancel()
      if (answer.status !== 302 || !location) throw refusal('artifact', answer.status, answer.headers, now())
      return { ref: id, branch, commit: text(newest, 'workflow_run', 'head_sha'), files: sarifFilesIn(await download(location, {}, apiUrl)) }
    },
  }

  async function download(location: string, headers: Record<string, string>, trusted: string): Promise<Uint8Array> {
    const url = new URL(location, trusted)
    // a GitHub on this machine keeps its results itself
    if (url.origin === new URL(trusted).origin) {
      const answer = await direct('artifact', () => fetchDirect(url.toString(), { headers, signal: AbortSignal.timeout(SECONDS * 1_000) }))
      if (!answer.ok) throw refusal('artifact', answer.status, answer.headers, now())
      return new Uint8Array(await answer.arrayBuffer())
    }
    return packed('artifact', url, headers, rules, now)
  }
}

export function gitLabPipeline({ address, projectId, token, get, rules, now }: { address: string; projectId: string; token: string; get: Get; rules: FetchRules; now: () => number }): PipelineReader {
  return {
    async newest({ branch, name, last }) {
      const jobs = (await get(`/projects/${encodeURIComponent(projectId)}/jobs`, { 'scope[]': 'success', per_page: PAGE })) as unknown
      const job = (Array.isArray(jobs) ? jobs : []).find((one) => text(one, 'name') === name && text(one, 'ref') === branch && at(one, 'artifacts_file') != null)
      const id = text(job, 'id')
      if (!id) throw new SourceTrouble('no_file', 'jobs')
      if (id === last) return null
      if (Number(text(job, 'artifacts_file', 'size') ?? 0) > PIPELINE_LIMITS.packed) throw new SourceTrouble('too_many', 'artifact')
      const url = new URL(`${address}/api/v4/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(id)}/artifacts`)
      return { ref: id, branch, commit: text(job, 'commit', 'id'), files: sarifFilesIn(await packed('artifact', url, { 'private-token': token }, rules, now)) }
    },
  }
}

/** The packed results, from wherever the host keeps them. The key does not go along to another host. */
async function packed(op: string, url: URL, headers: Record<string, string>, rules: FetchRules, now: () => number): Promise<Uint8Array> {
  try {
    const answer = await safeFetch(url, { out: 'git_host', ...rules, headers: { 'user-agent': 'nexgile-platform', ...headers }, sensitiveHeaders: ['private-token'], maxRedirects: 3, maxBytes: PIPELINE_LIMITS.packed, timeoutMs: SECONDS * 1_000 })
    if (answer.status >= 200 && answer.status < 300) return answer.body
    throw refusal(op, answer.status, answer.headers, now())
  } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error
    throw new SourceTrouble(error.reason === 'too_large' ? 'too_many' : error.reason === 'timeout' || error.reason === 'network' ? 'away' : 'address_refused', op)
  }
}

async function direct(op: string, ask: () => Promise<Response>): Promise<Response> {
  try {
    return await ask()
  } catch {
    throw new SourceTrouble('away', op)
  }
}

function refusal(op: string, status: number, headers: Headers, now: number): SourceTrouble {
  if (status === 429 || (status === 403 && headers.has('retry-after'))) return new SourceTrouble('wait', op, waitUntil(headers, now), status)
  return new SourceTrouble(status === 401 ? 'key_refused' : status === 403 ? 'no_right' : status === 404 || status === 410 ? 'no_file' : status >= 500 ? 'away' : 'odd_answer', op, null, status)
}
