/**
 * The agent that puts charts, tables, documents and pages beside a conversation (TLK-1, `turnover-world.ts`), for the browser tests, in areas of its own. A
 * test says itself what the model does: `says` has for each message of the person what comes, one after the other.
 */
import type { Program } from '../program.ts'
import { HelpdeskWorld, type Says } from './helpdesk.ts'
import { soldIn2026, turnoverIn } from './turnover-world.ts'

/** Each test has its own: the limit of a day holds for all who talk with the agent of an area. In the last one the chat programs are there too. */
export const SHEET_AREAS = ['sheet-one', 'sheet-two', 'sheet-three', 'sheet-four', 'sheet-five', 'sheet-six', 'sheet-seven', 'sheet-eight', 'sheet-nine', 'sheet-ten', 'sheet-chat']

export interface SheetsAsked {
  area: string
  /** By words that stand in what the person writes. After the last one the model says that it is done. */
  says?: Record<string, Says[]>
  /** What the finance system has. Nothing: the first half of 2026. A number: so many lines, each of another product. */
  sold?: HelpdeskWorld['turnover'] | number
}

export class SheetsDesk {
  readonly world = new HelpdeskWorld()
  private readonly areas = new Set<string>()
  private readonly says = new Map<string, Says[]>()

  constructor() {
    this.world.turnover = soldIn2026()
    this.world.script = ({ asked, turns }) => {
      const said = asked.at(-1) ?? ''
      const key = [...this.says.keys()].filter((one) => said.includes(one)).toSorted((one, other) => other.length - one.length)[0]
      return this.says.get(key ?? '')?.[turns] ?? 'Done.'
    }
  }

  /** What stands in the settings about the models of such an area. */
  readonly models = "{ main: { connection: sheets, model: made-up, prices: { input: '0.30', output: '1.50' } } }"
  get connection(): string {
    return `    sheets: { kind: openai-compatible, address: '${this.world.origin}/v1', key: none }\n`
  }

  async openIn(program: Program, { area, says, sold }: SheetsAsked): Promise<void> {
    for (const [asked, what] of Object.entries(says ?? {})) this.says.set(asked, what)
    // a test that says nothing of it has the usual lines, not those of the test before
    if (sold === undefined && says !== undefined) this.world.turnover = soldIn2026()
    if (sold !== undefined) this.world.turnover = typeof sold === 'number' ? Array.from({ length: sold }, (_, at) => ({ month: `2026-0${(at % 6) + 1}`, product: `Lamp No. ${at + 1}`, amount: `${at * 3}.${String(at % 100).padStart(2, '0')}` })) : sold
    if (this.areas.has(area)) return
    this.areas.add(area)
    await turnoverIn(program, area)
  }
}
