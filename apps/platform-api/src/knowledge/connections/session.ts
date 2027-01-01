/**
 * SRC-2 (#893): a signed-in connection, and every call it makes.
 *
 * `openSession` gives a connector (SRC-3, SRC-4) and the check one way to call: `request` signs the call, names our app
 * and its version and nothing about the customer in `User-Agent`, and goes through `safeFetch` with the hosts of the
 * connection's kind (`mayCall`), so a document system cannot send us to another place, a private address included.
 *
 * - SharePoint: the client credentials flow of Entra ID, with the app's secret or with an assertion signed by its
 *   certificate's key. The access token is kept in the session only, renewed five minutes before it ends, and once more
 *   when Graph refuses it.
 * - Confluence Cloud and Jira Cloud: the service account's token, at `api.atlassian.com/ex/<product>/<cloudId>`, the only
 *   address where a token with scopes works. The site's id is read from the site once.
 * - Confluence and Jira Data Center: a personal access token, at the base address. A Jira that a relay reaches (`config.relay`), and a
 *   Confluence that is published to through one, are asked through it, and the relay has the token (../../relay/tracker.ts).
 * - Google Drive (SRC-12): a service account signs a statement with its key, which Google changes for an access token that may
 *   read and nothing else. The token is kept and renewed as Microsoft's. The key file names an address to sign in at; ours is
 *   fixed. Google says with a 403 that we ask too often, and that its interface is turned off: the answer's `reason` tells.
 * - Azure DevOps (JSY-4): an app of Entra ID like SharePoint's, whose rights are its access in Azure DevOps, or a personal
 *   access token. A sign-in that is not good is not always a 401 there: a redirect to the sign-in page and the page itself
 *   (203) say it too. It also asks to wait with answers that worked: the next calls wait for a short time, and after some
 *   more that finish what was begun the caller has to come back.
 * - GitHub: a fine-grained personal access token. A 403 there also says that we ask too often, in two ways: nothing is left of
 *   the hour (`x-ratelimit-remaining`), or too much came at once (`retry-after`); and that the organisation wants its own
 *   sign-in for the token (`x-github-sso`).
 * - GitLab: an access token of a person, a group or a project. A 403 with `insufficient_scope` is a scope that it lacks.
 * - Linear: an app of the customer's signs in by itself (client credentials) and gets a token of 30 days, or a person's own key goes into the header as it is.
 *   **An app that asks for other scopes loses the tokens it had**, so one that reads for the connection and writes for a project asks
 *   for the same each time (`writerClientId`). What goes wrong is in the answer's `errors`, also with a 400.
 * - Figma: a personal access token in a header of its own (`X-Figma-Token`). A token that is wrong, has ended or lacks a
 *   scope is a 403 there, told apart by its words.
 *
 * - Notion (SRC-12): the token of an internal connection of the customer's workspace, and the version of the interface that
 *   our calls were written for. A 403 there is a capability that the connection lacks; what was not shared with it is a 404.
 *
 * - A relay (SRC-10): nothing is called from here, so its session refuses each call. What is asked of it goes as an order
 *   (../../relay/service.ts).
 * - Slack (SRC-13): the bot token of an app in the workspace. Slack answers 200 to nearly everything and says in the answer whether it
 *   worked (`ok`, `error`), so each answer is looked at. What is about a channel, a thread or a dialog is the caller's to read.
 *
 * - Microsoft Teams (SRC-13): the app of the customer's bot, signed in to Graph as SharePoint's is. Its rights are given in each team,
 *   so no token names them. One thing is asked of Microsoft's Bot Connector: which team in Graph a team in a message is.
 *
 * - An MCP server: the token of one account, in the header that the server asks for, or none where anybody may read. What is said to it
 *   is the MCP client's (../systems/client.ts).
 *
 * What goes wrong is a `ConnectionProblem`: a word and our own sentence, never the answer's text, which can hold names.
 * The credential is in no message, and nothing here logs.
 */
import { createHash, X509Certificate, type KeyObject } from 'node:crypto'
import { googleReasonOf } from '@nexgile/document-systems/google-drives'
import type { SignedFor } from '@nexgile/document-systems/session'
import { KNOWLEDGE_CONNECTION_RIGHTS, type KnowledgeConnectionKind } from '@nexgile/platform-client'
import { importPKCS8, SignJWT } from 'jose'
import { setTimeout as sleep } from 'node:timers/promises'
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeResponse } from '../../http/safe-fetch.ts'
import { trackerProblemOf } from '../../relay/tracker.ts'
import { AZURE_DEVOPS_SCOPE } from '../../modules/git/azure-devops/names.ts'
import { AzurePace } from '../../modules/git/azure-devops/pace.ts'
import { ATLASSIAN_API_HOST, BOT_CONNECTOR_HOST, BOT_CONNECTOR_SCOPE, BusyProblem, type ConnectionConfig, type ConnectionCredential, ConnectionProblem, FIGMA_API_HOST, githubApi, GOOGLE_ADMIN_HOST, GOOGLE_API_HOST, GOOGLE_LOGIN_HOST, GOOGLE_MEET_HOST, GRAPH_HOST, GRAPH_SCOPE, isAtlassian, isCloud, LINEAR_API_HOST, mayCall, MICROSOFT_LOGIN_HOST, NOTION_API_HOST, NOTION_VERSION, productOf, rsaKeyOf, type ServiceAccount, SLACK_API_HOST, ZOOM_API_HOST } from './kinds.ts'

