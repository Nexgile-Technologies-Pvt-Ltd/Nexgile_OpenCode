/**
 * The databases that a chat can ask (WIS-4) on the local stack: the switch is off by default, so a test opens it for its own organisation. The database is a
 * made-up shop in the stack's own PostgreSQL (`apps/platform-api/scripts/dev-data-shop.ts`), which the platform asks as it asks any other.
 */
import { expect, type APIRequestContext } from '@playwright/test'
import type { DataConnection, DataConnectionBody, DataConnectionPatch } from '@nexgile/platform-client'
import { platformScript, setFlag } from './admin.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'

export async function setDatabases(request: APIRequestContext, org: Pick<TestOrg, 'id' | 'slug'>, on: boolean): Promise<void> {
  await setFlag('cloud.data_agent', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.data_agent'], { timeout: 30_000 }).toBe(on)
}

export interface Shop {
  name: string
  host: string
  port: number
  database: string
  /** An account that can only read, and one that can write into the orders. */
  user: string
  writer: string
  password: string
}
const script = (...args: string[]): Promise<string> => platformScript(['scripts/dev-data-shop.ts', ...args])
export async function openShop(name: string, { tables = 0 }: { tables?: number } = {}): Promise<Shop> {
  return { name, ...(JSON.parse(await script('make', name, '--tables', String(tables))) as Omit<Shop, 'name'>) }
}
export const closeShop = ({ name }: Shop): Promise<string> => script('drop', name)
/** Something in the shop changes, by whoever owns it. */
export const inShop = ({ name }: Shop, statement: string): Promise<string> => script('sql', name, statement)
export const fillRecord = (connectionId: string, questions: number): Promise<string> => script('questions', connectionId, String(questions))

export const bodyOf = (shop: Shop, over: Partial<DataConnectionBody> = {}): DataConnectionBody => ({
  name: 'sales', system: 'postgresql', way: 'password', settings: { host: shop.host, port: shop.port, database: shop.database, user: shop.user, tls: 'off' }, secret: { password: shop.password }, ...over,
})
export const readConnection = async (request: APIRequestContext, org: TestOrg, connectionId: string): Promise<DataConnection> => (await platformClient(request).call('data.get', { params: { orgId: org.id, connectionId } })).connection
/** Waits for the end of its check. */
export async function checked(request: APIRequestContext, org: TestOrg, connectionId: string): Promise<DataConnection> {
  await expect.poll(async () => { const { isChecking, proof } = await readConnection(request, org, connectionId); return !isChecking && proof !== null }, { timeout: 60_000, intervals: [250] }).toBe(true)
  return readConnection(request, org, connectionId)
}
export async function connect(request: APIRequestContext, org: TestOrg, body: DataConnectionBody): Promise<DataConnection> {
  const { connection } = await platformClient(request).call('data.create', { params: { orgId: org.id }, body })
  return checked(request, org, connection.id)
}
export async function change(request: APIRequestContext, org: TestOrg, connectionId: string, body: Omit<DataConnectionPatch, 'expectedVersion'>): Promise<DataConnection> {
  const { version } = await readConnection(request, org, connectionId)
  return (await platformClient(request).call('data.update', { params: { orgId: org.id, connectionId }, body: { ...body, expectedVersion: version } })).connection
}
export async function ask(request: APIRequestContext, org: TestOrg, connectionId: string, title: string, statement: string): Promise<{ state: string; reason: string | null; rows: Array<Array<string | null>> }> {
  const { question, answer } = await platformClient(request).call('data.ask', { params: { orgId: org.id, connectionId }, body: { title, statement } })
  return { state: question.state, reason: question.reason, rows: answer?.rows ?? [] }
}
