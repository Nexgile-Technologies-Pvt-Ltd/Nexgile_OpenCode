/** Servicely, the made-up service desk, as the instance of a connection. */
import { DEV_SERVICELY, startFakeBusiness, type FakeBusiness, type World } from '../../../../../../infra/dev/fake-business.ts'
import type { Json, JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../../../contracts/index.ts'
import type { HttpConnection } from '../../http/index.ts'
import { createServiceNowConnector, type ServiceNowConnectorOptions, type ServiceNowSettings } from '../index.ts'

let business: Promise<FakeBusiness> | null = null
/** The process of a test file has one server for all its tests; each of them gets a world of its own. */
export async function openServicely(start?: JsonObject): Promise<World> {
  business ??= startFakeBusiness({ port: 0 })
  return (await business).openWorld(start ? { servicely: start } : undefined)
}
export async function closeServicely(): Promise<void> {
  await (await business)?.stop()
  business = null
}

export type User = keyof typeof DEV_SERVICELY.users
export const signInAs = (user: User): { sign_in: ServiceNowSettings['sign_in']; secret: string } => ({ sign_in: { basic: { user } }, secret: DEV_SERVICELY.users[user].password })

/** One call as the gateway makes it. */
export const callOf = (operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'finance', connection: 'desk', operation, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...more,
})

export function connected(settings: Partial<ServiceNowSettings> & { url: string }, secret: string | null, more: Partial<ServiceNowConnectorOptions> = {}): { connection: HttpConnection; connector: ToolConnector } {
  const connection: HttpConnection = { settings: settings as JsonObject, secret }
  return { connection, connector: createServiceNowConnector({ connectionOf: async (areaId, name) => (areaId === 'finance' && name === 'desk' ? connection : null), ...more }) }
}

/** A connector to a Servicely, signed in as one of its users. */
export function deskOf(world: World, user: User = 'svc.agents', more: Partial<ServiceNowConnectorOptions> & { settings?: Partial<ServiceNowSettings> } = {}): ToolConnector {
  const { settings, ...options } = more
  const { sign_in, secret } = signInAs(user)
  return connected({ url: world.urls.servicely, sign_in, ...settings }, secret, options).connector
}

export const list = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'array', items: { type: 'object', properties, required } })
export const one = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'object', properties, required })
export const text = (more: JsonObject = {}): JsonObject => ({ type: 'string', ...more })

export function done(outcome: ToolOutcome): Extract<ToolOutcome, { kind: 'done' }> & { output: Json } {
  if (outcome.kind !== 'done') throw new Error(`It should be done: ${JSON.stringify(outcome)}`)
  return outcome
}

type Row = Record<string, string>
interface ServicelyState {
  servicely: { ignored: Array<{ part: string; why: string; in: string }>; tables: Record<string, Row[]>; journal: Array<{ element: string; element_id: string; value: string }> }
}
/** What Servicely left out without a word. */
export const ignoredBy = (world: World): string[] => stateOf(world).ignored.map(({ part }) => part)
const stateOf = (world: World) => (world.state() as unknown as ServicelyState).servicely
/** The records of a table as they are stored, without going through the connector. */
export const rowsOf = (world: World, table = 'incident'): Row[] => stateOf(world).tables[table]!
export const journalOf = (world: World) => stateOf(world).journal

/** An instance with a habit that Servicely does not have: what it answers to some calls is changed on the way. */
export function answersWith(isMeant: (method: string, url: URL) => boolean, change: (body: string, headers: Headers) => string): typeof fetch {
  return (async (input: string, init: RequestInit) => {
    const response = await fetch(input, init)
    if (!isMeant(init.method!, new URL(input))) return response
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    const body = change(await response.text(), headers)
    return new Response(body, { status: response.status, headers })
  }) as unknown as typeof fetch
}

/** Whoever works in the instance beside the agent. */
export async function handWrites(world: World, id: string, values: JsonObject, user: User = 'eddie.editor', table = 'incident'): Promise<void> {
  const response = await fetch(`${world.urls.servicely}/api/now/table/${table}/${id}`, { method: 'PATCH', headers: { authorization: `Basic ${btoa(`${user}:${DEV_SERVICELY.users[user].password}`)}`, 'content-type': 'application/json' }, body: JSON.stringify(values) })
  if (!response.ok) throw new Error(await response.text())
}