/** How calls leave: tests and the local stack send the made-up hosts to a fake. */
export type FetchRules = Pick<SafeFetchOptions, 'resolve' | 'fetch' | 'timeoutMs' | 'via'>

export interface SessionOptions {
  /** The service's version, for `User-Agent`. */
  version: string
  now(): number
  signal?: AbortSignal
  rules?: FetchRules
}

export { googleReasonOf, type SignedFor }

export type SessionRequest = Pick<SafeFetchOptions, 'method' | 'headers' | 'body' | 'timeoutMs' | 'maxBytes' | 'readBody' | 'stream' | 'maxRedirects' | 'signal'> & {
  /** An address that carries its own right, such as an upload's: the token is not sent to it. */
  unsigned?: boolean
  /**
   * SRC-6.3, for who may read a file. `site`: a full address on the host of a chosen site, signed for SharePoint's own
   * service, which takes it only from an app with a certificate. `organisation`: one of Atlassian's organisation, signed
   * with its key. `members`, `users`: one of Google's Directory API, signed for reading who is in a group, or who the users
   * of the company are, and nothing else. A connection works without any of them: what is refused is `rights_missing`, and no
   * problem of the connection. `bot`: one of Microsoft's Bot Connector, for the app of a bot in Teams, which signs in there as it does
   * at Graph.
   */
  signedFor?: SignedFor
}

export interface ConnectionSession {
  readonly kind: KnowledgeConnectionKind
  readonly config: ConnectionConfig
  /** Whether it has a key of the Atlassian organisation (`signedFor`). */
  readonly organisationKey: boolean
  /** Signs in where that is a call of its own; throws the problem. `request` does it when it is needed. */
  signIn(): Promise<void>
  /**
   * SharePoint and Teams, once signed in: the app's permissions, which Entra ID writes into the token (`roles`). Null when the
   * token does not say, and for the others, whose tokens do not tell.
   */
  granted(): string[] | null
  /** The same for the id of the tenant (`tid`). */
  tenantId(): string | null
  /**
   * The answer to a path below Graph's `/v1.0`, Drive's `/v3`, Figma's, GitHub's (whose GraphQL is `/graphql`), Notion's or Slack's API or the base address of Confluence, Jira, Azure DevOps or GitLab, or to a full address on a host of the
   * connection. A refused sign-in, a host that cannot be reached and a server error are problems; any other status is the
   * caller's to read.
   */
  request(path: string, init?: SessionRequest): Promise<SafeResponse>
}

const TOKEN_EARLY_MS = 5 * 60_000
const ASSERTION_SECONDS = 600

/** Azure DevOps: how long the calls of a session wait in all, and how many more it makes when it is asked to wait longer than that. */
const PATIENCE_MS = 10_000
const CALLS_TO_FINISH = 20
/** What each identity was asked to wait, for every session of this process. */
const AZURE_PACE = new AzurePace()

/** `ISV|<company>|<app>/<version>` is the form Microsoft asks for; it is as good for the others. */
export const userAgentOf = (version: string): string => `ISV|Nexgile|Specs/${version.replace(/[^A-Za-z0-9.+_-]/g, '').slice(0, 40) || '0'}`

/** The detail of a problem: the answer was longer than the caller reads. A smaller page may fit. */
export const TOO_LARGE = 'too_large'

/** A failed call as the problem it is. */
export function problemOf(err: unknown): ConnectionProblem {
  if (err instanceof ConnectionProblem) return err
  if (err instanceof SafeFetchError) {
    if (err.reason === 'address_blocked') return new ConnectionProblem('address_private', `The address leads to a network we may not call (${err.detail}).`, err.detail)
    if (err.reason === 'dns_failed') return new ConnectionProblem('address_unknown', 'The address does not exist.')
    if (err.reason === 'scheme' || err.reason === 'userinfo' || err.reason === 'invalid_url' || err.reason === 'host_not_allowed') return new ConnectionProblem('address_invalid', 'The address may not be called.')
    if (err.reason === 'redirect') return new ConnectionProblem('address_invalid', 'The address sends us on to another one. Give the address it leads to.')
    return new ConnectionProblem('unreachable', err.reason === 'timeout' ? 'The document system did not answer in time.' : 'The document system could not be reached.', err.reason === 'too_large' ? TOO_LARGE : undefined)
  }
  throw err
}

