/**
 * The rules of the Connections page (SRC-2, #896), without React: the form's fields and what is wrong with them, the
 * request a form makes, and the words for each right, state and refusal.
 *
 * `RIGHT_KEYS` has one sentence for each right the code asks a customer's administrator for
 * (`KNOWLEDGE_CONNECTION_RIGHTS`); the guides under `docs/specs/` name the same ones
 * (`../../guides/__tests__/guides.test.ts` compares the three).
 */
import {
  KNOWLEDGE_CONNECTION_LIMITS,
  type KnowledgeConnection,
  type KnowledgeConnectionCreateBody,
  type KnowledgeConnectionCredentialBody,
  type KnowledgeConnectionKind,
  type KnowledgeConnectionPlaceRight,
  type KnowledgeConnectionRight,
} from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { expiresAtOf, startOfLocalDay, type FieldProblem } from './secret-rules'

export type { FieldProblem }

// ── words ────────────────────────────────────────────────────────────────────

export const KIND_KEYS: Readonly<Record<KnowledgeConnectionKind, string>> = {
  sharepoint: 'web.settings.connections.kind.sharepoint',
  confluence_cloud: 'web.settings.connections.kind.confluenceCloud',
  confluence_datacenter: 'web.settings.connections.kind.confluenceDataCenter',
}

export const STATE_KEYS: Readonly<Record<KnowledgeConnection['state'], string>> = {
  ok: 'web.settings.connections.state.ok',
  failing: 'web.settings.connections.state.failing',
  expired: 'web.settings.connections.state.expired',
  paused: 'web.settings.connections.state.paused',
}

export const CREDENTIAL_KEYS: Readonly<Record<KnowledgeConnection['credential'], string>> = {
  secret: 'web.settings.connections.credential.secret',
  certificate: 'web.settings.connections.credential.certificate',
  token: 'web.settings.connections.credential.token',
}

/** Why each right is needed, in one sentence. */
export const RIGHT_KEYS: Readonly<Record<KnowledgeConnectionRight, string>> = {
  'Sites.Selected': 'web.settings.connections.right.sitesSelected',
  'read:space:confluence': 'web.settings.connections.right.spaces',
  'read:page:confluence': 'web.settings.connections.right.pages',
  'read:folder:confluence': 'web.settings.connections.right.folders',
  'read:label:confluence': 'web.settings.connections.right.labels',
  'read:attachment:confluence': 'web.settings.connections.right.attachments',
}
/** The same for the right on each chosen site or space. */
export const PLACE_RIGHT_KEYS: Readonly<Record<KnowledgeConnectionPlaceRight, string>> = {
  read: 'web.settings.connections.right.siteRead',
  View: 'web.settings.connections.right.spaceView',
}

/** The words for a reason of the server (`KNOWLEDGE_CONNECTION_PROBLEMS`); an unknown one reads in general words. */
const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  tenant_unknown: 'web.settings.connections.problem.tenantUnknown',
  app_unknown: 'web.settings.connections.problem.appUnknown',
  credential_refused: 'web.settings.connections.problem.credentialRefused',
  credential_expired: 'web.settings.connections.problem.credentialExpired',
  certificate_unknown: 'web.settings.connections.problem.certificateUnknown',
  certificate_invalid: 'web.settings.connections.problem.certificateInvalid',
  key_invalid: 'web.settings.connections.problem.keyInvalid',
  key_mismatch: 'web.settings.connections.problem.keyMismatch',
  rights_missing: 'web.settings.connections.problem.rightsMissing',
  places_closed: 'web.settings.connections.problem.placesClosed',
  address_invalid: 'web.settings.connections.problem.addressInvalid',
  address_private: 'web.settings.connections.problem.addressPrivate',
  address_unknown: 'web.settings.connections.problem.addressUnknown',
  not_confluence: 'web.settings.connections.problem.notConfluence',
  version_too_old: 'web.settings.connections.problem.versionTooOld',
  unreachable: 'web.settings.connections.problem.unreachable',
  too_many_requests: 'web.settings.connections.problem.tooManyRequests',
}
export const problemKey = (reason: string | null | undefined): string => (reason && Object.hasOwn(PROBLEM_KEYS, reason) ? PROBLEM_KEYS[reason]! : 'web.settings.connections.problem.other')

/** The name a person knows a site or space by, else its address or key. */
export const placeName = (place: { name: string | null; ref: string }): string => place.name ?? place.ref

/** The same in a sentence: a site whose name nobody could read is called by the end of its address. */
export function shortPlaceName(place: { name: string | null; ref: string }): string {
  if (place.name || !URL.canParse(place.ref)) return placeName(place)
  const last = new URL(place.ref).pathname.split('/').filter(Boolean).at(-1)
  try {
    return last ? decodeURIComponent(last) : place.ref
  } catch {
    return place.ref
  }
}

/** The credential ends within this time: the card says so before it does. */
const ENDS_SOON_MS = 30 * 24 * 3_600_000
export const endsSoon = (connection: Pick<KnowledgeConnection, 'credentialExpiresAt'>, now: number): boolean => {
  if (!connection.credentialExpiresAt) return false
  const left = Date.parse(connection.credentialExpiresAt) - now
  return left > 0 && left <= ENDS_SOON_MS
}

