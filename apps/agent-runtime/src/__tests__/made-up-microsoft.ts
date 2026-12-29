/**
 * The made-up Microsoft of `infra/dev/fake-documents.ts` for the running program. The program goes its real way: through the proxy of a company,
 * with TLS, to the names of Microsoft. Nothing leaves this machine. The proxy is a setting of the whole process, so a file of tests has one.
 */
import { expect } from 'bun:test'
import { openCompany } from '@nexgile/agent-runtime/testing'
import { DEV_SHAREPOINT, startFakeDocuments, type FakeDocuments } from '../../../../infra/dev/fake-documents.ts'
import type { Program } from '../program.ts'
import { call, type TestCaller } from './callers.ts'

const { clientId, secret } = DEV_SHAREPOINT.forPeople
export const MICROSOFT = 'https://login.microsoftonline.com/fabrikam.onmicrosoft.test/oauth2/v2.0'
export const PROXY_LOGIN = 'runtime:made-up-word'

export interface MadeUpMicrosoft {
  docs: FakeDocuments
  /** Every token that Microsoft gave to the program. */
  tokens: string[]
  /** Lines for the settings of the program: its way out, and a connection of an area with the documents of these sites. */
  network: string
  connection(name: string, sites: readonly string[]): string
  /** What the settings read from the environment. */
  env: Record<string, string>
  /** The browser of this person goes to Microsoft, agrees there with this account and comes back. */
  connect(program: Program, person: TestCaller, name: string, account: string): Promise<void>
  close(): Promise<void>
}

/** On a machine with openssl: `hasOpenssl`. `also`: other systems of `docs`, by the names of their hosts. */
export async function openMicrosoft({ also = [] }: { also?: readonly string[] } = {}): Promise<MadeUpMicrosoft> {
  const [docs, company] = [await startFakeDocuments({ port: 0 }), (await openCompany({ names: ['graph.microsoft.com', 'login.microsoftonline.com', 'fabrikam.sharepoint.com', ...also], login: PROXY_LOGIN }))!]
  const tokens: string[] = []
  const door = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    tls: company.server,
    async fetch(request) {
      const { host, pathname, search } = new URL(request.url)
      const body = await request.arrayBuffer()
      const answer = await docs.server.ask(`https://${host}${pathname}${search}`, { method: request.method, headers: request.headers, ...(body.byteLength > 0 ? { body } : {}) })
      if (pathname.endsWith('/token')) {
        const { access_token, refresh_token } = (await answer.clone().json()) as Record<string, string>
        tokens.push(...[access_token, refresh_token].filter((token) => token !== undefined))
      }
      return answer
    },
  })
  company.leadTo(door.port!)
  // a program that was started with another `env` than the one of the process would go past the proxy, to the real systems. So this proxy refuses it
  for (const name of ['HTTPS_PROXY', 'https_proxy']) process.env[name] = company.address
  return {
    docs,
    tokens,
    network: `network: { proxy: "${company.address}", proxyLogin: { env: PROXY_LOGIN }, noProxy: [127.0.0.1], certificates: [${company.dir}/ca.pem] }\n`,
    connection: (name, sites) => `      ${name}:
        kind: sharepoint
        settings:
          sites: ${JSON.stringify(sites)}
          sign_in: { person: { authorize_url: "${MICROSOFT}/authorize", token_url: "${MICROSOFT}/token", client_id: ${clientId}, scope: offline_access Sites.Read.All, client_in: body } }
        secret: { env: HANDBOOK_CLIENT }
`,
    env: { HANDBOOK_CLIENT: secret, PROXY_LOGIN },
    async connect(program, person, name, account) {
      const { status, headers } = await call(program, person, 'POST', `/api/v1/areas/finance/my-connections/${name}/connect`)
      expect([status, headers.get('location')!.startsWith(`${MICROSOFT}/authorize?`)]).toEqual([303, true])
      const back = new URL(docs.graph.asPerson.agree(headers.get('location')!, docs.graphPeople.get(account)!))
      const attempt = headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
      const done = await call(program, { ...person, headers: { ...person.headers, cookie: `${person.headers.cookie}; ${attempt}` } }, 'GET', `/connect/callback${back.search}`)
      expect([done.status, String(done.body).includes('Your account is connected')]).toEqual([200, true])
    },
    async close() {
      await door.stop(true)
      company.close()
      await docs.server.stop()
    },
  }
}
