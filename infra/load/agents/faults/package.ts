/** The package of the run with faults (GTW-8): one agent with six actions, one for each effect with a key and without one. */
import { ACTIONS, AGENTS_OF_CASE, isTicket, hasKey, MOST_CENTS, MOST_TICKETS, ORDERS_OF_AGENT, type ActionId } from './plan.ts'

const HEAD = 'state: approved\nsource: { kind: document, ref: bench.pdf }\nowner: role:finance-lead\nvalid: { from: 2026-01-01, until: null }\n'
const MONEY = 'amount: { type: string, format: decimal, currency: EUR }'
const ORDER = 'order: { type: string, minLength: 8, maxLength: 8 }'
const ACCOUNT = 'account: { type: string, maxLength: 34 }'

function actionOf(id: ActionId): string {
  const [effect] = id.split('-') as [string]
  const call = isTicket(id)
    ? '{ method: POST, path: /api/now/table/incident, body: { short_description: "Order ${input.order}", correlation_id: "${input.order}" } }'
    : hasKey(id)
      ? '{ method: POST, path: /refunds, body: { invoiceId: "${input.order}", amount: "${input.amount}", currency: EUR, reason: "${input.account}" } }'
      : '{ method: POST, path: "/invoices/{order}/refund", body: { amount: "${input.amount}", reason: "${input.account}" } }'
  return `id: ${id}
title: ${isTicket(id) ? 'Open a ticket' : 'Book a refund'} (${id})
object: order
connection: ${isTicket(id) ? 'servicely' : 'ledgerly'}
call: ${call}
input: { type: object, properties: { ${ORDER}${isTicket(id) ? '' : `, ${MONEY}, ${ACCOUNT}`} }, required: [order${isTicket(id) ? '' : ', amount, account'}] }
effect: ${effect}
undo: ${effect === 'final' ? 'null' : 'ask-to-take-back'}
key: ["\${input.order}"]
key_sent_as: ${hasKey(id) ? '{ header: Idempotency-Key }' : 'none'}
check: { read: ${isTicket(id) ? 'tickets' : 'refunds'}, expect: "len(\${output.${isTicket(id) ? 'result' : 'items'}}) > 0", times: "len(\${output.${isTicket(id) ? 'result' : 'items'}})" }
limit: ${isTicket(id) ? `{ count_of: actions, max: ${MOST_TICKETS}, per: case, for: area }` : `{ sum_of: "\${input.amount}", currency: EUR, max: "${(MOST_CENTS / 100).toFixed(2)}", per: case, for: area }`}
approval: { when: never, reason: The bench measures the ledger and not people. }
${HEAD}`
}

export const filesOf = (agentsAtOnce: number): Map<string, Uint8Array> => {
  const files: Record<string, string> = {
    'agent-package.yaml': 'format: nexgile.agents/v1\nname: faults\nversion: "1.0.0"\ntitle: Orders on a bad day\ndescription: Agents give orders while calls get lost and Runtimes stop.\nowner: role:finance-lead\n',
    'connections.yaml': 'connections:\n  ledgerly: { kind: http, title: The finance system, access: itself }\n  servicely: { kind: http, title: The service desk, access: itself }\n',
    'models.yaml': 'models:\n  main: { description: Does what its plan says. }\n',
    'policies/all.cedar': 'permit (principal, action, resource);\n',
    'ontology/objects/order.yaml': `id: order\ntitle: Order\nkey: [order]\nfields: { order: { type: string } }\n${HEAD}`,
    'agents/clerk.yaml': `id: clerk
title: Does the orders
role: You do orders.
instructions: Do each order of your list, one after the other. Then say what became of each.
model: main
mode: act
tools: [${ACTIONS.map((id) => `action:${id}`).join(', ')}]
input: { type: object, properties: { work: { type: string, maxLength: 40 }, accounts: { type: string, maxLength: 1000 } }, required: [work, accounts] }
output: { type: object, properties: { reports: { type: array, items: { type: string, maxLength: 100 } } }, required: [reports] }
budget: { money: { amount: "5.00", currency: USD } }
max_model_calls: ${ORDERS_OF_AGENT * 4}
max_tool_calls: ${ORDERS_OF_AGENT * 4}
timeout: 30d
`,
    'workflows/orders.yaml': `id: orders
title: The orders of one case, by several agents at once
time_zone: Europe/Berlin
case: { key: "\${input.case}" }
triggers: [{ id: by-program, kind: api }]
input: { type: object, properties: { case: { type: string, maxLength: 40 }, works: { type: array, items: { type: object, properties: { work: { type: string, maxLength: 40 }, accounts: { type: string, maxLength: 1000 } }, required: [work, accounts] }, maxItems: ${AGENTS_OF_CASE} } }, required: [case, works] }
steps:
  - id: agents
    title: Each agent does its orders
    kind: each
    items: "\${input.works}"
    at_once: ${agentsAtOnce}
    max: ${AGENTS_OF_CASE}
    steps:
      - { id: work, title: Do the orders, kind: agent, agent: clerk, with: { work: "\${item.work}", accounts: "\${item.accounts}" }, on_failure: continue }
  - { id: end, title: The end, kind: end, result: over, message: Every agent is done. }
deadline: 300d
`,
    'ontology/reads/refunds.yaml': `id: refunds
title: The refunds of an order
connection: ledgerly
call: { method: GET, path: /refunds, query: { invoiceId: "\${input.order}" } }
input: { type: object, properties: { ${ORDER} }, required: [order] }
output: { type: object, properties: { items: { type: array, items: { type: object, properties: { id: { type: string } }, required: [id] } } }, required: [items] }
${HEAD}`,
    'ontology/reads/tickets.yaml': `id: tickets
title: The tickets of an order
connection: servicely
call: { method: GET, path: /api/now/table/incident, query: { sysparm_query: "correlation_id=\${input.order}", sysparm_fields: number } }
input: { type: object, properties: { ${ORDER} }, required: [order] }
output: { type: object, properties: { result: { type: array, items: { type: object, properties: { number: { type: string } }, required: [number] } } }, required: [result] }
${HEAD}`,
    'ontology/actions/ask-to-take-back.yaml': `id: ask-to-take-back
title: Ask a clerk to take an order back
object: order
connection: servicely
call: { method: POST, path: /api/now/table/incident, body: { short_description: "Take the order back: \${input.order}", correlation_id: "\${input.order}/undo" } }
input: { type: object, properties: { ${ORDER} }, required: [order] }
effect: final
undo: null
key: ["\${input.order}"]
key_sent_as: none
check: { read: tickets, with: { order: "\${input.order}" }, expect: "len(\${output.result}) > 0" }
limit: { max: none, reason: Nobody takes anything back in this run. }
approval: { when: never, reason: The bench measures the ledger and not people. }
${HEAD}`,
    'tests/one.yaml': 'id: one\ntitle: The agents do their orders\nworkflow: orders\ninput: { case: c-1, works: [{ work: w-1, accounts: none }] }\nmust: true\nexpect: { result: over }\n',
  }
  for (const id of ACTIONS) files[`ontology/actions/${id}.yaml`] = actionOf(id)
  return new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))
}
