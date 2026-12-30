/**
 * How the Runtime signs in to each document system. Read on 29 December 2026:
 * - Microsoft: `../../secrets/azure.ts`, for Graph and for the service of SharePoint itself, which takes no token that was got with a secret
 * - Google: https://developers.google.com/identity/protocols/oauth2/service-account
 * - Atlassian: https://support.atlassian.com/user-management/docs/understand-service-accounts and
 *   https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html
 * - Notion: https://developers.notion.com/reference/authentication
 */
import type { KeyObject, X509Certificate } from 'node:crypto' // gitleaks:allow: the names of two types, not a secret (OPS-05)
import { GRAPH_HOST } from '@nexgile/document-systems/hosts'
import { z } from 'zod'
import { isHeaderValue } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { azureLogin } from '../../secrets/azure.ts'
import { type Certificate, certificateIn, checkFits, privateKeyIn, signedJwt, UnusableKey } from '../../secrets/keys.ts'
import type { SecretSource } from '../../secrets/local.ts'
import { Access, ask, inside } from '../../secrets/service.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import { SystemProblem } from '../../knowledge-sources/document-system.ts'
import { type DocumentSystemSettings, wayIntoSystem } from './settings.ts'

export interface SignInParts {
  fetch: Fetch
  now(): Date
  /** Tests: where a machine in Azure asks for its own identity. */
  machineAddress?: string
}

/** What stands in `authorization`. `service`: for whom; each system knows its own names. */
export interface SystemSignIn {
  header(service: string, refused?: string): Promise<string>
  /** A token of an hour, which can end before its time: then a new one is asked for. False: what was given is the credential itself. */
  isRenewed: boolean
}

export const GRAPH = `https://${GRAPH_HOST}`
export const LOGIN_OF_MICROSOFT = 'https://login.microsoftonline.com'
export const GOOGLE_LOGIN_HOST = 'oauth2.googleapis.com'
const GOOGLE_TOKEN = `https://${GOOGLE_LOGIN_HOST}/token`
/** What a token of Google is asked for: each opens one thing, and only for reading. */
export const GOOGLE_SCOPES = {
  drive: 'https://www.googleapis.com/auth/drive.readonly',
  members: 'https://www.googleapis.com/auth/admin.directory.group.member.readonly',
  users: 'https://www.googleapis.com/auth/admin.directory.user.readonly',
} as const
const STATEMENT_S = 600

// --- What is stored ------------------------------------------------------------------------------------------------------------

