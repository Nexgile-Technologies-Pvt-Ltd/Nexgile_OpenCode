/**
 * What company C of the acceptance has beside the systems of the others (docs/agents/acceptance.md): a made-up Microsoft with the handbook of
 * the company, which the Runtime reaches through the company's proxy and under its real names, a list of devices, and a model that reads.
 */
import { SQL } from 'bun'
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { openCompany } from '../../packages/agent-runtime/src/testing/company-network.ts'
import { messageText, offeredToolName, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { DEV_SERVICELY } from '../dev/fake-business.ts'
import { DEV_SHAREPOINT, startFakeDocuments } from '../dev/fake-documents.ts'
import { dataIn } from '../dev/made-up-agents.ts'

const [LOGIN, GRAPH, SITES] = ['login.microsoftonline.com', 'graph.microsoft.com', 'fabrikam.sharepoint.com']
const SITE = '/sites/equipment'
const PROXY_LOGIN = 'runtime:made-up-word'
/** The people who may see the pages of the site. Adam, who looks after the agents, is not one of them. */
const READERS = ['owner@acme.test', 'editor@acme.test', 'member@acme.test']

interface PageText { title: string; html: string }

export interface Handbook {
  /** The settings of the Runtime that lead to it. The certificate that it trusts goes to `folder`, which a Runtime in a container can read. */
  settings(warehouseUrl: string, folder: string): { network: object; connections: Record<string, object> }
  secrets: Record<string, string>
  /** The login that may read the devices. */
  devicesUrl(warehouseUrl: string): string
  /** `by` writes a page, or its next version. */
  write(page: PageText & { by: string }): void
  /** The person takes the access to their account back at Microsoft, and the hour is over in which the last token still works. */
  takeBack(email: string): void
  close(): Promise<void>
}

export async function openHandbook(): Promise<Handbook> {
  const docs = await startFakeDocuments({ port: 0 })
  const network = await openCompany({ names: [LOGIN, GRAPH, SITES], login: PROXY_LOGIN })
  if (!network) throw new Error('Company C needs openssl, for the certificate of its proxy')
  const passOn = async (request: Request, host: string): Promise<Response> => {
    const { pathname, search } = new URL(request.url)
    const body = await request.arrayBuffer()
    return docs.server.ask(`https://${host}${pathname}${search}`, { method: request.method, headers: request.headers, redirect: 'manual', ...(body.byteLength > 0 && { body }) })
  }
  const microsoft = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: network.server, fetch: (request) => passOn(request, new URL(request.url).host) })
  network.leadTo(microsoft.port!)
  /** The browser of a person has no such proxy, so its page for the sign-in is at this machine. */
  const signIn = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => passOn(request, LOGIN) })
  const people = docs.graphPeople
  const site = docs.graph.site(SITE, 'Equipment')
  const pages = new Map<string, ReturnType<typeof site.page>>()
  const { clientId, secret } = DEV_SHAREPOINT.forPeople
  const path = '/fabrikam.onmicrosoft.test/oauth2/v2.0'
  return {
    settings(warehouseUrl, folder) {
      const { hostname, port, pathname } = new URL(warehouseUrl)
      const certificate = join(folder, 'handbook-ca.pem')
      copyFileSync(join(network.dir, 'ca.pem'), certificate)
      return {
        network: { proxy: network.address, proxyLogin: { env: 'ACCEPTANCE_PROXY_LOGIN' }, noProxy: ['127.0.0.1', 'localhost'], certificates: [certificate] },
        connections: {
          handbook: {
            kind: 'sharepoint',
            settings: { sites: [`https://${SITES}${SITE}`], sign_in: { person: { authorize_url: `http://127.0.0.1:${signIn.port}${path}/authorize`, token_url: `https://${LOGIN}${path}/token`, client_id: clientId, scope: 'offline_access Sites.Read.All', client_in: 'body' } } },
            secret: { env: 'ACCEPTANCE_HANDBOOK_CLIENT' },
          },
          inventory: { kind: 'sql', settings: { system: 'postgresql', host: hostname, port: Number(port || 5432), database: pathname.slice(1), user: INVENTORY.user, tls: 'off' }, secret: { env: 'ACCEPTANCE_INVENTORY_PASSWORD' } },
        },
      }
    },
    secrets: { ACCEPTANCE_PROXY_LOGIN: PROXY_LOGIN, ACCEPTANCE_HANDBOOK_CLIENT: secret, ACCEPTANCE_INVENTORY_PASSWORD: INVENTORY.password, ACCEPTANCE_DESK_PASSWORD: DEV_SERVICELY.users['svc.agents'].password },
    devicesUrl: (warehouseUrl) => Object.assign(new URL(warehouseUrl), { username: INVENTORY.user, password: INVENTORY.password }).href,
    write({ title, html, by }) {
      const [person, known] = [people.get(by)!, pages.get(title)]
      if (known) return known.change({ parts: [{ html }], publish: true, by: person })
      const page = site.page(title, { by: person, parts: [{ html }] })
      page.permissions(READERS.map((email) => ({ person: people.get(email)! })))
      pages.set(title, page)
    },
    takeBack(email) {
      docs.graph.asPerson.takeBackConsent(people.get(email)!, clientId)
      docs.graph.revokeTokens()
    },
    async close() {
      await Promise.all([microsoft.stop(true), signIn.stop(true), docs.server.stop()])
      network.close()
    },
  }
}

