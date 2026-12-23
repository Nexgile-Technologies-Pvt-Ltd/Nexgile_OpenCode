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

/** Hosts that answer from the fake: Microsoft's, Google's, Atlassian's, Notion's and Figma's own, and the made-up customer's. */
export const FAKE_DOCUMENT_HOSTS = ['login.microsoftonline.com', 'graph.microsoft.com', 'fabrikam.sharepoint.com', 'fabrikam-my.sharepoint.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'api.atlassian.com', 'api.media.atlassian.com', 'fabrikam.atlassian.net', 'confluence.fabrikam.test', 'jira.fabrikam.test', 'api.notion.com', 'api.figma.com', 'figma-alpha-api.s3.us-west-2.amazonaws.com'] as const

/** A public address (of example.com's range, never called): the fake's own is this machine's, which the rules refuse. */
const SHOWN_ADDRESS = '93.184.215.14'

export function developmentRules(fakeUrl: string, hosts: readonly string[] = FAKE_DOCUMENT_HOSTS): FetchRules {
  const fake = new URL(fakeUrl)
  const isFake = (host: string) => hosts.includes(host.toLowerCase())
  return {
    async resolve(host) {
      return isFake(host) ? [SHOWN_ADDRESS] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address)
    },
    fetch(input, init) {
      const url = new URL(input)
      if (!isFake(url.hostname)) return fetch(input, init)
      const headers = new Headers(init.headers)
      headers.set('x-fake-host', url.host)
      return fetch(new URL(url.pathname + url.search, fake), { ...init, headers })
    },
  }
}
