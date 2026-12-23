/**
 * RPO-3.1 (#970): what an Azure DevOps connection signs in with, and the access tokens a service principal gets for it.
 *
 * A service principal of the customer's Microsoft Entra tenant signs in as an application (the client credentials flow)
 * with its certificate or its client secret, as a SharePoint connection does (SRC-2): the signed statement, the checks of
 * a certificate and the meaning of Entra's error numbers are that module's. The access token is for Azure DevOps, lasts
 * about an hour, is kept in this process only until five minutes before it ends, and is never stored or logged. A
 * personal access token is sent as it is.
 */
import { createHash, X509Certificate } from 'node:crypto'
import type { AzureDevOpsProblem, AzureDevOpsSignIn } from '@nexgile/platform-client'
import { safeFetch, type SafeResponse } from '../../../http/safe-fetch.ts'
import { MICROSOFT_LOGIN_HOST } from '../../../knowledge/connections/kinds.ts'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import { assertionOf, readCertificate, signInProblem } from '../../../knowledge/connections/session.ts'
import type { FetchRules } from '../gitlab.ts'

/** Azure DevOps as Entra knows it (https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/service-principal-managed-identity). */
export const AZURE_DEVOPS_SCOPE = 'https://app.vssps.visualstudio.com/.default'
/** Entra takes RSA keys from this size on for an application. */
export const CERTIFICATE_KEY_BITS_MIN = 2048
const TOKEN_EARLY_MS = 5 * 60_000

export interface EntraPrincipal {
  tenant: string
  clientId: string
  proof: { secret: string } | { certificate: string; privateKey: string }
}
export type AzureCredential = { token: string } | EntraPrincipal

export const isPrincipal = (credential: AzureCredential): credential is EntraPrincipal => 'proof' in credential

/** The part of the sign-in that a problem is about, as `signIn.<field>` of the request. */
export type SignInField = 'tenant' | 'clientId' | 'secret' | 'certificate' | 'privateKey' | 'token'

/** The sign-in did not work, and why; the message is ours and holds nothing of the credential. */
export class AzureSignInError extends Error {
  override readonly name = 'AzureSignInError'
  constructor(
    readonly problem: AzureDevOpsProblem,
    readonly field: SignInField,
    message: string,
  ) {
    super(message)
  }
}

/** Microsoft did not answer the sign-in, or asks to wait: nothing is known about the credential. */
export class AzureSignInUnavailableError extends Error {
  override readonly name = 'AzureSignInUnavailableError'
  constructor(
    message: string,
    readonly retryAfterSeconds: number | null,
  ) {
    super(message)
  }
}

const FIELD_OF: Readonly<Record<string, SignInField>> = { tenant_unknown: 'tenant', app_unknown: 'clientId', certificate_unknown: 'certificate', certificate_invalid: 'certificate', key_invalid: 'privateKey', key_mismatch: 'privateKey' }

/** Entra's numbers that only this sign-in meets; the others are read by `signInProblem`. */
const OWN_NUMBERS: ReadonlyArray<{ numbers: readonly number[]; problem: AzureDevOpsProblem; field: SignInField; message: string }> = [
  { numbers: [53003, 53000, 530003], problem: 'sign_in_blocked', field: 'clientId', message: 'A Conditional Access policy of the tenant blocks this sign-in. An administrator of Microsoft Entra ID must allow it for the application.' },
  { numbers: [500011, 500014], problem: 'not_in_tenant', field: 'tenant', message: 'Azure DevOps is not set up in this tenant. Give the tenant that the Azure DevOps organisation is connected to.' },
]

const jsonOf = (res: SafeResponse): Record<string, unknown> => {
  try {
    const value = res.json()
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Seconds to wait from a `Retry-After` header (seconds or a date), or null. */
export function retryAfterSecondsOf(value: string | null, now: number): number | null {
  if (value === null) return null
  const text = value.trim()
  if (/^\d{1,9}(?:\.\d+)?$/.test(text)) return Math.max(0, Math.ceil(Number(text)))
  const at = Date.parse(text)
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000))
}

function problemOf(credentialField: SignInField, err: ConnectionProblem): AzureSignInError {
  return new AzureSignInError(err.code as AzureDevOpsProblem, FIELD_OF[err.code] ?? credentialField, err.message)
}

/** What can be known of a credential without a call: a certificate that fits its key, and when it ends. */
export function checkCredential(credential: AzureCredential, now: number): { expiresAt: Date | null } {
  if (!isPrincipal(credential) || !('certificate' in credential.proof)) return { expiresAt: null }
  let read: ReturnType<typeof readCertificate>
  try {
    read = readCertificate(credential.proof)
  } catch (err) {
    if (err instanceof ConnectionProblem) throw problemOf('certificate', err)
    throw err
  }
  if ((read.key.asymmetricKeyDetails?.modulusLength ?? 0) < CERTIFICATE_KEY_BITS_MIN) throw new AzureSignInError('key_invalid', 'privateKey', `The private key is shorter than ${CERTIFICATE_KEY_BITS_MIN} bits, which Microsoft Entra ID does not take.`)
  if (read.expiresAt.getTime() <= now) throw new AzureSignInError('credential_expired', 'certificate', `The certificate ended on ${read.expiresAt.toISOString().slice(0, 10)}.`)
  const from = new Date(new X509Certificate(credential.proof.certificate).validFrom)
  if (from.getTime() > now + TOKEN_EARLY_MS) throw new AzureSignInError('certificate_invalid', 'certificate', `The certificate is not valid before ${from.toISOString().slice(0, 10)}.`)
  return { expiresAt: read.expiresAt }
}

