/**
 * The last day of the certificates and the other secrets with which an area signs in to its systems and databases. After it no system takes them,
 * and every call of the connection fails. The operators read it 14 days before, and once more when it is over. A certificate says its last day
 * itself. Of any other secret an administrator has said it, because no system tells it to its clients.
 */
import type { X509Certificate } from 'node:crypto'
import type { Clock } from '../contracts/index.ts'
import { END_NOTICE_DAYS, momentOf } from '../ledger/index.ts'
import { secretRows } from '../secrets/index.ts'
import { getArea, listConnections, listSecrets, settleTroubles, type Store } from '../store/index.ts'
import { certificatesOf, firstEnd, nameIn, showsCertificate } from './certificates.ts'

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
  const [all, secrets] = await store.inArea(areaId, async (tx) => [await listConnections(tx), new Map((await listSecrets(tx)).map((one) => [one.name, one]))] as const, 'connections.certificates')
  const rows = all.filter((row) => row.secret !== null && showsCertificate(row))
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
  const isNear = (begin: number, end: number): boolean => end - at.getTime() < Math.min(NOTICE_MS, (end - begin) * LATE_PART)
  const news = looked.flatMap(({ row, ends }) => {
    if (!ends) return []
    const [begin, end] = [Date.parse(ends.validFrom), Date.parse(ends.validTo)]
    return isNear(begin, end) ? [{ name: row.name, certificate: ends, end: new Date(end) }] : []
  })
  const others = all.flatMap((connection) => secretRows(connection).flatMap(({ row, part }) => {
    const { endsAt = null, changedAt } = secrets.get(row) ?? {}
    // of its certificate they hear already, and only once
    const ofCertificate = looked.find((one) => one.row.name === connection.name)
    if (!endsAt || !changedAt || (ofCertificate && (!ofCertificate.ends || Date.parse(ofCertificate.ends.validTo) <= endsAt.getTime()))) return []
    return isNear(changedAt.getTime(), endsAt.getTime()) ? [{ name: connection.name, part, end: endsAt }] : []
  }))
  await store.inArea(areaId, async (tx) => {
    const { timeZone } = (await getArea(tx))!
    const stateOf = (end: Date): string => (end > at ? 'ends' : 'ended')
    const troubles = news.map(({ name, certificate, end }) => ({ about: { connection: name, state: stateOf(end), until: end.toISOString() }, message: wordsFor(name, certificate, end, at, timeZone) }))
    const ofSecrets = others.map(({ name, part, end }) => ({ about: { connection: name, ...(part !== null && { secret: part }), state: stateOf(end), until: end.toISOString() }, message: wordsForSecret(name, part, end, at, timeZone) }))
    await settleTroubles(tx, 'connection.secret_ends', ofSecrets, at, { firstWordsStay: true })
    await settleTroubles(tx, 'connection.certificate_ends', troubles, at, { firstWordsStay: true, notLookedAt: looked.filter(({ ends }) => !ends).map(({ row }) => ({ connection: row.name })) })
  }, 'connections.certificate_ends')
}

function wordsFor(connection: string, certificate: X509Certificate, end: Date, at: Date, timeZone: string): string {
  const own = nameIn(certificate.subject)
  const which = certificate.ca ? `The authority${own ? ` "${own}"` : ''} behind the certificate` : `The certificate${own ? ` "${own}"` : ''}`
  const isOver = end <= at
  return `${which} with which the Runtime signs in to the connection "${connection}" ${isOver ? 'ended' : 'ends'} on ${momentOf(end, timeZone)}. ${isOver ? 'Since then' : 'From then on'} the calls of this connection are refused. An administrator gets a new one from whoever gave out this one, and puts it with its key into the secret of the connection.`
}

function wordsForSecret(connection: string, part: string | null, end: Date, at: Date, timeZone: string): string {
  const isOver = end <= at
  return `The secret${part === null ? '' : ` "${part}"`} of the connection "${connection}" ${isOver ? 'ended' : 'ends'} on ${momentOf(end, timeZone)}, as an administrator has said. ${isOver ? 'Since then' : 'From then on'} its system may refuse the calls. An administrator of the area makes another one there and gives it on the page of the connection.`
}
