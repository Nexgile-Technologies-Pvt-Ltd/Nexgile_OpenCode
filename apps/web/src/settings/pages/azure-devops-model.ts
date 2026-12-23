/**
 * The rules of an Azure DevOps connection on the Git settings page (RPO-3.1, #970), without React: the form's fields and
 * what is wrong with them, the requests it makes, and the words for each refusal (`AZURE_DEVOPS_PROBLEMS`), which name what
 * is missing and who can give it.
 */
import type { AzureDevOpsSignIn, CreateConnectionBody, GitConnection } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import type { FieldProblems } from '../components/use-checked-form'
import type { SettingsProblem } from '../settings-errors'
import { certificateProblems, endsProblem, isAppId, isTenant, secretProblem } from './connection-model'
import { gitProblem } from './git-model'
import { expiresAtOf } from './secret-rules'

export type SignInMethod = AzureDevOpsSignIn['method'] & GitConnection['signIn']
/** The order is the form's: the first one is what the guide advises. */
export const SIGN_IN_METHODS = ['certificate', 'client_secret', 'token'] as const satisfies readonly SignInMethod[]

export const METHOD_KEYS: Readonly<Record<SignInMethod, { label: string; hint: string }>> = {
  certificate: { label: 'web.settings.git.azure.method.certificate', hint: 'web.settings.git.azure.method.certificateHint' },
  client_secret: { label: 'web.settings.git.azure.method.secret', hint: 'web.settings.git.azure.method.secretHint' },
  token: { label: 'web.settings.git.azure.method.token', hint: 'web.settings.git.azure.method.tokenHint' },
}

export interface AzureForm {
  organisation: string
  method: SignInMethod
  tenant: string
  clientId: string
  certificate: string
  privateKey: string
  secret: string
  token: string
  /** `yyyy-mm-dd`, or empty. */
  ends: string
}
export type AzureField = Exclude<keyof AzureForm, 'method'>
export type AzureProblems = FieldProblems<AzureField>

export const FIELD_LABELS: Readonly<Record<AzureField, string>> = {
  organisation: 'web.settings.git.azure.organisation',
  tenant: 'web.settings.connections.form.tenant',
  clientId: 'web.settings.connections.form.clientId',
  certificate: 'web.settings.connections.form.certificate',
  privateKey: 'web.settings.connections.form.privateKey',
  secret: 'web.settings.git.azure.secret',
  token: 'web.settings.connections.form.token',
  ends: 'web.settings.connections.form.ends',
}

/** An empty form, or the one for a new credential of `connection`: what is known of it is filled in, but never a credential. */
export const azureForm = (connection?: Pick<GitConnection, 'baseUrl' | 'signIn' | 'tenant' | 'clientId'>): AzureForm => ({
  organisation: connection?.baseUrl ?? '',
  method: connection?.signIn ?? 'certificate',
  tenant: connection?.tenant ?? '',
  clientId: connection?.clientId ?? '',
  certificate: '',
  privateKey: '',
  secret: '',
  token: '',
  ends: '',
})

/** Without what must not stay in memory once it was sent or the dialog closed. */
export const withoutSignIn = (form: AzureForm): AzureForm => ({ ...form, certificate: '', privateKey: '', secret: '', token: '' })

const NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i