/** The access tokens of service principals, kept in memory; one for each app and credential. */
export class EntraTokens {
  readonly #kept = new Map<string, { value: string; endsAt: number }>()
  readonly #pending = new Map<string, Promise<{ value: string; endsAt: number }>>()

  constructor(private readonly now: () => number) {}

  /** A token that is good for five more minutes at least; `fresh`: a new one, because the last was refused. */
  async token(principal: EntraPrincipal, rules: FetchRules, opts: { fresh?: boolean } = {}): Promise<{ value: string; endsAt: number }> {
    const key = createHash('sha256').update(JSON.stringify([principal.tenant.toLowerCase(), principal.clientId.toLowerCase(), principal.proof])).digest('base64')
    const kept = this.#kept.get(key)
    if (kept && !opts.fresh && kept.endsAt - TOKEN_EARLY_MS > this.now()) return kept
    const pending = this.#pending.get(key)
    if (pending) return pending
    const asked = this.#ask(principal, rules)
      .then((token) => {
        // one entry for each connection: old ones go when a new one comes
        for (const [k, t] of this.#kept) if (t.endsAt <= this.now()) this.#kept.delete(k)
        this.#kept.set(key, token)
        return token
      })
      .finally(() => this.#pending.delete(key))
    this.#pending.set(key, asked)
    return asked
  }

  async #ask(principal: EntraPrincipal, rules: FetchRules): Promise<{ value: string; endsAt: number }> {
    const address = `https://${MICROSOFT_LOGIN_HOST}/${encodeURIComponent(principal.tenant)}/oauth2/v2.0/token`
    const form = new URLSearchParams({ client_id: principal.clientId, scope: AZURE_DEVOPS_SCOPE, grant_type: 'client_credentials' })
    const credentialField: SignInField = 'secret' in principal.proof ? 'secret' : 'certificate'
    if ('secret' in principal.proof) form.set('client_secret', principal.proof.secret)
    else {
      form.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer')
      try {
        form.set('client_assertion', await assertionOf(principal.proof, principal.clientId, address, this.now()))
      } catch (err) {
        if (err instanceof ConnectionProblem) throw problemOf(credentialField, err)
        throw err
      }
    }
    const res = await safeFetch(address, {
      ...rules,
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'nexgile-platform' },
      body: form.toString(),
      allowHost: (host) => host === MICROSOFT_LOGIN_HOST,
    })
    const answer = jsonOf(res)
    if (res.status === 200 && typeof answer.access_token === 'string' && answer.access_token !== '') {
      const seconds = typeof answer.expires_in === 'number' && answer.expires_in > 0 ? answer.expires_in : 3600
      return { value: answer.access_token, endsAt: this.now() + seconds * 1000 }
    }
    const numbers = Array.isArray(answer.error_codes) ? answer.error_codes : []
    const own = OWN_NUMBERS.find((o) => o.numbers.some((n) => numbers.includes(n)))
    if (own) throw new AzureSignInError(own.problem, own.field, own.message)
    const found = signInProblem(res)
    if (found.code === 'too_many_requests' || found.code === 'unreachable') throw new AzureSignInUnavailableError(found.message, retryAfterSecondsOf(res.headers.get('retry-after'), this.now()))
    throw problemOf(credentialField, found)
  }
}

// ── how a credential is stored ───────────────────────────────────────────────

export type SignInMethod = AzureDevOpsSignIn['method']

export interface StoredSignIn {
  signIn: SignInMethod
  tenant: string | null
  clientId: string | null
}

/** The credential of a request, and what of it is stored as plain columns beside the encrypted text. */
export function credentialOfInput(input: AzureDevOpsSignIn): { credential: AzureCredential; stored: StoredSignIn; secretText: string; expiresAt: Date | null } {
  if (input.method === 'token') {
    return { credential: { token: input.token }, stored: { signIn: 'token', tenant: null, clientId: null }, secretText: input.token, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }
  }
  const stored = { signIn: input.method, tenant: input.tenant.toLowerCase(), clientId: input.clientId.toLowerCase() }
  if (input.method === 'client_secret') {
    return { credential: { tenant: stored.tenant, clientId: stored.clientId, proof: { secret: input.secret } }, stored, secretText: input.secret, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }
  }
  const proof = { certificate: input.certificate, privateKey: input.privateKey }
  return { credential: { tenant: stored.tenant, clientId: stored.clientId, proof }, stored, secretText: JSON.stringify(proof), expiresAt: null }
}

/** The credential of a stored connection from its decrypted text. */
export function credentialOfStored(row: StoredSignIn, secretText: string): AzureCredential {
  if (row.signIn === 'token' || row.tenant === null || row.clientId === null) return { token: secretText }
  if (row.signIn === 'client_secret') return { tenant: row.tenant, clientId: row.clientId, proof: { secret: secretText } }
  const { certificate, privateKey } = JSON.parse(secretText) as { certificate: string; privateKey: string }
  return { tenant: row.tenant, clientId: row.clientId, proof: { certificate, privateKey } }
}
