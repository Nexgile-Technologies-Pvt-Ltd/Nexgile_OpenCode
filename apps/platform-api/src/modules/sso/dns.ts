/**
 * DNS lookups of verified domains (PLT-18 step 3): every TXT lookup goes through one `DomainTxtResolver`, chosen by
 * `PLATFORM_SSO_DNS_RESOLVER` (`resolverFor`). Tests inject their own.
 *
 * - `system`: `node:dns/promises`' `Resolver` (c-ares in Bun), with `PLATFORM_SSO_DNS_SERVERS` passed to
 *   `setServers` when set, 5 s per try, 2 tries, and 12 s in all.
 * - `dev-test-tld` (refused at startup outside `development` and `test`): answers the record the caller expects for
 *   any name under the reserved `.test` top-level domain (RFC 2606), and nothing for any other name, so the local
 *   manual check and the end-to-end tests verify `acme.test` without DNS.
 *
 * What a lookup means for a domain: records (possibly none of ours), "no such record" (`[]`: NXDOMAIN or no TXT data,
 * which Bun 1.3.10 answers `ENOTFOUND` and Node `ENODATA`), or `DnsUnavailableError` (a timeout, `SERVFAIL`, a refused
 * or unreachable server). Only the last is "unknown": it never counts as missing, so a DNS outage never lapses a
 * domain. Checked on Bun 1.3.10 against a local DNS server: TXT answers, NXDOMAIN and NOERROR without data
 * (`ENOTFOUND`), `SERVFAIL` (`ESERVFAIL`) and a server that never answers (`ETIMEOUT` after the timeout).
 */
import { Resolver } from 'node:dns/promises'
import type { SsoConfig } from '../../config.ts'

export interface DomainTxtResolver {
  /**
   * The TXT records of `name`, each as the strings DNS returned; `[]` when the name has none. `expected` is the value
   * the caller looks for, which only `dev-test-tld` uses (it answers it for `.test` names). Throws
   * `DnsUnavailableError` when DNS could not say.
   */
  resolveTxt(name: string, expected?: string): Promise<string[][]>
}

/** DNS could not answer (timeout, SERVFAIL, refused): the check is unknown, not missing. */
export class DnsUnavailableError extends Error {
  constructor(readonly code: string) {
    super(`DNS lookup failed (${code})`)
    this.name = 'DnsUnavailableError'
  }
}

/** Codes that mean the name has no TXT record (not a failure of DNS). */
const NO_RECORD_CODES: ReadonlySet<string> = new Set(['ENOTFOUND', 'ENODATA', 'NOTFOUND', 'NODATA'])

const TRY_TIMEOUT_MS = 5_000
const TRIES = 2
const TOTAL_TIMEOUT_MS = 12_000

/** `system`: c-ares through `node:dns/promises`, on the configured servers or the system's. */
export function systemResolver(servers: readonly string[] = [], timing: { tryTimeoutMs?: number; tries?: number; totalTimeoutMs?: number } = {}): DomainTxtResolver {
  const resolver = new Resolver({ timeout: timing.tryTimeoutMs ?? TRY_TIMEOUT_MS, tries: timing.tries ?? TRIES })
  if (servers.length > 0) resolver.setServers([...servers])
  const total = timing.totalTimeoutMs ?? TOTAL_TIMEOUT_MS
  return {
    async resolveTxt(name) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DnsUnavailableError('ETIMEOUT')), total)
      })
      try {
        return await Promise.race([resolver.resolveTxt(name), deadline])
      } catch (err) {
        if (err instanceof DnsUnavailableError) throw err
        const code = String((err as { code?: unknown }).code ?? 'EUNKNOWN')
        if (NO_RECORD_CODES.has(code)) return []
        throw new DnsUnavailableError(code.slice(0, 40))
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

/** `dev-test-tld`: the expected value for names under `.test`, nothing for any other name. Never DNS. */
export function devTestTldResolver(): DomainTxtResolver {
  return {
    async resolveTxt(name, expected) {
      const n = name.toLowerCase().replace(/\.$/, '')
      if (!n.endsWith('.test') || expected === undefined) return []
      return [[expected]]
    },
  }
}

export function resolverFor(config: Pick<SsoConfig, 'dnsResolver' | 'dnsServers'>): DomainTxtResolver {
  return config.dnsResolver === 'dev-test-tld' ? devTestTldResolver() : systemResolver(config.dnsServers)
}
