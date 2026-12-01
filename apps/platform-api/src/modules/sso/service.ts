/**
 * Single sign-on services (PLT-18), built once per process (`deps.sso`): the DNS resolver of
 * `PLATFORM_SSO_DNS_RESOLVER` and the metrics. Also what the domain routes and the daily re-check share: the plan check,
 * the token's encryption, a domain as the API answers it, and one DNS check of a domain.
 */
import type { OrgTx } from '@nexgile/db'
import type { SsoDomain, SsoDomainCheckResult } from '@nexgile/platform-client'
import type { PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import type { MetricsRegistry } from '../../observability/metrics.ts'
import type { KeyServices } from '../keys/index.ts'
import type { QuotaService } from '../usage/quotas.ts'
import { DnsUnavailableError, resolverFor, type DomainTxtResolver } from './dns.ts'
import { domainRecord, recordsMatch } from './domains.ts'
import { createSsoMetrics, type SsoMetrics } from './metrics.ts'
import type { DomainRow } from './store.ts'

export interface SsoServices {
  dns: DomainTxtResolver
  metrics: SsoMetrics
}

export function createSsoServices(options: { config: Pick<PlatformConfig, 'sso'>; registry: MetricsRegistry; dns?: DomainTxtResolver }): SsoServices {
  return { dns: options.dns ?? resolverFor(options.config.sso), metrics: createSsoMetrics(options.registry) }
}

/** The plan feature single sign-on needs (PLT-11 `features.sso`). */
export const SSO_FEATURE = 'sso'

/** 402 `quota_exceeded` (`details.limitKey: 'features.sso'`) unless the organisation's plan has `features.sso`. */
export async function requireSsoFeature(quotas: Pick<QuotaService, 'planOf'>, tx: OrgTx): Promise<void> {
  const plan = await quotas.planOf(tx)
  if (plan.features[SSO_FEATURE] === true) return
  throw new ApiError('quota_exceeded', "The organisation's plan does not include single sign-on.", {
    details: { limitKey: `features.${SSO_FEATURE}`, limit: 0, used: 0, resetsAt: null },
  })
}

/** The encryption context of a domain's token (PLT-09 `encryptForOrg`). */
const TOKEN_LABEL = 'sso-domain-token'

export async function encryptDomainToken(keys: Pick<KeyServices, 'encryptForOrg'>, tx: OrgTx, domainId: string, token: string): Promise<Uint8Array> {
  return packEncrypted(await keys.encryptForOrg(tx, { label: TOKEN_LABEL, id: domainId }, token))
}

export async function decryptDomainToken(keys: Pick<KeyServices, 'decryptForOrg'>, tx: OrgTx, row: Pick<DomainRow, 'id' | 'tokenEnc'>): Promise<string> {
  return new TextDecoder().decode(await keys.decryptForOrg(tx, { label: TOKEN_LABEL, id: row.id }, unpackEncrypted(row.tokenEnc)))
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

/** A domain as the routes answer it, with its record. */
export function domainJson(row: DomainRow, token: string): SsoDomain {
  return {
    id: row.id,
    domain: row.domain,
    state: row.state,
    record: domainRecord(row.domain, token),
    createdAt: row.createdAt.toISOString(),
    verifiedAt: iso(row.verifiedAt),
    lastCheckedAt: iso(row.lastCheckedAt),
    missingSince: iso(row.missingSince),
    lapsedSince: iso(row.lapsedSince),
  }
}

/**
 * One DNS check of a domain: `found` when a TXT record at `_nexgile-verification.<domain>` holds its value, `missing`
 * when none does (or the name has no TXT record), `unavailable` when DNS did not answer. Counted in
 * `sso_domain_checks_total` and logged `sso_domain_check` (organisation, domain id, domain, outcome; never the token).
 */
export async function checkDomain(
  deps: { sso: SsoServices; logger: Logger },
  row: Pick<DomainRow, 'id' | 'orgId' | 'domain' | 'tokenHash'>,
  token: string,
  via: 'verify' | 'recheck',
): Promise<SsoDomainCheckResult> {
  const { name, value } = domainRecord(row.domain, token)
  let result: SsoDomainCheckResult
  let code: string | undefined
  try {
    result = recordsMatch(await deps.sso.dns.resolveTxt(name, value), row.tokenHash) ? 'found' : 'missing'
  } catch (err) {
    if (!(err instanceof DnsUnavailableError)) throw err
    result = 'unavailable'
    code = err.code
  }
  deps.sso.metrics.domainChecks.inc({ outcome: result })
  deps.logger.info('Domain checked in DNS', { event: 'sso_domain_check', org_id: row.orgId, domain_id: row.id, domain: row.domain, outcome: result, via, ...(code ? { dns_error: code } : {}) })
  return result
}
