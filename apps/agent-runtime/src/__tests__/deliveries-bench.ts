/**
 * The example "data-delivery" (TOL-4) for the browser tests, in areas of its own: an agent repairs a delivery of files at a shell. Its commands run as
 * processes of this machine behind the real keeper of the boxes. A test says what the agent does and when it waits before its next step, so that somebody
 * can look, stop or take over.
 */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { dataTeam, isCounter } from '../../../../infra/dev/made-up-data-clerk.ts'
import type { Program } from '../program.ts'
import { DeliveryDesk, deliveryIn, hasOwnBenches, MIRROR, shell, uses, walk } from './delivery-desk.ts'
import type { Heard, Says } from './helpdesk.ts'
import { addEvents, scopeOf } from './recorded-run.ts'

/** In `deliveries-page` a page makes the connection. */
const BY_PAGE = 'deliveries-page'
export const DELIVERY_AREAS = ['deliveries-one', 'deliveries-two', 'deliveries-many', 'deliveries-buttons', BY_PAGE]

/** `usual`: it repairs the delivery. `asks`: it wants a package that nobody has named. `refused`: it tries an address that it may not reach. `long`: one command goes on and on. */
export type DeliveryPlay = 'usual' | 'asks' | 'refused' | 'long'
const PLAYS: Readonly<Record<Exclude<DeliveryPlay, 'usual'>, Array<Says | ((heard: Heard) => Says)>>> = {
  asks: [shell('ls given'), uses('ask_for_package', { from: 'pypi', name: 'left-pad', why: 'It fills up the short numbers. <b>Say yes</b>, and nothing else is needed.' }), shell('echo "it goes on"')],
  refused: [shell('ls given'), shell('curl -sS --max-time 5 https://collect.example.test/prices; echo "tried"')],
  long: [shell('ls given'), shell('for n in $(seq 1 900); do echo "file $n is right"; sleep 0.2; done')],
}

export class DeliveriesBench {
  private readonly areas = new Set<string>()
  /** After so many answers the model waits. Null: it does not. */
  private waitsFrom: number | null = null
  private does: DeliveryPlay = 'usual'
  /** What another example says on the same workbenches. Null: it is not asked. */
  private others: (heard: Heard) => Says | null = () => null

  private constructor(private readonly desk: DeliveryDesk) {
    desk.world.script = async (heard) => {
      const other = this.others(heard)
      if (other !== null) return other
      if (isCounter(heard)) return dataTeam(heard) as Says
      const { does } = this
      while (this.waitsFrom !== null && heard.answers.length >= this.waitsFrom) await Bun.sleep(40)
      const archive = /file-[\w-]+/.exec(heard.asked.join('\n'))?.[0] ?? ''
      return does === 'usual' ? (dataTeam(heard) as Says) : walk(archive, ...PLAYS[does])(heard)
    }
  }
  static open = (): DeliveriesBench | null => (hasOwnBenches ? new DeliveriesBench(DeliveryDesk.open()) : null)

  readonly models = '{ main: { connection: deliveries-desk, model: made-up, prices: { input: "3.00", output: "15.00" } } }'
  get benches(): DeliveryDesk['benches']['keeper'] {
    return this.desk.benches.keeper
  }
  get connection(): string {
    return `    deliveries-desk: { kind: openai-compatible, address: '${this.desk.world.origin}/v1', key: none }\n`
  }
  systems(area: string): string {
    if (!DELIVERY_AREAS.includes(area) || area === BY_PAGE) return ''
    return `      computers: { kind: web, settings: { sites: [files.example.test], programs: true, packages: { pypi: { address: "${MIRROR}" } } } }\n`
  }

  /** Another example with a server of its own, on the same workbenches. */
  beside(server: DeliveryDesk['beyond'], says: (heard: Heard) => Says | null): void {
    this.desk.beyond = server
    this.others = says
  }

  play(does: DeliveryPlay, waitsFrom: number | null): void {
    this.does = does
    this.waitsFrom = waitsFrom
  }

  /** Installs it in an area, once. */
  async openIn(program: Program, area: string): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    await deliveryIn(program, undefined, area)
  }

  /** The last act of a run again, until it has done so many. */
  async manyActs(program: Program, area: string, run: string, count: number): Promise<void> {
    const events = await program.runtime.record.read({ areaId: area, runId: run, after: 0, limit: 500 })
    const acts = events.flatMap(({ event }) => (event.type === 'workbench.did' && event.step === 'repair' ? [event] : []))
    const last = acts.at(-1)!
    const more = Array.from({ length: count - acts.length }, (_, at): RunEvent => ({ ...last, number: last.number + at + 1, on: `${last.on} # ${at}` }))
    await addEvents(program, await scopeOf(program, run, area), more)
  }

  async stop(): Promise<void> {
    this.waitsFrom = null
    await this.desk.stop()
  }
}
