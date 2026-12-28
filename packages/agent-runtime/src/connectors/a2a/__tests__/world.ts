/** The connector in front of the made-up freight agent of another company (BAS-3), with a book in memory. */
import { FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, startFakeApps, type FakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { type A2aConnectorOptions, createA2aConnector } from '../connector.ts'
import { MemoryBook } from '../memory-book.ts'

export const KEY = Object.keys(FREIGHT_KEYS)[0]!

export interface SeenTask {
  id: string
  state: string
  asked: Array<{ message: string; words: string }>
  call_backs: Array<{ url: string }>
  lines: number
}

export interface World {
  apps: FakeApps
  book: MemoryBook
  connector: ReturnType<typeof createA2aConnector>
  settings: JsonObject
  /** A second program with the same book, as after a restart. */
  again(options?: Partial<A2aConnectorOptions>): ReturnType<typeof createA2aConnector>
  read(over?: Partial<ToolCall>): ToolCall
  write(over?: Partial<ToolCall>): ToolCall
  /** What the other agent has: its tasks, the newest last. */
  tasks(): SeenTask[]
  close(): Promise<void>
}

export async function world(more: Partial<A2aConnectorOptions> = {}, settings: JsonObject = {}): Promise<World> {
  const apps = await startFakeApps({ port: 0 })
  await apps.do('a2a', 'card', { sign_in: 'key' })
  const book = new MemoryBook()
  const at: World['settings'] = { url: `${apps.at(FREIGHT_HOST)}/.well-known/agent-card.json`, sign_in: { header: FREIGHT_KEY_HEADER }, ...settings }
  const again: World['again'] = (options = {}) => createA2aConnector({ talks: book, connectionOf: async (_area, name) => (name === 'freight' ? { settings: at, secret: KEY } : null), ...more, ...options })
  let number = 0
  const call = (over: Partial<ToolCall>): ToolCall => ({
    areaId: 'sales', connection: 'freight', operation: {}, input: {}, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, from: { runId: 'run-1', requestKey: `step-${++number}` }, timeoutMs: 20_000, ...over,
  })
  return {
    apps, book, settings: at, again, connector: again(),
    read: (over = {}) => call({ operation: { skill: 'find-shipment', digest: FIND, message: '${input.question}' }, input: { question: 'Where is shipment 88213?' }, mayWait: true, ...over }),
    write: (over = {}) => call({ operation: { skill: 'change-delivery-day', digest: CHANGE, data: { number: '${input.number}', day: '${input.day}' }, key_sent_as: 'none' }, input: { number: '88213', day: dayAhead(7) }, attemptId: `attempt-${number}`, ...over }),
    tasks: () => (apps.state('a2a') as { agent: { tasks: SeenTask[] } }).agent.tasks,
    close: () => apps.stop(),
  }
}

/** Those of the usual card, version 3.1. */
export const FIND = 'sha256:f9e24e44a253b60528b6cf2cf0be2653751e51a1badab884696df526483d7072'
export const CHANGE = 'sha256:7260f5ad82f421e5d3a0f7ae7100326031d08a4e572a83af2834d42098a418e3'
export const INVOICE = 'sha256:fb3eaf0ae1338124a0539dd8c5306d6527c910aa08a7d68996aff5e34d790938'

/** A day on which they deliver. */
export function dayAhead(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000)
  return new Date(date.getTime() + (date.getUTCDay() === 0 ? 86_400_000 : 0)).toISOString().slice(0, 10)
}
export const codeOf = (outcome: ToolOutcome): string => ('code' in outcome ? `${outcome.kind} ${outcome.code}` : outcome.kind)