// ── the form ─────────────────────────────────────────────────────────────────

export interface ConnectionForm {
  kind: KnowledgeConnectionKind
  name: string
  tenant: string
  clientId: string
  address: string
  /** SharePoint: how the app proves who it is. */
  proof: 'secret' | 'certificate'
  secret: string
  certificate: string
  privateKey: string
  token: string
  /** `yyyy-mm-dd`, or empty. */
  ends: string
  /** One site or space a line. */
  places: string
}
export type ConnectionField = Exclude<keyof ConnectionForm, 'kind' | 'proof'>
export type FormProblems = Partial<Record<ConnectionField, FieldProblem>>

export const emptyForm = (kind: KnowledgeConnectionKind = 'sharepoint'): ConnectionForm => ({
  kind,
  name: '',
  tenant: '',
  clientId: '',
  address: '',
  proof: 'secret',
  secret: '',
  certificate: '',
  privateKey: '',
  token: '',
  ends: '',
  places: '',
})

/** Without what must not stay in memory once the dialog closed. */
export const withoutCredential = (form: ConnectionForm): ConnectionForm => ({ ...form, secret: '', certificate: '', privateKey: '', token: '' })

export const linesOf = (text: string): string[] => [...new Set(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))]

const TENANT = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const PRINTABLE = /^[\x21-\x7e]+$/

function secretProblem(value: string, empty: string): FieldProblem | null {
  const text = value.trim()
  if (!text) return { key: empty }
  return text.length < 8 || text.length > KNOWLEDGE_CONNECTION_LIMITS.secretChars || !PRINTABLE.test(text) ? { key: 'web.settings.connections.form.secretInvalid' } : null
}

/** The credential's fields, for the kind and the way of the form. */
function credentialProblems(form: ConnectionForm, now: Date): FormProblems {
  const out: FormProblems = {}
  if (form.kind !== 'sharepoint') {
    const token = secretProblem(form.token, 'web.settings.connections.form.tokenMissing')
    if (token) out.token = token
  } else if (form.proof === 'secret') {
    const secret = secretProblem(form.secret, 'web.settings.connections.form.secretMissing')
    if (secret) out.secret = secret
  } else {
    if (!/^\s*-----BEGIN CERTIFICATE-----/.test(form.certificate) || form.certificate.length > KNOWLEDGE_CONNECTION_LIMITS.pemChars) out.certificate = { key: 'web.settings.connections.problem.certificateInvalid' }
    if (!/^\s*-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(form.privateKey) || form.privateKey.length > KNOWLEDGE_CONNECTION_LIMITS.pemChars) out.privateKey = { key: 'web.settings.connections.problem.keyInvalid' }
  }
  // a certificate says its end itself
  if (form.ends && !(form.kind === 'sharepoint' && form.proof === 'certificate')) {
    const day = startOfLocalDay(form.ends)
    if (!day || day.getTime() <= now.getTime()) out.ends = { key: 'web.settings.connections.form.endsPast' }
  }
  return out
}

export function placesProblem(text: string): FieldProblem | null {
  const places = linesOf(text)
  if (places.length === 0) return { key: 'web.settings.connections.form.placesMissing' }
  if (places.length > KNOWLEDGE_CONNECTION_LIMITS.places) return { key: 'web.settings.connections.form.placesTooMany', values: { max: KNOWLEDGE_CONNECTION_LIMITS.places } }
  return null
}

export function nameProblem(name: string, taken: readonly string[]): FieldProblem | null {
  const text = name.trim()
  if (!text) return { key: 'web.settings.connections.form.nameMissing' }
  if (text.length > KNOWLEDGE_CONNECTION_LIMITS.nameChars) return { key: 'web.settings.connections.form.nameLong', values: { max: KNOWLEDGE_CONNECTION_LIMITS.nameChars } }
  return taken.some((other) => other.toLowerCase() === text.toLowerCase()) ? { key: 'web.settings.connections.form.nameTaken' } : null
}

/** What is wrong with a new connection before it is sent. */
export function connectProblems(form: ConnectionForm, taken: readonly string[], now: Date): FormProblems {
  const name = nameProblem(form.name, taken)
  const places = placesProblem(form.places)
  return {
    ...(name ? { name } : {}),
    ...(form.kind === 'sharepoint'
      ? {
          ...(TENANT.test(form.tenant.trim()) ? {} : { tenant: { key: 'web.settings.connections.form.tenantInvalid' } }),
          ...(GUID.test(form.clientId.trim()) ? {} : { clientId: { key: 'web.settings.connections.form.clientIdInvalid' } }),
        }
      : form.address.trim() ? {} : { address: { key: 'web.settings.connections.form.addressMissing' } }),
    ...credentialProblems(form, now),
    ...(places ? { places } : {}),
  }
}

