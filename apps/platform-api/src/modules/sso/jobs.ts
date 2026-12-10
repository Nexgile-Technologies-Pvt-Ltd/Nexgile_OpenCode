/**
 * The jobs of single sign-on (PLT-18): the daily re-check of verified domains (step 3), the daily check of SAML
 * certificates (step 10) and the hourly `sso.cleanup`.
 *
 * - `sso.domains.recheck` (every 24 hours) lists the verified domains of every organisation through
 *   `Db.system('sso.domains')` (ids only, SYSTEM_DB_USES.md) and queues one `sso.domains.recheck_one` per domain
 *   (dedupe key per domain and UTC day).
 * - `sso.domains.recheck_one` (payload `{ domain_id }`) looks the domain's TXT record up again in its organisation:
 *   - found: the missing streak ends;
 *   - missing: one more missing day (at most one per UTC day); on the 7th (`LAPSE_AFTER_MISSING_DAYS`) the domain is
 *     `lapsed`, audited `sso.domain.lapsed` (actor `system`), and the organisation's owners get one
 *     `sso.domain_lapsed` notice. A lapsed domain no longer counts for single sign-on (M4's enforcement reads only
 *     `verified` domains); an owner verifies it again once the record is back;
 *   - DNS did not answer: nothing changes, so an outage never lapses a domain.
 * - `sso.certificates.check` (every 24 hours) lists the SAML providers that are not disabled through
 *   the system task `sso.certificates` (ids only) and, in each organisation, sends the owners one
 *   `sso.certificate_expiring` per certificate when it comes within 30 days of its `notAfter`, and one more within 7
 *   (`saml_certificate_warnings` remembers which were sent; new certificates start over). Several certificates are
 *   listed during a rotation, and each is warned about on its own.
 * - `sso.cleanup` (hourly) clears test attributes past their 10 minutes and deletes SAML replay rows past their expiry.
 */
import type { Db } from '@nexgile/db'
import { SSO_SAML_CERTIFICATE_MIN_DAYS } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { KeyServices } from '../keys/index.ts'
import { checkDomain, decryptDomainToken, type SsoServices } from './service.ts'
import { clearExpiredTests, getProvider, orgsWithExpiredTests } from './providers-store.ts'
import { deleteExpiredAssertions, samlProvidersToCheck } from './saml-store.ts'
import { getDomain, markLapsed, ownersOf, recordFound, recordMissing } from './store.ts'

export const CLEANUP_JOB = 'sso.cleanup'
export const DOMAINS_RECHECK_JOB = 'sso.domains.recheck'
export const DOMAINS_RECHECK_ONE_JOB = 'sso.domains.recheck_one'
export const CERTIFICATES_CHECK_JOB = 'sso.certificates.check'
/** Days before a certificate's `notAfter` its owners are warned, the first warning first. */
export const CERTIFICATE_WARNING_DAYS = [30, 7] as const
const DAY_MS = 86_400_000
/** Days in a row without the record before a verified domain lapses (step 3). */
export const LAPSE_AFTER_MISSING_DAYS = 7

export interface SsoJobDeps {
  sso: SsoServices
  keys: Pick<KeyServices, 'decryptForOrg'>
  auditSink: AuditSink
  notifier: Notifier | null
  logger: Logger
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10)

/** The verified domains of every organisation (ids only). */
export async function verifiedDomains(db: Db): Promise<Array<{ orgId: string; id: string }>> {
  const rows = await db.system(
    'sso.domains',
    (tx) => tx.named('sso.domains.verified_all')<{ org_id: string; id: string }>`select org_id, id from org_domains where state = 'verified' order by org_id, id`,
    { name: 'sso.domains.verified_all' },
  )
  return rows.map((r) => ({ orgId: r.org_id, id: r.id }))
}

export type RecheckResult = 'found' | 'missing' | 'lapsed' | 'unavailable' | 'skipped'

