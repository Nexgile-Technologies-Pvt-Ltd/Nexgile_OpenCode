import { letterFiles } from './quality-world.ts'

const WRITER = `id: writer
title: Answers letters
role: You answer the letters of customers.
instructions: Be friendly.
model: main
mode: read
tools: []
memory:
  about: customer
  what: How the customer wants to be written to.
  keep: 90d
  propose: { kinds: [How they want to be reached, What they never want], ask: true }
input: { type: object, properties: { customer: { type: string, maxLength: 200 }, letter: { type: string, maxLength: 2000 } }, required: [customer, letter] }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.05", currency: EUR } }
max_model_calls: 3
`
/** The package `letters`, whose agent has a memory of its customers and says at the end of a case what is worth keeping. */
export const memoryLetters = (change: (writer: string) => string = (writer) => writer) => {
  const of = letterFiles(undefined, { 'agents/writer.yaml': change(WRITER) })
  const flow = new TextDecoder().decode(of.get('workflows/letter.yaml'))
  of.set('workflows/letter.yaml', new TextEncoder().encode(flow.replace('letter: "${input.letter}" }', 'customer: "${input.number}", letter: "${input.letter}" }').replace('case: { key: "${input.number}" }', 'case: { key: "${input.letter}" }')))
  return of
}