/** What is wrong with a new credential of a connection that exists; an empty app id keeps the app. */
export function credentialFormProblems(form: ConnectionForm, now: Date): FormProblems {
  return {
    ...(form.kind === 'sharepoint' && form.clientId.trim() && !GUID.test(form.clientId.trim()) ? { clientId: { key: 'web.settings.connections.form.clientIdInvalid' } } : {}),
    ...credentialProblems(form, now),
  }
}

export const hasProblems = (problems: FormProblems): boolean => Object.keys(problems).length > 0

const endOf = (form: ConnectionForm) => (form.kind === 'sharepoint' && form.proof === 'certificate' ? null : expiresAtOf(form.ends))
const sharePointCredential = (form: ConnectionForm) => (form.proof === 'secret' ? { secret: form.secret.trim() } : { certificate: form.certificate.trim(), privateKey: form.privateKey.trim() })

/** `accepted`: the person read which rights are too much and connects all the same. */
export function createBody(form: ConnectionForm, accepted: boolean): KnowledgeConnectionCreateBody {
  const common = { name: form.name.trim(), credentialExpiresAt: endOf(form), places: linesOf(form.places), ...(accepted ? { acceptExcessRights: true } : {}) }
  return form.kind === 'sharepoint'
    ? { kind: form.kind, ...common, tenant: form.tenant.trim(), clientId: form.clientId.trim(), credential: sharePointCredential(form) }
    : { kind: form.kind, ...common, address: form.address.trim(), credential: { token: form.token.trim() } }
}

export function credentialBody(form: ConnectionForm, accepted: boolean): KnowledgeConnectionCredentialBody {
  return {
    credential: form.kind === 'sharepoint' ? sharePointCredential(form) : { token: form.token.trim() },
    ...(form.kind === 'sharepoint' && form.clientId.trim() ? { clientId: form.clientId.trim() } : {}),
    credentialExpiresAt: endOf(form),
    ...(accepted ? { acceptExcessRights: true } : {}),
  }
}

// ── refusals ─────────────────────────────────────────────────────────────────

/** What the server found to be more than reading (409 `excess_rights`): the rights by name, and where it could write. */
export interface Excess {
  rights: string[]
  places: string[]
}

export interface ConnectionProblem extends SettingsProblem {
  fieldProblems?: FormProblems
  excess?: Excess
}

const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '').slice(0, 50) : [])

/** The form's field for a path of a 400. */
function fieldOf(path: string, form: Pick<ConnectionForm, 'kind' | 'proof'>): ConnectionField | null {
  const at = path.replace(/^body\./, '')
  if (at === 'credential.certificate') return 'certificate'
  if (at === 'credential.privateKey') return 'privateKey'
  if (at.startsWith('credential') && at !== 'credentialExpiresAt') return form.kind !== 'sharepoint' ? 'token' : form.proof === 'secret' ? 'secret' : 'certificate'
  if (at === 'credentialExpiresAt') return 'ends'
  if (at.startsWith('places')) return 'places'
  return at === 'name' || at === 'tenant' || at === 'clientId' || at === 'address' ? at : null
}

/** The words for a refused call of the page; the ones about a field go under it. */
export function connectionProblem(error: unknown, form?: Pick<ConnectionForm, 'kind' | 'proof' | 'places'>): ConnectionProblem {
  const details = (error as { details?: unknown } | null)?.details
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'web.settings.invalid', fieldProblems: { name: { key: 'web.settings.connections.form.nameTaken' } } }
  if (code === 'limit_reached') return { key: 'web.settings.connections.limitReached', values: { max: KNOWLEDGE_CONNECTION_LIMITS.perOrg } }
  if (code === 'conflict') {
    const reason = reasonOf(error)
    const found = details as { rights?: unknown; places?: unknown } | undefined
    if (reason === 'excess_rights') return { key: 'web.settings.connections.excess.title', excess: { rights: words(found?.rights), places: words(found?.places) } }
    if (reason === 'connection_paused') return { key: 'web.settings.connections.pausedNoCheck' }
  }
  if (code === 'validation_failed' && Array.isArray(details) && form) {
    const fieldProblems: FormProblems = {}
    for (const issue of details as Array<{ path?: unknown; reason?: unknown; rights?: unknown }>) {
      const field = typeof issue?.path === 'string' ? fieldOf(issue.path, form) : null
      if (!field || fieldProblems[field]) continue
      const reason = typeof issue.reason === 'string' ? issue.reason : null
      const rights = words(issue.rights)
      const place = /places\.(\d+)$/.exec(issue.path as string)
      if (reason === 'place_invalid' && place) {
        fieldProblems[field] = { key: form.kind === 'sharepoint' ? 'web.settings.connections.form.siteInvalid' : 'web.settings.connections.form.spaceInvalid', values: { place: linesOf(form.places)[Number(place[1])] ?? '' } }
      } else if (reason === 'rights_missing' && rights.length > 0) fieldProblems[field] = { key: 'web.settings.connections.problem.rightsMissingNamed', values: { rights: rights.join(', ') } }
      else fieldProblems[field] = { key: reason ? problemKey(reason) : 'web.settings.connections.form.refused' }
    }
    if (hasProblems(fieldProblems)) return { key: 'web.settings.invalid', fieldProblems }
  }
  return settingsProblem(error)
}
