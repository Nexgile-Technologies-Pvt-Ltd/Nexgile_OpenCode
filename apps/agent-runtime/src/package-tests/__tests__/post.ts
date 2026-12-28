/** A package in which somebody gives a letter as a file, and an agent reads it. */
export const POST_FILES: Readonly<Record<string, string>> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: post\nversion: "1.0.0"\ntitle: The post\ndescription: Reads letters.\nowner: role:post-lead\n',
  'models.yaml': 'models:\n  main: { description: Reads letters. }\n',
  'agents/reader.yaml': `id: reader
title: Reads the letter
role: You work in a shop.
instructions: Say how many days the letter speaks of, and 0 when it speaks of none.
model: main
mode: read
tools: []
input: { type: object, properties: { letter: { type: string, format: file } }, required: [letter] }
output: { type: object, properties: { days: { type: integer } }, required: [days] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 4
`,
  'workflows/take-back.yaml': `id: take-back
title: Take an order back
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - id: ask-letter
    title: The letter
    kind: ask
    to: role:post-lead
    question: Which letter came?
    form: [{ id: letter, label: The letter, kind: file, required: true, types: [application/pdf, image/*], max_bytes: 200 }, { id: note, label: A note, kind: text }]
    deadline: 1d
  - { id: read, title: Read it, kind: agent, agent: reader, with: { letter: "\${steps.ask-letter.output.letter}" } }
  - { id: read-it, title: Done, kind: end, result: read }
output: { days: "\${steps.read.output.days}", letter: "\${steps.ask-letter.output.letter}", note: "\${steps.ask-letter.output.note}" }
deadline: 2d
`,
}
