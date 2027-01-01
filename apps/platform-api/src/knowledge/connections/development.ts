/**
 * SRC-2 (#893): where the made-up document systems of a development machine are (`KNOWLEDGE_CONNECTIONS_FAKE_URL`,
 * `infra/dev/fake-documents.ts`). The configuration refuses the variable outside development and test.
 *
 * The product calls the hosts it always calls; the ones below then answer from the fake server, which is told the host's
 * name in `x-fake-host`. Every other host is looked up and checked as ever, so an address in a private network is still
 * refused on a development machine.
 */
import { lookup } from 'node:dns/promises'
import type { FetchRules } from './session.ts'

/** Hosts that answer from the fake: Microsoft's, Google's, Atlassian's, Notion's, Slack's, GitHub's, GitLab's, Linear's and Figma's own, and the made-up customer's. */
export const FAKE_DOCUMENT_HOSTS = ['login.microsoftonline.com', 'graph.microsoft.com', 'smba.trafficmanager.net', 'login.botframework.com', 'fabrikam.sharepoint.com', 'fabrikam-my.sharepoint.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'admin.googleapis.com', 'api.atlassian.com', 'api.media.atlassian.com', 'fabrikam.atlassian.net', 'confluence.fabrikam.test', 'jira.fabrikam.test', 'mcp.fabrikam.test', 'mcp.northwind.test', 'login.northwind.test', 'api.notion.com', 'slack.com', 'api.github.com', 'gitlab.com', 'api.linear.app', 'github.fabrikam.test', 'gitlab.fabrikam.test', 'api.figma.com', 'figma-alpha-api.s3.us-west-2.amazonaws.com', 'zoom.us', 'api.zoom.us', 'us02web.zoom.us', 'meet.googleapis.com'] as const

/** The host of `infra/dev/fake-service-files.ts`, from which Studio reads the file of a service on a development machine (CNX-12). */
export const FAKE_SERVICE_FILE_HOSTS = ['files.ledgerly.test'] as const

/** The Git hosts of `infra/dev/fake-open-git.ts`, whose repositories everybody can read (BLD-7): the two largest, and one that nobody knows. */
export const FAKE_OPEN_GIT_HOSTS = ['github.com', 'gitlab.com', 'git.northwind.test'] as const

/** The scanners that the fake of the document systems answers for too (SCN-3, `infra/dev/fake-scanners.ts`). */
export const FAKE_SCANNER_HOSTS = ['sonar.fabrikam.test', 'sonarcloud.io', 'api.snyk.io', 'api.eu.snyk.io'] as const

/** The made-up shops that an attack test of the local stack may attack (SCN-6, `infra/dev/fake-weak-shops.ts`): each address below this name is one of its own. */
export const WEAK_SHOP_HOSTS = (host: string): boolean => host.toLowerCase().endsWith('.weak-shop.test')

/** A public address (of example.com's range, never called): the fake's own is this machine's, which the rules refuse. */
const SHOWN_ADDRESS = '93.184.215.14'

/** The fakes with the hosts that each answers for; an address alone is the document systems'. */
export function developmentRules(fakes: string | ReadonlyArray<{ url: string; hosts: readonly string[] | ((host: string) => boolean) }>): FetchRules {
  const servers = (typeof fakes === 'string' ? [{ url: fakes, hosts: FAKE_DOCUMENT_HOSTS as readonly string[] }] : fakes).map((f) => ({ ...f, url: new URL(f.url) }))
  const fakeOf = (host: string) => servers.find(({ hosts }) => (typeof hosts === 'function' ? hosts(host) : hosts.includes(host.toLowerCase())))?.url
  return {
    async resolve(host) {
      return fakeOf(host) ? [SHOWN_ADDRESS] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address)
    },
    fetch(input, init) {
      const url = new URL(input)
      const fake = fakeOf(url.hostname)
      if (!fake) return fetch(input, init)
      const headers = new Headers(init.headers)
      headers.set('x-fake-host', url.host)
      return fetch(new URL(url.pathname + url.search, fake), { ...init, headers })
    },
  }
}
