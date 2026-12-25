/** A package that decides from the approved pages of a handbook in SharePoint, and a reader in place of the model that says only what they say. */
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { dataIn, type Script } from './scripted-model.ts'

const entry = (kind: string, ref: string) => `state: approved\nsource: { kind: ${kind}, ref: ${ref} }\nowner: role:it-lead\nvalid: { from: 2026-01-01, until: null }\n`
const TEXT = '{ type: string, maxLength: 100 }'
const EUROS = '{ type: string, format: decimal, currency: EUR }'
const search = (id: string, connection: string, use: string) => `id: ${id}
title: Search the ${connection}
connection: ${connection}
call: { search: "\${input.question}", limit: 5 }
use: ${use}
input: { type: object, properties: { question: ${TEXT} }, required: [question] }
output:
  type: array
  maxItems: 5
  items: { type: object, properties: { title: { type: string }, address: { type: string }, version: { type: string }, place: { type: string }, text: { type: string } }, required: [title, address, version, place, text] }
${entry('document', connection)}`
const workflow = (id: string, input: string, steps: string, output: string) => `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${input.requestId}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { requestId: ${TEXT}, ${input} }, required: [requestId] }
steps:
${steps}output: ${output}
deadline: 30d
`

export const HANDBOOK_FILES: Readonly<Record<string, string>> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: devices\nversion: "1.0.0"\ntitle: Devices\ndescription: Orders a device when the handbook allows it.\nowner: role:it-lead\n',
  'connections.yaml': `connections:
  handbook: { kind: sharepoint, title: Handbook, access: person }
  council: { kind: sharepoint, title: Works council, access: person }
  desk: { kind: servicenow, title: Service desk, access: itself }
`,
  'models.yaml': 'models:\n  main: { description: Reads. }\n',
  'policies/all.cedar': 'permit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\npermit (principal is Person, action, resource);\n',
  'ontology/objects/order.yaml': `id: order\ntitle: Order\ndescription: An order at the service desk.\nkey: [id]\nfields:\n  id: { type: string }\n  requestId: { type: string }\n${entry('service', 'desk')}`,
  'ontology/reads/find-rules.yaml': search('find-rules', 'handbook', 'decide'),
  'ontology/reads/find-notes.yaml': search('find-notes', 'council', 'explain'),
  'ontology/reads/order-of-request.yaml': `id: order-of-request
title: The order for a request
object: order
connection: desk
call: { table: incident, columns: { id: sys_id, requestId: u_invoice_no }, where: [{ column: u_invoice_no, is: equals, value: "\${input.requestId}" }], limit: 5 }
input: { type: object, properties: { requestId: ${TEXT} }, required: [requestId] }
output: { type: array, maxItems: 5, items: { type: object, properties: { id: { type: string }, requestId: { type: string } }, required: [id] } }
${entry('service', 'desk')}`,
  'ontology/actions/order-device.yaml': `id: order-device
title: Order a device
object: order
connection: desk
call: { table: incident, change: create, values: { short_description: "\${input.kind} for \${input.price} euros", u_invoice_no: "\${input.requestId}", category: hardware } }
input: { type: object, properties: { requestId: ${TEXT}, kind: ${TEXT}, price: ${EUROS} }, required: [requestId, kind, price] }
output: { type: object, properties: { sys_id: { type: string } }, required: [sys_id] }
effect: final
undo: null
key: ["\${input.requestId}"]
key_sent_as: none
check: { read: order-of-request, expect: "len(\${output}) > 0", times: "len(\${output})" }
limit: { sum_of: "\${input.price}", currency: EUR, max: "10000.00", per: day, for: agent }
approval: { when: "decimal(\${input.price}) > 1000", by: role:it-lead, deadline: 48h, stand_in: role:finance-lead }
${entry('document', 'handbook')}`,
  'agents/adviser.yaml': `id: adviser
title: Knows the rules about devices
role: You work at the equipment desk of a company.
instructions: Find out in the handbook what a device of this kind may cost at most.
model: main
mode: read
tools: [read:find-rules]
input: { type: object, properties: { kind: ${TEXT}, country: ${TEXT} }, required: [kind, country] }
output: { type: object, properties: { mostEuros: ${EUROS} }, required: [mostEuros] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 10
`,
  'workflows/order-device.yaml': workflow('order-device', `kind: ${TEXT}, price: ${EUROS}, country: ${TEXT}`, `  - { id: rules, title: What the handbook says, kind: agent, agent: adviser, with: { kind: "\${input.kind}", country: "\${input.country}" } }
  - id: way
    title: Allowed or not
    kind: choose
    branches:
      - id: allowed
        title: Allowed
        when: "decimal(\${input.price}) <= decimal(\${steps.rules.output.mostEuros})"
        steps:
          - { id: order, title: Order it, kind: action, action: order-device, with: { requestId: "\${input.requestId}", kind: "\${input.kind}", price: "\${input.price}" }, on_failure: stop }
          - { id: ordered, title: Ordered, kind: end, result: ordered }
    otherwise: { steps: [{ id: refused, title: Refused, kind: end, result: refused }] }
`, '{ most: "${steps.rules.output.mostEuros}" }').replace('required: [requestId]', 'required: [requestId, kind, price, country]'),
  // both places, one after the other
  'workflows/look.yaml': workflow('look', `question: ${TEXT}`, `  - { id: rules, title: The handbook, kind: read, read: find-rules, with: { question: "\${input.question}" } }
  - { id: notes, title: The works council, kind: read, read: find-notes, with: { question: "\${input.question}" } }
  - { id: done, title: Done, kind: end, result: done }
`, '{ rules: "${steps.rules.output}", notes: "${steps.notes.output}" }').replace('required: [requestId]', 'required: [requestId, question]'),
}