const INVENTORY = { user: `acceptance_devices_${crypto.randomUUID().slice(0, 8)}`, password: crypto.randomUUID() }
/** The devices of the company, with the person who has each of them. The login may read them and nothing else. */
export async function installDevices(url: string): Promise<() => Promise<void>> {
  const inside = new SQL(url, { max: 1 })
  await inside.unsafe(`create role ${INVENTORY.user} login password '${INVENTORY.password}'; create schema it;
    create table it.devices (device_no text primary key, holder text not null, kind text not null, age_months int not null);
    insert into it.devices values ('D-1', 'member@acme.test', 'phone', 30), ('D-2', 'member@acme.test', 'laptop', 40), ('D-3', 'member@acme.test', 'monitor', 6), ('D-4', 'editor@acme.test', 'phone', 2);
    grant connect on database ${new URL(url).pathname.slice(1)} to ${INVENTORY.user}; grant usage on schema it to ${INVENTORY.user}; grant select on it.devices to ${INVENTORY.user}`)
  await inside.close()
  return async () => {
    const last = new SQL(url, { max: 1 })
    await last.unsafe(`drop owned by ${INVENTORY.user}; drop role ${INVENTORY.user}`).finally(() => last.close())
  }
}

// --- The model --------------------------------------------------------------------------------------------------------------------------------

interface Rule { value: string | number; quote: string }
/** The sentences of a text that say something about this kind of device. */
function rulesIn(text: string, kind: string): { mostEuros: Rule | null; months: Rule | null } {
  const find = (words: string) => new RegExp(`[^.\\n]*\\b${kind}\\b[^.\\n]*${words}`, 'i').exec(text)
  const [costs, age] = [find('up to (\\d+) euros'), find('after (\\d+) months')]
  return { mostEuros: costs && { value: `${costs[1]}.00`, quote: costs[0].trim() }, months: age && { value: Number(age[1]), quote: age[0].trim() } }
}

/** Plays the adviser of the equipment desk, and the readers of single pages behind a decision. It says what stands there, and nothing else. */
export const playAdviser: FakeResponder = (body) => {
  const messages = (body?.messages ?? []) as Array<{ role: string; content: unknown }>
  const system = messages.filter(({ role }) => role === 'system' || role === 'developer').map(messageText).join('\n')
  if (!system.includes('You work at the equipment desk of a company.')) return undefined
  const say = (output: object) => ({ content: JSON.stringify(output) })
  const [input, page] = dataIn(messages.filter(({ role }) => role === 'user')) as [{ kind: string }, unknown]
  const search = offeredToolName(body, /find-rules/)
  if (!search) return say(rulesIn(String(page), input.kind))
  // what the program found in the sources, when the first answer was another one
  const corrected = [...messages.filter(({ role }) => role === 'user').slice(1).map(messageText).join('\n').matchAll(/- (mostEuros|months): ("[\d.]+"|\d+), because/g)].map(([, field, value]) => [field!, JSON.parse(value!) as string | number])
  const [seen] = messages.filter(({ role }) => role === 'tool')
  if (!seen) return { toolCalls: [{ name: search, arguments: { question: `${input.kind} cost months` } }] }
  const found = dataIn([seen])[0]
  const { mostEuros, months } = rulesIn(Array.isArray(found) ? (found as Array<{ text: string }>).map(({ text }) => text).join('\n') : '', input.kind)
  return say({ mostEuros: mostEuros?.value ?? '0.00', months: months?.value ?? 0, ...Object.fromEntries(corrected) })
}
