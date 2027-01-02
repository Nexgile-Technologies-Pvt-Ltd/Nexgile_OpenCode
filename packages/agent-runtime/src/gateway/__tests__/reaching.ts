/** A package whose agent reads a letter and the customers, and calls, texts or writes to whomever it likes: what the tests of how somebody wants to be reached begin with. */
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers hear of it. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const TITLES = { 'call-customer': 'Call the customer', 'send-text': 'Send a text message', 'send-mail': 'Send a mail' } as const
type Name = keyof typeof TITLES
const action = (id: Name) => `id: ${id}
title: ${TITLES[id]}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { to: { type: string }, text: { type: string } }, required: [to, text] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.to}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-ticket, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: It is only said. }
${STANDS}`
const read = (id: string, title: string, path: string, output: string) => `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: GET, path: ${path} }
input: { type: object, properties: { ticket: { type: string } } }
output: ${output}
${STANDS}`
const LETTER = 'from: { type: string }, to: { type: string }, subject: { type: string }, body: { type: string }, date: { type: string }, isOurs: { type: boolean }'
const TOOLS = ['get-ticket', 'get-customers', ...Object.keys(TITLES)]
const FILES: Array<[path: string, text: string]> = [
  ['ontology/reads/get-ticket.yaml', read('get-ticket', 'Get the ticket', '/tickets', `{ type: object, properties: { ${LETTER}, mails: { type: array, items: { type: object, properties: { ${LETTER} } } } } }`)],
  ['ontology/reads/get-customers.yaml', read('get-customers', 'Get the customers', '/customers', '{ type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, email: { type: string }, phone: { type: string }, partner: { type: string } } } } } }')],
  ...(Object.keys(TITLES) as Name[]).map((id): [string, string] => [`ontology/actions/${id}.yaml`, action(id)]),
  ['policies/calls.cedar', ['== Agent::"analyst"', '== Workflow::"flow"', 'in Role::"finance-lead"'].flatMap((who) => TOOLS.map((id) => `permit (\n  principal ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('')],
]
/** The mailbox belongs to a person: what was read there is for nobody else. */
export const OF_A_PERSON = FILES.map(([path, text]): [string, string] => [path, path.endsWith('get-ticket.yaml') ? text.replace('connection: ledgerly', 'connection: mailbox') : text])
  .concat([['connections.yaml', 'connections:\n  ledgerly: { kind: http, title: Ledgerly, access: itself }\n  mailbox: { kind: http, title: The mailbox of a person, access: person }\n']])
export const reachPackage = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:get-ticket', 'read:get-customers', ...Object.keys(TITLES).map((id) => `action:${id}`)], files: FILES, ...more })

export const ANNA = { id: 'K-20417', name: 'Anna Miller', email: 'anna@one.test', phone: '+49 30 5550111' }
export const BERT = { id: 'K-20418', name: 'Bert Lamont', email: 'bert@two.test', phone: '+49 30 5550222' }
export const TICKET: ScriptedAnswer = { calls: [{ name: 'get-ticket', input: {} }] }
export const CUSTOMERS: ScriptedAnswer = { calls: [{ name: 'get-customers', input: {} }] }
export const does = (name: Name, to: string, text = 'Your lamp is here.'): ScriptedAnswer => ({ calls: [{ name, input: { to, text } }] })
export const calls = (to: string = ANNA.phone): ScriptedAnswer => does('call-customer', to)
