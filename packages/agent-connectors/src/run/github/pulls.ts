import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { type Asks, list, loginOf, numberIn, PAGE, pagesOf, REPO_PATH, repoOf } from './common.ts'
import { pullFrom } from './issues.ts'

// ── Pull requests ────────────────────────────────────────────────────────────

export const PULL_PATH = `${REPO_PATH}/pulls/{pull}`
export const pullAt = async ({ ask }: Asks, input: JsonObject): Promise<JsonObject> => (await ask({ method: 'GET', path: PULL_PATH }, { ...repoOf(input.repo), pull: numberIn(input, 'pull') })).value as JsonObject
export const refOf = (value: Json | undefined): JsonObject => value as JsonObject
const readPull: AppFunction = async ({ input, ask }) => {
  const one = await pullAt({ ask }, input)
  return {
    ...pullFrom({ ...one, repository_url: one.url! }), from: refOf(one.head).label!, into: refOf(one.base).ref!, commit: refOf(one.head).sha!, canMerge: one.mergeable ?? null, mergedBy: loginOf(one.merged_by),
    commits: one.commits!, files: one.changed_files!, added: one.additions!, removed: one.deletions!, askedForReview: [...list<JsonObject>(one.requested_reviewers).flatMap((person) => loginOf(person) ?? []), ...list<JsonObject>(one.requested_teams).flatMap(({ slug }) => (isText(slug) ? [slug] : []))],
  }
}
export const CHANGES: Readonly<Record<string, string>> = { added: 'added', removed: 'removed', renamed: 'renamed', copied: 'added', modified: 'changed', changed: 'changed', unchanged: 'unchanged' }
const readChanges: AppFunction = async ({ input, ask, limit }) => {
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${PULL_PATH}/files`, query: { per_page: PAGE, page } }, { ...repoOf(input.repo), pull: numberIn(input, 'pull') }), { most: limit + 1 })
  return { files: all.slice(0, limit + 1).map((one) => ({ path: one.filename!, was: one.previous_filename ?? null, change: CHANGES[String(one.status)] ?? 'changed', added: one.additions!, removed: one.deletions!, lines: one.patch ?? null })) }
}
export const RESULTS: Readonly<Record<string, string>> = { success: 'passed', neutral: 'passed', skipped: 'skipped', failure: 'failed', error: 'failed', timed_out: 'failed', startup_failure: 'failed', cancelled: 'cancelled', action_required: 'waits', stale: 'cancelled', pending: 'runs' }
const readChecks: AppFunction = async ({ input, ask }) => {
  const commit = inAnswer(refOf((await pullAt({ ask }, input)).head).sha, 'the last commit of the pull request')
  const values = { ...repoOf(input.repo), commit }
  const runs = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/commits/{commit}/check-runs`, query: { per_page: PAGE, page } }, values), { most: 10 * PAGE }, (value) => (value as JsonObject).check_runs)
  // the older way, which some services still use beside the other one
  const { statuses } = (await ask({ method: 'GET', path: `${REPO_PATH}/commits/{commit}/status`, query: { per_page: PAGE } }, values)).value as JsonObject
  const checks = [
    ...runs.map((one) => ({ name: one.name!, result: one.status === 'completed' ? (RESULTS[String(one.conclusion)] ?? 'failed') : 'runs', at: one.completed_at ?? one.started_at ?? null, link: one.html_url ?? null })),
    ...list<JsonObject>(statuses).map((one) => ({ name: one.context!, result: RESULTS[String(one.state)] ?? 'failed', at: one.updated_at ?? null, link: isText(one.target_url) ? one.target_url : null })),
  ]
  const has = (...results: string[]) => checks.some(({ result }) => results.includes(result))
  return { commit, result: checks.length === 0 ? 'none' : has('failed', 'cancelled') ? 'failed' : has('runs', 'waits') ? 'runs' : 'passed', checks }
}

export const PULLS: Readonly<Record<string, AppFunction>> = {
  'read-pull': readPull, 'read-changes': readChanges, 'read-checks': readChecks,
}
