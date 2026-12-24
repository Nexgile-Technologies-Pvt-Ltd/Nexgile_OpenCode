/**
 * The rules of a GitLab connection and of one to another Git server on the Git settings page (PLT-06), without React: each
 * form's fields and what is wrong with them, the requests they make, and the words for each refusal (`GIT_HOST_PROBLEMS`),
 * which name what is missing and who can give it.
 *
 * GitLab is told by its address and lists the projects of the token itself. Another Git server lists nothing, so a person
 * enters the address each repository is cloned from; the server's own address is what these have in common.
 */
import type { CreateConnectionBody, RotateTokenBody } from '@nexgile/platform-client'
import type { FieldProblems } from '../components/use-checked-form'
import { secretProblem } from './connection-model'
import { hostRefusal, problemKeyOf, type HostRefusal } from './host-connection-model'
import type { FieldProblem } from './secret-rules'

/** As the server takes one. */
const TOKEN_MAX_CHARS = 512
const ADDRESS_MAX_CHARS = 2048
const USERNAME_MAX_CHARS = 100
/** Most repositories in one request, as the server takes them. */
export const REPOSITORIES_MAX = 50

const TOKEN_MISSING = 'web.settings.connections.form.tokenMissing'
const tokenProblem = (token: string): FieldProblem | null => secretProblem(token, TOKEN_MISSING, TOKEN_MAX_CHARS)

/** An address with HTTPS and nothing in it but the server and a path; one without `https://` gets it. */
function httpsUrl(text: string): URL | null {
  const given = text.trim()
  if (!given || given.length > ADDRESS_MAX_CHARS || /\s/.test(given)) return null
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(given)
  const address = whole ? given : `https://${given}`
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  // `acme/app` is no address
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && (whole || url.hostname.includes('.')) ? url : null
}

const withoutSlash = (path: string): string => path.replace(/\/+$/, '')

// ── GitLab ───────────────────────────────────────────────────────────────────

export interface GitLabForm {
  address: string
  token: string
}
export type GitLabField = keyof GitLabForm

export const GITLAB_LABELS: Readonly<Record<GitLabField, string>> = {
  address: 'web.settings.connections.form.address',
  token: 'web.settings.git.bitbucket.token',
}

const GITLAB_CLOUD = 'gitlab.com'
export const gitLabForm = (address = `https://${GITLAB_CLOUD}`): GitLabForm => ({ address, token: '' })

/** The address of the GitLab that is meant: a server of the customer's own may have a path, gitlab.com has none. Null when it cannot be one. */
export function gitLabAddress(text: string): string | null {
  const url = httpsUrl(text)
  if (!url) return null
  const host = url.host.replace(/^www\.(?=gitlab\.com$)/, '')
  return host === GITLAB_CLOUD ? `https://${GITLAB_CLOUD}` : `https://${host}${withoutSlash(url.pathname)}`
}

export function gitLabProblems(form: GitLabForm): FieldProblems<GitLabField> {
  const out: FieldProblems<GitLabField> = {}
  if (!form.address.trim()) out.address = { key: 'web.settings.connections.form.addressMissing' }
  else if (!gitLabAddress(form.address)) out.address = { key: 'web.settings.git.gitlab.problem.addressInvalid' }
  const token = tokenProblem(form.token)
  if (token) out.token = token
  return out
}

