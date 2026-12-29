/**
 * The example package `parts-offer` with the real engine, gateway, policies, ledger, record, budgets and inbox, on a PostgreSQL of this
 * machine. Only the models and the system of the warehouse are made up.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { SaidJob, SaidPlan } from '@nexgile/agent-spec/plans'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { attemptEvents, Gateway, StoredFacts } from '../../gateway/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { KEYS, RunsWorld } from '../../runs/__tests__/world.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { type MadeUpPlans, planReply, ScriptedModel, type ScriptedModelOptions } from '../../testing/index.ts'
import { PlanDesk } from '../index.ts'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/parts-offer')
const ACTION = (approval: string) => `id: reserve
title: Reserve a part
object: part
connection: stock
call: { method: PUT, path: "/parts/{number}/reservation", body: { pieces: "\${input.pieces}" } }
input: { type: object, properties: { number: { type: string, maxLength: 40 }, pieces: { type: integer, minimum: 1 } }, required: [number, pieces] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.number}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-reservation, expect: "\${output.pieces} == \${input.pieces}" }
limit: { count_of: actions, max: 200, per: day, for: area }
approval: ${approval}
state: approved
source: { kind: service, ref: stock, place: "PUT /parts/{number}/reservation" }
owner: role:finance-lead
valid: { from: 2026-12-01, until: null }
`
const RESERVED = `id: get-reservation
title: Read what is reserved
object: part
connection: stock
call: { method: GET, path: "/parts/{number}/reservation" }
input: { type: object, properties: { number: { type: string, maxLength: 40 } }, required: [number] }
output: { type: object, properties: { pieces: { type: integer } }, required: [pieces] }
state: approved
source: { kind: service, ref: stock, place: "GET /parts/{number}/reservation" }
owner: role:finance-lead
valid: { from: 2026-12-01, until: null }
`

const RULE = `id: may-be-left-out
title: May a part be left out?
description: Whoever knows the customer decides.
input: { type: object, properties: { number: { type: string, maxLength: 40 } }, required: [number] }
output: { type: object, properties: { yes: { type: boolean } }, required: [yes] }
decided_by: role:finance-lead
state: approved
source: { kind: code, ref: sales }
owner: role:finance-lead
valid: { from: 2026-12-01, until: null }
`

export interface PartsPackageOptions {
  /** The workers may ask a person whether a part can be left out. */
  asks?: boolean

  /** Changes the file of the workflow. */
  flow?(text: string): string
  /** The workers may reserve a part too. The text is the `approval` of this action. */
  reserves?: string
  /** A person looks at the plan first, as the example has it. */
  isLookedAt?: boolean
}
export const NEVER = '{ when: never, reason: "It costs nothing." }'
export const ALWAYS = '{ when: always, by: "role:finance-lead", deadline: 4h, stand_in: "role:finance-head" }'

export function partsPackage({ flow = (text) => text, reserves, asks = false, isLookedAt = false }: PartsPackageOptions = {}): AgentPackage {
  const files = new Map<string, string>()
  for (const path of readdirSync(FOLDER, { recursive: true, encoding: 'utf8' })) {
    if (statSync(join(FOLDER, path)).isFile() && !path.startsWith('tests')) files.set(path.replaceAll('\\', '/'), readFileSync(join(FOLDER, path), 'utf8').replaceAll('role:sales-', 'role:finance-'))
  }
  const change = (path: string, by: (text: string) => string) => files.set(path, by(files.get(path)!))
  if (!isLookedAt) change('workflows/offer.yaml', (text) => text.replace(/^    approval: .*\n/m, ''))
  if (reserves !== undefined) {
    files.set('ontology/actions/reserve.yaml', ACTION(reserves))
    files.set('ontology/reads/get-reservation.yaml', RESERVED)
    change('agents/offer-writer.yaml', (text) => text.replace('mode: read', 'mode: act').replace('read:get-stock]', 'read:get-stock, action:reserve]'))
    change('workflows/offer.yaml', (text) => text.replace('tools: [read:get-part, read:get-stock]', 'tools: [read:get-part, read:get-stock, action:reserve]'))
    change('policies/sales.cedar', (text) => text.replace('Action::"get-stock"]', 'Action::"get-stock", Action::"get-reservation", Action::"reserve"]'))
  }
  if (asks) {
    files.set('ontology/rules/may-be-left-out.yaml', RULE)
    change('agents/offer-writer.yaml', (text) => text.replace('read:get-stock]', 'read:get-stock, rule:may-be-left-out]'))
    change('workflows/offer.yaml', (text) => text.replace('tools: [read:get-part, read:get-stock]', 'tools: [read:get-part, read:get-stock, rule:may-be-left-out]'))
  }
  change('workflows/offer.yaml', flow)
  const read = readPackage(new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return read.package.model
}

export const job = (id: string, more: Partial<SaidJob> = {}): SaidJob => ({ id, title: `Job ${id}`, what: `Do ${id}.`, tools: [], ...more })
export const plan = (jobs: SaidJob[], why = 'It is quicker like this.'): SaidPlan => ({ why, jobs })
/** What the planner says after a look: these jobs too. */
export const another = (jobs: SaidJob[], why?: string): SaidPlan => ({ ...plan(jobs, why), enough: false })
export const enough = (missing: string[] = []): SaidPlan => ({ why: 'All is there.', enough: true, jobs: [], missing })
export const parts = (count: number): string[] => Array.from({ length: count }, (_, index) => `P-${index + 1}`)
export const line = (number: string) => ({ number, pieces: 2, price: priceOf(number), days: 1 })
export const priceOf = (number: string): string => `${Number(number.slice(2))}.50`

/** Each worker reads the price of its part, and the offer has a line for each that is there. */
export const OFFER = (count = 3): MadeUpPlans => ({
  plan: () => plan([job('prices', { parts: parts(count), tools: ['get-part'] })]),
  look: ({ came }) => enough(came.flatMap(({ workers }) => workers.flatMap(({ part, state }) => (state === 'done' ? [] : [`${part} has no price.`])))),
  job: ({ share, place }) => (place === 0 ? { calls: [{ name: 'get-part', input: { number: share } }] } : { result: share }),
  whole: ({ results }) => ({ lines: results.filter(({ job: of }) => of === 'Job prices').map(({ result }) => line(result)) }),
})
export const planned = (by: MadeUpPlans, options?: ScriptedModelOptions) => new ScriptedModel(async (request, _place, signal) => (await planReply(request, by, signal)) ?? { fails: 'filtered', message: 'Nobody wrote an answer for this.' }, options)

/** A model that says nothing, until nobody waits for it any more. */
export const silent = (signal?: AbortSignal) => new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('Nobody waits any more')), { once: true }))

