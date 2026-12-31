/**
 * Brings the nights that GitHub keeps to this machine (MSR-4): the nightly workflow leaves them as one artifact, and the next
 * night and the gate of a release read them from there. The repository is public and anybody may open a pull request, so
 * only an artifact counts that this repository's own `main` made.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync, type Unzipped } from 'fflate'

/** As `.github/workflows/specs-depth-nightly.yml` names it */
export const ARTIFACT = 'specs-depth-nights'
const API = 'https://api.github.com'

interface Artifact {
  id: number
  expired: boolean
  created_at: string
  workflow_run: { head_branch: string | null; repository_id: number; head_repository_id: number } | null
}

export type Ask = (url: string) => Promise<Response>

/** The newest one of `main` that is still there. */
export const newestArtifact = (all: readonly Artifact[]): Artifact | null =>
  all
    .filter(({ expired, workflow_run: run }) => !expired && run?.head_branch === 'main' && run.head_repository_id === run.repository_id)
    .toSorted((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null

const withToken = (token: string): Ask => (url) => fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } })

async function good(answer: Promise<Response>, what: string): Promise<Response> {
  const response = await answer
  if (!response.ok) throw new Error(`GitHub did not give ${what}: ${response.status}`)
  return response
}

/** Puts the kept nights into `dir`. Returns when they were kept, or null when there are none. */
export async function fetchNights(o: { repo: string; token: string; dir: string; ask?: Ask }): Promise<string | null> {
  const ask = o.ask ?? withToken(o.token)
  const list = await good(ask(`${API}/repos/${o.repo}/actions/artifacts?name=${ARTIFACT}&per_page=100`), 'the list of kept nights')
  const newest = newestArtifact(((await list.json()) as { artifacts: Artifact[] }).artifacts)
  if (!newest) return null
  const zip = await good(ask(`${API}/repos/${o.repo}/actions/artifacts/${newest.id}/zip`), 'the kept nights')
  let files: Unzipped
  try {
    // a name that leads into another folder is none of ours
    files = unzipSync(new Uint8Array(await zip.arrayBuffer()), { filter: ({ name }) => /^[\w-]+\.json\.gz$/.test(name) })
  } catch (error) {
    throw new Error('the kept nights cannot be opened: they are no whole archive', { cause: error })
  }
  mkdirSync(o.dir, { recursive: true })
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(o.dir, name), bytes)
  return newest.created_at
}
