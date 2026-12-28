/**
 * The help desk of the browser tests: the example "helpdesk" (`helpdesk.ts`) in areas of its own. Its model does what the message says, so that a
 * test needs no script: "Please pay 480.00 back for INV-7", "Is the parcel of INV-7 damaged?", also for two at once, "Write slowly", "Break once: something".
 */
import type { Program } from '../program.ts'
import { type Heard, helpdeskIn, HelpdeskWorld, type Says, withDamage } from './helpdesk.ts'

/** Each test has its own: the limit of a day holds for all who talk with the agent of an area. */
export const TALK_AREAS = ['talk-one', 'talk-two', 'talk-three', 'talk-four', 'talk-five', 'talk-six', 'talk-seven']

const SLOW = 'Every parcel is looked at by hand when it comes back, and that takes a day or two. After that the money is on its way.'

const broken = new Set<string>()

export function deskSays({ asked, answers }: Heard): Says {
  const said = asked.at(-1) ?? ''
  const once = /Break once: (.+)/.exec(said)?.[1]
  if (once !== undefined && !broken.has(once)) {
    broken.add(once)
    return { status: 400 }
  }
  const refunds = [...said.matchAll(/([\d.]+) back for (INV-[\w-]*\w)/g)].map(([, amount, invoiceId]) => ({ amount: amount!, invoiceId: invoiceId! }))
  const parcels = [...said.matchAll(/parcel of (INV-[\w-]*\w)/g)].map(([, invoiceId]) => ({ invoiceId: invoiceId! }))
  if (refunds.length > 0) {
    if (answers.length === 0) return refunds.length === 1 ? { pieces: ['I look at the invoice first.'], tool: { tool: 'get-invoice', input: { invoiceId: refunds[0]!.invoiceId } } } : { tools: refunds.map(({ invoiceId }) => ({ tool: 'get-invoice', input: { invoiceId } })) }
    if (answers.length === refunds.length) return { tools: refunds.map((input) => ({ tool: Number(input.amount) > 500 ? 'book-large-refund' : 'book-refund', input })) }
    return refunds.map(({ amount, invoiceId }, index) => (answers[refunds.length + index]!.includes('refundId') ? `EUR ${amount} for ${invoiceId} is on its way.` : `Nothing was booked for ${invoiceId}.`)).join(' ')
  }
  if (parcels.length > 0) return answers.length === 0 ? { tools: parcels.map((input) => ({ tool: 'damage', input })) } : `I have written down what you said: ${answers.map((one) => /whole|dented|broken/.exec(one)?.[0] ?? 'nothing').join(', ')}.`
  if (/slowly/.test(said)) return { pieces: SLOW.split(/(?<= )/), everyMs: 120 }
  return 'We are open until six.'
}

export class TalkDesk {
  readonly world = new HelpdeskWorld()
  private readonly areas = new Set<string>()

  constructor() {
    this.world.script = deskSays
  }

  /** What stands in the settings about the models of such an area. */
  models(): string {
    const model = (name: string): string => `{ connection: help-desk, model: ${name}, prices: { input: '3.00', output: '15.00' } }`
    return `{ main: ${model('made-up')}, reserve: ${model('made-up-too')} }`
  }

  get connection(): string {
    return `    help-desk: { kind: openai-compatible, address: '${this.world.origin}/v1', key: none }\n`
  }

  /** Installs it in an area, once. */
  async openIn(program: Program, area: string): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    await helpdeskIn(program, withDamage(), area)
  }
}