const partsIn = (secret: string): Record<string, unknown> => {
  try {
    const parts: unknown = JSON.parse(secret)
    return typeof parts === 'object' && parts !== null ? (parts as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
const textIn = (parts: Record<string, unknown>, name: string): string | undefined => (typeof parts[name] === 'string' && parts[name] !== '' ? parts[name] : undefined)
const unusable = (message: string): SystemProblem => new SystemProblem('credential_refused', message)

/** What people may see of the certificate of the app of SharePoint: the own one first. */
export const certificatesOfApp = (secret: string): X509Certificate[] => usableCertificate(secret).chain

/** The certificate of the app, with its key. */
function certificateOfApp(secret: string): { pem: string; password: string | undefined } {
  const parts = partsIn(secret)
  return { pem: textIn(parts, 'certificate') ?? secret, password: textIn(parts, 'certificate_password') }
}

const KeyFile = z.object({ type: z.literal('service_account'), client_email: z.string().max(254).regex(/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/i), private_key: z.string().min(1).max(8192), private_key_id: z.string().regex(/^[\w-]{1,200}$/).optional() })
interface ServiceAccount {
  account: string
  keyId: string | null
  key: KeyObject
}
/** The file that Google Cloud makes for a key. It names an address to sign in at, too: nobody goes there but to the one of Google. */
export function serviceAccountIn(secret: string): ServiceAccount {
  const file = KeyFile.safeParse(partsIn(secret))
  if (!file.success) throw unusable('This is not the key of a service account. Google Cloud makes it as a JSON file, and its whole text is needed.')
  const { client_email, private_key, private_key_id = null } = file.data
  try {
    const { key } = privateKeyIn(private_key)
    checkFits(key, 'RS256')
    return { account: client_email.toLowerCase(), keyId: private_key_id, key }
  } catch (error) {
    if (error instanceof UnusableKey) throw unusable(`The key in the file of the service account ${error.message}.`)
    throw error
  }
}

/** Of Confluence in the cloud: the token, and the key of the organisation when somebody has given one. */
export function tokensIn({ system }: Pick<DocumentSystemSettings, 'system'>, secret: string): { token: string; organisationKey: string | null } {
  const parts = system === 'confluence' ? partsIn(secret) : {}
  const [token, organisationKey] = [textIn(parts, 'token') ?? secret, textIn(parts, 'organisation_key') ?? null]
  for (const one of [token, organisationKey]) if (one !== null && !isHeaderValue(one)) throw unusable('The secret has a sign in it that cannot be sent.')
  return { token, organisationKey }
}

/** Whether what somebody gives can be used at all. Nobody is asked. Throws a `SystemProblem`. */
export function checkSecret(settings: DocumentSystemSettings, secret: string): void {
  const way = wayIntoSystem(settings.sign_in)
  if (way === 'key') serviceAccountIn(secret)
  else if (way === 'token') tokensIn(settings, secret)
  else if (way === 'secret' && !isHeaderValue(secret)) throw unusable('The secret has a sign in it that cannot be sent.')
  else if (way === 'certificate') usableCertificate(secret)
}
function usableCertificate(secret: string): Certificate {
  const { pem, password } = certificateOfApp(secret)
  try {
    checkFits(privateKeyIn(pem, password).key, 'PS256')
    return certificateIn(pem, { password })
  } catch (error) {
    if (error instanceof UnusableKey) throw unusable(`The certificate with its key ${error.message}.`)
    throw error
  }
}

// --- Signing in ----------------------------------------------------------------------------------------------------------------

/** What a service that gives tokens has said, as a problem of the connection. */
function problemOf(error: unknown): unknown {
  if (!(error instanceof SecretUnreadable)) return error
  return error.code === 'away' ? new SystemProblem('unreachable', error.message) : unusable(error.message)
}

/** One token for each service, kept while it holds. */
class Tokens implements SystemSignIn {
  readonly isRenewed = true
  private readonly kept = new Map<string, Access>()

  constructor(private readonly make: (service: string) => Access) {}

  async header(service: string, refused?: string): Promise<string> {
    let access = this.kept.get(service)
    if (!access) this.kept.set(service, (access = this.make(service)))
    try {
      return `Bearer ${await access.token(refused?.slice('Bearer '.length) ?? null)}`
    } catch (error) {
      throw problemOf(error)
    }
  }
}

function microsoft(settings: DocumentSystemSettings, secret: string | null, { fetch, now, machineAddress }: SignInParts): SystemSignIn {
  const { sign_in: signIn, tenant, client_id: clientId } = settings
  const way = wayIntoSystem(signIn)
  // what is stored for the connection stands in for a place of the settings file
  const [SECRET, PASSWORD] = [{ kept: '', part: 'secret' }, { kept: '', part: 'password' }]
  const { pem, password } = way === 'certificate' ? certificateOfApp(secret!) : { pem: secret, password: undefined }
  const own: SecretSource = { read: (place) => Promise.resolve('kept' in place && place.part === 'password' ? password! : pem!) }
  const access = way === 'machine' ? (typeof signIn === 'object' ? { identity: signIn.machine.identity } : ('machine' as const))
    : way === 'secret' ? { tenant: tenant!, clientId: clientId!, secret: SECRET }
    : { tenant: tenant!, clientId: clientId!, certificate: SECRET, ...(password !== undefined && { password: PASSWORD }) }
  const login = { access, signInAddress: LOGIN_OF_MICROSOFT, setting: 'sign_in', orOnPage: 'the page of this connection' } as Omit<Parameters<typeof azureLogin>[0], 'audience'>
  return new Tokens((audience) => azureLogin({ ...login, audience }, { fetch, own, now, ...(machineAddress !== undefined && { machineAddress }) }))
}

function google(secret: string, { fetch, now }: SignInParts): SystemSignIn {
  const { account, keyId, key } = serviceAccountIn(secret)
  const signIn = (scope: string) => async (): Promise<{ token: string; seconds: number }> => {
    const at = Math.floor(now().getTime() / 1000)
    const assertion = signedJwt('RS256', { alg: 'RS256', typ: 'JWT', ...(keyId !== null && { kid: keyId }) }, { scope, iss: account, aud: GOOGLE_TOKEN, iat: at, exp: at + STATEMENT_S }, key)
    const { status, body } = await ask(fetch, 'The sign-in of Google', GOOGLE_TOKEN, {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    })
    const token = inside(body, 'access_token')
    if (status === 200 && typeof token === 'string') return { token, seconds: Number(inside(body, 'expires_in')) || 3600 }
    // https://developers.google.com/identity/protocols/oauth2/service-account#error-codes
    if (['admin_policy_enforced', 'org_internal', 'access_denied'].includes(String(inside(body, 'error')))) throw new SystemProblem('policy_blocked', 'A rule of the administrator of Google Workspace refuses the service account.')
    throw unusable('Google refused the key. It was deleted or turned off, or its service account was.')
  }
  return new Tokens((scope) => new Access(signIn(scope), now))
}

/** A token that a person has made there. */
function byToken({ system, email }: DocumentSystemSettings, secret: string): SystemSignIn {
  const { token, organisationKey } = tokensIn({ system }, secret)
  const own = email === undefined ? `Bearer ${token}` : `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`
  return { isRenewed: false, header: (service) => Promise.resolve(service === ORGANISATION ? `Bearer ${organisationKey ?? ''}` : own) }
}
/** The key of the organisation at Atlassian opens more than one Confluence, so it goes to its own service only. */
export const ORGANISATION = 'organisation'

export function signInOf(settings: DocumentSystemSettings, secret: string | null, parts: SignInParts): SystemSignIn {
  if (wayIntoSystem(settings.sign_in) !== 'machine' && secret === null) throw new SystemProblem('no_secret', 'The connection has no secret yet. An administrator gives it on its page.')
  if (settings.system === 'sharepoint') return microsoft(settings, secret, parts)
  return settings.system === 'google_drive' ? google(secret!, parts) : byToken(settings, secret!)
}
