# @nexgile/adk

Write an agent package for a Nexgile Agent Runtime as code, with types, completion and tests: the agents, what they may read and change, the rules and the workflow. The kit describes a package and runs nothing. It writes the same files that Studio writes, so there is one format, one check and one Runtime for all.

A program that only wants to start a run and use what comes out takes the small library [`@nexgile/runtime`](../../sdks/clients/typescript/README.md) instead.

```sh
npm install @nexgile/adk          # Node.js 22 or later, or Bun
```

<!-- in the repository -->
It is not on npm yet. Until then, a project lives in this repository, next to the examples in `packages/adk/examples`.
<!-- end -->

## A first agent

A project is a folder with a `package.json` that names the file with the package, `"nexgile": { "entry": "src/index.ts" }`, and this file:

```ts
import { agent, agentPackage, money, oneOf, role, testCase, text, workflow } from '@nexgile/adk'

const reader = agent('reader', {
  role: 'You work in the customer service of a shop.',
  instructions: 'Read the letter and choose the topic that fits best. Choose "other" when none of them fits.',
  model: 'main',
  mode: 'read',
  tools: [],
  input: { letter: text({ maxLength: 20_000 }) },
  output: { topic: oneOf('refund', 'delivery', 'other') },
  budget: { money: money('0.05', 'EUR') },
  maxModelCalls: 3,
})

const sortLetter = workflow(
  'sort-letter',
  {
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.letterId },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { letterId: text({ maxLength: 40 }), letter: text({ maxLength: 20_000 }) },
    deadline: '1h',
  },
  (w) => {
    const said = w.agent('read', reader, { letter: w.input.letter })
    return { topic: said.output.topic }
  },
)

const brokenLamp = testCase('broken-lamp', {
  workflow: sortLetter,
  input: { letterId: 'L-1', letter: 'The lamp arrived broken. I want my money back.' },
  expect: { state: 'done', output: [({ output }) => output.topic.is('refund')] },
})

export default agentPackage({
  name: 'sort-letters',
  version: '0.1.0',
  title: 'Sort letters',
  description: 'Says what a letter is about.',
  owner: role('customer-service'),
  models: { main: {} },
  contents: [sortLetter, brokenLamp],
})
```

The command line comes with the kit:

```sh
npx nexgile-agents check          # every mistake, with the line of your code
npx nexgile-agents build          # one archive, with the same bytes on every machine
npx nexgile-agents dev            # runs it on this machine, and again after each change
```

[The guide](../../docs/agents/kit-typescript.md) builds an agent that looks an order up, step by step, and tests it. [The command line](../../docs/agents/command-line.md) has a page of its own, and so do [your own functions](../../docs/agents/workers.md), which `@nexgile/adk/worker` runs beside the Runtime.

| Import | Holds |
| --- | --- |
| `@nexgile/adk` | Everything that describes a package, and `build()`, which gives its files |
| `@nexgile/adk/check` | `checkPackage`: what `nexgile-agents check` finds, for a program of yours |
| `@nexgile/adk/folders` | `skillFolder`: a skill out of a folder beside your code |
| `@nexgile/adk/worker` | `defineFunction` and `startWorker`: functions of your company as steps of a workflow |

Apache License 2.0. What the command line holds of others stands in `THIRD_PARTY_LICENSES.txt`.
