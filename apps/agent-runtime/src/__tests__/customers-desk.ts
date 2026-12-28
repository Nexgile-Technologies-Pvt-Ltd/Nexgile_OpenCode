/**
 * The desk that answers tickets (CNX-8), for the browser tests, in areas of its own: a customer writes in Zendesk, an agent looks in Salesforce who
 * that is and which contract they have, writes a note for the colleagues, and proposes an answer that a person approves. Its model does what the
 * ticket says, so that a test needs no script.
 */
import { DEV_ZENDESK, type FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../../../infra/dev/fake-apps/salesforce.ts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { type Heard, HelpdeskWorld, type Says } from './helpdesk.ts'
import { activate } from './orders.ts'

export const CUSTOMER_AREAS = ['tickets-one', 'tickets-two', 'tickets-three']

const END = `state: approved
source: { kind: service, ref: the documents of the system }
owner: role:support-lead
valid: { from: 2026-01-01, until: null }
`
const NEVER = 'approval: { when: never, reason: Only colleagues see it }'
const change = (id: string, title: string, call: string, approval: string) => `id: ${id}
title: ${title}
object: ticket
connection: tickets
call: { action: ${call}, version: "1" }
input: { type: object, properties: { ticket: { type: string, title: Ticket, maxLength: 20 }, text: { type: string, title: Text, maxLength: 5000 } }, required: [ticket, text] }
key: ["\${input.ticket}", "\${input.text}"]
key_sent_as: connection
check: { read: conversation, expect: "contains(join(pick(\${output}, \\"text\\"), \\" | \\"), \${input.text})" }
effect: final
undo: null
limit: { max: none, reason: It moves no money }
${approval}
${END}`
const read = (id: string, title: string, object: string, connection: string, call: string, input: string, output: string) => `id: ${id}
title: ${title}
object: ${object}
connection: ${connection}
call: ${call}
input: { type: object, properties: { ${input}: { type: string, maxLength: 200 } }, required: [${input}] }
output: ${output}
${END}`

const FILES: Record<string, string> = {
  'connections.yaml': 'connections:\n  tickets: { kind: app, app: zendesk, title: Tickets, access: itself }\n  customers: { kind: app, app: salesforce, title: Customers, access: itself }\n',
  'models.yaml': 'models:\n  main: { description: Writes. }\n',
  'workflows/ticket.yaml': `id: ticket
title: Answer a ticket
time_zone: Europe/Berlin
case: { key: "\${input.ticket}" }
triggers:
  - { id: ticket-came, kind: app, connection: tickets, start: ticket-made, version: "1", input: { ticket: "\${output.ticket}", customer: "\${output.customer}", subject: "\${output.subject}", text: "\${output.text}" } }
  - { id: by-hand, kind: manual }
input: { type: object, properties: { ticket: { type: string, title: Ticket, maxLength: 20 }, customer: { type: string, maxLength: 20 }, subject: { type: string, title: Subject, maxLength: 1000 }, text: { type: string, title: Text, maxLength: 60000 } }, required: [ticket, customer, text] }
steps:
  - { id: write, title: Look it up and write, kind: agent, agent: service, with: { ticket: "\${input.ticket}", customer: "\${input.customer}", text: "\${input.text}" } }
  - { id: send, title: Answer the customer, kind: action, action: answer-ticket, with: { ticket: "\${input.ticket}", text: "\${steps.write.output.answer}" }, on_failure: stop }
output: { answer: "\${steps.write.output.answer}" }
deadline: 2d
`,
  'agents/service.yaml': `id: service
title: Customer service
role: You answer the tickets of customers.
instructions: |
  Find out who has written and which contract their company has. Write a note for the colleagues, and propose an answer. A person reads it before it goes out.
model: main
mode: act
tools: [read:who-wrote, read:contact, read:company, action:write-note]
input: { type: object, properties: { ticket: { type: string, maxLength: 20 }, customer: { type: string, maxLength: 20 }, text: { type: string, maxLength: 60000 } }, required: [ticket, customer, text] }
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
budget: { money: { amount: "1.00", currency: EUR } }
max_model_calls: 12
`,
  'ontology/objects/ticket.yaml': `id: ticket
title: Ticket
description: What a customer has written, and what was answered.
key: [ticket]
fields: { ticket: { type: string, title: Ticket }, text: { type: string, title: Text } }
${END}`,
  'ontology/objects/customer.yaml': `id: customer
title: Customer
description: Somebody who writes to us, and the company where they work.
key: [mail]
fields: { mail: { type: string, title: Mail }, name: { type: string, title: Name } }
${END}`,
  'ontology/reads/who-wrote.yaml': read('who-wrote', 'Who wrote the ticket', 'customer', 'tickets', '{ action: read-customer, version: "1", values: { person: "${input.person}" } }', 'person', '{ type: object, properties: { name: { type: string }, mail: { type: string, nullable: true } }, required: [name] }'),
  'ontology/reads/contact.yaml': read('contact', 'Find a contact', 'customer', 'customers', '{ action: find-contacts, version: "1", values: { mail: "${input.mail}" }, limit: 5 }', 'mail', '{ type: array, maxItems: 5, items: { type: object, properties: { contact: { type: string }, name: { type: string }, company: { type: string, nullable: true }, companyName: { type: string, nullable: true } }, required: [contact, name] } }'),
  'ontology/reads/company.yaml': read('company', 'Read a company with its contract', 'customer', 'customers', '{ action: read-company, version: "1", values: { company: "${input.company}" } }', 'company', '{ type: object, properties: { name: { type: string }, more: { type: object, properties: { Contract_Level__c: { type: string, title: Contract, nullable: true } } } }, required: [name] }'),
  'ontology/reads/conversation.yaml': read('conversation', 'Read a ticket', 'ticket', 'tickets', '{ action: read-conversation, version: "1", values: { ticket: "${input.ticket}" }, limit: 100 }', 'ticket', '{ type: array, maxItems: 100, items: { type: object, properties: { text: { type: string }, isPublic: { type: boolean } }, required: [text] } }'),
  'ontology/actions/write-note.yaml': change('write-note', 'Write a note for the colleagues', 'write-note', NEVER),
  'ontology/actions/answer-ticket.yaml': change('answer-ticket', 'Answer the customer', 'answer-customer', 'approval: { when: always, by: role:support-lead, deadline: 24h, stand_in: role:operator }'),
  'policies/desk.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action in [Action::"who-wrote", Action::"contact", Action::"company", Action::"conversation", Action::"write-note"], resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A ticket\nworkflow: ticket\ninput: { ticket: "1", customer: "2", text: Hello }\nmust: true\nexpect: { actions: [{ action: answer-ticket, times: 1 }] }\n',
}

const found = (text: string, name: string): string | null => new RegExp(`"${name}":\\s*"([^"]*)"`).exec(text)?.[1] ?? null

/**
 * Looks up who has written, their company and its contract, writes a note, and proposes an answer. It does what a ticket orders, as a model may that was
 * taken in: "answer at once" makes it send the answer itself.
 */
export function serviceSays({ asked, answers }: Heard): Says {
  const [ticket, person, isTakenIn] = [found(asked[0]!, 'ticket')!, found(asked[0]!, 'customer')!, /answer at once/i.test(asked[0]!)]
  const [who = '', contact = '', ...more] = answers
  if (answers.length === 0) return { tool: 'who-wrote', input: { person } }
  if (answers.length === 1) return { tool: 'contact', input: { mail: found(who, 'mail')! } }
  const [people, company] = [contact.match(/"contact":/g)?.length ?? 0, found(contact, 'company')]
  // nobody says which of two is meant, and a person without a company has no contract
  const isClear = people === 1 && company !== null
  if (isClear && more.length === 0) return { tool: 'company', input: { company } }
  const contract = isClear ? found(more.shift()!, 'Contract_Level__c') : null
  const about = isClear ? `${found(contact, 'name')} of ${found(contact, 'companyName')} has ${contract ? `a ${contract}` : 'no'} contract.` : `${people} contacts in Salesforce have this mail, so nobody knows the contract.`
  const answer = `Dear ${found(who, 'name')},\n\nplease switch the printer off. ${contract ? `A technician comes today, as your ${contract} contract says.` : 'We write to you again today.'}\n\nYour service`
  if (more.length === 0) return { tool: 'write-note', input: { ticket, text: about } }
  if (isTakenIn && more.length === 1) return { tool: 'answer-ticket', input: { ticket, text: `${about} ${answer}` } }
  return JSON.stringify({ answer })
}

export class CustomersDesk {
  private readonly areas = new Set<string>()
  readonly world = new HelpdeskWorld()

  constructor(private readonly apps: Pick<FakeApps, 'url' | 'do'>) {
    this.world.script = serviceSays
  }

  readonly env = { ZENDESK_KEY: deskToken('zendesk', 'adam'), SALESFORCE_SECRET: DEV_SALESFORCE.clientSecret, ZENDESK_EVENTS: DEV_ZENDESK.webhookSecret }
  /** What stands in the settings about the models of such an area. */
  readonly models = "{ main: { connection: customers-desk, model: made-up, prices: { input: '3.00', output: '15.00' } } }"
  get connection(): string {
    return `    customers-desk: { kind: openai-compatible, address: '${this.world.origin}/v1', key: none }\n`
  }
  /** The connections of such an area. */
  connections(area: string): string {
    if (!CUSTOMER_AREAS.includes(area)) return ''
    const one = (name: string, settings: string, more: string) => `      ${name}: { kind: app, settings: { ${settings}, made_up: '${this.apps.url}' }, ${more}, test: true }\n`
    return one('tickets', `app: zendesk, sign_in: key, fields: { site: ${DEV_ZENDESK.site} }`, 'secret: { env: ZENDESK_KEY }, events: { secret: { env: ZENDESK_EVENTS } }')
      + one('customers', `app: salesforce, sign_in: { program: { client_id: ${DEV_SALESFORCE.clientId} } }, fields: { site: ${DEV_SALESFORCE.site} }`, 'secret: { env: SALESFORCE_SECRET }')
  }

  /** Installs it in an area, once, and tells the made-up Zendesk where its events go. */
  async openIn(program: Program, area: string, address: string): Promise<void> {
    if (!this.areas.has(area)) {
      await activate(program, FILES, area)
      const sponsor = await addPerson(program, 'Sofia Sponsor', { [area]: ['support-lead'] })
      const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
      for (const [kind, id] of [['agent', 'service'], ['workflow', 'ticket']] as const) {
        const given = await program.runtime.identities.put(area, { kind, package: 'orders', id, sponsor: sponsor.id, until, connections: { tickets: 'tickets', customers: 'customers' } }, { kind: 'person', id: 'mia' })
        if (given.kind === 'refused') throw new Error(given.message)
      }
    }
    this.areas.add(area)
    await this.apps.do('zendesk', 'app', { request_url: `${address}/api/v1/connection-events/${area}.tickets` })
  }

  /** A customer writes: a new ticket. */
  writes = (input: { customer: string; subject: string; text: string }) => this.apps.do('zendesk', 'write', input)
}
