/** The made-up Salesforce for the tests of what is there beside the common list: one connection, as somebody who works there. */
import { afterAll, beforeAll, beforeEach, expect } from 'bun:test'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../../../../../../infra/dev/fake-apps/salesforce.ts'
import type { AppEntry, JsonObject, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'

export const MINUTE = 60_000
const START = new Date('2027-03-31T09:00:00Z')

export interface SalesforceWorld {
  apps: FakeApps
  connector: AppConnector
  state(): any
  later(ms: number): void
  /** What the settings of the connection say under "only". */
  only(bounds: Record<string, Record<string, string[]>>): void
  as(person: 'mia' | 'victor' | 'olivia' | 'eddie' | 'adam'): void
  call(action: string, input: JsonObject, more?: Partial<ToolCall>): ToolCall
  ask(action: string, input?: JsonObject, more?: Partial<ToolCall>): Promise<ToolOutcome>
  read(action: string, input?: JsonObject, more?: Partial<ToolCall>): Promise<any>
  write(action: string, input: JsonObject, more?: Partial<ToolCall>): Promise<ToolOutcome>
  done(action: string, input: JsonObject, more?: Partial<ToolCall>): Promise<any>
  /** The same call as often as somebody tries it, each time with what the tries before have written down. */
  tries(action: string, input: JsonObject, more?: Partial<ToolCall>): () => Promise<ToolOutcome>
  /** What a person would see before they say yes. */
  shown(action: string, input: JsonObject): Promise<any>
  /** The action with a person who has seen it and said yes. */
  sure(action: string, input: JsonObject): Promise<any>
  now(): Date
  /** What a start would tell of since then. */
  happened(start: string, chosen: JsonObject, since: Date): Promise<AppEntry[]>
  /** So many calls have gone out since the last time that somebody asked. */
  calls(): number
}
export const outputOf = (outcome: ToolOutcome): any => {
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return outcome.output
}

/** To be called once in a file. What it gives is new before each test. */
export function salesforceWorld(): SalesforceWorld {
  let time = START
  let secret = ''
  let bounds: JsonObject = {}
  let count = 0
  let used = 0
  const world = {
    state: () => world.apps.state('salesforce') as any,
    later: (ms: number) => { time = new Date(time.getTime() + ms) },
    only: (all) => { bounds = all },
    as: (person) => { secret = deskToken('salesforce', person) },
    call: (action, input, more = {}) => ({
      areaId: 'office', connection: 'mine', operation: { app: 'salesforce', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: attemptOf(++count, time), key: `run-1/${count}`, expectVersion: null, timeoutMs: 20_000, ...more,
    }),
    ask: (action, input = {}, more = {}) => world.connector.read({ ...world.call(action, input, more), attemptId: null, key: null }),
    read: async (action, input, more) => outputOf(await world.ask(action, input, more)),
    write: (action, input, more) => world.connector.write(world.call(action, input, more)),
    done: async (action, input, more) => outputOf(await world.write(action, input, more)),
    tries: (action, input, more) => {
      const wants = world.call(action, input, more)
      let known: JsonObject | null = null
      return () => world.connector.write({ ...wants, memory: { known, write: async (value) => { known = value } } })
    },
    shown: async (action, input) => outputOf((await world.connector.shows!(world.call(action, input))) as ToolOutcome),
    sure: async (action, input) => world.done(action, input, { agreed: await world.shown(action, input) }),
    now: () => time,
    happened: async (start, chosen, since) => {
      const found = await world.connector.happened!({ areaId: 'office', connection: 'mine', app: 'salesforce', start, version: '1', chosen, since, until: new Date(time.getTime() + 1) })
      if (!found.ok) throw new Error(JSON.stringify(found))
      return [...found.entries]
    },
    calls: () => {
      const all: number = world.state().calls_today
      const since = all - used
      used = all
      return since
    },
  } as SalesforceWorld
  beforeAll(async () => { world.apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => world.apps.stop())
  beforeEach(() => {
    time = START
    used = 0
    bounds = {}
    world.as('mia')
    world.apps.reset()
    world.connector = createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: 'salesforce', sign_in: { area: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site }, ...(Object.keys(bounds).length > 0 && { only: bounds }), made_up: world.apps.url }, secret }) })
  })
  return world
}
export const isNumber = expect.stringMatching(/^[A-Za-z0-9]{18}$/)
