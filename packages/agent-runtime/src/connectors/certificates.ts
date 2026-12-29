/** The certificates with which a connection signs in: on the line, or in the head of a token. */
import type { X509Certificate } from 'node:crypto'
import type { JsonObject } from '../contracts/index.ts'
import type { ConnectionRow } from '../store/index.ts'
import { certificatesIn } from '../secrets/keys.ts'
import { certificateOfIndex, type CompanyIndexSettings } from './company-index/index.ts'
import { certificatesOfApp } from './document-systems/sign-in.ts'
import { clientCertificate, partsIn, signingKey } from './http/sign-ins/secret.ts'
import { secretOf as databaseSecret } from './sql/secret.ts'
import type { SqlSettings } from './sql/settings.ts'

type Connection = Pick<ConnectionRow, 'kind' | 'name' | 'settings'>

/** What people may read about one. Nothing of it is secret. */
export interface ShownCertificate {
  name: string | null
  issuer: string | null
  from: Date
  /** The first end in the chain: from then on nobody can follow it to its authority. */
  until: Date
}

const inside = (value: unknown): JsonObject => (typeof value === 'object' && value !== null ? (value as JsonObject) : {})
/** Whether a token of this connection names its certificate. */
const isNamed = ({ sign_in: signIn }: JsonObject): boolean => [inside(inside(signIn).signed_token), inside(inside(inside(signIn).oauth).signed)].some(({ certificate_as: as }) => as !== undefined)

export const showsCertificate = ({ kind, settings }: Pick<Connection, 'kind' | 'settings'>): boolean =>
  kind === 'sql' || kind === 'index' || kind === 'document_system' ? settings.sign_in === 'certificate' || settings.sign_in === 'wallet' : (kind === 'http' || kind === 'a2a') && (settings.client_certificate === true || isNamed(settings))

/** The own one first. Rejects when the secret cannot be used. */
export function certificatesOf({ kind, name, settings }: Connection, secret: string): X509Certificate[] {
  if (kind === 'sql') return certificatesIn(databaseSecret(settings as unknown as SqlSettings, secret).certificate!.pem)
  if (kind === 'index') return certificatesIn(certificateOfIndex(settings as unknown as CompanyIndexSettings, secret))
  if (kind === 'document_system') return certificatesOfApp(secret)
  const parts = partsIn(settings, secret, name)
  return [...(settings.client_certificate === true ? clientCertificate(parts, name).chain : []), ...(isNamed(settings) ? signingKey(parts, true, name).chain : [])]
}

export const firstEnd = (all: readonly X509Certificate[]): X509Certificate => all.reduce((first, one) => (Date.parse(one.validTo) < Date.parse(first.validTo) ? one : first))
export const nameIn = (subject: string): string | null => /^CN=(.+)$/m.exec(subject)?.[1]?.replace(/\\(.)/g, '$1') ?? null

export function shownCertificate(connection: Connection, secret: string): ShownCertificate | null {
  if (!showsCertificate(connection)) return null
  const all = certificatesOf(connection, secret)
  const { subject, issuer } = all[0]!
  return { name: nameIn(subject), issuer: nameIn(issuer), from: new Date(Math.max(...all.map((one) => Date.parse(one.validFrom)))), until: new Date(firstEnd(all).validTo) }
}
