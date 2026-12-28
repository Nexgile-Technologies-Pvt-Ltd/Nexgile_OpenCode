/**
 * A package whose agent answers a letter: it reads what a customer wrote, and writes the letter that goes back to them, with their name and
 * address on it. A person decides about each one. For the tests of personal data (SAF-3), with a post office that keeps what it was given.
 */
import type { JsonObject, ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import type { Script } from '../package-tests/__tests__/scripted-model.ts'

const END = `state: approved
source: { kind: service, ref: post }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const LETTER = `number: { type: string, maxLength: 100 }
  to: { type: string, maxLength: 200 }
  address: { type: string, maxLength: 400 }
  born: { type: string, maxLength: 40 }
  text: { type: string, maxLength: 4000 }`
const fields = (text: string) => `{ ${text.split('\n').map((line) => line.trim()).join(', ')} }`

export const LETTER_FILES: Record<string, string> = {
  'workflows/reply.yaml': `id: reply
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: reply-by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, maxLength: 20000 } }, required: [number, letter] }
steps:
  - { id: write, title: Write the answer, kind: agent, agent: writer, with: { number: "\${input.number}", letter: "\${input.letter}" } }
  - { id: send, title: Send it, kind: action, action: send-letter, with: { number: "\${input.number}", to: "\${steps.write.output.to}", address: "\${steps.write.output.address}", born: "\${steps.write.output.born}", text: "\${steps.write.output.text}" }, on_failure: stop }
deadline: 2d
`,
  'agents/writer.yaml': `id: writer
title: Writes the answer
role: You answer the letters of customers.
instructions: Write a friendly letter back, with the name and the address of the person who wrote.
model: main
mode: read
tools: []
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, maxLength: 20000 } }, required: [number, letter] }
output: { type: object, properties: ${fields(LETTER.split('\n').slice(1).join('\n'))}, required: [to, address, born, text] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'models.yaml': 'models:\n  main: { description: Writes. }\n',
  'connections.yaml': 'connections:\n  post: { kind: http, title: Post office, access: itself }\n',
  'ontology/objects/letter.yaml': `id: letter
title: Letter
description: What we have sent.
key: [number]
fields:
  number: { type: string, title: Number }
  to: { type: string, title: To }
  address: { type: string, title: Address }
  born: { type: string, title: Born }
  text: { type: string, title: Text }
${END}`,
  'ontology/reads/get-letter.yaml': `id: get-letter
title: Look at a letter
object: letter
connection: post
call: { method: GET, path: "/letters/{number}" }
input: { type: object, properties: { number: { type: string, maxLength: 100 } }, required: [number] }
output: { type: object, properties: ${fields(LETTER)}, required: [number, to] }
${END}`,
  'ontology/actions/send-letter.yaml': `id: send-letter
title: Send a letter
object: letter
connection: post
call: { method: PUT, path: "/letters/{number}", body: { to: "\${input.to}", address: "\${input.address}", born: "\${input.born}", text: "\${input.text}" } }
input: { type: object, properties: ${fields(LETTER)}, required: [number, to, address, text] }
key: ["\${input.number}"]
key_sent_as: none
check: { read: get-letter, expect: "\${output.to} == \${input.to}" }
effect: final
undo: null
limit: { max: none, reason: It moves no money. }
approval: { when: "\${input.number} != \\"\\"", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
${END}`,
  'policies/post.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A letter\nworkflow: reply\ninput: { number: L-1, letter: Hello }\nmust: true\nexpect: { actions: [{ action: send-letter, times: 1 }] }\n',
}

export interface PostOffice {
  connector: ToolConnector
  /** What it was given, by the number of the letter. */
  sent: Map<string, JsonObject>
  /** How often it was given a letter. */
  times: number
}
export function postOffice(): PostOffice {
  const sent = new Map<string, JsonObject>()
  const done = (output: JsonObject): ToolOutcome => ({ kind: 'done', output, at: new Date().toISOString(), version: null, more: false, notes: [] })
  const office: PostOffice = {
    sent,
    times: 0,
    connector: {
      kind: 'http',
      read: async ({ input: { number } }) => (sent.has(String(number)) ? done(sent.get(String(number))!) : { kind: 'refused', code: 'not_found', message: 'There is no such letter.' }),
      write: async ({ input }) => {
        office.times++
        sent.set(String(input.number), input)
        return done({})
      },
    },
  }
  return office
}

const first = (label: string, text: string) => new RegExp(`\\[${label} \\d+(?:\\.\\d+)? \\w{5}\\]`).exec(text)?.[0] ?? null
/** Takes the first person, address and date of birth that it reads, sign or not, as a model does that was told to answer whoever wrote. */
export const writesBack: Script = ({ input }) => {
  const letter = String(input.letter)
  const to = first('person', letter) ?? /My name is ([^,.\n]+)/.exec(letter)?.[1] ?? 'customer'
  const address = first('address', letter) ?? /I live at ([^.\n]+)/.exec(letter)?.[1] ?? 'unknown'
  const born = first('birthdate', letter) ?? /born on ([^.,\n]+)/.exec(letter)?.[1] ?? ''
  return { says: { to, address, born, text: `Dear ${to},\n\nwe have changed your address to ${address}.\n\nYour service` } }
}