/** The organisation's name in what a person gives: the name, or an address of the organisation or of something in it. */
export function organisationName(text: string): string | null {
  const given = text.trim()
  if (NAME.test(given)) return given
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`
  if (!URL.canParse(address)) return null
  const { protocol, hostname, pathname } = new URL(address)
  const name = hostname === 'dev.azure.com' ? pathname.split('/')[1]! : hostname.endsWith('.visualstudio.com') ? hostname.slice(0, -'.visualstudio.com'.length) : ''
  return protocol === 'https:' && NAME.test(name) ? name : null
}

/** A personal access token; a client secret may be longer. */
const TOKEN_MAX_CHARS = 512

/** What is wrong with the form before it is sent. */
export function azureProblems(form: AzureForm, now: Date): AzureProblems {
  const out: AzureProblems = {}
  if (!form.organisation.trim()) out.organisation = { key: 'web.settings.git.azure.organisationMissing' }
  else if (!organisationName(form.organisation)) out.organisation = { key: 'web.settings.git.azure.problem.organisationInvalid' }
  if (form.method !== 'token') {
    if (!isTenant(form.tenant)) out.tenant = { key: 'web.settings.connections.form.tenantInvalid' }
    if (!isAppId(form.clientId)) out.clientId = { key: 'web.settings.connections.form.clientIdInvalid' }
  }
  if (form.method === 'certificate') return { ...out, ...certificateProblems(form) }
  const field = form.method === 'token' ? 'token' : 'secret'
  const problem = secretProblem(form[field], form.method === 'token' ? 'web.settings.connections.form.tokenMissing' : 'web.settings.connections.form.secretMissing', form.method === 'token' ? TOKEN_MAX_CHARS : undefined)
  if (problem) out[field] = problem
  const ends = endsProblem(form.ends, now)
  if (ends) out.ends = ends
  return out
}

export function signInOf(form: AzureForm): AzureDevOpsSignIn {
  if (form.method === 'token') return { method: 'token', token: form.token.trim(), expiresAt: expiresAtOf(form.ends) }
  const app = { tenant: form.tenant.trim(), clientId: form.clientId.trim() }
  return form.method === 'certificate'
    ? { method: 'certificate', ...app, certificate: form.certificate.trim(), privateKey: form.privateKey.trim() }
    : { method: 'client_secret', ...app, secret: form.secret.trim(), expiresAt: expiresAtOf(form.ends) }
}

export const connectBody = (form: AzureForm): CreateConnectionBody => ({
  provider: 'azure_devops',
  baseUrl: form.organisation.trim(),
  label: (organisationName(form.organisation) ?? form.organisation.trim()).slice(0, 80),
  signIn: signInOf(form),
})

// ── refusals ─────────────────────────────────────────────────────────────────

/** The words for a reason of the server; an unknown one is worded in general. */
const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  tenant_unknown: 'web.settings.connections.problem.tenantUnknown',
  app_unknown: 'web.settings.git.azure.problem.appUnknown',
  credential_refused: 'web.settings.git.azure.problem.credentialRefused',
  credential_expired: 'web.settings.git.azure.problem.credentialExpired',
  certificate_unknown: 'web.settings.connections.problem.certificateUnknown',
  certificate_invalid: 'web.settings.connections.problem.certificateInvalid',
  key_invalid: 'web.settings.connections.problem.keyInvalid',
  key_mismatch: 'web.settings.connections.problem.keyMismatch',
  sign_in_blocked: 'web.settings.git.azure.problem.signInBlocked',
  not_in_tenant: 'web.settings.git.azure.problem.notInTenant',
  organisation_invalid: 'web.settings.git.azure.problem.organisationInvalid',
  organisation_unknown: 'web.settings.git.azure.problem.organisationUnknown',
  not_in_organisation: 'web.settings.git.azure.problem.notInOrganisation',
  token_refused: 'web.settings.git.azure.problem.tokenRefused',
  access_level: 'web.settings.git.azure.problem.accessLevel',
  no_project: 'web.settings.git.azure.problem.noProject',
  too_large: 'web.settings.git.azure.problem.tooLarge',
  address_blocked: 'web.settings.connections.problem.addressPrivate',
  too_many_requests: 'web.settings.git.azure.problem.tooManyRequests',
  unreachable: 'web.settings.git.azure.problem.unreachable',
}
export const azureProblemKey = (reason: string | null): string => (reason && Object.hasOwn(PROBLEM_KEYS, reason) ? PROBLEM_KEYS[reason]! : 'web.settings.connections.problem.other')

/** Nothing the person typed is wrong: a word about it does not belong under a field. */
const NOT_THE_FORM = new Set(['too_many_requests', 'unreachable'])

const SIGN_IN_FIELDS: Readonly<Record<SignInMethod, AzureField>> = { certificate: 'certificate', client_secret: 'secret', token: 'token' }

/** The form's field for a path of a 400. */
function fieldOf(path: string, method: SignInMethod): AzureField | null {
  const at = path.replace(/^body\./, '')
  if (at === 'baseUrl') return 'organisation'
  if (at === 'signIn') return SIGN_IN_FIELDS[method]
  const part = at.replace(/^signIn\./, '')
  if (part === 'expiresAt') return 'ends'
  return part === 'tenant' || part === 'clientId' || part === 'certificate' || part === 'privateKey' || part === 'secret' || part === 'token' ? part : null
}

export interface AzureRefusal extends SettingsProblem {
  fieldProblems?: AzureProblems
}

/** The words for a refused connection or credential; the ones about a field go under it. */
export function azureRefusal(error: unknown, form: Pick<AzureForm, 'method'>): AzureRefusal {
  const details = (error as { details?: unknown } | null)?.details
  if (codeOf(error) === 'validation_failed' && Array.isArray(details)) {
    const fieldProblems: AzureProblems = {}
    for (const issue of details as Array<{ path?: unknown; reason?: unknown }>) {
      const reason = typeof issue?.reason === 'string' ? issue.reason : null
      if (reason && NOT_THE_FORM.has(reason)) return { key: azureProblemKey(reason) }
      const field = typeof issue?.path === 'string' ? fieldOf(issue.path, form.method) : null
      if (field) fieldProblems[field] ??= { key: reason ? azureProblemKey(reason) : 'web.settings.connections.form.refused' }
    }
    if (Object.keys(fieldProblems).length > 0) return { key: 'web.settings.invalid', fieldProblems }
  }
  return gitProblem(error)
}

// ── the connection's card ────────────────────────────────────────────────────

/** Its credential ends within this time: the card says so (the notices come 14 and 3 days before). */
const ENDS_SOON_MS = 14 * 24 * 3_600_000

export type ConnectionState = 'ok' | 'ends_soon' | 'expired' | 'refused' | 'unreachable'

/** What the card says first of a connection. A credential whose end has come counts as ended before the next daily check. */
export function azureState(connection: Pick<GitConnection, 'credentialState' | 'tokenExpiresAt' | 'lastError'>, now: number): ConnectionState {
  const left = connection.tokenExpiresAt === null ? null : Date.parse(connection.tokenExpiresAt) - now
  if (connection.credentialState === 'expired' || (left !== null && left <= 0)) return 'expired'
  if (connection.credentialState !== 'valid') return 'refused'
  if (connection.lastError) return 'unreachable'
  return left !== null && left <= ENDS_SOON_MS ? 'ends_soon' : 'ok'
}
