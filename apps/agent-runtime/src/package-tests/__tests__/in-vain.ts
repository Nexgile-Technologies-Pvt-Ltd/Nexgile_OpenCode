/** A package in which people are asked in vain: until their own time is over, and until that of the run is over. */
const ask = (id: string, times: string) => `{ id: ${id}, title: Ask on the ${id}, kind: ask, to: role:clerk, question: Is it fine?, form: [{ id: fine, label: Answer, kind: choice, required: true, options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] }], ${times} }`

export const IN_VAIN_FILES: Readonly<Record<string, string>> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: in-vain\nversion: "1.0.0"\ntitle: In vain\ndescription: Asks people who do not always answer.\nowner: role:clerk\n',
  'workflows/two-beside.yaml': `id: two-beside
title: Two questions beside each other
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - id: both
    title: Both at once
    kind: parallel
    branches:
      - id: on-the-left
        title: Left
        steps:
          - ${ask('left', 'deadline: 1d, give_up: 2d')}
      - id: on-the-right
        title: Right
        steps:
          - ${ask('right', 'deadline: 3d, give_up: 9d')}
  - { id: all, title: Done, kind: end, result: both-fine }
deadline: 5d
`,
  'workflows/only-one.yaml': `id: only-one
title: One question
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - ${ask('one', 'deadline: 3d, give_up: 9d')}
  - { id: answered, title: Done, kind: end, result: fine }
deadline: 5d
`,
  // the time of the inner run is over, and the outer one goes on
  'workflows/around.yaml': `id: around
title: Around the one question
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - { id: inner, title: The question, kind: workflow, workflow: only-one, with: { order: "\${input.order}" }, on_failure: continue }
  - { id: last, title: One more question, kind: ask, to: role:clerk, question: Go on?, form: [{ id: fine, label: Answer, kind: text }], deadline: 1d }
  - { id: over, title: Done, kind: end, result: went-on }
deadline: 20d
`,
}
