/**
 * CTL-7 (#2387): how the platform calls the sources that people sign in to. In the internet: under the rules for addresses that customers
 * give (../../http/safe-fetch.ts), and nothing here is used. On a development machine the made-up services answer without HTTPS
 * (`SOURCES_FAKE_URL`, infra/dev/fake-oauth-mcp.ts): a workspace knows them as `host.docker.internal`, a browser as `localhost`. The
 * configuration refuses the variable outside development and test.
 */
import type { FetchRules } from '../../knowledge/connections/session.ts'
import type { Service } from './ways.ts'

export interface CallRules {
  /** How a call to this address leaves; undefined: as every call to an address that a customer gave. */
  rules(url: URL): FetchRules | undefined
  isDevelopment(url: URL): boolean
  pageOf(service: Service | string): string | undefined
}

export const inTheInternet: CallRules = { rules: () => undefined, isDevelopment: () => false, pageOf: () => undefined }

const NAMES = ['localhost', '127.0.0.1', 'host.docker.internal']

export function madeUpAt(fake: string): CallRules {
  const at = new URL(fake)
  const isDevelopment = (url: URL) => url.protocol === 'http:' && url.port === at.port && NAMES.includes(url.hostname)
  return {
    isDevelopment,
    pageOf: () => undefined,
    rules: (url) =>
      isDevelopment(url)
        ? {
            // the server is told the name that it was called by, as in the internet
            via: (to, init) => fetch(new URL(to.pathname + to.search, at), { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), host: to.host } }),
          }
        : undefined,
  }
}
