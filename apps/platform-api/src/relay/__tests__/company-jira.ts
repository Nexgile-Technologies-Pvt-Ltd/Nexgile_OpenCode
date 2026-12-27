/**
 * The Jira Data Center of a company's network for `apps/web/e2e/specs/specs-jira-relay.e2e.ts`, in a process of its own: the made-up one
 * (`test/fakes/fake-jira.ts`) below a path of its host, with a certificate of the company's own. It has the project SHOP with two tickets,
 * HR, which the relay's file does not list, and an account that reads and one that also writes. It writes down what it was asked.
 * `bun company-jira.ts <token> <token that may write>`.
 */
import { createFakeJira, type JiraTicketView } from '../../../test/fakes/fake-jira.ts'
import { serveSources, type SeenRequest } from '../../../test/fakes/source-server.ts'
import { createRunnerCa } from '../../modules/runners/providers/runner-ca.ts'

export interface JiraStarted {
  /** As people in the network open it. */
  address: string
  certificate: string
  /** The keys of the two tickets. */
  tickets: [string, string]
}
/** What a test asks for; each answers with JSON. */
export type JiraAsk =
  | { do: 'see'; key: string }
  | { do: 'comment'; key: string; text: string }
  /** The requests since the last question. */
  | { do: 'seen' }

if (import.meta.main) {
  const [token, writeToken] = process.argv.slice(2) as [string, string]
  const { certPem: cert, keyPem: key } = createRunnerCa({ commonName: 'localhost', ca: false, keyUsage: null })
  let answer: (req: Request) => Promise<Response> = async () => new Response('not yet', { status: 503 })
  const front = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 120, tls: { cert, key }, fetch: (req) => answer(req) })
  const address = `https://localhost:${front.port}/tracker`

  const jira = createFakeJira({ product: 'datacenter', address })
  const reader = jira.person('Nexgile Specs', 'nexgile-specs@plant.test')
  const writer = jira.person('Nexgile Specs (writes)', 'nexgile-writes@plant.test', { editor: true })
  jira.token(token, { account: reader })
  jira.token(writeToken, { account: writer })
  const jo = jira.person('Jo Berg', 'jo@plant.test')
  const shop = jira.project('SHOP', 'Web shop', { readers: [reader, writer] })
  jira.project('HR', 'People', { readers: [reader, writer] }).addTicket({ title: 'A salary of the plant', type: 'Bug' })
  const tickets: JiraStarted['tickets'] = [
    shop.addTicket({ title: 'Share a basket', type: 'Story', priority: 'High', labels: ['basket'] }),
    shop.addTicket({ title: 'The total is wrong', type: 'Bug' }),
  ]
  jira.comment(tickets[1], { by: jo, text: 'It is wrong only with a discount.' })

  const served = await serveSources([jira])
  answer = async (req) => {
    const { pathname, search } = new URL(req.url)
    const headers = new Headers(req.headers)
    headers.set('x-fake-host', new URL(address).host)
    return fetch(`${served.url}${pathname}${search}`, { method: req.method, headers, redirect: 'manual', decompress: false, ...(req.body ? { body: await req.arrayBuffer() } : {}) })
  }

  const done: { [K in JiraAsk['do']]: (ask: Extract<JiraAsk, { do: K }>) => unknown } = {
    see: ({ key }): JiraTicketView => jira.see(key),
    comment: ({ key, text }) => jira.comment(key, { by: jo, text }),
    seen: (): SeenRequest[] => served.seen.splice(0),
  }
  process.on('message', async ({ id, ask }: { id: number; ask: JiraAsk }) => {
    const said = await Promise.resolve().then(() => (done[ask.do] as (a: JiraAsk) => unknown)(ask)).catch((err: Error) => ({ wrong: err.message }))
    process.send!({ id, answer: said ?? null })
  })
  const started: JiraStarted = { address, certificate: cert, tickets }
  process.send!({ id: 0, answer: started })
}
