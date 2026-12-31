/**
 * AUT-7: how one check of one commit ended, as the goal of a workstream reads it: how long it took, or the number in its result. It is
 * asked for by its name:
 *
 * - **GitHub** (`packages/server-core/src/threads/github.ts`): a check run, else a commit status;
 * - **GitLab**: a job, or a status that a program outside posted (https://docs.gitlab.com/api/commits/);
 * - **Azure DevOps**: a pipeline by its name (https://learn.microsoft.com/rest/api/azure/devops/build/builds/list), else a commit status by
 *   its name or `genre/name` (`…/git/statuses/list`);
 * - **Bitbucket**: a step of a pipeline (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pipelines/), else a build status by
 *   its name or key. Data Center has the statuses alone, and they do not say how long a build took.
 *
 * All read 2026-12-31. A time that the host does not give is left out, never guessed: a status that was posted twice says nothing about
 * how long its build ran. Pure and browser-safe.
 */

/** `texts`: what its result says, the shortest first; `minutes`: how long it took, where the host says so. */
export type CheckAt = { state: 'none' | 'running' | 'failed' } | { state: 'done'; minutes?: number; texts: string[] }

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : [])
const texts = (...all: unknown[]): string[] => all.filter((one): one is string => typeof one === 'string' && one.trim() !== '')
const newest = (all: Json[], key: string): Json | undefined => [...all].sort((a, b) => Number(b[key]) - Number(a[key]))[0]

function minutesOf(from: unknown, to: unknown): { minutes?: number } {
  if (typeof from !== 'string' || typeof to !== 'string') return {}
  const minutes = (Date.parse(to) - Date.parse(from)) / 60_000
  return Number.isFinite(minutes) && minutes >= 0 ? { minutes } : {}
}

/** One that failed measures nothing: a build that stops at once is not a fast one. So does one that was cancelled or left out. */
const GITLAB_ENDED = new Set(['failed', 'canceled', 'skipped'])

/** `GET /projects/:id/repository/commits/:sha/statuses?name=…`: the newest try. A job that waits for somebody to start it has not run. */
export function gitlabCheckAt(json: unknown, name: string): CheckAt {
  const one = newest(objects(json).filter((s) => s.name === name && s.status !== 'manual'), 'id')
  if (!one) return { state: 'none' }
  if (one.status !== 'success') return { state: GITLAB_ENDED.has(String(one.status)) ? 'failed' : 'running' }
  // `coverage` is what the job's own rule read in its log
  return { state: 'done', ...minutesOf(one.started_at, one.finished_at), texts: texts(typeof one.coverage === 'number' ? String(one.coverage) : one.coverage, one.description) }
}

/** The builds of a repository: the newest of this pipeline at this commit. */
export function azureBuildAt(json: unknown, commit: string, name: string): CheckAt {
  const one = newest(objects(obj(json).value).filter((b) => b.sourceVersion === commit && obj(b.definition).name === name), 'id')
  if (!one) return { state: 'none' }
  if (one.status !== 'completed') return { state: 'running' }
  // `partiallySucceeded`: a step that may fail did, as for the card of a pull request
  if (one.result !== 'succeeded' && one.result !== 'partiallySucceeded') return { state: 'failed' }
  return { state: 'done', ...minutesOf(one.startTime, one.finishTime), texts: [] }
}

/** The statuses of a commit that programs posted. */
export function azureStatusAt(json: unknown, name: string): CheckAt {
  const one = newest(objects(obj(json).value).filter((s) => {
    const context = obj(s.context)
    return context.name === name || (texts(context.genre).length > 0 && `${String(context.genre)}/${String(context.name)}` === name)
  }), 'id')
  if (!one || one.state === 'notApplicable') return { state: 'none' }
  if (one.state !== 'succeeded') return { state: one.state === 'failed' || one.state === 'error' ? 'failed' : 'running' }
  return { state: 'done', texts: texts(one.description) }
}

/** The steps of one pipeline of Bitbucket. */
export function bitbucketStepAt(json: unknown, name: string): CheckAt {
  const one = objects(obj(json).values).filter((s) => s.name === name).at(-1)
  if (!one) return { state: 'none' }
  const state = obj(one.state)
  if (state.name !== 'COMPLETED') return { state: 'running' }
  if (obj(state.result).name !== 'SUCCESSFUL') return { state: 'failed' }
  return { state: 'done', ...minutesOf(one.started_on, one.completed_on), texts: [] }
}

/** The build statuses of a commit, which Bitbucket Cloud and Data Center answer alike. */
export function bitbucketStatusAt(json: unknown, name: string): CheckAt {
  const one = objects(obj(json).values).find((s) => s.name === name || s.key === name)
  if (!one) return { state: 'none' }
  if (one.state !== 'SUCCESSFUL') return { state: one.state === 'INPROGRESS' ? 'running' : 'failed' }
  return { state: 'done', texts: texts(one.description) }
}
