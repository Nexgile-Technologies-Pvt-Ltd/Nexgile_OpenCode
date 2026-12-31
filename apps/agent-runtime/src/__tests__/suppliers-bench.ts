/**
 * The example "supplier-portal" (SBX-4) for the browser tests, in areas of its own: an agent works in a real browser on the made-up portal of a supplier. Its
 * model reads the price list and orders what the input asks for. A test says when it waits before its next step, so that somebody can look, stop or take over.
 */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { ACCOUNT, type Portal, PORTAL } from '../../../../infra/dev/fake-web/portal.ts'
import type { Program } from '../program.ts'
import { buyer, PortalDesk, portalFiles, portalFilesWith, portalIn } from './portal-desk.ts'
import { addEvents, scopeOf } from './recorded-run.ts'

/** Its people sign in themselves. */
const BY_HAND = 'suppliers-hands'
export const SUPPLIER_AREAS = ['suppliers-one', 'suppliers-two', 'suppliers-many', 'suppliers-page', BY_HAND]

/** How the portal is for the runs that begin now. */
export type PortalLook = Partial<Pick<Portal, 'isClosed' | 'asksForCode' | 'newLookFrom'>>

export class SuppliersBench {
  private readonly areas = new Set<string>()
  /** After so many answers the model waits. Null: it does not. */
  private waitsFrom: number | null = null

  private constructor(private readonly desk: PortalDesk) {
    desk.world.script = async (heard) => {
      while (this.waitsFrom !== null && heard.turns >= this.waitsFrom) await Bun.sleep(40)
      return buyer(heard)
    }
  }
  static open = async (): Promise<SuppliersBench> => new SuppliersBench(await PortalDesk.open())

  readonly env = { PORTAL_PASSWORD: ACCOUNT.password }
  readonly models = '{ main: { connection: suppliers-desk, model: made-up, prices: { input: "3.00", output: "15.00" } } }'
  get computers(): NonNullable<PortalDesk['own']> {
    return this.desk.own!
  }
  get connection(): string {
    return `    suppliers-desk: { kind: openai-compatible, address: '${this.desk.world.origin}/v1', key: none }\n`
  }
  /** The connection to the portal. In `suppliers-page` a page makes it. */
  systems(area: string): string {
    if (!SUPPLIER_AREAS.includes(area) || area === 'suppliers-page') return ''
    const signIns = area === BY_HAND ? ['', ''] : [`, sign_ins: { ${PORTAL}: { name: "${ACCOUNT.name}" } }`, `, secrets: { ${PORTAL}: { env: PORTAL_PASSWORD } }`]
    return `      portal: { kind: web, settings: { sites: [${PORTAL}, "*.${PORTAL}"], forms: [${PORTAL}], browser: true${signIns[0]} }${signIns[1]} }\n`
  }

  wait(from: number | null): void {
    this.waitsFrom = from
  }
  look(look: PortalLook): void {
    Object.assign(this.desk.portal, { isClosed: false, asksForCode: false, newLookFrom: null, ...look })
  }
  orders(): readonly unknown[] {
    return this.desk.portal.orders
  }

  /** Installs it in an area, once. */
  async openIn(program: Program, area: string): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    await portalIn(program, area === BY_HAND ? portalFilesWith(['sign_in: vault', 'sign_in: person']) : portalFiles(), area)
  }

  /** The last act of a run again, until it has done so many. */
  async manyActs(program: Program, area: string, run: string, count: number): Promise<void> {
    const events = await program.runtime.record.read({ areaId: area, runId: run, after: 0, limit: 500 })
    const acts = events.flatMap(({ event }) => (event.type === 'computer.acted' ? [event] : []))
    const last = acts.at(-1)!
    const more = Array.from({ length: count - acts.length }, (_, at): RunEvent => ({ ...last, number: last.number + at + 1 }))
    await addEvents(program, await scopeOf(program, run, area), more)
  }

  async stop(): Promise<void> {
    this.waitsFrom = null
    await this.desk.stop()
  }
}
