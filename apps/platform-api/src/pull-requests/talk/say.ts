/** Requests to a repository's part of a Git host's API (PRQ-5): as a person, with the access that they allowed, or as the connection of the organisation. */
import { SafeFetchError, type SafeResponse } from '../../http/safe-fetch.ts'
import { azureRepositoryApi } from '../../modules/git/person/azure-devops.ts'
import { bitbucketRepositoryApi } from '../../modules/git/person/bitbucket.ts'
import { gitLabProjectApi, gitLabWords } from '../../modules/git/person/gitlab.ts'
import type { AsPerson } from '../../modules/git/person/hosts.ts'
import { askAs } from '../../modules/git/person/oauth.ts'
import { GitHubError, isGitHubUnavailable, GitHubRequestError, type GitHubClient } from '../../modules/git/github/client.ts'
import type { FetchRules } from '../../modules/git/gitlab.ts'
import { graphqlUrl } from '../../specs/github/queries.ts'
import type { AzureDevOpsHostClient } from '../../specs/repo-sync/azure-host-client.ts'
import type { BitbucketHostClient } from '../../specs/repo-sync/bitbucket-host-client.ts'
import type { GitLabHostClient } from '../../specs/repo-sync/gitlab-host-client.ts'
import { HostAccessError, HostRateLimitError, HostRequestError, HostScopeError } from '../../specs/repo-sync/host-error-types.ts'
import { HostAway, obj, list, text, type Ask, type Obj, type Said, type Say } from './host.ts'

const ANSWER_MAX_BYTES = 8 * 1024 * 1024
const NO_HEADERS = new Headers()

type WordsIn = (body: Obj) => string | null
const azureWords: WordsIn = ({ message }) => text(message)
/** Data Center names what stops a merge one by one (`vetoes`). */
const bitbucketWords: WordsIn = ({ error, errors }) => {
  const first = list(errors)[0] ?? {}
  const vetoes = list(first.vetoes).flatMap((v) => text(v.detailedMessage) ?? text(v.summaryMessage) ?? [])
  const { message, detail } = obj(error)
  const said = vetoes.length > 0 ? vetoes.join(' ') : (text(first.message) ?? [message, detail].filter((t) => typeof t === 'string' && t).join(' '))
  return said || null
}

function saidOf(res: SafeResponse, words: WordsIn): Said {
  let body: unknown = null
  try {
    body = res.json()
  } catch {
    // an answer without words, such as 204
  }
  return { status: res.status, headers: res.headers, body, words: res.status < 300 ? '' : (words(obj(body)) ?? '') }
}

/** Through one of the clients of a connection, which throw for a refused access and for no answer. */
async function connected(name: string, words: WordsIn, run: () => Promise<SafeResponse>): Promise<Said> {
  try {
    return saidOf(await run(), words)
  } catch (err) {
    if (err instanceof HostAccessError) return { status: 401, headers: NO_HEADERS, body: null, words: err.message }
    if (err instanceof HostScopeError) return { status: 403, headers: NO_HEADERS, body: null, words: err.message }
    if (err instanceof HostRateLimitError) throw new HostAway(`${name} asks us to wait.`)
    if (err instanceof HostRequestError && (err.retryable || err.status === null)) throw new HostAway(err.message)
    throw err
  }
}

export const asGitLab = (client: Pick<GitLabHostClient, 'send'>): Say => (op, { method, path, json }) => connected('GitLab', gitLabWords, () => client.send({ op, path, ...(method ? { method: method as 'POST' } : {}), ...(json === undefined ? {} : { json }) }))
export const asAzure = (client: Pick<AzureDevOpsHostClient, 'send'>): Say => (op, { method, path, json }) => connected('Azure DevOps', azureWords, () => client.send(op, path, { ...(method ? { method: method as 'POST' } : {}), ...(json === undefined ? {} : { json }) }))
export const asBitbucket = (client: Pick<BitbucketHostClient, 'send'>): Say => (op, { method, path, json }) =>
  connected('Bitbucket', bitbucketWords, () => client.send(op, path, { ...(method ? { method: method as 'POST' } : {}), ...(json === undefined ? {} : { json }) }))

/** GitHub, as whoever `token` is for. `forget`: the token was taken back, and the next one is asked for once. */
export const gitHubSay = (client: GitHubClient, repository: string, token: () => Promise<string>, forget?: () => void): Say => async (op, { method, path, json, isGraphQl }) => {
  const base = `/repos/${repository.split('/').map(encodeURIComponent).join('/')}`
  const send = async () => client.request<unknown>({ endpoint: `pull_requests.${op}`, path: isGraphQl ? graphqlUrl(client.apiUrl) : `${base}${path}`, auth: { kind: 'token', token: await token() }, ...(method ? { method } : {}), ...(json === undefined ? {} : { json }) })
  try {
    const { status, headers, data } = await send().catch((err: unknown) => {
      if (!forget || !(err instanceof GitHubError) || err.status !== 401) throw err
      forget()
      return send()
    })
    return { status, headers, body: data, words: '' }
  } catch (err) {
    if (isGitHubUnavailable(err)) throw new HostAway(err.message)
    if (!(err instanceof GitHubError) || err.status === null) throw err
    return { status: err.status, headers: NO_HEADERS, body: null, words: err instanceof GitHubRequestError && err.reasons.length > 0 ? [...new Set(err.reasons)].join(' ') : err.message }
  }
}

const NAMES = { gitlab: 'GitLab', azure_devops: 'Azure DevOps', bitbucket: 'Bitbucket' } as const

/** As the person whose access it is. */
export function sayAsPerson(client: GitHubClient, rules: FetchRules, as: Pick<AsPerson, 'token' | 'signal'> & { repository: Pick<AsPerson['repository'], 'provider' | 'fullName' | 'baseUrl'> }): Say {
  const { repository, token, signal } = as
  const { provider } = repository
  if (provider === 'github') return gitHubSay(client, repository.fullName, () => Promise.resolve(token))
  const base = provider === 'gitlab' ? gitLabProjectApi(repository) : provider === 'azure_devops' ? azureRepositoryApi(as) : bitbucketRepositoryApi(as)
  const words = provider === 'gitlab' ? gitLabWords : provider === 'azure_devops' ? azureWords : bitbucketWords
  const addressOf = (path: string): string => (provider === 'azure_devops' ? `${base}${path}${path.includes('?') ? '&' : '?'}api-version=7.1` : `${base}${path}`)
  return async (_op, { path, ...ask }: Ask) => {
    try {
      return saidOf(await askAs(rules, addressOf(path), { name: NAMES[provider], token, signal, maxBytes: ANSWER_MAX_BYTES, ...ask }), words)
    } catch (err) {
      if (err instanceof SafeFetchError) throw new HostAway(`${NAMES[provider]} did not answer (${err.reason}).`)
      throw err
    }
  }
}
