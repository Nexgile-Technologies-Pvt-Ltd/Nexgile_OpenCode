/**
 * What the network of a company asks of everything that goes out of an installation for one organisation (CTL-10, docs/cloud/single-customer.md#the-network-of-the-company):
 * a proxy that is the only way out, and authorities for certificates of its own.
 *
 * platform-api's own calls follow `HTTPS_PROXY`, `NO_PROXY` and `NODE_EXTRA_CA_CERTS` by themselves. The workspaces that it makes in a cluster do not know them: they
 * are told here. A machine of the company's own has both in its own settings (docs/cloud/own-machines.md), so it is told nothing.
 */
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rootCertificates } from 'node:tls'

export interface CompanyNetwork {
  /** HTTPS_PROXY and NO_PROXY, for the gateways of the workspaces (`NEXGILE_EGRESS_UPSTREAM`, `_DIRECT`). */
  proxy: { url: string; direct: string } | null
  /** PLATFORM_PROXY_RESOLVES: names outside are not known here, the proxy looks them up (`safeFetch`). */
  proxyResolves: boolean
  /** The company's of NODE_EXTRA_CA_CERTS, as PEM: whom the workspaces trust too. */
  authorities: string | null
}

export const NO_COMPANY_NETWORK: CompanyNetwork = { proxy: null, proxyResolves: false, authorities: null }

/** At AWS the same file holds who certifies the database (infra/db/aws-database-authorities.pem). That is no business of a workspace. */
const isOfDatabases = (pem: string): boolean => /^OU=Amazon RDS$/m.test(new X509Certificate(pem).subject)

const CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g

/** Where several organisations share the product, the variables say something about our own servers and nothing about a workspace. */
export function parseCompanyNetwork(resolves: string | undefined, all: Record<string, string | undefined>, isOwn: boolean, problems: string[]): CompanyNetwork {
  const said = (all.HTTPS_PROXY ?? all.https_proxy ?? '').trim()
  const proxyResolves = resolves === '1'
  if (proxyResolves && !isOwn) problems.push('PLATFORM_PROXY_RESOLVES: only an installation for one organisation can leave looking names up to a proxy (PLATFORM_SINGLE_ORG=1)')
  else if (proxyResolves && !said) problems.push('PLATFORM_PROXY_RESOLVES: there is no proxy (HTTPS_PROXY)')
  if (!isOwn) return NO_COMPANY_NETWORK

  let proxy: CompanyNetwork['proxy'] = null
  if (said) {
    const url = URL.parse(said)
    // a password would stand in the variables of every gateway
    if (!url || url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) problems.push('HTTPS_PROXY: must be http://<host>:<port>, without a user name and a password')
    else proxy = { url: url.origin, direct: (all.NO_PROXY ?? all.no_proxy ?? '').trim() }
  }
  let authorities: string | null = null
  const file = all.NODE_EXTRA_CA_CERTS?.trim()
  if (file) {
    try {
      const found = readFileSync(file, 'utf8').match(CERTIFICATE)
      if (found) authorities = found.filter((pem) => !isOfDatabases(pem)).join('\n') || null
      else problems.push(`NODE_EXTRA_CA_CERTS: ${file} holds no PEM certificate`)
    } catch {
      problems.push(`NODE_EXTRA_CA_CERTS: cannot read ${file}, or something in it that says it is a certificate is none`)
    }
  }
  return { proxy, proxyResolves, authorities }
}

/** The public authorities and these, as the one file that programs in a workspace read. */
export const withPublicAuthorities = (...pems: string[]): string => `${[...rootCertificates, ...pems].map((pem) => pem.trim()).join('\n')}\n`
