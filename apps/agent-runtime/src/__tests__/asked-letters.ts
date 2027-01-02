/** A workflow for tests: a mail comes in, with a file or without one, an agent writes its answer, and somebody says yes to it before it goes out. */
import { filesOfArea, LETTER_ACTION } from './helpdesk.ts'

const MORE: Record<string, string> = {
  'agents/clerk.yaml': `id: clerk
title: Clerk
description: Answers a letter.
role: You answer the letters of customers.
instructions: Answer the letter.
model: main
mode: read
tools: []
input:
  type: object
  properties: { letter: { type: string, maxLength: 20000 }, attached: { type: string, format: file } }
  required: [letter]
output:
  type: object
  properties: { answer: { type: string, maxLength: 2000 } }
  required: [answer]
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'ontology/actions/answer-asked.yaml': LETTER_ACTION.replace(/^approval: .*$/m, 'approval: { when: always, by: role:finance-head, deadline: 400h, stand_in: role:finance-lead }').replace('id: write-to-customer', 'id: answer-asked').replace('title: Write to the customer', 'title: Send the answer after a yes'),
  'workflows/asked.yaml': `id: asked
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 90d }
deadline: 20d
triggers:
  - { id: by-hand, kind: manual }
input:
  type: object
  properties:
    number: { type: string, maxLength: 40 }
    letter: { type: string, maxLength: 20000 }
    from: { type: string, maxLength: 200 }
    attached: { type: string, format: file }
  required: [number, letter, from]
steps:
  - { id: write, title: Write the answer, kind: agent, agent: clerk, with: { letter: "\${input.letter}", attached: "\${input.attached}" } }
  - { id: send, title: Send it, kind: action, action: answer-asked, with: { invoiceId: "\${input.number}", text: "\${steps.write.output.answer}" }, on_failure: stop }
  - { id: written, title: Written, kind: end, result: written }
`,
}
/** The files of the help desk, and with them that workflow. */
export const askedFiles = (): Map<string, Uint8Array> => {
  const all = filesOfArea()
  const encode = new TextEncoder()
  for (const [path, text] of Object.entries(MORE)) all.set(path, encode.encode(text))
  const cedar = 'policies/helpdesk.cedar'
  return all.set(cedar, encode.encode(`${new TextDecoder().decode(all.get(cedar))}\npermit (principal == Workflow::"asked", action == Action::"answer-asked", resource);\n`))
}
