/** The team of `credit` with the real engine, gateway, policies, ledger, record and budgets, on a PostgreSQL of this machine. */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ModelClient, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { attemptEvents, Gateway, StoredFacts } from '../../gateway/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../index.ts'
import { CUSTOMER, INPUT } from './credit.ts'

export class CreditWorld {
  /** What the business system holds, and everything that was written into it. */
  note = ''
  readonly notes: string[] = []
  /** Before the business system answers. */
  onRead: (path: string) => Promise<void> = async () => {}
  onWrite: (input: JsonObject) => Promise<void> = async () => {}

  private constructor(readonly w: RunsWorld) {}

  static async open(): Promise<CreditWorld> {
    const w = await RunsWorld.open()
    // the entries of the example hold from 2027 on
    w.clock.forward(30 * 86_400_000)
    const world = new CreditWorld(w)
    world.connect()
    return world
  }

  /** The gateway of one program. After `w.restart()` there has to be a new one. */
  connect(): void {
    const { store } = this.w.t
    const { clock, record, approvals } = this.w
    const packages = { load: async (_area: string, digest: string) => this.w.packages.get(digest)?.pkg ?? null }
    const { content, stops } = this.w.services
    const gateway = new Gateway({
      packages, facts: new StoredFacts(store), policy: createPolicyDecider({ packages }), content, stops, approvals, record, clock, log: { warn: () => {} },
      ledger: new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) }),
      observations: new StoredObservations({ store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } }),
      connectors: { of: async () => this.shop() },
      rights: new StoredRights({ store, clock }),
    })
    this.w.outside.gateway = gateway
  }

  async restart(): Promise<void> {
    await this.w.restart()
    this.connect()
  }

  async start(pkg: AgentPackage, models: ModelClient, input: JsonObject = INPUT, workflow = 'credit'): Promise<string> {
    await openConnections(this.w.t.store, 'finance', pkg)
    this.w.outside.models = models
    return this.w.start(pkg, input, { workflow })
  }

  private shop(): ToolConnector {
    const done = (output: Json): ToolOutcome => ({ kind: 'done', output, at: this.w.clock.now().toISOString(), version: null, more: false, notes: [] })
    return {
      kind: 'http',
      read: async ({ operation }) => {
        const path = String(operation.path)
        await this.onRead(path)
        if (path.endsWith('/payments')) return done([{ number: 'P-1', late: false }])
        if (path.endsWith('/orders')) return done([{ number: 'O-1', state: 'open' }])
        if (path.endsWith('/letters')) return done([{ number: 'B-1', text: 'Thank you.' }])
        return done({ ...CUSTOMER, name: 'Ada Lind', note: this.note })
      },
      write: async ({ input }) => {
        await this.onWrite(input)
        this.note = input.note as string
        this.notes.push(this.note)
        return done({})
      },
    }
  }
}