/** Re-checks one verified domain (see the file comment); `skipped` when it is gone or no longer verified. */
export async function recheckDomain(deps: SsoJobDeps & { db: Db; now: () => Date }, orgId: string, domainId: string): Promise<RecheckResult> {
  const read = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const row = await getDomain(tx, domainId)
      if (!row || row.state !== 'verified') return null
      return { row, token: await decryptDomainToken(deps.keys, tx, row) }
    },
    { name: 'sso.domains.recheck_read' },
  )
  if (!read) return 'skipped'
  const outcome = await checkDomain(deps, read.row, read.token, 'recheck')
  if (outcome === 'unavailable') return 'unavailable'
  const at = deps.now()
  return deps.db.withOrg(
    orgId,
    async (tx): Promise<RecheckResult> => {
      const current = await getDomain(tx, domainId, { lock: true })
      // removed, lapsed or verified again since the read: that change wins
      if (!current || current.state !== 'verified' || current.verifiedAt?.getTime() !== read.row.verifiedAt?.getTime()) return 'skipped'
      if (outcome === 'found') {
        await recordFound(tx, domainId, at)
        return 'found'
      }
      const missing = await recordMissing(tx, domainId, at)
      if (!missing || missing.missingChecks < LAPSE_AFTER_MISSING_DAYS) return 'missing'
      const lapsed = await markLapsed(tx, domainId, at)
      if (!lapsed) return 'missing'
      await deps.auditSink.record(
        {
          action: 'sso.domain.lapsed',
          orgId: tx.orgId,
          actor: { type: 'system', id: null },
          target: { type: 'org_domain', id: domainId },
          outcome: 'success',
          details: { domain: lapsed.domain, missing_days: lapsed.missingChecks, missing_since: (lapsed.missingSince ?? at).toISOString() },
        },
        tx,
      )
      const owners = await ownersOf(tx)
      if (owners.length > 0 && deps.notifier) {
        await deps.notifier.notify(tx, {
          type: 'sso.domain_lapsed',
          orgId: tx.orgId,
          recipients: owners,
          payload: { domainId, domain: lapsed.domain, missingSince: (lapsed.missingSince ?? at).toISOString() },
          dedupeKey: `sso-domain-lapsed:${domainId}:${dayOf(at)}`,
        })
      }
      deps.logger.warn('Verified domain lapsed: its TXT record was missing for 7 daily checks', { event: 'sso_domain_lapsed', org_id: orgId, domain_id: domainId, domain: lapsed.domain })
      return 'lapsed'
    },
    { name: 'sso.domains.recheck_write' },
  )
}

/** The warning a certificate this many days from its expiry is due, if any: the smallest threshold it is within. */
export function warningDue(daysLeft: number, sent: number | undefined): number | null {
  const due = [...CERTIFICATE_WARNING_DAYS].filter((d) => daysLeft <= d).sort((a, b) => a - b)[0]
  if (due === undefined) return null
  return sent === undefined || sent > due ? due : null
}

/**
 * `sso.certificates.check`, daily (see the file comment). Returns how many warnings were sent (one per certificate and
 * threshold, to every owner).
 */
export async function checkCertificates(deps: SsoJobDeps & { db: Db; now: () => Date }): Promise<number> {
  let sent = 0
  for (const { orgId, providerId } of await samlProvidersToCheck(deps.db)) {
    sent += await deps.db.withOrg(
      orgId,
      async (tx) => {
        const row = await getProvider(tx, providerId, { lock: true })
        if (!row || row.kind !== 'saml' || row.state === 'disabled') return 0
        const at = deps.now()
        const warnings = { ...row.samlCertificateWarnings }
        const due: Array<{ fingerprint: string; notAfter: string; days: number }> = []
        for (const cert of row.samlCertificates ?? []) {
          const days = warningDue((Date.parse(cert.notAfter) - at.getTime()) / DAY_MS, warnings[cert.fingerprint])
          if (days === null) continue
          warnings[cert.fingerprint] = days
          due.push({ fingerprint: cert.fingerprint, notAfter: cert.notAfter, days })
        }
        if (due.length === 0) return 0
        await tx.named('sso.certificates.warned')`update org_identity_providers set saml_certificate_warnings = ${warnings}::jsonb where org_id = ${tx.orgId} and id = ${row.id}`
        const owners = await ownersOf(tx)
        for (const d of due) {
          if (owners.length > 0 && deps.notifier) {
            await deps.notifier.notify(tx, {
              type: 'sso.certificate_expiring',
              orgId: tx.orgId,
              recipients: owners,
              payload: { providerId: row.id, providerName: row.displayName, fingerprint: d.fingerprint, notAfter: d.notAfter, days: d.days },
              dedupeKey: `sso-certificate-expiring:${row.id}:${d.fingerprint}:${d.days}`,
            })
          }
          // OPS-04's ticket: an active provider's certificate within 7 days (besides the owners' notice)
          if (row.state === 'active' && d.days <= SSO_SAML_CERTIFICATE_MIN_DAYS) deps.sso.metrics.certificatesExpiring.inc()
          deps.logger.warn('A SAML certificate of an identity provider expires soon', {
            event: 'sso_certificate_expiring',
            org_id: orgId,
            provider_id: row.id,
            provider_state: row.state,
            fingerprint: d.fingerprint,
            not_after: d.notAfter,
            days: d.days,
          })
        }
        return due.length
      },
      { name: 'sso.certificates.check' },
    )
  }
  return sent
}

