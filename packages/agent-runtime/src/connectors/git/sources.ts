/**
 * What a workbench needs of a Git server beside the actions of the package (TOL-5): the way for the service of the boxes, where the branches stand, what
 * the server checks, and what people write. All of it reads and changes nothing. Which repositories are named here at all, the settings say at each call.
 */
import { type CheckOfServer, type CommentOfServer, type ContentShape, type GitPlace, type GitRefusal, type GitRepositories, isBusy, NOBODY_ANSWERED, type NotGivenByServer, type PullRequest, type RepositorySource, type SeenChange } from '../../contracts/index.ts'
import { CallFailure, SETTINGS_AWAY } from '../failure.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/way.ts'
import type { GivenInTests } from './connector.ts'
import { Api } from './hosts/api.ts'
import { type Host, HOSTS } from './hosts/index.ts'
import { Repository } from './repository.ts'
import { whyNotBranch, whyNotChange, whyNotRepository } from './rules.ts'
import { type GitWay, GitWaySchema, NAME_OF_SERVER, USUAL_AUTHOR_EMAIL, USUAL_BRANCHES, USUALLY_NOT_IN_CODE } from './settings.ts'

const WORDS_MS = 60_000

export function createGitRepositories(options: Omit<HttpWayOptions, 'dayLimits'> & { serverFor?(areaId: string, connection: string): NonNullable<HttpWayOptions['fetch']> } & GivenInTests): GitRepositories {
  const { serverFor, givenFor, ...way } = options
  const usual = new HttpWay(GitWaySchema, way)
  const wayOf = ({ areaId, connection }: GitPlace): HttpWay<GitWay> => (serverFor ? new HttpWay(GitWaySchema, { ...way, fetch: serverFor(areaId, connection) }) : usual)

  async function asked<T extends { kind: string }>({ areaId, connection }: GitPlace, signal: AbortSignal, work: (system: OpenSystem<GitWay>) => Promise<T>): Promise<T | NotGivenByServer> {
    let given: T | null = null
    // what comes back goes by this variable: the outcome is made for a record, and a key must not come near one
    const outcome = await wayOf({ areaId, connection }).run('read', { areaId, connection, forPerson: null, timeoutMs: WORDS_MS }, async (system) => {
      given = await work(system)
      return { kind: 'done', output: null, at: '', version: null, more: false, notes: [] }
    }, signal)
    if (outcome.kind === 'done') return given!
    signal.throwIfAborted()
    const { code, message } = outcome
    return { kind: 'not_given', message, mayPass: isBusy(code) || NOBODY_ANSWERED.has(code) || code === 'timeout' || code === SETTINGS_AWAY }
  }
  const refused = (why: GitRefusal | null): void => {
    if (why !== null) throw new CallFailure('refused', why.code, why.message)
  }
  const at = (system: OpenSystem<GitWay>, repository: string): { host: Host | null; path: string } => {
    const host = HOSTS[system.settings.server]
    return { host, path: host?.pathOf(repository) ?? `/${repository.split('/').map(encodeURIComponent).join('/')}.git` }
  }

  return {
    async rules({ areaId, connection }) {
      try {
        const { settings } = await wayOf({ areaId, connection }).lookedUp({ areaId, connection, forPerson: null })
        const { server, branches = USUAL_BRANCHES, author_email = USUAL_AUTHOR_EMAIL, hide = USUALLY_NOT_IN_CODE } = settings
        return {
          kind: 'rules', server: NAME_OF_SERVER[server], hasPullRequests: HOSTS[server] !== null, branches, authorEmail: author_email, hides: hide,
          whyNotRepository: (repository) => whyNotRepository(settings, repository), whyNotBranch: (branch, main) => whyNotBranch(settings, branch, main), whyNotChange: (change) => whyNotChange(settings, change),
        }
      } catch (error) {
        if (error instanceof CallFailure) return { kind: 'not_given', message: error.message, mayPass: error.mayPass }
        throw error
      }
    },
    sources: (place, repositories, signal) => asked(place, signal, async (system) => {
      const { settings } = system
      const { url } = settings.ofRepositories
      // the sign-in of the repositories, which can be another one than that of the questions
      const ofGit = system.as({ ...settings, ...settings.ofRepositories })
      const headers = await ofGit.carries(url)
      const of = new Map<string, Omit<RepositorySource, 'path'> | GitRefusal>()
      const givenIn = (repository: string): Pick<RepositorySource, 'given'> => {
        const given = givenFor?.(place.areaId, place.connection, repository)
        return given ? { given } : {}
      }
      for (const repository of repositories) of.set(repository, whyNotRepository(settings, repository) ?? { address: `${url}${at(system, repository).path}`, headers, ...(settings.ca !== undefined && { ca: settings.ca }), ...givenIn(repository) })
      return { kind: 'sources' as const, authorEmail: settings.author_email ?? USUAL_AUTHOR_EMAIL, of }
    }),
    branches: (place, repository, signal) => asked(place, signal, async (system) => {
      refused(whyNotRepository(system.settings, repository))
      const { mainBranch, refs } = await new Repository(system, repository, at(system, repository).path).branches()
      const tips = new Map([...refs].flatMap(([name, commit]) => (name.startsWith('refs/heads/') ? [[name.slice('refs/heads/'.length), commit] as const] : [])))
      return { kind: 'branches' as const, main: mainBranch, tips }
    }),
    pullRequest: (place, { repository, branch, number, commit, comments }, signal) => asked(place, signal, async (system) => {
      refused(whyNotRepository(system.settings, repository))
      const { host } = at(system, repository)
      if (!host) throw new CallFailure('refused', 'not_there', 'This server only keeps repositories. It has no pull requests, no comments and no checks.')
      const api = new Api(system, host.headers)
      const request = number !== null ? await host.pullRequest(api, repository, number) : (await host.pullRequests(api, repository, { branch, state: 'open', most: 10 })).find((one) => one.branch === branch) ?? null
      const checks = await host.checks(api, repository, { commit, number: request?.number ?? null, branch })
      const said = request && comments > 0 ? await host.comments(api, repository, request.number, comments) : { comments: [], hasOlder: false }
      return { kind: 'pull_request' as const, request, checks, ...said }
    }),
  }
}
