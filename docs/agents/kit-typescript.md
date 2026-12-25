# Write an agent package in TypeScript

The kit `@nexgile/adk` lets you write an [agent package](package-format.md) as code, with types, completion and tests. It describes a package and runs nothing: `build()` writes the same files that Studio writes, and the check, the signature and the Runtime work on those files as on any other package.

This page builds a first agent in five steps. It takes about half an hour.

## Before you begin

- [Bun](https://bun.sh) 1.4.4 or later, and a checkout of this repository with `bun install` done. The kit is not on npm yet, so a project lives in the repository for now, next to the two examples in `packages/adk/examples`.
- An editor that knows TypeScript. Every function of the kit shows an example when you point at it.

A project is a folder with a `package.json` that names its entry (`"nexgile": { "entry": "src/index.ts" }`), and that entry exports the package as its default. The example of this page is `packages/adk/examples/first-agent`. A longer one, with a rule, an action, an approval and a person who is asked, is `packages/adk/examples/refund`.

## A first agent

A customer asks where an order is. An agent looks the order up and answers. The whole project is one file, `src/index.ts`. It begins with what it uses:

```ts
import { agent, agentPackage, money, object, oneOf, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const SUPPORT = role('support-lead')
/** What every entry of the business map says: who approved it for use, who is responsible, and from when it holds. */
const APPROVED = { state: 'approved', owner: SUPPORT, valid: { from: '2027-01-01', until: null }, source: { kind: 'service', ref: 'shop' } } as const
```

**1. The business map** says what an order is and how the shop is asked for one. The agent can use only what stands here, and a field that is not named does not reach it.

```ts
// 1. The business map: what an order is, and how to read one.
export const order = object('order', {
  key: ['orderId'],
  fields: { orderId: 'text', status: oneOf('packed', 'sent', 'delivered'), city: 'text' },
  ...APPROVED,
})

export const getOrder = read('get-order', {
  object: order,
  connection: 'shop',
  call: { method: 'GET', path: '/orders/{orderId}' },
  input: { orderId: text({ maxLength: 40 }) },
  output: { orderId: 'text', status: oneOf('packed', 'sent', 'delivered'), city: 'text' },
  ...APPROVED,
})
```

**2. The agent** has a role, instructions, the tools it may use and a limit for what one step may cost. With `mode: 'read'` it can only look: an action among its tools does not compile.

```ts
// 2. The agent: what it is, what it may use, and what one step may cost.
export const orderHelper = agent('order-helper', {
  role: 'You answer customers of a shop who ask where their order is.',
  instructions: 'Look the order up with the tool read:get-order. Say in one friendly sentence where it is. Promise nothing.',
  model: 'main',
  mode: 'read',
  tools: [getOrder],
  input: { orderId: text({ maxLength: 40 }), question: text({ maxLength: 2000 }) },
  output: { answer: text({ maxLength: 500 }) },
  budget: { money: money('0.05', 'EUR') },
  maxModelCalls: 4,
})
```

**3. The workflow** says what happens with a case, step by step. `w.input` and `reply.output` stand for values that are known only in a run, so the editor completes their fields and refuses a field that is not there.

```ts
// 3. The workflow: one question is one case, and the agent answers it.
export const whereIsMyOrder = workflow(
  'where-is-my-order',
  {
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.orderId },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { orderId: text({ maxLength: 40 }), question: text({ maxLength: 2000 }) },
    deadline: '1h',
  },
  (w) => {
    const reply = w.agent('answer', orderHelper, { orderId: w.input.orderId, question: w.input.question })
    w.end('answered', { message: reply.output.answer })
    return { answer: reply.output.answer }
  },
)
```

**4. A test** starts the workflow with an order that the shop is said to have, and says how the run has to end.

```ts
// 4. A test: with this order in the shop, the run ends as "answered".
export const sentOrder = testCase('sent-order', {
  workflow: whereIsMyOrder,
  start: { shop: { orders: [{ orderId: 'A-17', status: 'sent', city: 'Köln' }] } },
  input: { orderId: 'A-17', question: 'Where is my order?' },
  expect: { result: 'answered' },
})
```

**5. The package** has a name and a version, names its systems and models, and lists what belongs to it. An entry that another one uses comes along by itself: the agent brings its read, and the read its object.

```ts
// 5. The package: its name, its systems and models by name, and what belongs to it.
export default agentPackage({
  name: 'first-agent',
  version: '1.0.0',
  title: 'Where is my order?',
  description: 'An agent looks an order up and tells the customer where it is.',
  owner: SUPPORT,
  connections: { shop: { kind: 'http', access: 'itself' } },
  models: { main: {} },
  contents: [whereIsMyOrder, sentOrder, policy('support', 'permit (principal == Agent::"order-helper", action == Action::"get-order", resource);\n')],
})
```

## Build it and check it

`build()` gives the files of the package, or a list of what is wrong. The file `build.ts` of the example writes them into a folder:

```ts
/** Writes the package of this project into the folder ".nexgile/package". Run it with: bun build.ts */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { build } from '@nexgile/adk'
import firstAgent from './src/index.ts'

const built = build(firstAgent)
if (!built.ok) {
  // each mistake with the line of the code that wrote it
  for (const { message, source } of built.problems) console.error(`${source?.file}:${source?.line}: ${message}`)
  process.exit(1)
}
const folder = join('.nexgile', 'package')
for (const [path, bytes] of built.files) {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), bytes)
}
console.log(`${built.files.size} files in ${folder}`)
```

```sh
cd packages/adk/examples/first-agent
bun build.ts                                        # 9 files in .nexgile/package
bun ../../src/cli/main.ts check .nexgile/package    # first-agent 1.0.0: 9 files, no findings.
```

The second line is [`nexgile-agents check`](command-line.md), run from this repository. The same description gives the same bytes on every machine, so the package can be signed and compared.

## When something is wrong

A mistake shows at the earliest place that can see it.

| Where | What it finds | Example |
| --- | --- | --- |
| The editor and `tsc` | A field that is not there, a value of the wrong kind, an entry of the wrong kind, a rule of an action that is missing | `Property 'approval' is missing`, `Type '"actions"' is not assignable to type '"reads"'` |
| `build()` | What only shows when the code runs: an id that is there twice, a sign of JavaScript on a value of the case | `The id "look" is there twice in this workflow`, each with the file and the line of your code |
| The check of the format | What needs the whole package: a read that no policy allows, an action without a way for its failure | `No policy allows the read "get-order" for the agent "order-helper"` |

More than thirty wrong programs with the message of each are in `packages/adk/src/kit/__tests__/wrong`.

## Values of the case

A condition is a small function, such as `when: ({ input }) => input.amount.above('500')`. It does not run when the agent runs. It is called once, when the package is built, and the kit writes down what it did: `${input.amount} > 500`, an [expression](expressions.md) of the format. So use the methods (`above`, `is`, `oneOf`, `and`, `or`, `not`), not the signs of JavaScript. `input.amount > 500` does not compile, and in plain JavaScript `build()` refuses it with a sentence that explains why.

For the same reason an `if` or a loop of JavaScript decides while the package is built: a loop that calls `w.read` ten times makes ten steps. What has to be decided in a run is a step: `w.choose`, `w.each`, `w.repeat`.

## What the kit does not do

- It does not run a package. [`nexgile-agents dev`](dev.md) does that on your machine.
- A workflow is not free code with `await`. It is data, so that the canvas can show it and the Runtime can continue it after a stop.
- A time such as `'2 d'` compiles, because TypeScript lets a blank through there. `build()` refuses it.
