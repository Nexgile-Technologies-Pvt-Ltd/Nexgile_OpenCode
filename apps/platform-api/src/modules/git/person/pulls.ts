/**
 * PRQ-6: a pull request that a session opens in the name of the person who works there
 * (https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request, read on 2026-12-30). The runner says what it shall say, and
 * the platform opens it with the person's access, in a repository of the workspace. It opens one, and does nothing else as them.
 */
import type { RunnerPersonPull } from '@nexgile/platform-client/internal'
import type { GitServices } from '../index.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRequestError, isGitHubUnavailable } from '../github/client.ts'
import { refusalOf } from './host-git.ts'
import { HostAway } from './hosts.ts'
import type { PersonGit } from './service.ts'
import { accountNeeded, hostName, PersonRefusal } from './words.ts'
import type { PersonRepository, Worker } from './workspace.ts'

export interface NewPull {
  title: string
  body: string
  head: string
  base: string
  draft: boolean
}

interface GitHubPull {
  number: number
  html_url: string
  node_id?: string
  draft?: boolean
  user?: { login?: string } | null
}

export async function openPull(deps: { git: GitServices; people: PersonGit }, who: Worker, repository: PersonRepository, pull: NewPull, signal: AbortSignal): Promise<RunnerPersonPull> {
  const { git, people } = deps
  if (repository.provider !== 'github') throw new PersonRefusal(501, `Pull requests at ${hostName(repository)} cannot be opened in the name of a person here.`)
  let refused: string | null = null
  for (;;) {
    const access = await people.accessOf(who, repository.baseUrl, signal, refused)
    if ('needs' in access) throw accountNeeded(access.needs, repository)
    const { login } = access.account
    try {
      const { data } = await git.client.request<GitHubPull>({
        endpoint: 'pulls.create', method: 'POST', path: `/repos/${repository.fullName.split('/').map(encodeURIComponent).join('/')}/pulls`, auth: { kind: 'token', token: access.token }, json: { ...pull },
      })
      if (!Number.isSafeInteger(data?.number) || typeof data.html_url !== 'string') throw new HostAway('GitHub did not say which pull request it opened.')
      return { number: data.number, url: data.html_url, nodeId: data.node_id ?? null, draft: data.draft === true, author: data.user?.login ?? login }
    } catch (err) {
      if (isGitHubUnavailable(err)) throw new HostAway('GitHub did not open the pull request.')
      if (err instanceof GitHubRequestError) throw new PersonRefusal(400, `GitHub did not open the pull request: ${(err.reasons.length > 0 ? err.reasons.join(' ') : err.message).slice(0, 1_000)}`)
      if (!(err instanceof GitHubAuthError || err instanceof GitHubNotFoundError)) throw err
      const no = refusalOf(err.status ?? 0, new Headers(), err.message)
      if (no === 'ended' && refused === null) {
        refused = access.token
        continue
      }
      if (no === 'ended' || no === 'sso') {
        await people.noteRefused(who, repository.baseUrl, access.token, no)
        throw accountNeeded(no, repository)
      }
      throw new PersonRefusal(403, `GitHub does not let ${login} open a pull request in ${repository.fullName}. It was opened in nobody's name. Somebody who manages the repository there can give ${login} the right to write to it.`)
    }
  }
}
