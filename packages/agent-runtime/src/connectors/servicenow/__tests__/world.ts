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

interface ServicelyState {
  servicely: { ignored: Array<{ part: string; why: string; in: string }>; tables?: unknown }
}
/** What Servicely left out without a word. */
export const ignoredBy = (world: World): string[] => (world.state() as unknown as ServicelyState).servicely.ignored.map(({ part }) => part)
