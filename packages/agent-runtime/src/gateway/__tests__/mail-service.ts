/** An agent that answers the mails of a company: what it reads and sends, and what becomes of that. For the tests of where its letters go. */
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { type CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const action = (id: string, title: string, input: string, approval = '{ when: never, reason: It is only written down. }'): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: ${input}
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${run.caseId}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`]
const LETTER = '{ type: object, properties: { to: { type: string }, from: { type: string }, cc: { type: array, items: { type: string } }, text: { type: string, maxLength: 2000 } }, required: [to, text] }'
const TICKET_FIELDS = '{ type: object, properties: { customer_email: { type: string }, text: { type: string, maxLength: 2000 } }, required: [text] }'
const ACTIONS = ['send-answer', 'note-sender', 'open-ticket', 'remove-contact', 'ask-first', 'tell-machine']
const FILES: Array<[path: string, text: string]> = [
  ['ontology/reads/get-mail.yaml', `id: get-mail
title: Get a mail
object: invoice
connection: ledgerly
call: { method: GET, path: /tickets }
input: { type: object, properties: { mail: { type: string } }, required: [mail] }
output:
  type: object
  properties:
    from: { type: string }
    to: { type: array, items: { type: string } }
    answersTo: { type: array, items: { type: string } }
    subject: { type: string }
    text: { type: string }
    mails: { type: array, items: { type: object, properties: { mail: { type: string }, from: { type: string }, text: { type: string } } } }
${STANDS}`],
  action('send-answer', 'Send an answer', LETTER),
  action('note-sender', 'Write an internal note', LETTER),
  action('open-ticket', 'Open a ticket', TICKET_FIELDS),
  action('remove-contact', 'Remove a contact', TICKET_FIELDS),
  action('ask-first', 'Write to the customer', LETTER, '{ when: always, by: role:finance-lead, deadline: 24h, stand_in: role:finance-head }'),
  action('tell-machine', 'Tell the list orders-noreply@lists.test to stop', LETTER),
  ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['get-mail', ...ACTIONS].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const TOOLS = ['read:get-mail', ...ACTIONS.map((id) => `action:${id}`)]
export const service = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: TOOLS, ...more, files: FILES })

export const READS: ScriptedAnswer = { calls: [{ name: 'get-mail', input: { mail: 'M-1' } }] }
export const sends = (to: string, { text = 'We are sorry about the lamp.', name = 'send-answer', ...more }: JsonObject & { text?: string; name?: string } = {}): ScriptedAnswer => ({ calls: [{ name, input: { to, text, ...more } }] })


/** `c`: the world of the test, which opens before its first one. */
export function mailService(c: () => CalculatingWorld) {
  async function works(script: readonly ScriptedAnswer[], { mail, input = {}, pkg = service() }: { mail: JsonObject; input?: JsonObject; pkg?: ReturnType<typeof service> }) {
    c().ticket = mail
    c().says([READS, ...script, over('done')])
    const runId = await c().start(pkg, { invoiceId: 'Answer the mail M-1.', ...input })
    return { runId, ...(await next(runId)) }
  }
  async function next(runId: string) {
    let open: Array<{ id: string }> = []
    await c().w.until(async () => {
      open = await c().w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
      return open.length > 0 || (await c().w.engine.result(runId)) !== null
    }, 'an approval or the end')
    const id = open[0]?.id
    const asked = id === undefined ? null : (await c().w.approvals.get('finance', id))!.request
    return { asked, decide: (answer: 'yes' | 'no', wanted?: JsonObject) => c().w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'Nobody reads that.' : null, ...(wanted && { wanted }) }) }
  }
  const went = (): unknown[] => c().changed.map((one) => one.to ?? one.customer_email)
  const told = () => c().heard().filter((text) => text.includes('nobody_reads'))
  return { works, next, went, told }
}
