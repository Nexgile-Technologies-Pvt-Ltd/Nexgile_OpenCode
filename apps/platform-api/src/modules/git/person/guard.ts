/**
 * PRQ-6: the smaller of both rights, where the person has more than a thread. Whoever manages a repository can often pass by the
 * rules of a branch, and a push with their access would do so without a word. An agent may not.
 *
 * - **A protected branch** (https://docs.github.com/en/rest/branches/branches): nothing is pushed to it in a person's name, since
 *   GitHub does not tell an App whom its protection leaves out.
 * - **Rulesets** (https://docs.github.com/en/rest/repos/rules): GitHub says of each whether the person can pass by it
 *   (`current_user_can_bypass`). Those who cannot are held by GitHub itself; for the others nothing is pushed.
 */
import type { GitServices } from '../index.ts'
import { GitHubNotFoundError, isGitHubUnavailable } from '../github/client.ts'
import type { PushCommand } from './host-git.ts'
import { HostAway } from './hosts.ts'
import type { PersonRepository } from './workspace.ts'

interface About {
  git: GitServices
  repository: PersonRepository
  token: string
  signal: AbortSignal
}

/** A push of more is no thread's work, and asks the server too much. */
const MAX_REFS = 50
const BRANCH = 'refs/heads/'

/** Why this push is not passed on, or null. */
export async function guardOf(about: About, commands: readonly PushCommand[]): Promise<string | null> {
  if (commands.length > MAX_REFS) return `A push in a person's name changes at most ${MAX_REFS} branches and tags at once.`
  const branches = commands.filter((c) => c.ref.startsWith(BRANCH)).map((c) => c.ref.slice(BRANCH.length))
  const hasOther = commands.some((c) => !c.ref.startsWith(BRANCH))
  const found = await Promise.all([...branches.map((branch) => ofBranch(about, branch)), ...(hasOther ? [ofTags(about)] : [])])
  return found.find((text) => text !== null) ?? null
}

async function ask<T>({ git, token }: About, endpoint: string, path: string, query?: Record<string, string>): Promise<T | null> {
  try {
    return (await git.client.request<T>({ endpoint, path, auth: { kind: 'token', token }, ...(query ? { query } : {}) })).data
  } catch (err) {
    if (err instanceof GitHubNotFoundError) return null
    if (isGitHubUnavailable(err)) throw new HostAway('GitHub did not say which rules the branch has.')
    throw err
  }
}

const repositoryPath = ({ repository }: About) => `/repos/${repository.fullName.split('/').map(encodeURIComponent).join('/')}`
const inPath = (branch: string) => branch.split('/').map(encodeURIComponent).join('/')

async function ofBranch(about: About, branch: string): Promise<string | null> {
  const base = repositoryPath(about)
  const [there, rules] = await Promise.all([
    ask<{ protected?: unknown }>(about, 'branches.get', `${base}/branches/${inPath(branch)}`),
    ask<Array<{ ruleset_id?: unknown }>>(about, 'rules.branch', `${base}/rules/branches/${inPath(branch)}`, { per_page: '100' }),
  ])
  if (there?.protected === true) return `The branch ${branch} is protected at GitHub, so nothing is pushed to it in a person's name. Push to another branch and open a pull request.`
  return (await canPassBy(about, (rules ?? []).map((r) => r.ruleset_id)))
    ? `The branch ${branch} has rules at GitHub that this person can pass by. An agent does not, so nothing was pushed to it. Push to another branch and open a pull request.`
    : null
}

/** GitHub names no rules for one tag, so those for any tag count. */
async function ofTags(about: About): Promise<string | null> {
  const sets = await ask<Array<{ id?: unknown; enforcement?: unknown }>>(about, 'rulesets.list', `${repositoryPath(about)}/rulesets`, { targets: 'tag', includes_parents: 'true', per_page: '100' })
  return (await canPassBy(about, (sets ?? []).filter((s) => s.enforcement === 'active').map((s) => s.id)))
    ? 'This repository has rules for tags at GitHub that this person can pass by. An agent does not, so nothing was pushed.'
    : null
}

async function canPassBy(about: About, ids: readonly unknown[]): Promise<boolean> {
  const sets = [...new Set(ids.filter((id): id is number => Number.isSafeInteger(id)))]
  const found = await Promise.all(sets.map((id) => ask<{ current_user_can_bypass?: unknown }>(about, 'rulesets.get', `${repositoryPath(about)}/rulesets/${id}`, { includes_parents: 'true' })))
  // through a pull request only: then this push is held by GitHub too. What GitHub does not say counts as yes.
  return found.some((set) => set?.current_user_can_bypass !== 'never' && set?.current_user_can_bypass !== 'pull_requests_only')
}
