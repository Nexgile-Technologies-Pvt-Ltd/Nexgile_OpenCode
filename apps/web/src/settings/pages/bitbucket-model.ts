/**
 * The rules of a Bitbucket connection on the Git settings page (RPO-4, #973), without React: the form's fields and what is
 * wrong with them, the requests it makes, and the words for each refusal (`BITBUCKET_PROBLEMS`), which name what is missing
 * and who can give it. The address says which of the two products it is, and how much is connected: a workspace of Bitbucket
 * Cloud or a Bitbucket Data Center server, one of its projects, or one repository. The service reads it
 * (`modules/git/bitbucket/place.ts`); the form only finds what cannot be one.
 */
import type { CreateConnectionBody, GitInstallation } from '@nexgile/platform-client'
import type { FieldProblems } from '../components/use-checked-form'
import { endsProblem, secretProblem } from './connection-model'
import { hostRefusal, problemKeyOf, type HostRefusal } from './host-connection-model'
import { expiresAtOf } from './secret-rules'

export interface BitbucketForm {
  address: string
  token: string
  /** `yyyy-mm-dd`, or empty. */
  ends: string
}
export type BitbucketField = keyof BitbucketForm

export const FIELD_LABELS: Readonly<Record<BitbucketField, string>> = {
  address: 'web.settings.git.bitbucket.address',
  token: 'web.settings.git.bitbucket.token',
  ends: 'web.settings.connections.form.ends',
}

/** An empty form, or the one for a new token of the connection at `address`. */
export const bitbucketForm = (address = ''): BitbucketForm => ({ address, token: '', ends: '' })

/** Without what must not stay in memory once it was sent or the dialog closed. */
export const withoutToken = (form: BitbucketForm): BitbucketForm => ({ ...form, token: '' })

const CLOUD_HOST = 'bitbucket.org'
const SLUG = /^[a-z0-9_.-]{1,128}$/i
const PROJECT = /^~?[a-z0-9_.@-]{1,128}$/i
/** The pages of a server that name a project, below its address. */
const SERVER_PAGE = /\/(projects|users|scm)\/([^/]+)(?:\/(.*))?$/i

/** What an address names: `name` is how the page calls it, as a connection's `accountLogin` does. */
export interface BitbucketPlaceName {
  /** `bitbucket.org`, or a server of the customer's own. */
  host: string
  name: string
}

const isCloud = (place: Pick<BitbucketPlaceName, 'host'>): boolean => place.host === CLOUD_HOST

/** `contoso`, `contoso/SHOP` for a project, `contoso/shop` for a repository. */
function cloudName(path: string): string | null {
  const [workspace, second, third, key] = path.split('/').filter(Boolean)
  if (!workspace || !SLUG.test(workspace)) return null
  if (second === undefined) return workspace
  if (second === 'workspace') return third === 'projects' && key ? `${workspace}/${key.toUpperCase()}` : workspace
  const repository = second.replace(/\.git$/i, '')
  return SLUG.test(repository) ? `${workspace}/${repository}` : null
}

/** Its host, `SHOP` for a project, `SHOP/web` for a repository. */
function serverName({ host, pathname }: URL): string | null {
  const page = SERVER_PAGE.exec(pathname)
  if (!page) return host
  const [kind, below] = [page[1]!.toLowerCase(), page[3]?.split('/') ?? []]
  // a person's own project is `~name`, whose sign some browsers copy as `%7E`
  const key = `${kind === 'users' ? '~' : ''}${page[2]!.replace(/%7e/i, '~').replace(/%40/, '@')}`
  if (!PROJECT.test(key)) return null
  const project = key.startsWith('~') ? key : key.toUpperCase()
  const repository = kind === 'scm' ? below[0]?.replace(/\.git$/i, '') : below[0]?.toLowerCase() === 'repos' ? below[1] : undefined
  if (!repository) return project
  return SLUG.test(repository) ? `${project}/${repository}` : null
}

/** What an address at Bitbucket Cloud or at a server names; null when it cannot be one. */
export function placeAt(text: string): BitbucketPlaceName | null {
  const given = text.trim()
  if (!given || /\s/.test(given)) return null
  const of = (host: string, name: string | null) => (name === null ? null : { host, name })
  const ssh = /^(?:ssh:\/\/)?git@(?:ssh\.)?bitbucket\.org[:/](.+)$/i.exec(given)
  if (ssh) return of(CLOUD_HOST, cloudName(ssh[1]!))
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(given)
  const address = whole ? given : `https://${given}`
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  const host = url.hostname.replace(/^www\./, '')
  if (url.protocol !== 'https:' || url.password || host.endsWith(`.${CLOUD_HOST}`)) return null
  if (host === CLOUD_HOST) return url.port ? null : of(CLOUD_HOST, cloudName(url.pathname))
  // `contoso/web` is no address
  return whole || host.includes('.') ? of(url.host, serverName(url)) : null
}

/** Whether the address is at a server of the customer's own. */
export const isServerAddress = (address: string): boolean => {
  const place = placeAt(address)
  return place !== null && !isCloud(place)
}

