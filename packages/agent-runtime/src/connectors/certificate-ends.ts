/**
 * The last day of the certificates with which an area signs in to its systems and databases. After it no system takes the certificate, and every
 * call of the connection ends before it leaves. The operators read it 14 days before, and once more when it is over.
 */
import type { X509Certificate } from 'node:crypto'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { END_NOTICE_DAYS, momentOf } from '../ledger/index.ts'
import { type ConnectionRow, getArea, listConnections, settleTroubles, type Store } from '../store/index.ts'
import { certificatesIn } from './http/sign-ins/keys.ts'
import { clientCertificate, partsIn, signingKey } from './http/sign-ins/secret.ts'
import { secretOf as databaseSecret } from './sql/secret.ts'
import type { SqlSettings } from './sql/settings.ts'

const NOTICE_MS = END_NOTICE_DAYS * 86_400_000
/** Some companies give a certificate for a few days only and renew it by a program. That one is late when only this part of its life is left. */
const LATE_PART = 1 / 3

export interface CertificateEndsDeps {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  /** The text of a stored secret, wherever it lies. */
  secretOf(areaId: string, name: string): Promise<string>
}

/** Looks at the certificates of an area, once an hour. Several programs may do it at the same moment: each thing is said once. */
export async function tellCertificateEnds({ store, clock, secretOf }: CertificateEndsDeps, areaId: string): Promise<void> {
  const at = clock.now()
  const rows = (await store.inArea(areaId, (tx) => listConnections(tx), 'connections.certificates')).filter((row) => row.secret !== null && showsOne(row))
  const looked = await Promise.all(
    rows.map(async (row) => {
      try {
        return { row, ends: firstEnd(certificatesOf(row, await secretOf(areaId, row.secret!))) }
      } catch {
        // where the secret is away or cannot be used, the calls say so themselves. What was said of its end stays until somebody can look again
        return { row, ends: null }
      }
    }),
  )
  const news = looked.flatMap(({ row, ends }) => {
    if (!ends) return []
    const [begin, end] = [Date.parse(ends.validFrom), Date.parse(ends.validTo)]
    return end - at.getTime() < Math.min(NOTICE_MS, (end - begin) * LATE_PART) ? [{ name: row.name, certificate: ends, end: new Date(end) }] : []
  })
  await store.inArea(areaId, async (tx) => {
    const { timeZone } = (await getArea(tx))!
    const troubles = news.map(({ name, certificate, end }) => ({ about: { connection: name, state: end > at ? 'ends' : 'ended', until: end.toISOString() }, message: wordsFor(name, certificate, end, at, timeZone) }))
    await settleTroubles(tx, 'connection.certificate_ends', troubles, at, { firstWordsStay: true, notLookedAt: looked.filter(({ ends }) => !ends).map(({ row }) => ({ connection: row.name })) })
  }, 'connections.certificate_ends')
}

const inside = (value: unknown): JsonObject => (typeof value === 'object' && value !== null ? (value as JsonObject) : {})
/** Whether a token of this connection names its certificate. */
const isNamed = ({ sign_in: signIn }: JsonObject): boolean => [inside(inside(signIn).signed_token), inside(inside(inside(signIn).oauth).signed)].some(({ certificate_as: as }) => as !== undefined)

const showsOne = ({ kind, settings }: ConnectionRow): boolean =>
  kind === 'sql' ? settings.sign_in === 'certificate' || settings.sign_in === 'wallet' : kind === 'http' && (settings.client_certificate === true || isNamed(settings))

function certificatesOf({ kind, name, settings }: ConnectionRow, secret: string): X509Certificate[] {
  if (kind === 'sql') return certificatesIn(databaseSecret(settings as unknown as SqlSettings, secret).certificate!.pem)
  const parts = partsIn(settings, secret, name)
  return [...(settings.client_certificate === true ? clientCertificate(parts, name).chain : []), ...(isNamed(settings) ? signingKey(parts, true, name).chain : [])]
}

const firstEnd = (all: readonly X509Certificate[]): X509Certificate => all.reduce((first, one) => (Date.parse(one.validTo) < Date.parse(first.validTo) ? one : first))

function wordsFor(connection: string, certificate: X509Certificate, end: Date, at: Date, timeZone: string): string {
  const own = /^CN=(.+)$/m.exec(certificate.subject)?.[1]?.replace(/\\(.)/g, '$1')
  const which = certificate.ca ? `The authority${own ? ` "${own}"` : ''} behind the certificate` : `The certificate${own ? ` "${own}"` : ''}`
  const isOver = end <= at
  return `${which} with which the Runtime signs in to the connection "${connection}" ${isOver ? 'ended' : 'ends'} on ${momentOf(end, timeZone)}. ${isOver ? 'Since then' : 'From then on'} the calls of this connection are refused. An administrator gets a new one from whoever gave out this one, and puts it with its key into the secret of the connection.`
}