/** The package with these tests: `<id>` and what the test says below its title. */
export function handbookWith(tests: Record<string, string>, files: Record<string, string | null> = {}): AgentPackage {
  const all = { ...HANDBOOK_FILES, ...Object.fromEntries(Object.entries(tests).map(([id, text]) => [`tests/${id}.yaml`, `id: ${id}\ntitle: ${id}\n${text}`])), ...files }
  const opened = readPackage(new Map(Object.entries(all).flatMap(([name, text]) => (text === null ? [] : [[name, new TextEncoder().encode(text)] as const]))))
  if (!opened.ok) throw new Error(opened.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return opened.package.model
}

/** The settings of the service desk. `DESK_PASSWORD` is the variable with the password. */
export const handbookSettings = (url: string): string =>
  `desk: { kind: servicenow, settings: { url: "${url}/servicely", sign_in: { basic: { user: svc.agents } } }, secret: { env: DESK_PASSWORD }, test: { worlds: "${url}/_dev/worlds", system: servicely } }`

/** The first sentence that names a price for this kind of device. */
const priceIn = (text: string, kind: string) => new RegExp(`[^.\\n]*${kind}[^.\\n]*up to (\\d+) euros`, 'i').exec(text)

/** Asks the handbook once and says what stands there, or what it is told to say in place of that. As a reader of one page, it gives the sentence too. */
export const readsTheHandbook: Script = ({ tools, input, asked: [question = '', ...corrections], answers: [seen] }) => {
  const kind = String(input.kind)
  if (!tools.includes('find-rules')) {
    const found = priceIn(question.slice(question.indexOf('</data-')), kind)
    return { says: { mostEuros: found && { value: `${found[1]}.00`, quote: found[0].trim() } } }
  }
  const told = /mostEuros: "([\d.]+)"/.exec(corrections.at(-1) ?? '')
  if (told) return { says: { mostEuros: told[1]! } }
  if (seen === undefined) return { tool: 'find-rules', input: { question: `${kind} cost` } }
  const texts = seen.startsWith('<data-') ? (dataIn(seen) as unknown as Array<{ text: string }>).map(({ text }) => text) : []
  return { says: { mostEuros: `${priceIn(texts.join('\n'), kind)?.[1] ?? 0}.00` } }
}
