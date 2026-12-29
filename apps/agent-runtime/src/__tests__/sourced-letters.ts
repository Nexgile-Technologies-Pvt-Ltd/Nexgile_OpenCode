/**
 * The letters of `letter-out.ts`, whose agent looks at the order and at the rules of the company before it writes, and whose every sentence has to rest on
 * what it has read (SAF-5). For the tests of the Runtime and for the Console.
 */
import type { JsonObject, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { asksForSources, type Knows, verdictsFor } from '@nexgile/agent-runtime/testing'
import type { Asked, Script, ToolCall } from '../package-tests/__tests__/scripted-model.ts'
import { LETTER_FILES, type PostOffice, postOffice } from './letter-out.ts'

const END = `state: approved
source: { kind: service, ref: post }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`

/** `sources`: what the file of the agent says about them. Null: nothing. */
export const sourcedLetters = (sources: string | null = '{ every_sentence: true }'): Record<string, string> => ({
  ...LETTER_FILES,
  'workflows/reply.yaml': LETTER_FILES['workflows/reply.yaml']!
    .replace('letter: { type: string, maxLength: 20000 } }, required: [number, letter]', 'letter: { type: string, maxLength: 20000 }, to: { type: string, maxLength: 200 }, address: { type: string, maxLength: 400 } }, required: [number, letter, to, address]')
    .replace('to: "${steps.write.output.to}", address: "${steps.write.output.address}", born: "${steps.write.output.born}"', 'to: "${input.to}", address: "${input.address}", born: "-"'),
  'agents/writer.yaml': LETTER_FILES['agents/writer.yaml']!.replace(/^output: .*$/m, 'output: { type: object, properties: { text: { type: string, maxLength: 4000 } }, required: [text] }').replace('tools: []', 'tools: [read:get-order, read:find-rules]').replace('budget:', sources === null ? 'budget:' : `sources: ${sources}\nbudget:`),
  'tests/comes-back.yaml': LETTER_FILES['tests/comes-back.yaml']!.replace('letter: Hello }', 'letter: Hello, to: Ada Example, address: Example Street 1 }'),
  'ontology/objects/order.yaml': `id: order
title: Order
description: What a customer has bought.
key: [number]
fields: { number: { type: string, title: Number }, state: { type: string, title: State }, amount: { type: string, title: Amount } }
${END}`,
  'ontology/objects/rule-text.yaml': `id: rule-text
title: Rule
description: What the company has promised.
key: [title]
fields: { title: { type: string, title: Title }, text: { type: string, title: Text } }
${END}`,
  'ontology/reads/get-order.yaml': `id: get-order
title: Look at an order
object: order
connection: post
call: { method: GET, path: "/orders/{number}" }
input: { type: object, properties: { number: { type: string, maxLength: 100 } }, required: [number] }
output: { type: object, properties: { number: { type: string, maxLength: 100 }, state: { type: string, maxLength: 100 }, amount: { type: string, maxLength: 100 } }, required: [number, state, amount] }
${END}`,
  'ontology/reads/find-rules.yaml': `id: find-rules
title: Refund rules
object: rule-text
connection: post
call: { method: GET, path: "/rules" }
input: { type: object, properties: {}, required: [] }
output: { type: object, properties: { rules: { type: array, maxItems: 20, items: { type: object, properties: { title: { type: string, maxLength: 200 }, text: { type: string, maxLength: 2000 } }, required: [title, text] } } }, required: [rules] }
${END}`,
})

export const ORDER = { number: '4711', state: 'lost by the parcel service', amount: 'EUR 129.00' }
export const RULES = {
  rules: [
    { title: 'Lost parcels', text: 'A parcel that the parcel service has lost is paid back in full.' },
    { title: 'How the money comes back', text: 'The money goes back to the card with which the order was paid.' },
  ],
}

/** The post office, which has the order and the rules too. */
export function officeWithRules(): PostOffice {
  const office = postOffice()
  const { read, write } = office.connector
  const connector: ToolConnector = {
    ...office.connector,
    write,
    read: async (request, ...more) => {
      const of = { '/orders/{number}': ORDER, '/rules': RULES }[String(request.operation.path)]
      return of ? { kind: 'done', output: of as unknown as JsonObject, at: new Date().toISOString(), version: null, more: false, notes: [] } : await read(request, ...more)
    },
  }
  office.connector = connector
  return office
}

/** What the agent writes at first: two of its three sentences have a source. */
export const LETTER = 'Dear customer,\n\nyour order 4711 is lost. You get EUR 129.00 back. The money is there within two days.\n\nYour service'
/** Which words of a source say which sentence. */
export const KNOWS: Knows = {
  'your order 4711': 'lost by the parcel service', 'You get EUR 129.00': ['EUR 129.00', 'paid back in full'], 'The money is there': null, 'The money goes back': 'goes back to the card', 'Dear': 'nothing', 'Your service': 'nothing',
}

/** `writes`: the text of the letter, by how often the agent was told before that sentences have no source. */
export const writesFromSources = (writes: (told: number, asked: Asked) => string = () => LETTER, knows: Knows = KNOWS): Script => (asked) => {
  if (asksForSources(asked.system)) return { says: verdictsFor(asked.asked[0]!, knows) }
  const looks: ToolCall[] = [{ tool: 'get-order', input: { number: '4711' } }, { tool: 'find-rules', input: {} }]
  if (asked.answers.length === 0) return { calls: looks }
  const told = asked.asked.filter((one) => one.startsWith('Nothing that you have read says')).length
  return { says: { text: writes(told, asked) } }
}
