/** The gateway in front of the made-up freight agent of another company (OPN-3): the real connector, its tasks in the database, and the program that follows them. */
import { FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import type { Action, AgentPackage, Read } from '@nexgile/agent-spec/schema'
import { type A2aConnector, type A2aConnectorOptions, createA2aConnector, type FollowTimes, StoredTalks, TaskFollower } from '../../connectors/a2a/index.ts'
import type { ActionRequest, ActionResult, JsonObject, RunScope } from '../../contracts/index.ts'
import { Files, StoredCameAlong, USUAL_FILE_RULES } from '../../files/index.ts'
import { deleteOldLeft } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredAsksBack } from '../index.ts'
import { refundsPackage } from './package.ts'
import { type GatewayWorld, gatewayWorld } from './world.ts'

/** Those of the usual card, version 3.1. */
const FIND = 'sha256:f9e24e44a253b60528b6cf2cf0be2653751e51a1badab884696df526483d7072'
const CHANGE = 'sha256:7260f5ad82f421e5d3a0f7ae7100326031d08a4e572a83af2834d42098a418e3'
const words = { type: 'string', minLength: 1, maxLength: 1_000 } as const
const day = { type: 'string', format: 'date' } as const

export interface TaskThere {
  id: string
  state: string
  asked_by: string
  asked: Array<{ message: string; words: string }>
  call_backs: Array<{ url: string }>
  lines: number
}

export interface FreightWorld {
  w: GatewayWorld
  apps: FakeApps
  settings: JsonObject
  connector: A2aConnector
  talks: StoredTalks
  files: Files
  follower(times?: Partial<FollowTimes>): TaskFollower
  another(options?: Partial<A2aConnectorOptions>): A2aConnector
  /** A new run with the card, the settings and the shipments as they are at the beginning. */
  begin(change?: { settings?: JsonObject; action?: Partial<Action>; reads?: Partial<Record<'ask-freight' | 'get-shipment', Partial<Read>>> }, of?: 'workflow'): Promise<RunScope>
  next(way: string, more?: JsonObject): Promise<void>
  tasks(): TaskThere[]
  shipment(number: string): { day: string; changes: number }
  /** What it heard, word for word, over all its tasks. */
  heard(): string[]
  drop(): Promise<void>
}

export function freightPackage(change: { action?: Partial<Action>; reads?: Partial<Record<string, Partial<Read>>> } = {}): AgentPackage {
  const pkg = refundsPackage()
  const { state, source, owner, valid } = pkg.reads['get-invoice'] as unknown as Record<string, unknown>
  const stands = { state, source, owner, valid }
  const reads = {
    'ask-freight': {
      id: 'ask-freight', title: 'Ask the freight agent', connection: 'freight', call: { skill: 'find-shipment', digest: FIND, message: '${input.question}' }, input: { type: 'object', properties: { question: words }, required: ['question'] },
      output: { type: 'object', properties: { text: { type: 'string' }, files: { type: 'array', items: { type: 'string', format: 'file' }, maxItems: 10 }, status: { type: 'string' }, for: { type: 'string' }, day }, required: ['text'] }, ...stands, ...change.reads?.['ask-freight'],
    },
    'get-shipment': {
      id: 'get-shipment', title: 'Look up one shipment', connection: 'freight', call: { skill: 'find-shipment', digest: FIND, message: 'Where is shipment ${input.number}?', data: { number: '${input.number}' }, asks_back: 'nobody' }, input: { type: 'object', properties: { number: words }, required: ['number'] },
      output: { type: 'object', properties: { number: { type: 'string' }, status: { type: 'string' }, day }, required: ['number', 'status', 'day'] }, ...stands, ...change.reads?.['get-shipment'],
    },
  }
  const move = {
    id: 'move-delivery', title: 'Deliver a shipment on another day', object: 'invoice', connection: 'freight', call: { skill: 'change-delivery-day', digest: CHANGE, message: 'Please deliver shipment ${input.number} on ${input.day}.', data: { number: '${input.number}', day: '${input.day}' } },
    input: { type: 'object', properties: { number: words, day }, required: ['number', 'day'] }, output: { type: 'object', properties: { text: { type: 'string' }, day }, required: ['text'] }, effect: 'final', undo: null, key: ['${run.caseId}', '${input.number}', '${input.day}'], key_sent_as: 'none',
    check: { read: 'get-shipment', with: { number: '${input.number}' }, expect: '${output.day} == ${input.day}', late: '4s' }, limit: { count_of: 'actions', max: 5, per: 'day', for: 'area' }, approval: { when: 'never', reason: 'A test.' }, ...stands, ...change.action,
  }
  Object.assign(pkg.reads, reads as unknown as Record<string, Read>)
  Object.assign(pkg.actions, { 'move-delivery': move })
  pkg.connections!.connections.freight = { kind: 'a2a', access: 'itself' }
  pkg.workflows.refund!.steps.push({ id: 'ask', title: 'Ask', kind: 'read', read: 'ask-freight', with: { question: 'Where?' } } as never)
  pkg.agents['refund-agent']!.tools.push('read:ask-freight', 'read:get-shipment', 'action:move-delivery')
  return pkg
}

