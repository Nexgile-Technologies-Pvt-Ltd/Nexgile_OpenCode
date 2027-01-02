/** A workflow that answers letters to two addresses (#2215, docs/agents/the-same-letter.md): a helpdesk sends what comes to each of them to a start of its own. For the tests through HTTP and in the browser. */
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { activate } from './orders.ts'

const box = (id: string, title: string, more = ''): string => `- { id: ${id}, title: ${title}, kind: event, proof: access_key, from: "\${input.email}"${more} }`

/** Each letter has the number of its ticket, which says nothing. Somebody is asked what to write. `more`: for the second address, such as `same_letter: begin`. */
export async function activeTwoAddresses(program: Program, areaId = 'finance', more = ''): Promise<void> {
  const files = workflow({
    triggers: `${box('service', 'Service')}\n  ${box('info', 'Info', more)}\n  - { id: by-hand, kind: manual }`,
    again: '{ ignore: [order] }',
    more: '    email: { type: string, title: Who has sent it, maxLength: 200 }\n    text: { type: string, title: What they wrote, maxLength: 4000 }\n',
  })
  files['workflows/returns.yaml'] = files['workflows/returns.yaml']!.replace('steps:\n', '$&  - { id: answer, title: Say what to write, kind: ask, to: role:finance-lead, question: "What do we write?", form: [{ id: words, label: Words, kind: text, required: true, max_length: 200 }], deadline: 48h }\n')
  await activate(program, files, areaId)
}
export const LETTER = 'Hello,\n\nthe lamp that I have bought from you last week is broken. Please send me a new one.\n\nKind regards\nAnna Weber'