export class PartsWorld {
  /** Every call of the warehouse, and what is reserved there. */
  readonly reads: string[] = []
  readonly writes: string[] = []
  readonly reserved = new Map<string, number>()
  onRead: (path: string) => Promise<void> = async () => {}
  onWrite: (path: string) => Promise<void> = async () => {}
  desk!: PlanDesk

  private constructor(readonly w: RunsWorld) {}

  static async open(): Promise<PartsWorld> {
    const world = new PartsWorld(await RunsWorld.open())
    world.connect()
    return world
  }

  clear(): void {
    this.reads.length = this.writes.length = 0
    this.reserved.clear()
    this.onRead = this.onWrite = async () => {}
  }

  /** The gateway and the desk of one program. After `w.restart()` there have to be new ones. */
  private connect(): void {
    const { store } = this.w.t
    const { clock, record, approvals, engine } = this.w
    const packages = this.w.packageSource
    const { content, stops } = this.w.services
    this.w.outside.gateway = new Gateway({
      packages, facts: new StoredFacts(store), policy: createPolicyDecider({ packages }), content, stops, approvals, record, clock, log: { warn: () => {} },
      ledger: new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) }),
      observations: new StoredObservations({ store, keys: KEYS }),
      connectors: { of: async () => this.warehouse() },
      rights: new StoredRights({ store, clock }),
    })
    this.desk = new PlanDesk({ store, record, engine, clock, content, log: { warn: () => {} } })
  }

  async restart(): Promise<void> {
    await this.w.restart()
    this.connect()
  }

  async start(pkg: AgentPackage, models: ScriptedModel): Promise<string> {
    await openConnections(this.w.t.store, 'finance', pkg)
    this.w.outside.models = models
    return this.w.start(pkg, { number: 'R-1', request: 'Please send me an offer.' }, { workflow: 'offer' })
  }

  /** What the step has given on. */
  async output(runId: string): Promise<JsonObject | undefined> {
    return (await this.w.events(runId, 'step.finished')).findLast(({ step }) => step === 'work-out')?.output as JsonObject | undefined
  }

  private warehouse(): ToolConnector {
    const done = (output: Json): ToolOutcome => ({ kind: 'done', output, at: this.w.clock.now().toISOString(), version: null, more: false, notes: [] })
    return {
      kind: 'http',
      read: async ({ operation, input }) => {
        const number = String(input.number)
        const path = String(operation.path).replace('{number}', number)
        this.reads.push(path)
        await this.onRead(path)
        if (path.endsWith('/reservation')) return done({ pieces: this.reserved.get(number) ?? 0 })
        return done(path.includes('/stock/') ? { number, pieces: 10 } : { number, name: `Part ${number}`, price: priceOf(number) })
      },
      write: async ({ operation, input }) => {
        const number = String(input.number)
        const path = String(operation.path).replace('{number}', number)
        await this.onWrite(path)
        this.writes.push(path)
        this.reserved.set(number, Number(input.pieces))
        return done({})
      },
    }
  }
}