const jsonOf = (res: SafeResponse): Record<string, unknown> => {
  try {
    const value = res.json()
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

// ── certificates ─────────────────────────────────────────────────────────────

export interface ReadCertificate {
  thumbprint: string
  key: KeyObject
  expiresAt: Date
}

/** The certificate and its key, checked before anything is stored: both readable, RSA (the only kind Entra ID takes for an app), and a pair. */
export function readCertificate(credential: { certificate: string; privateKey: string }): ReadCertificate {
  let certificate: X509Certificate
  try {
    certificate = new X509Certificate(credential.certificate)
  } catch {
    throw new ConnectionProblem('certificate_invalid', 'The certificate cannot be read. Give it as text that starts with -----BEGIN CERTIFICATE-----.')
  }
  const key = rsaKeyOf(credential.privateKey)
  if (!certificate.checkPrivateKey(key)) throw new ConnectionProblem('key_mismatch', 'The private key does not belong to the certificate.')
  return { thumbprint: createHash('sha256').update(certificate.raw).digest('base64url'), key, expiresAt: new Date(certificate.validTo) }
}

/** The signed statement that stands in for a secret, as Microsoft describes it (PS256, `x5t#S256`). */
export async function assertionOf(credential: { certificate: string; privateKey: string }, clientId: string, audience: string, now: number): Promise<string> {
  const { thumbprint, key } = readCertificate(credential)
  const at = Math.floor(now / 1000)
  return new SignJWT({})
    .setProtectedHeader({ alg: 'PS256', typ: 'JWT', 'x5t#S256': thumbprint })
    .setAudience(audience)
    .setIssuer(clientId)
    .setSubject(clientId)
    .setJti(crypto.randomUUID())
    .setIssuedAt(at)
    .setNotBefore(at)
    .setExpirationTime(at + ASSERTION_SECONDS)
    .sign(await importPKCS8(key.export({ type: 'pkcs8', format: 'pem' }) as string, 'PS256'))
}

// ── Google ───────────────────────────────────────────────────────────────────

const GOOGLE_TOKEN = `https://${GOOGLE_LOGIN_HOST}/token`
/** What a token is asked for: each opens one thing. */
const GOOGLE_SCOPES = {
  drive: KNOWLEDGE_CONNECTION_RIGHTS.google_drive.join(' '),
  members: 'https://www.googleapis.com/auth/admin.directory.group.member.readonly',
  users: 'https://www.googleapis.com/auth/admin.directory.user.readonly',
} as const

/** What a service account signs to get a token, as Google describes it (RS256; an hour at most). */
async function googleStatement({ account, keyId, privateKey }: ServiceAccount, scope: string, now: number): Promise<string> {
  const at = Math.floor(now / 1000)
  return new SignJWT({ scope })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', ...(keyId ? { kid: keyId } : {}) })
    .setIssuer(account)
    .setAudience(GOOGLE_TOKEN)
    .setIssuedAt(at)
    .setExpirationTime(at + ASSERTION_SECONDS)
    .sign(await importPKCS8(rsaKeyOf(privateKey).export({ type: 'pkcs8', format: 'pem' }) as string, 'RS256'))
}

/** Google's words for a refused sign-in (https://developers.google.com/identity/protocols/oauth2/service-account#error-codes). */
export function googleSignInProblem(res: SafeResponse): ConnectionProblem {
  if (res.status === 429) return new BusyProblem('too_many_requests', 'Google asks us to wait before we sign in again.', retryAfterOf(res))
  if (res.status === 503) return new BusyProblem('unreachable', 'Google could not answer the sign-in.', retryAfterOf(res))
  if (res.status >= 500) return new ConnectionProblem('unreachable', 'Google could not answer the sign-in.')
  const { error } = jsonOf(res)
  if (error === 'admin_policy_enforced' || error === 'org_internal' || error === 'access_denied') return new ConnectionProblem('policy_blocked', "A rule of the customer's Google administrator refuses the service account.")
  return new ConnectionProblem('credential_refused', 'Google refused the key. It was deleted or turned off, or its service account was.')
}

const GOOGLE_BUSY = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded', 'RATE_LIMIT_EXCEEDED'])

/** Google says it with a 403, too. */
const googleBusy = (res: SafeResponse): BusyProblem | null => (GOOGLE_BUSY.has(googleReasonOf(res) ?? '') ? new BusyProblem('too_many_requests', 'Google asks us to wait.', retryAfterOf(res)) : null)
/** The API that was called is not turned on in the service account's own project. */
export const isGoogleApiOff = (res: SafeResponse): boolean => ['accessNotConfigured', 'SERVICE_DISABLED'].includes(googleReasonOf(res) ?? '')

/** What a 403 of Drive says of the connection; null when it is about a drive or a file. */
function googleRefusal(res: SafeResponse): ConnectionProblem | null {
  const reason = googleReasonOf(res) ?? ''
  const busy = googleBusy(res)
  if (busy) return busy
  if (isGoogleApiOff(res)) return new ConnectionProblem('api_disabled', "The Google Drive API is not turned on in the service account's project.")
  if (reason === 'domainPolicy') return new ConnectionProblem('policy_blocked', "A rule of the customer's Google administrator keeps programs out of Drive.")
  if (reason === 'insufficientPermissions' || reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') return new ConnectionProblem('rights_missing', 'The sign-in lacks the right to read Drive.', undefined, KNOWLEDGE_CONNECTION_RIGHTS.google_drive)
  return null
}

// ── the sign-in of Entra ID ──────────────────────────────────────────────────

const retryAfterOf = (res: SafeResponse): string | null => res.headers.get('retry-after')?.slice(0, 40) ?? null

/** Entra ID's error numbers (https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes); any other is a refused credential. */
export function signInProblem(res: SafeResponse): ConnectionProblem {
  if (res.status === 429) return new BusyProblem('too_many_requests', 'Microsoft asks us to wait before we sign in again.', retryAfterOf(res))
  if (res.status === 503) return new BusyProblem('unreachable', 'Microsoft could not answer the sign-in.', retryAfterOf(res))
  if (res.status >= 500) return new ConnectionProblem('unreachable', 'Microsoft could not answer the sign-in.')
  const numbers = new Set(Array.isArray(jsonOf(res).error_codes) ? (jsonOf(res).error_codes as unknown[]) : [])
  const any = (...codes: number[]) => codes.some((c) => numbers.has(c))
  if (any(90002)) return new ConnectionProblem('tenant_unknown', 'Microsoft knows no tenant with this id or name.')
  if (any(700016, 7000112, 7000229)) return new ConnectionProblem('app_unknown', 'This tenant has no app with this id, nobody has given the app its permission there yet, or the app is turned off.')
  if (any(7000222)) return new ConnectionProblem('credential_expired', "The app's secret has expired.")
  if (any(700027, 700030)) return new ConnectionProblem('certificate_unknown', 'The certificate is not the one that was uploaded to the app.')
  return new ConnectionProblem('credential_refused', "Microsoft refused the app's credential.")
}

// ── Linear ───────────────────────────────────────────────────────────────────

/** What an app needs to change issues, and besides that to be somebody whom people can give an issue to or mention (https://linear.app/developers/agents). */
const LINEAR_WRITING = ['read', 'write'] as const
export const LINEAR_WRITER_SCOPES = [...LINEAR_WRITING, 'app:assignable', 'app:mentionable'] as const

/** Whether one of the errors in an answer of Linear has this code. */
export function saysLinear(res: SafeResponse, code: string): boolean {
  const { errors } = jsonOf(res)
  return Array.isArray(errors) && errors.some((e: { extensions?: { code?: unknown } } | null) => e?.extensions?.code === code)
}

/** Linear's words for a refused sign-in of an app (https://linear.app/developers/oauth-2-0-authentication#client-credentials-tokens). */
export function linearSignInProblem(res: SafeResponse): ConnectionProblem {
  if (res.status === 429) return new BusyProblem('too_many_requests', 'Linear asks us to wait before we sign in again.', retryAfterOf(res))
  if (res.status === 503) return new BusyProblem('unreachable', 'Linear could not answer the sign-in.', retryAfterOf(res))
  if (res.status >= 500) return new ConnectionProblem('unreachable', 'Linear could not answer the sign-in.')
  const { error, error_description: why } = jsonOf(res)
  if (error === 'unauthorized_client' || error === 'unsupported_grant_type' || (typeof why === 'string' && /client_credentials/i.test(why))) return new ConnectionProblem('client_credentials_off', 'The app may not sign in by itself. Turn on client credentials tokens in its settings in Linear.')
  if (error === 'invalid_scope') return new ConnectionProblem('rights_missing', 'The app may not ask for a right that is needed.', undefined, KNOWLEDGE_CONNECTION_RIGHTS.linear)
  return new ConnectionProblem('credential_refused', "Linear refused the app's id or its secret.")
}

/** SRC-10: what a relay reads is asked of it as an order; from here nothing is called. */
const relaySession = (config: ConnectionConfig): ConnectionSession => ({
  kind: 'relay',
  config,
  organisationKey: false,
  async signIn() {},
  granted: () => null,
  tenantId: () => null,
  async request() {
    throw new ConnectionProblem('address_invalid', 'A relay is not called from here.')
  },
})

// ── Slack ────────────────────────────────────────────────────────────────────

/** Slack's words for a token that is not good (https://docs.slack.dev/reference/methods/auth.test), and for a rule of the workspace that keeps it out. */
const SLACK_REFUSED = new Set(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'not_allowed_token_type'])
const SLACK_BLOCKED = new Set(['team_access_not_granted', 'org_login_required', 'ekm_access_denied', 'access_denied', 'accesslimited', 'two_factor_setup_required'])
const SLACK_DOWN = new Set(['internal_error', 'fatal_error', 'service_unavailable', 'request_timeout', 'team_added_to_org'])

/** What an answer of Slack says of the connection; null when it worked, or when it is about what was asked for. */
export function slackRefusal(res: SafeResponse): ConnectionProblem | null {
  const { ok, error, needed } = jsonOf(res)
  if (ok !== false || typeof error !== 'string') return null
  if (SLACK_REFUSED.has(error)) return new ConnectionProblem('credential_refused', 'Slack refused the token. It was revoked, or the app was removed from the workspace.')
  if (SLACK_BLOCKED.has(error)) return new ConnectionProblem('policy_blocked', "A rule of the workspace's administrator keeps the app out.")
  if (SLACK_DOWN.has(error)) return new ConnectionProblem('unreachable', 'Slack could not answer.')
  if (error === 'ratelimited') return new BusyProblem('too_many_requests', 'Slack asks us to wait.', retryAfterOf(res))
  if (error !== 'missing_scope') return null
  const rights = typeof needed === 'string' ? needed.split(',').map((s) => s.trim()).filter((s) => /^[\w.:-]{1,60}$/.test(s)).slice(0, 10) : []
  return new ConnectionProblem('rights_missing', 'The token lacks a right that is needed.', undefined, rights)
}

export function openSession(kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential, opts: SessionOptions): ConnectionSession {
  if (kind === 'relay') return relaySession(config)
  const allowHost = (host: string) => mayCall(kind, config, host)
  const agent = userAgentOf(opts.version)
  const azure = kind === 'azure_devops'
  /** The header that a token of its own goes in. */
  const signedIn = kind === 'figma' ? 'x-figma-token' : kind === 'mcp' && 'token' in credential && credential.header ? credential.header.toLowerCase() : 'authorization'
  const linear = kind === 'linear'
  /** What an app is asked for in Linear: what the connection may do, and all that an agent needs where the same app writes too. */
  const linearScopes = (): readonly string[] => ('secret' in credential && (credential.clientId !== undefined || (config.clientId !== undefined && config.clientId === config.writerClientId)) ? LINEAR_WRITER_SCOPES : KNOWLEDGE_CONNECTION_RIGHTS.linear)
  const azureRefused = () => new ConnectionProblem('credential_refused', 'token' in credential ? 'Azure DevOps refused the token.' : 'Azure DevOps refused the app. It is not a user of the organisation, or was removed from it.')
  /** One call as it leaves, signed by `signature` unless that is null. */
  const send = async (address: string, init: SessionRequest, signature: string | null): Promise<SafeResponse> => {
    const signals = [opts.signal, init.signal].filter((s): s is AbortSignal => s !== undefined)
    try {
      return await safeFetch(address, {
        out: 'sources',
        ...opts.rules,
        ...init,
        // Azure DevOps then refuses a call that is not signed in, and shows no page to sign in on
        headers: { accept: 'application/json', ...init.headers, 'user-agent': agent, ...(kind === 'notion' ? { 'notion-version': NOTION_VERSION } : {}), ...(azure ? { 'x-tfs-fedauthredirect': 'Suppress' } : {}), ...(signature ? { [signedIn]: signature } : {}) },
        allowHost,
        ...(signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}),
      })
    } catch (err) {
      if (azure && signature && err instanceof SafeFetchError && err.reason === 'redirect') throw azureRefused()
      throw (config.relay && trackerProblemOf(err, kind === 'confluence_datacenter' ? 'confluence' : 'jira')) || problemOf(err)
    }
  }

  /** By what each is for: its scope. */
  const tokens = new Map<string, { value: string; until: number }>()
  /** The apps of Microsoft that are asked at Graph. */
  const graph = kind === 'sharepoint' || kind === 'teams'
  const tokenSays = (): { roles?: unknown; tid?: unknown } | null => {
    if (!graph) return null
    try {
      return JSON.parse(Buffer.from(tokens.get(GRAPH_SCOPE)!.value.split('.')[1]!, 'base64url').toString()) as { roles?: unknown; tid?: unknown }
    } catch {
      return null
    }
  }
  const rolesOf = (roles: unknown): string[] | null => (roles === undefined ? [] : Array.isArray(roles) ? roles.filter((r): r is string => typeof r === 'string' && /^[\w.:-]{1,100}$/.test(r)).slice(0, 50) : null)
  /** Atlassian's Cloud: where the site's API is. */
  const gatewayOf = (cloudId: string) => `https://${ATLASSIAN_API_HOST}/ex/${kind === 'jira_cloud' ? `jira/${cloudId}` : `confluence/${cloudId}/wiki`}`
  let gateway: string | null = config.cloudId ? gatewayOf(config.cloudId) : null
  const product = isAtlassian(kind) ? productOf(kind) : { sharepoint: 'SharePoint', google_drive: 'Google Drive', notion: 'Notion', relay: 'Relay', figma: 'Figma', azure_devops: 'Azure DevOps', github_issues: 'GitHub', gitlab_issues: 'GitLab', slack: 'Slack', linear: 'Linear', teams: 'Microsoft Teams', mcp: 'The system', teams_meetings: 'Microsoft', zoom_meetings: 'Zoom', google_meet: 'Google' }[kind]

  async function microsoftToken(again: boolean, scope: string = azure ? AZURE_DEVOPS_SCOPE : GRAPH_SCOPE): Promise<string> {
    const known = tokens.get(scope)
    if (known && !again && known.until > opts.now()) return known.value
    if (!('secret' in credential || 'certificate' in credential)) throw new ConnectionProblem('credential_refused', 'This is not a credential of an app.')
    const { tenant = config.tenant!, clientId = config.clientId! } = credential
    const address = `https://${MICROSOFT_LOGIN_HOST}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`
    const form = new URLSearchParams({ client_id: clientId, scope, grant_type: 'client_credentials' })
    if ('secret' in credential) form.set('client_secret', credential.secret)
    else {
      form.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer')
      form.set('client_assertion', await assertionOf(credential, clientId, address, opts.now()))
    }
    const res = await send(address, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() }, null)
    const answer = jsonOf(res)
    if (res.status !== 200 || typeof answer.access_token !== 'string') throw signInProblem(res)
    return keepToken(scope, answer.access_token, answer.expires_in)
  }

  async function googleToken(again: boolean, scope: string = GOOGLE_SCOPES.drive): Promise<string> {
    const known = tokens.get(scope)
    if (known && !again && known.until > opts.now()) return known.value
    if (!('account' in credential)) throw new ConnectionProblem('credential_refused', 'This is not the key of a service account.')
    const form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: await googleStatement(credential, scope, opts.now()) })
    const res = await send(GOOGLE_TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() }, null)
    const answer = jsonOf(res)
    if (res.status !== 200 || typeof answer.access_token !== 'string') throw googleSignInProblem(res)
    return keepToken(scope, answer.access_token, answer.expires_in)
  }

  async function linearToken(again: boolean): Promise<string> {
    const wanted = linearScopes()
    const known = tokens.get(LINEAR_API_HOST)
    if (known && !again && known.until > opts.now()) return known.value
    if (!('secret' in credential)) throw new ConnectionProblem('credential_refused', 'This is not a credential of an app.')
    const ask = (scopes: readonly string[]) => {
      const form = new URLSearchParams({ grant_type: 'client_credentials', scope: scopes.join(','), client_id: credential.clientId ?? config.clientId!, client_secret: credential.secret })
      return send(`https://${LINEAR_API_HOST}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() }, null)
    }
    let res = await ask(wanted)
    // an app that nobody may give an issue to can write all the same
    if (res.status === 400 && jsonOf(res).error === 'invalid_scope' && wanted.length > LINEAR_WRITING.length) res = await ask(LINEAR_WRITING)
    const answer = jsonOf(res)
    if (res.status !== 200 || typeof answer.access_token !== 'string') throw linearSignInProblem(res)
    return keepToken(LINEAR_API_HOST, answer.access_token, answer.expires_in)
  }

  function keepToken(scope: string, value: string, expiresIn: unknown): string {
    const seconds = typeof expiresIn === 'number' ? expiresIn : 3600
    tokens.set(scope, { value, until: opts.now() + Math.max(60_000, seconds * 1000 - TOKEN_EARLY_MS) })
    return value
  }
  /** For those that give a token of an hour for what we sign in with; null for the others, whose token is the credential. */
  const signsIn = graph || (azure && !('token' in credential)) ? microsoftToken : kind === 'google_drive' ? googleToken : linear && !('token' in credential) ? linearToken : null

  /** The id of a Cloud site, which anybody may ask the site for. */
  async function findGateway(): Promise<string> {
    if (gateway) return gateway
    const res = await send(`${new URL(config.address!).origin}/_edge/tenant_info`, {}, null)
    if (res.status === 429 || res.status >= 500) throw statusProblem(res)
    const { cloudId } = jsonOf(res)
    if (res.status !== 200 || typeof cloudId !== 'string' || !/^[0-9a-f-]{36}$/i.test(cloudId)) throw new ConnectionProblem(kind === 'jira_cloud' ? 'not_jira' : 'not_confluence', `There is no ${product} Cloud site at this address.`)
    config.cloudId = cloudId.toLowerCase()
    return (gateway = gatewayOf(config.cloudId))
  }

  const statusProblem = (res: SafeResponse): ConnectionProblem => {
    if (res.status === 429) return new BusyProblem('too_many_requests', 'The document system asks us to wait.', retryAfterOf(res))
    const message = `The document system answered with an error (${res.status}).`
    // 529 is Notion's word for the same: it has too much to do, and says when to come again
    return res.status === 503 || res.status === 529 ? new BusyProblem('unreachable', message, retryAfterOf(res)) : new ConnectionProblem('unreachable', message)
  }

  const tokenHeader = (): string | null => {
    if (config.relay || (kind === 'mcp' && 'open' in credential)) return null
    if (!('token' in credential)) throw new ConnectionProblem('credential_refused', `This is not a token of ${product}.`)
    // Linear's own keys go without a word in front; what one of its apps has got from a person has one
    if (kind === 'figma' || signedIn !== 'authorization' || (linear && !credential.token.startsWith('lin_oauth_'))) return credential.token
    // the name before the colon says nothing there
    if (azure) return `Basic ${Buffer.from(`:${credential.token}`).toString('base64')}`
    return credential.email ? `Basic ${Buffer.from(`${credential.email}:${credential.token}`).toString('base64')}` : `Bearer ${credential.token}`
  }

  /** The token of a call that is not the document system's own (`signedFor`). */
  async function otherToken(signedFor: SignedFor, address: string): Promise<string> {
    const { hostname } = new URL(address)
    /** The same credential signs in to Graph, or to Drive: what is refused here is the right to this service alone. */
    const orMissing = (token: Promise<string>, words: string) =>
      token.catch((err: unknown) => {
        if (err instanceof ConnectionProblem && !(err instanceof BusyProblem) && err.code !== 'unreachable') throw new ConnectionProblem('rights_missing', words)
        throw err
      })
    if (signedFor === 'site') {
      if (kind !== 'sharepoint' || hostname === GRAPH_HOST || hostname === MICROSOFT_LOGIN_HOST || !allowHost(hostname)) throw new ConnectionProblem('address_invalid', 'The address may not be called.')
      return orMissing(microsoftToken(false, `https://${hostname}/.default`), 'The app may not ask SharePoint itself.')
    }
    if (signedFor === 'bot') {
      if (kind !== 'teams' || hostname !== BOT_CONNECTOR_HOST) throw new ConnectionProblem('address_invalid', 'The address may not be called.')
      // only the app of a bot gets a message to ask about: what is refused is its credential
      return microsoftToken(false, BOT_CONNECTOR_SCOPE)
    }
    if (signedFor !== 'organisation') {
      if (kind !== 'google_drive' || hostname !== GOOGLE_ADMIN_HOST) throw new ConnectionProblem('address_invalid', 'The address may not be called.')
      return orMissing(googleToken(false, GOOGLE_SCOPES[signedFor]), 'The service account may not ask who is in the company.')
    }
    // the key opens the whole organisation: it goes to Atlassian's own host and nowhere else
    if (!('token' in credential) || !credential.organisationKey || !isCloud(kind) || hostname !== ATLASSIAN_API_HOST) throw new ConnectionProblem('address_invalid', 'The address may not be called.')
    return credential.organisationKey
  }

  /** Linear says it with a 400, too. */
  const isSignedOut = (res: SafeResponse): boolean => res.status === 401 || (linear && res.status === 400 && saysLinear(res, 'AUTHENTICATION_ERROR'))

  /** What Atlassian's 401 means: Cloud says it also when the token is good and has not the scope. */
  const tokenRefused = (res: SafeResponse): ConnectionProblem =>
    kind === 'mcp' ? mcpRefusal() : isCloud(kind) && /scope does not match/i.test(res.text().slice(0, 2000)) ? new ConnectionProblem('rights_missing', 'The token lacks a right that is needed.') : new ConnectionProblem('credential_refused', `${product} refused the token.`)

  /** What Figma's 403 says of the token; null when it is about the file. */
  const figmaRefusal = (res: SafeResponse): ConnectionProblem | null => {
    const { err, message } = jsonOf(res)
    const words = String(err ?? message ?? '').slice(0, 2000)
    if (/scope/i.test(words)) return new ConnectionProblem('rights_missing', 'The token lacks a right that is needed.')
    return /token/i.test(words) ? new ConnectionProblem('credential_refused', 'Figma refused the token.') : null
  }

  /** Notion's 403: one of the connection's capabilities is off. What a page is about is a 404. */
  const notionRefusal = (res: SafeResponse): ConnectionProblem | null =>
    jsonOf(res).code === 'restricted_resource' ? new ConnectionProblem('rights_missing', 'The connection lacks a capability that is needed.', undefined, KNOWLEDGE_CONNECTION_RIGHTS.notion) : null

  /** GitHub's 403 when it is about the token or about how much is asked; null when it is about what was asked for. */
  const githubRefusal = (res: SafeResponse): ConnectionProblem | null => {
    const left = Number(res.headers.get('x-ratelimit-remaining') ?? Number.NaN)
    const until = Number(res.headers.get('x-ratelimit-reset') ?? Number.NaN)
    const after = retryAfterOf(res) ?? (left === 0 && Number.isFinite(until) ? String(Math.max(1, Math.ceil(until - opts.now() / 1000))) : null)
    if (after !== null || /rate limit/i.test(String(jsonOf(res).message ?? '').slice(0, 500))) return new BusyProblem('too_many_requests', 'GitHub asks us to wait.', after)
    return res.headers.has('x-github-sso') ? new ConnectionProblem('policy_blocked', "The organisation's single sign-on keeps the token out until its owner lets it in.") : null
  }

  /** GitLab's 403 for a token without the scope; what the account may not do there is a 403 too, or a 404. */
  const gitlabRefusal = (res: SafeResponse): ConnectionProblem | null =>
    jsonOf(res).error === 'insufficient_scope' ? new ConnectionProblem('rights_missing', 'The token lacks a right that is needed.', undefined, KNOWLEDGE_CONNECTION_RIGHTS.gitlab_issues) : null

  /** A system with an MCP server says with either that this account may not come in. */
  const mcpRefusal = (): ConnectionProblem =>
    'open' in credential ? new ConnectionProblem('credential_refused', 'The system wants a sign-in. Give it the token of an account that only reads.') : new ConnectionProblem('credential_refused', 'The system refused the token.')

  const API: Partial<Record<KnowledgeConnectionKind, string>> = { sharepoint: `https://${GRAPH_HOST}/v1.0`, teams: `https://${GRAPH_HOST}/v1.0`, google_drive: `https://${GOOGLE_API_HOST}/drive/v3`, figma: `https://${FIGMA_API_HOST}`, notion: `https://${NOTION_API_HOST}`, slack: `https://${SLACK_API_HOST}/api`, linear: `https://${LINEAR_API_HOST}`, teams_meetings: `https://${GRAPH_HOST}/v1.0`, zoom_meetings: `https://${ZOOM_API_HOST}/v2`, google_meet: `https://${GOOGLE_MEET_HOST}/v2` }
  /** Google's 403 about a person's meetings or calendar; null when it is about one of them. */
  const googleMeetRefusal = (res: SafeResponse): ConnectionProblem | null => {
    const busy = googleBusy(res)
    if (busy) return busy
    if (isGoogleApiOff(res)) return new ConnectionProblem('api_disabled', "The Google Meet API or the Google Calendar API is not turned on in the app's project.")
    const reason = googleReasonOf(res) ?? ''
    return reason === 'insufficientPermissions' || reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ? new ConnectionProblem('rights_missing', 'The sign-in lacks a right that is needed.', undefined, KNOWLEDGE_CONNECTION_RIGHTS.google_meet) : null
  }

  const REFUSALS: Partial<Record<KnowledgeConnectionKind, (res: SafeResponse) => ConnectionProblem | null>> = { google_meet: googleMeetRefusal, figma: figmaRefusal, github_issues: githubRefusal, gitlab_issues: gitlabRefusal, google_drive: googleRefusal, mcp: mcpRefusal, notion: notionRefusal, slack: slackRefusal }

  /** Whose calls Azure DevOps counts together. */
  const identity = azure ? createHash('sha256').update(JSON.stringify([config.address, 'token' in credential ? credential.token : [config.clientId, credential]])).digest('hex') : ''
  let patience = PATIENCE_MS
  let toFinish = CALLS_TO_FINISH
  async function azureTurn(signal: AbortSignal | undefined): Promise<void> {
    const until = AZURE_PACE.until(identity, opts.now())
    if (until === null) return
    const wait = until - opts.now()
    if (wait <= patience) {
      patience -= wait
      const signals = [opts.signal, signal].filter((s): s is AbortSignal => s !== undefined)
      await sleep(wait, undefined, signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}).catch(() => {
        throw new ConnectionProblem('unreachable', 'The call was given up while Azure DevOps asked us to wait.')
      })
      AZURE_PACE.waited(identity, until)
    } else if (--toFinish < 0) throw new BusyProblem('too_many_requests', 'Azure DevOps asks us to wait.', String(Math.ceil(wait / 1000)))
  }

  return {
    kind,
    config,
    organisationKey: 'token' in credential && credential.organisationKey !== undefined,
    async signIn() {
      if (signsIn) await signsIn(true)
      else if (isCloud(kind)) await findGateway()
    },
    granted() {
      const token = tokenSays()
      return token && rolesOf(token.roles)
    },
    tenantId() {
      const tid = tokenSays()?.tid
      return typeof tid === 'string' && /^[0-9a-f-]{36}$/i.test(tid) ? tid.toLowerCase() : null
    },
    async request(path, { unsigned = false, signedFor, ...init } = {}) {
      if (signedFor) {
        const res = await send(path, init, `Bearer ${await otherToken(signedFor, path)}`)
        if (res.status === 401) throw new ConnectionProblem('rights_missing', 'This credential may not ask that.')
        const busy = kind === 'google_drive' && res.status === 403 ? googleBusy(res) : null
        if (busy) throw busy
        if (res.status === 429 || res.status >= 500) throw statusProblem(res)
        return res
      }
      const github = kind === 'github_issues' ? githubApi(config.address!) : null
      const base = github?.rest ?? API[kind] ?? (isCloud(kind) ? await findGateway() : config.address!)
      const address = github && path === '/graphql' ? github.graphql : path.startsWith('/') ? `${base}${path}` : path
      if (azure) await azureTurn(init.signal)
      let res = await send(address, init, unsigned ? null : signsIn ? `Bearer ${await signsIn(false)}` : tokenHeader())
      // a token can end before its time: when the secret is changed, or the app's rights
      if (signsIn && !unsigned && isSignedOut(res)) res = await send(address, init, `Bearer ${await signsIn(true)}`)
      if (azure) {
        AZURE_PACE.note(identity, res, opts.now())
        if (res.status === 401 || res.status === 203) throw azureRefused()
      }
      if (isSignedOut(res) && !unsigned) throw signsIn ? new ConnectionProblem('credential_refused', graph ? "Microsoft Graph refused the app's sign-in." : linear ? "Linear refused the app's sign-in." : "Google Drive refused the service account's sign-in.") : tokenRefused(res)
      const refused = (res.status === 403 || kind === 'slack') && !unsigned ? REFUSALS[kind]?.(res) : null
      if (refused) throw refused
      if (res.status === 429 || res.status >= 500) throw statusProblem(res)
      return res
    },
  }
}
