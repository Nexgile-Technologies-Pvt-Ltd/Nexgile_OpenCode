/** Workflows that pay an invoice back, for what comes later for a case (#2215, docs/agents/came-again.md): each says something else about it. For the tests through HTTP and in the browser. */
import type { Program } from '../program.ts'
import { bookingFiles } from './agent-things.ts'
import { installedRelease } from './installed-release.ts'

const PAY = '{ id: pay, title: Pay it, kind: action, action: book-refund, with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}" }, on_failure: stop }'
const ASK = '{ id: ask, title: Ask, kind: ask, to: role:finance-lead, question: "Is ${input.amount} right?", form: [{ id: words, label: Words, kind: text, required: true, max_length: 40 }], deadline: 3d }'
const workflow = (id: string, title: string, again: string, step: string) => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", again: ${again} }
triggers: [{ id: by-hand, kind: manual, open_to: ["role:clerk"] }, { id: by-program, kind: api }]
input:
  type: object
  properties:
    invoiceId: { type: string, maxLength: 40, title: Invoice }
    amount: { type: string, format: decimal, currency: EUR, title: Amount }
    note: { type: string, maxLength: 200, title: What they wrote }
    sentAt: { type: string, maxLength: 40, title: Sent at }
  required: [invoiceId, amount]
steps:
  - { id: read, title: Read it, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
  - ${step}
  - { id: paid, title: Paid, kind: end, result: paid }
deadline: 30d
`
const WORKFLOWS = {
  tells: workflow('tells', 'Pay an invoice back', '{ ignore: [sentAt] }', PAY),
  waits: workflow('waits', 'Pay back with care', '{ open: wait }', PAY),
  anew: workflow('anew', 'Pay back each time', '{ over: begin }', PAY),
  asks: workflow('asks', 'Ask about an invoice', '{}', ASK),
}
export type SecondFlow = keyof typeof WORKFLOWS
const IDS = Object.keys(WORKFLOWS) as SecondFlow[]

/** Above 500 euros, a finance lead has to say yes. Installs them, makes them the active ones, and says who answers for them. */
export async function activeSecondLetters(program: Program, sponsor: string, areaId = 'finance'): Promise<void> {
  const files = bookingFiles({ pays: true })
  const [encoder, decoder] = [new TextEncoder(), new TextDecoder()]
  for (const id of IDS) files.set(`workflows/${id}.yaml`, encoder.encode(WORKFLOWS[id]))
  const policies = 'policies/refund.cedar'
  files.set(policies, encoder.encode(`${decoder.decode(files.get(policies))}\n${IDS.map((id) => `permit (principal == Workflow::"${id}", action, resource);`).join('\n')}\npermit (principal in Role::"clerk", action, resource);`))
  const result = await program.runtime.releases.activate({ areaId, releaseId: await installedRelease(program, { files }, areaId), actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const until = new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of IDS) await program.runtime.identities.put(areaId, { kind: 'workflow', package: 'bookings', id, sponsor, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
}
