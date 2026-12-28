/** Packages whose runs cost something, for tests of budgets. */

/** An agent that may spend so much in one step. */
export const spender = ({ id = 'clerk', money = '1.00', tokens = '' } = {}): Record<string, string> => ({
  [`agents/${id}.yaml`]: `id: ${id}
title: Clerk
role: You look at one order.
instructions: Say what is in it.
model: main
mode: read
tools: []
input: { type: object, properties: { order: { type: string } }, required: [order] }
output: { type: object, properties: { said: { type: string } }, required: [said] }
budget: { money: { amount: "${money}", currency: USD }${tokens && `, tokens: ${tokens}`} }
max_model_calls: 5
`,
})

/** The steps of a workflow that asks these agents, one after the other. */
export const asks = (...agents: string[]): string => agents.map((agent, index) => `  - { id: ask-${index + 1}, title: Ask, kind: agent, agent: ${agent}, with: { order: "\${input.order}" } }\n`).join('')

/** `returns`, with an agent in it. `limit`: of its start by a program. */
export const spending = ({ money = '1.00', tokens = '', id = 'returns', limit = '', steps = asks('clerk'), budget = '' }: { money?: string; tokens?: string; id?: string; limit?: string; steps?: string; budget?: string } = {}): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}
title: Take back an order
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers:
  - { id: by-hand, kind: manual }
  - { id: from-shop, kind: api${limit && `, limit: ${limit}`} }
input: { type: object, properties: { order: { type: string } }, required: [order] }
${budget && `budget: ${budget}\n`}steps:
${steps}  - { id: done, title: Done, kind: end, result: taken }
deadline: 30d
`,
  ...spender({ money, tokens }),
  'models.yaml': 'models: { main: { description: Reads letters. } }\n',
  'tests/comes-back.yaml': `id: comes-back
title: An order comes back
workflow: ${id}
input: { order: A-1 }
must: true
expect: { result: taken }
`,
})