export async function freightWorld(): Promise<FreightWorld> {
  const w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  const apps = await startFakeApps({ port: 0 })
  const { store } = w.people.t
  const { clock } = w.people
  const talks = new StoredTalks({ store, clock })
  const files = new Files({ store, keys: w.keys, clock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => { throw error } })
  const world: FreightWorld = {
    w, apps, talks, files, settings: {},
    connector: undefined as unknown as A2aConnector,
    another: (options = {}) => createA2aConnector({ talks, now: clock.now, connectionOf: async () => ({ settings: world.settings, secret: Object.keys(FREIGHT_KEYS)[0]! }), ...options }),
    follower: (times) => new TaskFollower({ store, clock: w.parts.clock, engine: w.people.engine, agents: world.connector, stopped: async (question) => w.stop(question), log: { warn: (event, details) => void w.people.warnings.push({ event, details }) } }, times),
    async begin({ settings = {}, ...change } = {}, of) {
      apps.reset()
      await apps.do('a2a', 'card', { sign_in: 'key' })
      world.settings = { url: `${apps.at(FREIGHT_HOST)}/.well-known/agent-card.json`, sign_in: { header: FREIGHT_KEY_HEADER }, seconds: 5, ...settings }
      world.connector = world.another()
      Object.assign(w, { stop: () => null, package: freightPackage(change) })
      await openConnections(store, 'finance', w.package)
      w.people.engine.told.length = 0
      clock.forward(8 * DAY_MS)
      // the shipments are as they were at the beginning, so nobody has left anything there
      await store.inArea('finance', (tx) => deleteOldLeft(tx, clock.now()))
      w.restart()
      return w.newRun(undefined, of)
    },
    next: async (way, more = {}) => void (await apps.do('a2a', 'next', { way, ...more })),
    tasks: () => stateOf(apps).tasks,
    shipment: (number) => stateOf(apps).shipments.find((one) => one.number === number)!,
    heard: () => stateOf(apps).tasks.flatMap(({ asked }) => asked.map((one) => one.words)),
    async drop() {
      await files.stop()
      await apps.stop()
      await w.drop()
    },
  }
  const { of } = w.parts.connectors
  w.parts.connectors = { of: async (area, name) => (name === 'freight' ? { ...world.connector, ...(Array.isArray(world.settings.hide) && { hides: world.settings.hide as never }) } : of(area, name)) }
  w.parts.asksBack = new StoredAsksBack({ store, questions: w.people.questions, clock })
  w.parts.tasks = talks
  w.parts.cameAlong = new StoredCameAlong({ store, files, clock: w.parts.clock, record: w.record })
  return world
}

export const DAY_MS = 86_400_000
const stateOf = (apps: FakeApps) => (apps.state('a2a') as { agent: { tasks: TaskThere[]; shipments: Array<{ number: string; day: string; changes: number }> } }).agent

/** A day on which they deliver, by their own clock. */
export function dayAhead(days: number): string {
  const date = new Date(Date.now() + days * DAY_MS)
  return new Date(date.getTime() + (date.getUTCDay() === 0 ? DAY_MS : 0)).toISOString().slice(0, 10)
}
const request = (scope: RunScope, kind: 'read' | 'action', id: string, input: JsonObject, change: Partial<ActionRequest>): ActionRequest => ({ scope, requestKey: `work/${id}-${Bun.randomUUIDv7()}`, tool: { kind, id }, input, agentId: 'refund-agent', forPerson: null, observationIds: [], ...change })
export const ask = (scope: RunScope, question: string, change: Partial<ActionRequest> = {}): ActionRequest => request(scope, 'read', 'ask-freight', { question }, change)
export const look = (scope: RunScope, number: string, change: Partial<ActionRequest> = {}): ActionRequest => request(scope, 'read', 'get-shipment', { number }, change)
export const move = (scope: RunScope, number: string, to: string, change: Partial<ActionRequest> = {}): ActionRequest => request(scope, 'action', 'move-delivery', { number, day: to }, change)
/** The run waits for the other agent, under this number. */
export function waitIn(result: ActionResult): string {
  if (result.kind !== 'needs_worker' || !result.isAtWork) throw new Error(`Nobody waits: ${JSON.stringify(result)}`)
  return result.waitId
}