/** The address of a connection as a person enters one: its `base_url` with the project or repository. */
export function addressOf({ accountLogin, accountType, connection }: Pick<GitInstallation, 'accountLogin' | 'accountType' | 'connection'>): string {
  if (!connection || connection.host === CLOUD_HOST) return `https://${CLOUD_HOST}/${accountLogin}`
  if (accountType === 'server') return connection.baseUrl
  const [project, repository] = accountLogin.split('/')
  return `${connection.baseUrl}/projects/${project}${repository ? `/repos/${repository}` : ''}`
}

/** Whether what the address names is one of these connections. */
export const isConnected = (place: BitbucketPlaceName, connected: ReadonlyArray<Pick<GitInstallation, 'accountLogin' | 'connection'>>): boolean =>
  connected.some(c => c.accountLogin.toLowerCase() === place.name.toLowerCase() && c.connection?.host === place.host)

/** What is wrong with the form before it is sent. */
export function bitbucketProblems(form: BitbucketForm, now: Date): FieldProblems<BitbucketField> {
  const out: FieldProblems<BitbucketField> = {}
  if (!form.address.trim()) out.address = { key: 'web.settings.git.bitbucket.addressMissing' }
  else if (!placeAt(form.address)) out.address = { key: 'web.settings.git.bitbucket.problem.addressInvalid' }
  const token = secretProblem(form.token, 'web.settings.connections.form.tokenMissing', TOKEN_MAX_CHARS)
  if (token) out.token = token
  const ends = endsProblem(form.ends, now)
  if (ends) out.ends = ends
  return out
}

/** As the server takes one. */
const TOKEN_MAX_CHARS = 512

export const tokenBody = (form: BitbucketForm) => ({ token: form.token.trim(), expiresAt: expiresAtOf(form.ends) })

export const connectBody = (form: BitbucketForm): CreateConnectionBody => ({
  provider: 'bitbucket',
  baseUrl: form.address.trim(),
  label: (placeAt(form.address)?.name ?? form.address.trim()).slice(0, 80),
  ...tokenBody(form),
})

// ── refusals ─────────────────────────────────────────────────────────────────

const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  address_invalid: 'web.settings.git.bitbucket.problem.addressInvalid',
  workspace_unknown: 'web.settings.git.bitbucket.problem.workspaceUnknown',
  project_unknown: 'web.settings.git.bitbucket.problem.projectUnknown',
  repository_unknown: 'web.settings.git.bitbucket.problem.repositoryUnknown',
  no_repository: 'web.settings.git.bitbucket.problem.noRepository',
  token_refused: 'web.settings.git.bitbucket.problem.tokenRefused',
  scope_missing: 'web.settings.git.bitbucket.problem.scopeMissing',
  not_bitbucket: 'web.settings.git.bitbucket.problem.notBitbucket',
  version_old: 'web.settings.git.bitbucket.problem.versionOld',
  token_for_repository: 'web.settings.git.bitbucket.problem.tokenForRepository',
  credential_expired: 'web.settings.git.bitbucket.problem.credentialExpired',
  too_large: 'web.settings.git.bitbucket.problem.tooLarge',
  // only a server of the customer's own has such an address, and the relay is how it is connected (HostConnectionDialog says so where the relay is not turned on)
  address_blocked: 'web.settings.git.host.problem.addressPrivate',
  too_many_requests: 'web.settings.git.bitbucket.problem.tooManyRequests',
  unreachable: 'web.settings.git.bitbucket.problem.unreachable',
}
export const bitbucketProblemKey = (reason: string | null): string => problemKeyOf(PROBLEM_KEYS, reason)

/** What says of the address that it is wrong says of a new token that it was made for another place: its form has no address. */
const NEW_TOKEN_KEYS: Readonly<Record<string, string>> = {
  ...PROBLEM_KEYS,
  ...Object.fromEntries(['workspace_unknown', 'project_unknown', 'repository_unknown', 'no_repository', 'token_for_repository'].map(reason => [reason, 'web.settings.git.bitbucket.problem.tokenElsewhere'])),
}

const FIELDS: Readonly<Record<string, BitbucketField>> = { baseUrl: 'address', token: 'token', expiresAt: 'ends' }

/**
 * The words for a refused connection or token; the ones about a field go under it. A new token's form has no address: what
 * the server says of it stands under the token. A server of the customer's own that does not answer is seldom down for a
 * few minutes: `address` tells it from Bitbucket Cloud.
 */
export function bitbucketRefusal(error: unknown, { replacing = false, address = '' }: { replacing?: boolean; address?: string } = {}): HostRefusal<BitbucketField> {
  const refusal = hostRefusal(error, replacing ? NEW_TOKEN_KEYS : PROBLEM_KEYS, (path) => {
    const field = Object.hasOwn(FIELDS, path) ? FIELDS[path]! : null
    return field === 'address' && replacing ? 'token' : field
  })
  return refusal.key === PROBLEM_KEYS.unreachable && isServerAddress(address) ? { ...refusal, key: 'web.settings.git.bitbucket.problem.serverUnreachable' } : refusal
}