export const gitLabConnectBody = (form: GitLabForm): CreateConnectionBody => {
  const baseUrl = gitLabAddress(form.address) ?? form.address.trim()
  return { provider: 'gitlab', baseUrl, label: baseUrl.replace(/^https:\/\//, '').slice(0, 80), token: form.token.trim() }
}

// ── another Git server ───────────────────────────────────────────────────────

export interface GitServerForm {
  /** The address each repository is cloned from, one on a line. */
  repositories: string
  username: string
  token: string
}
export type GitServerField = keyof GitServerForm

export const GIT_SERVER_LABELS: Readonly<Record<GitServerField, string>> = {
  repositories: 'web.settings.git.server.repositories',
  username: 'web.settings.git.server.username',
  token: 'web.settings.git.server.token',
}

export const gitServerForm = (): GitServerForm => ({ repositories: '', username: '', token: '' })

const linesOf = (text: string): string[] => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)

/** What is wrong with the list of repositories. `host`: the server they must be on, for more of a connection; else that of the first. */
export function repositoriesProblem(text: string, host?: string): FieldProblem | null {
  const lines = linesOf(text)
  if (lines.length === 0) return { key: 'web.settings.git.server.repositoriesMissing' }
  if (lines.length > REPOSITORIES_MAX) return { key: 'web.settings.git.server.repositoriesTooMany', values: { max: REPOSITORIES_MAX } }
  let server = host
  for (const line of lines) {
    // copied from a clone, an address can have the sign-in in it, which is not repeated on the screen
    if (/^https:\/\/[^/\s]*@/i.test(line)) return { key: host ? 'web.settings.git.server.problem.repositoryHasSignInMore' : 'web.settings.git.server.problem.repositoryHasSignIn' }
    const url = httpsUrl(line)
    if (!url || withoutSlash(url.pathname).length < 2) return { key: 'web.settings.git.server.problem.repositoryInvalid', values: { url: line.slice(0, 200) } }
    server ??= url.host
    if (url.host !== server) return { key: 'web.settings.git.server.problem.otherServer', values: { url: line.slice(0, 200), host: server } }
  }
  return null
}

/** The addresses as the server takes them, each once. */
export const cloneUrlsOf = (text: string): string[] => [...new Set(linesOf(text).map(line => httpsUrl(line)?.href ?? line))]

/** `isNew`: a new connection, which needs the repositories and the user name; a new token takes the user name only when it is another. */
export function gitServerProblems(form: GitServerForm, isNew: boolean): FieldProblems<GitServerField> {
  const out: FieldProblems<GitServerField> = {}
  const repositories = isNew ? repositoriesProblem(form.repositories) : null
  if (repositories) out.repositories = repositories
  const username = form.username.trim()
  if (isNew && !username) out.username = { key: 'web.settings.git.server.usernameMissing' }
  else if (username.length > USERNAME_MAX_CHARS || /[\s:]/.test(username)) out.username = { key: 'web.settings.git.server.usernameInvalid' }
  const token = tokenProblem(form.token)
  if (token) out.token = token
  return out
}

export function gitServerConnectBody(form: GitServerForm): CreateConnectionBody {
  const cloneUrls = cloneUrlsOf(form.repositories)
  const { origin, host } = new URL(cloneUrls[0]!)
  return { provider: 'generic', baseUrl: origin, label: host.slice(0, 80), username: form.username.trim(), token: form.token.trim(), cloneUrls }
}

export const tokenBody = (form: { token: string; username?: string }): RotateTokenBody => ({ token: form.token.trim(), ...(form.username?.trim() ? { username: form.username.trim() } : {}) })

/** More repositories for a connection that has its token. */
export interface RepositoriesForm {
  repositories: string
}
export const REPOSITORIES_LABELS = { repositories: GIT_SERVER_LABELS.repositories } as const
export const addRepositoriesBody = (form: RepositoriesForm): { cloneUrls: string[] } => ({ cloneUrls: cloneUrlsOf(form.repositories) })

/** Without what must not stay in memory once it was sent or the dialog closed. */
export const withoutToken = <F extends { token: string }>(form: F): F => ({ ...form, token: '' })

// ── refusals ─────────────────────────────────────────────────────────────────

const SHARED = {
  address_unknown: 'web.settings.connections.problem.addressUnknown',
  address_blocked: 'web.settings.git.host.problem.addressPrivate',
  redirect: 'web.settings.git.host.problem.redirect',
  too_many_requests: 'web.settings.git.host.problem.tooManyRequests',
  unreachable: 'web.settings.git.host.problem.unreachable',
} as const

const GITLAB_PROBLEMS: Readonly<Record<string, string>> = {
  ...SHARED,
  address_invalid: 'web.settings.git.gitlab.problem.addressInvalid',
  not_gitlab: 'web.settings.git.gitlab.problem.notGitLab',
  token_refused: 'web.settings.git.gitlab.problem.tokenRefused',
  scope_missing: 'web.settings.git.gitlab.problem.scopeMissing',
  personal_token: 'web.settings.git.gitlab.problem.personalToken',
  no_project: 'web.settings.git.gitlab.problem.noProject',
  other_target: 'web.settings.git.gitlab.problem.otherTarget',
  already_connected: 'web.settings.git.gitlab.problem.alreadyConnected',
}
const GIT_SERVER_PROBLEMS: Readonly<Record<string, string>> = {
  ...SHARED,
  address_invalid: 'web.settings.connections.problem.addressInvalid',
  token_refused: 'web.settings.git.server.problem.tokenRefused',
  username_missing: 'web.settings.git.server.usernameMissing',
  repository_invalid: 'web.settings.git.server.problem.repositoryInvalid',
  repository_unknown: 'web.settings.git.server.problem.repositoryUnknown',
  not_git: 'web.settings.git.server.problem.notGit',
  already_connected: 'web.settings.git.server.problem.alreadyConnected',
}
export const gitLabProblemKey = (reason: string | null): string => problemKeyOf(GITLAB_PROBLEMS, reason)
export const gitServerProblemKey = (reason: string | null): string => problemKeyOf(GIT_SERVER_PROBLEMS, reason)

/** The words for a refused connection or token. A new token's form has no address: what the server says of it stands under the token. */
export const gitLabRefusal = (error: unknown, replacing = false): HostRefusal<GitLabField> =>
  hostRefusal(error, GITLAB_PROBLEMS, path => (path === 'token' || (path === 'baseUrl' && replacing) ? 'token' : path === 'baseUrl' ? 'address' : null))

/** The same of another Git server. The address of the server is that of its repositories; a new token has neither. */
export const gitServerRefusal = (error: unknown, replacing = false): HostRefusal<GitServerField> =>
  hostRefusal(error, GIT_SERVER_PROBLEMS, (path) => {
    if (path === 'token' || path === 'username') return path
    return path === 'baseUrl' || path.startsWith('cloneUrls') ? (replacing ? 'token' : 'repositories') : null
  })

/** For more repositories, the token is the connection's: what is wrong with it stands under the only field there is. */
export const repositoriesRefusal = (error: unknown): HostRefusal<'repositories'> => hostRefusal(error, GIT_SERVER_PROBLEMS, path => (/^(cloneUrls|baseUrl|token)\b/.test(path) ? 'repositories' : null))
