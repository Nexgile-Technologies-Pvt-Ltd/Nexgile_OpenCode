/** A package whose workflows wait for events: a parcel for each order, a paper that comes with an event, a payment inside of a workflow that this one starts,
 * and letters of a list for each of which somebody is asked twice before an event comes. */
export const WAITS_FILES: Readonly<Record<string, string>> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: waits\nversion: "1.0.0"\ntitle: Waits for others\ndescription: Goes on when something came.\nowner: role:clerk\n',
  'workflows/parcels.yaml': `id: parcels
title: Wait for each parcel
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 }, parcels: { type: array, items: { type: string }, maxItems: 5 } }, required: [order, parcels] }
steps:
  - id: each-parcel
    title: Each parcel
    kind: each
    items: "\${input.parcels}"
    at_once: 3
    max: 5
    steps:
      - { id: came, title: It is there, kind: wait, event: parcel-came, key: "\${item}", deadline: 3d, output: { type: object, properties: { weight: { type: integer } }, required: [weight] } }
    output: { weight: "\${steps.came.output.weight}" }
  - { id: ask, title: May it go on, kind: ask, to: role:clerk, question: Go on?, form: [{ id: words, label: Words, kind: text }], deadline: 1d }
  - { id: paid, title: Paid, kind: workflow, workflow: payment, with: { order: "\${input.order}" } }
  - { id: over, title: Done, kind: end, result: all-there }
output: { parcels: "\${steps.each-parcel.output}", paper: "\${steps.paid.output.paper}" }
deadline: 20d
`,
  'workflows/letters.yaml': `id: letters
title: Two questions for each letter
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 }, letters: { type: array, items: { type: string }, maxItems: 5 } }, required: [order, letters] }
steps:
  - id: each-letter
    title: Each letter
    kind: each
    items: "\${input.letters}"
    at_once: 3
    max: 5
    steps:
      - { id: first, title: First, kind: ask, to: role:clerk, question: Who reads it?, form: [{ id: words, label: Words, kind: text }], deadline: 2d }
      - { id: second, title: Second, kind: ask, to: role:clerk, question: Who answers it?, form: [{ id: words, label: Words, kind: text }], deadline: 2d }
      - { id: sent, title: It is sent, kind: wait, event: letter-sent, key: "\${item}", deadline: 3d, on_failure: continue, output: { type: object, properties: { number: { type: integer } }, required: [number] } }
    output: { first: "\${steps.first.output.words}", second: "\${steps.second.output.words}", number: "\${steps.sent.output.number}" }
  - { id: over, title: Done, kind: end, result: all-sent }
output: { letters: "\${steps.each-letter.output}" }
deadline: 20d
`,
  'workflows/payment.yaml': `id: payment
title: Wait for the payment
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - { id: receipt, title: The receipt, kind: wait, event: paid, key: "\${input.order}", deadline: 2d, output: { type: object, properties: { paper: { type: string, format: file } }, required: [paper] } }
  - { id: news, title: The news, kind: wait, event: told, key: "\${input.order}", deadline: 2d }
output: { paper: "\${steps.receipt.output.paper}" }
deadline: 9d
`,
}
