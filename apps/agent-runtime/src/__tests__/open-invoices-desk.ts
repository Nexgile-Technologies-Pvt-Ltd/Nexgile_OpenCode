/**
 * The example "open-invoices" (STP-4) for the browser tests, in areas of its own: an agent that reads as many open invoices as a test wants, in the short form,
 * and answers in it. Its finance system and its model belong to one area each, so that two tests do not see each other.
 */
import type { ScriptAnswer } from '../package-tests/__tests__/scripted-model.ts'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { activateOpenInvoices, financeSystem, madeUpInvoices, paysWhatIsDue } from './open-invoices.ts'

/** In `listed-three` the agent wants every list as a table and answers in JSON, and the read brings up to 1,000 invoices. */
export const LISTED_AREAS = ['listed-one', 'listed-two', 'listed-three']
const CHANGES: Record<string, Record<string, [string, string]>> = { 'listed-three': { 'agents/payment-planner.yaml': ['  as: itself\n  input: json\n  tools: itself\n  knowledge: json\n  answer: table', '  as: table\n  answer: json'], 'ontology/reads/list-invoices.yaml': ['maxItems: 500', 'maxItems: 1000'] } }

export class OpenInvoicesDesk {
  private readonly systems = new Map(LISTED_AREAS.map((area) => [area, { finance: financeSystem(), model: startScriptedModel(), isOpen: false }]))

  readonly models = (area: string): string => `{ main: { connection: ${area}, model: made-up, prices: { input: '3.00', output: '15.00' } } }`
  readonly ledger = (area: string): string => this.systems.get(area)!.finance.url
  get connections(): string {
    return [...this.systems].map(([area, { model }]) => `    ${area}: { kind: openai-compatible, address: '${model.url}', key: none }\n`).join('')
  }

  /** `wrongAnswers`: so many answers have a wrong number of rows before the right one comes. `supplier`: what the second invoice says, or each of them with `ofAll`. */
  async openIn(program: Program, area: string, { count, wrongAnswers = 0, supplier, ofAll }: { count: number; wrongAnswers?: number; supplier?: string; ofAll?: boolean }): Promise<void> {
    const system = this.systems.get(area)!
    system.finance.invoices = madeUpInvoices(count).map((one, at) => ((at === 1 || ofAll) && supplier !== undefined ? { ...one, supplier } : one))
    let left = wrongAnswers
    system.model.script = (asked): ScriptAnswer => {
      const said = paysWhatIsDue(asked)
      return 'says' in said && typeof said.says === 'string' && left-- > 0 ? { says: said.says.replace(/^payments\[(\d+)\]/, (_, rows: string) => `payments[${Number(rows) + 1}]`) } : said
    }
    if (system.isOpen) return
    system.isOpen = true
    await activateOpenInvoices(program, { sponsor: await addPerson(program, 'Sam Sponsor', { [area]: ['operator'] }), area, ...(CHANGES[area] && { change: CHANGES[area] }) })
  }

  async stop(): Promise<void> {
    await Promise.all([...this.systems.values()].flatMap(({ finance, model }) => [finance.stop(), model.stop()]))
  }
}
