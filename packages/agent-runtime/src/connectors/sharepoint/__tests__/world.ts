/** The made-up Microsoft as the SharePoint of a company: its sites, its people, and a connector for each question. */
import { DEV_SHAREPOINT, startFakeDocuments, type FakeDocuments } from '../../../../../../infra/dev/fake-documents.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import type { HttpConnection } from '../../http/index.ts'
import { createSharePointConnector, type SharePointConnectorOptions } from '../index.ts'

export type Graph = FakeDocuments['graph']
export type Site = ReturnType<Graph['site']>
export type Library = ReturnType<Site['library']>
export type Person = ReturnType<Graph['person']>
export type { FakeDocuments }

const { clientId, secret } = DEV_SHAREPOINT.forPeople
const BACK = 'http://127.0.0.1:4150/connect/callback'
export const SCOPE = 'offline_access Sites.Read.All'
export const GRAPH = 'https://graph.microsoft.com/v1.0'

export const settingsFor = (sites: readonly string[], more: JsonObject = {}): JsonObject => ({
  sites: [...sites],
  sign_in: { person: { authorize_url: 'https://login.microsoftonline.com/fabrikam.onmicrosoft.test/oauth2/v2.0/authorize', token_url: 'https://login.microsoftonline.com/fabrikam.onmicrosoft.test/oauth2/v2.0/token', client_id: clientId, scope: SCOPE } }, ...more,
})
export const callOf = (question: string, more: Partial<ToolCall> = {}, limit = 10): ToolCall => ({
  areaId: 'support', connection: 'handbook', operation: { search: '${input.question}', limit }, input: { question }, outputSchema: null, forPerson: 'mia', attemptId: null, key: null, expectVersion: null, timeoutMs: 30_000, ...more,
})

export interface Part {
  title: string
  address: string
  version: string
  changed_at: string
  place: string
  text: string
  is_read: boolean
  also_at: string[]
}
/** The parts of an answer, or an error that says what came in their place. */
export function partsOf(outcome: ToolOutcome): Part[] {
  if (outcome.kind !== 'done') throw new Error(`It should be done: ${JSON.stringify(outcome)}`)
  return outcome.output as unknown as Part[]
}
export const titlesOf = (outcome: ToolOutcome): string[] => [...new Set(partsOf(outcome).map(({ title }) => title))].sort()

let running: Promise<FakeDocuments> | null = null
/** One server for the process of a test file. Each test makes sites, people and words of its own. */
export const documents = (): Promise<FakeDocuments> => (running ??= startFakeDocuments({ port: 0 }))
export async function closeDocuments(): Promise<void> {
  await (await running)?.server.stop()
  running = null
}

let count = 0
/** A name that no other test has. */
export const own = (name: string): string => `${name}-${++count}`

export class World {
  /** The people who have agreed, by the id under which Nexgile knows them. */
  readonly tokens = new Map<string, string>()
  settings: JsonObject = {}

  private constructor(
    readonly docs: FakeDocuments,
    readonly site: Site,
    readonly library: Library,
    readonly mia: Person,
    readonly victor: Person,
  ) {
    this.settings = settingsFor([site.address])
  }

  /** A site with one library that everybody in the company may read, and two people who have agreed. */
  static async open(): Promise<World> {
    const docs = await documents()
    const { graph } = docs
    const name = own('handbook')
    const site = graph.site(`/sites/${name}`, name)
    const world = new World(docs, site, site.library('Documents'), graph.person('Mia', `${own('mia')}@fabrikam.test`), graph.person('Victor', `${own('victor')}@fabrikam.test`))
    world.library.permissions('', [{ everyoneExceptExternal: true }])
    await world.agree('mia', world.mia)
    await world.agree('victor', world.victor)
    return world
  }

  async agree(id: string, person: Person, scope = SCOPE): Promise<void> {
    const asked = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: BACK, scope, state: 's' })
    const code = new URL(this.docs.graph.asPerson.agree(`https://login.microsoftonline.com/x/oauth2/v2.0/authorize?${asked}`, person)).searchParams.get('code')!
    const answer = await this.docs.server.ask('https://login.microsoftonline.com/fabrikam.onmicrosoft.test/oauth2/v2.0/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: secret, code, redirect_uri: BACK }) })
    this.tokens.set(id, ((await answer.json()) as { access_token: string }).access_token)
  }

  /** Every request of the connector goes to the made-up Microsoft; an address of this machine is called as it is. */
  readonly fetch: Fetch = (address, init) => (String(address).startsWith('https://') ? this.docs.server.ask(String(address), init) : fetch(address, init))

  connector(more: Partial<SharePointConnectorOptions> = {}) {
    return createSharePointConnector({
      connectionOf: async (areaId, name, person): Promise<HttpConnection | null> => (areaId === 'support' && name === 'handbook' ? { settings: this.settings, secret: (person !== null && this.tokens.get(person)) || null } : null),
      fetch: this.fetch, ...more,
    })
  }

  ask(question: string, person = 'mia', more: Partial<ToolCall> = {}, limit?: number): Promise<ToolOutcome> {
    return this.connector().read(callOf(question, { forPerson: person, ...more }, limit))
  }

  /** The paths that were asked at Microsoft while this ran. */
  async asked(work: () => Promise<unknown>): Promise<string[]> {
    const { seen } = this.docs.server
    const from = seen.length
    await work()
    return seen.slice(from).map(({ method, host, path }) => `${method} ${host}${path}`)
  }
}