/**
 * `sso.cleanup`, hourly: the attributes an owner's test received are kept 10 minutes; past that they are cleared in
 * each organisation (listed by the system task `sso.cleanup`, ids only). The SAML replay rows past their expiry are
 * deleted. Returns how many providers were cleared and how many replay rows deleted.
 */
export async function cleanupSso(db: Db, now: Date): Promise<{ tests: number; assertions: number }> {
  let tests = 0
  for (const orgId of await orgsWithExpiredTests(db, now)) tests += await db.withOrg(orgId, (tx) => clearExpiredTests(tx, now), { name: 'sso.cleanup' })
  return { tests, assertions: await deleteExpiredAssertions(db, now) }
}

export function registerSsoJobs(registry: JobRegistry, deps: () => SsoJobDeps): void {
  if (!registry.has(DOMAINS_RECHECK_ONE_JOB)) {
    registry.register(DOMAINS_RECHECK_ONE_JOB, {
      samplePayload: { domain_id: '01934f5e-7a1b-7c3d-8e9f-00000000d001' },
      maxAttempts: 3,
      async handler(payload, ctx) {
        const domainId = String(payload.domain_id ?? '')
        if (!ctx.orgId || !domainId) throw new Error('sso.domains.recheck_one needs an organisation and domain_id')
        const result = await recheckDomain({ ...deps(), db: ctx.db, now: () => ctx.now() }, ctx.orgId, domainId)
        ctx.log.info('Verified domain re-checked', { event: 'sso_domain_rechecked', domain_id: domainId, result })
      },
    })
  }
  if (!registry.has(CLEANUP_JOB)) {
    registry.register(CLEANUP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 3600 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const { tests, assertions } = await cleanupSso(ctx.db, new Date(ctx.now()))
        if (tests > 0 || assertions > 0) ctx.log.info('Single sign-on cleaned up', { event: 'sso_cleanup', cleared: tests, saml_assertions_deleted: assertions })
      },
    })
  }
  if (!registry.has(CERTIFICATES_CHECK_JOB)) {
    registry.register(CERTIFICATES_CHECK_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const sent = await checkCertificates({ ...deps(), db: ctx.db, now: () => ctx.now() })
        ctx.log.info('SAML certificates checked', { event: 'sso_certificates_checked', warnings: sent })
      },
    })
  }
  if (!registry.has(DOMAINS_RECHECK_JOB)) {
    registry.register(DOMAINS_RECHECK_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const day = dayOf(ctx.now())
        const all = await verifiedDomains(ctx.db)
        for (const { orgId, id } of all) {
          await ctx.queue.enqueue({ kind: DOMAINS_RECHECK_ONE_JOB, orgId, payload: { domain_id: id }, dedupeKey: `${DOMAINS_RECHECK_ONE_JOB}:${id}:${day}` })
        }
        ctx.log.info('Verified domains queued for their daily check', { event: 'sso_domains_recheck_queued', domains: all.length })
      },
    })
  }
}
