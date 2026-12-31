/**
 * PRQ-6: what is done at GitHub as a person, besides Git itself.
 *
 * The smaller of both rights counts, where the person has more than a thread. Whoever manages a repository can often pass by the
 * rules of a branch, and a push with their access would do so without a word. An agent may not:
 *
 * - **A protected branch** (https://docs.github.com/en/rest/branches/branches): nothing is pushed to it in a person's name, since
 *   GitHub does not tell an App whom its protection leaves out.
 * - **Rulesets** (https://docs.github.com/en/rest/repos/rules): GitHub says of each whether the person can pass by it
 *   (`current_user_can_bypass`). Those who cannot are held by GitHub itself; for the others nothing is pushed.
 */
import type { GitServices } from '../index.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRequestError, isGitHubUnavailable } from '../github/client.ts'
import { refusalOf } from './host-git.ts'
import { HostAway, HostRefused, type AsPerson, type PersonWork } from './hosts.ts'

interface GitHubPull {
  number: number
  html_url: string
  node_id?: string
  draft?: boolean
  user?: { login?: string } | null
}

export function gitHubWork(git: GitServices): PersonWork {
  return {
    async guard(as, { branches, tags }) {
      const found = await Promise.all([...branches.map((branch) => ofBranch(git, as, branch)), ...(tags.length > 0 ? [ofTags(git, as)] : [])])
      return found.find((text) => text !== null) ?? null
    },
    // https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request, read on 2026-12-30
    async openPull(as, pull) {
      try {
        const { data } = await git.client.request<GitHubPull>({ endpoint: 'pulls.create', method: 'POST', path: `${repositoryPath(as)}/pulls`, auth: { kind: 'token', token: as.token }, json: { ...pull } })
        if (!Number.isSafeInteger(data?.number) || typeof data.html_url !== 'string') throw new HostAway('GitHub did not say which pull request it opened.')
        return { number: data.number, url: data.html_url, nodeId: data.node_id ?? null, draft: data.draft === true, author: data.user?.login ?? as.login }
      } catch (err) {
        if (isGitHubUnavailable(err)) throw new HostAway('GitHub did not open the pull request.')
        if (err instanceof GitHubRequestError) throw new HostRefused('words', err.reasons.length > 0 ? err.reasons.join(' ') : err.message)
        if (!(err instanceof GitHubAuthError || err instanceof GitHubNotFoundError)) throw err
        throw new HostRefused(refusalOf(err.status ?? 0, new Headers(), err.message) ?? 'rights', err.message)
      }
    },
  }
}

async function ask<T>(git: GitServices, { token }: AsPerson, endpoint: string, path: string, query?: Record<string, string>): Promise<T | null> {
  try {
    return (await git.client.request<T>({ endpoint, path, auth: { kind: 'token', token }, ...(query ? { query } : {}) })).data
  } catch (err) {
    if (err instanceof GitHubNotFoundError) return null
    if (isGitHubUnavailable(err)) throw new HostAway('GitHub did not say which rules the branch has.')
    throw err
  }
}

const repositoryPath = ({ repository }: AsPerson) => `/repos/${repository.fullName.split('/').map(encodeURIComponent).join('/')}`
const inPath = (branch: string) => branch.split('/').map(encodeURIComponent).join('/')

async function ofBranch(git: GitServices, as: AsPerson, branch: string): Promise<string | null> {
  const base = repositoryPath(as)
  const [there, rules] = await Promise.all([
    ask<{ protected?: unknown }>(git, as, 'branches.get', `${base}/branches/${inPath(branch)}`),
    ask<Array<{ ruleset_id?: unknown }>>(git, as, 'rules.branch', `${base}/rules/branches/${inPath(branch)}`, { per_page: '100' }),
  ])
  if (there?.protected === true) return `The branch ${branch} is protected at GitHub, so nothing is pushed to it in a person's name. Push to another branch and open a pull request.`
  return (await canPassBy(git, as, (rules ?? []).map((r) => r.ruleset_id)))
    ? `The branch ${branch} has rules at GitHub that this person can pass by. An agent does not, so nothing was pushed to it. Push to another branch and open a pull request.`
    : null
}

/** GitHub names no rules for one tag, so those for any tag count. */
async function ofTags(git: GitServices, as: AsPerson): Promise<string | null> {
  const sets = await ask<Array<{ id?: unknown; enforcement?: unknown }>>(git, as, 'rulesets.list', `${repositoryPath(as)}/rulesets`, { targets: 'tag', includes_parents: 'true', per_page: '100' })
  return (await canPassBy(git, as, (sets ?? []).filter((s) => s.enforcement === 'active').map((s) => s.id)))
    ? 'This repository has rules for tags at GitHub that this person can pass by. An agent does not, so nothing was pushed.'
    : null
}

async function canPassBy(git: GitServices, as: AsPerson, ids: readonly unknown[]): Promise<boolean> {
  const sets = [...new Set(ids.filter((id): id is number => Number.isSafeInteger(id)))]
  const found = await Promise.all(sets.map((id) => ask<{ current_user_can_bypass?: unknown }>(git, as, 'rulesets.get', `${repositoryPath(as)}/rulesets/${id}`, { includes_parents: 'true' })))
  // through a pull request only: then this push is held by GitHub too. What GitHub does not say counts as yes.
  return found.some((set) => set?.current_user_can_bypass !== 'never' && set?.current_user_can_bypass !== 'pull_requests_only')
}
