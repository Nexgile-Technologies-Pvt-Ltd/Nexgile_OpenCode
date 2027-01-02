# Write an agent package in TypeScript

The kit `@nexgile/adk` lets you write an [agent package](package-format.md) as code, with types, completion and tests. It describes a package and runs nothing: `build()` writes the same files that Studio writes, and the check, the signature and the Runtime work on those files as on any other package. There is the same kit [for Python](../../sdks/python/README.md). A program that only wants to start a run and use what comes out needs no kit, but [one of the small libraries](program-libraries.md).

This page builds a first agent in five steps, runs and tests it, and then adds a decision to it. It takes about half an hour.

## Before you begin

- [Bun](https://bun.sh) 1.4.4 or later, and a checkout of this repository with `bun install` done. The kit is not on npm yet, so a project lives in the repository for now, next to the examples in `packages/adk/examples`, or takes the kit [as a file](#without-internet). From the first release on, `npm install @nexgile/adk` is enough, with Node.js 22 or later or with Bun ([which version](program-libraries.md#which-library-for-which-runtime)).
- An editor that knows TypeScript. Every function of the kit shows an example when you point at it, and a mistake is red while you type. Without an editor, `cd packages/adk && bun run typecheck` names the same mistakes, for every project under `packages/adk/examples`.

A project is a folder with a `package.json` and a file that exports the package as its default. The `package.json` names that file: `"nexgile": { "entry": "src/index.ts" }`. The example of this page is `packages/adk/examples/first-agent`. A longer one, with a rule, an action, an approval and a person who is asked, is `packages/adk/examples/refund`.

## A first agent

A customer asks where an order is. An agent looks the order up and answers. The whole project is one file, `src/index.ts`. It begins with what it uses:

```ts
import { agent, agentPackage, money, object, oneOf, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const SUPPORT = role('support-lead')
/** What every entry of the business map says: who approved it for use, who is responsible, and from when it holds. */
const APPROVED = { state: 'approved', owner: SUPPORT, valid: { from: '2026-01-01', until: null }, source: { kind: 'service', ref: 'shop' } } as const
```

Every entry of the business map says four things, and `APPROVED` says them once for all: its `state` (only an approved entry may lead to an action), its `owner` (a role or a person; a role is a name of yours, and which person has it is decided where the package runs), the days on which it is `valid`, and its `source` (where you know it from; `ref` names the service, the table or the document).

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

A field is one of the words `'text'`, `'integer'`, `'decimal'`, `'boolean'`, `'date'`, `'date-time'`, `'time'`, `'email'`, `'uri'`, `'file'`, `'openapi'`, `'iban'`, `'bic'`, `'routing-number'`, `'vat-id'`, `'gtin'`, or a function that says more: `text({ maxLength: 40 })`, `decimal(…)`, `oneOf(…)`, `list(…)`, `optional(…)`. Completion shows them.

**2. The agent** has a role, instructions, the tools it may use and a limit for what one step may cost. With `mode: 'read'` it can only look: an action among its tools does not compile. `tools` can be an empty list, for an agent that only writes. `model: 'main'` is a name too: step 5 lists the names, and the area in which the package runs says which model stands behind each.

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

**3. The workflow** says what happens with a case, step by step. `w.input` and `reply.output` stand for values that are known only in a run, so the editor completes their fields and refuses a field that is not there. `case.key` says what makes two starts the same case: a second start with the same order does not begin a second run. What the function gives back is the output of the workflow. It can give back nothing.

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

**4. A test** starts the workflow with an order that the shop is said to have, and says how the run has to end. `start` names what each business system holds, by the name of its connection. A test does not say word for word what the model answers: it says what has to be true at the end. Here the answer has to name the city. Only the shop knows it, so an agent that has not looked fails the test.

```ts
// 4. A test: with this order in the shop, the run ends as "answered".
export const sentOrder = testCase('sent-order', {
  workflow: whereIsMyOrder,
  start: { shop: { orders: [{ orderId: 'A-17', status: 'sent', city: 'Hamburg' }] } },
  input: { orderId: 'A-17', question: 'Where is my order?' },
  expect: { result: 'answered', output: [({ output }) => output.answer.contains('Hamburg')] },
})
```

**5. The policy and the package.** Nothing is allowed until a policy allows it: this one lets the agent use its read. The package has a name and a version, names its systems and models, and lists what belongs to it. An entry that another one uses comes along by itself: the agent brings its read, and the read its object. `access: 'itself'` says that the agent reaches the shop with an account of its own, not with the rights of the person it works for.

```ts
// 5. The policy and the package: who may use what, the name, the systems and models by name, and what belongs to it.
export const support = policy('support', 'permit (principal == Agent::"order-helper", action == Action::"get-order", resource);\n')

export default agentPackage({
  name: 'first-agent',
  version: '1.0.0',
  title: 'Where is my order?',
  description: 'An agent looks an order up and tells the customer where it is.',
  owner: SUPPORT,
  connections: { shop: { kind: 'http', access: 'itself' } },
  models: { main: {} },
  contents: [whereIsMyOrder, sentOrder, support],
})
```

## Build it and check it

The [command line](command-line.md) takes the folder of a project as it takes a folder of files. It finds the package by the `entry` in `package.json`:

```sh
cd packages/adk/examples/first-agent
bun ../../src/cli/main.ts check        # first-agent 1.0.0: 9 files, no findings.
bun ../../src/cli/main.ts build        # .nexgile/first-agent-1.0.0.tar.gz
```

`check` names each mistake with the line of your code: `src/index.ts:43:31`. `build` packs the package into one archive, and `sign`, `diff` and [`dev`](dev.md) work on the project in the same way. The same code gives the same bytes on every machine, so the package can be signed and compared.

**In a program of your own**, `build()` gives the files of the package, or a list of what is wrong. The file `build.ts` of the example empties a folder, writes the files into it, and runs the checks of the format on them:

```ts
/** Writes the package of this project into the folder ".nexgile/package", and says what the checks find. Run it with: bun build.ts */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { build } from '@nexgile/adk'
import { checkPackage } from '@nexgile/agent-spec/check'
import firstAgent from './src/index.ts'

// the folder holds this build and nothing of an earlier one, also when this one fails
const folder = join('.nexgile', 'package')
rmSync(folder, { recursive: true, force: true })

const built = build(firstAgent)
if (!built.ok) {
  // each mistake with the line of the code that wrote it
  for (const { message, source } of built.problems) console.error(`${source?.file}:${source?.line}: ${message}`)
  process.exit(1)
}
for (const [path, bytes] of built.files) {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), bytes)
}
console.log(`${built.files.size} files in ${folder}`)

// what the checks of the format find in the package, each with the line of the code that wrote the place
const { findings } = checkPackage(built.files)
for (const { severity, file, path, message, fix } of findings) {
  const source = built.sourceOf(file, path)
  console.error(`${source ? `${source.file}:${source.line}` : file}: ${severity}: ${message}${fix ? `\n    ${fix}` : ''}`)
}
if (findings.some(({ severity }) => severity === 'error')) process.exit(1)
```

```sh
bun build.ts                           # 9 files in .nexgile/package
```

## Run it and test it

So far nothing has run. For that, the agent needs a shop to ask, a model that answers, and a Runtime.

**The shop.** Yours is a real service one day. For now, the file `shop.ts` of the example is one:

```ts
/** A small made-up shop. It says where an order is, and makes a shop of its own for each test. Start it with: bun shop.ts */
interface Order {
  orderId: string
  status: 'packed' | 'sent' | 'delivered'
  city: string
}

const ADDRESS = 'http://127.0.0.1:4180'
/** The orders of each shop: "mine" is there from the start, the others belong to a test. */
const shops = new Map<string, Order[]>([['mine', [{ orderId: 'A-17', status: 'sent', city: 'Hamburg' }]]])

Bun.serve({
  hostname: '127.0.0.1',
  port: 4180,
  routes: {
    // the read "get-order" asks this
    '/shops/:shop/orders/:id': ({ params }) => {
      const order = shops.get(params.shop)?.find(({ orderId }) => orderId === params.id)
      return order ? Response.json(order) : Response.json({ error: 'There is no such order.' }, { status: 404 })
    },
    // "nexgile-agents test" asks for a shop with the orders of a test, looks into it before and after, and takes it away
    '/tests': {
      POST: async (request) => {
        const { start } = (await request.json()) as { start: { shop?: { orders: Order[] } } }
        const id = crypto.randomUUID()
        shops.set(id, start.shop?.orders ?? [])
        return Response.json({ id, url: `${ADDRESS}/shops/${id}`, urls: { shop: `${ADDRESS}/shops/${id}` } })
      },
    },
    '/shops/:shop/_dev/state': ({ params }) => Response.json({ shop: { orders: shops.get(params.shop) ?? [] } }),
    '/shops/:shop/_dev/settle': { POST: () => Response.json({}) },
    '/tests/:id': { DELETE: ({ params }) => Response.json({ gone: shops.delete(params.id) }) },
  },
})
console.log(`The shop is open: ${ADDRESS}/shops/mine/orders/A-17`)
```

The first route is the one that the read `get-order` calls. The others are for tests: each test gets a shop of its own, with the orders that stand under its `start`, so tests never see what another one did. [Test an agent](tests.md#what-makes-a-system-for-each-test) says what each has to answer.

**Where it is.** A package says only the name `shop`. Where the shop is on your machine stands in the file `.nexgile-dev.yaml` beside `package.json`:

```yaml
# Where the systems of the package are on this machine. It is no part of the package.
connections:
  shop:
    kind: http
    settings: { url: "http://127.0.0.1:4180/shops/mine", sign_in: none }
    test: { worlds: "http://127.0.0.1:4180/tests", system: shop }
```

**The model and the Runtime.** You need the key of a model, or [a model on your machine](dev.md#models), and a PostgreSQL 16: Docker is enough, and without it `NEXGILE_DEV_DATABASE` holds the address of [one that you have](dev.md#the-database). The Runtime comes from this checkout:

```sh
(cd ../../../../apps/agent-console && bun run build)      # once: the pages of the Runtime
export NEXGILE_DEV_PROGRAM="$PWD/../../../../apps/agent-runtime/src/main.ts"
export ANTHROPIC_API_KEY=...                              # or OPENAI_API_KEY
```

Then open the shop in one terminal, and work in another one:

```sh
bun shop.ts                                               # The shop is open: http://127.0.0.1:4180/shops/mine/orders/A-17
```

```sh
bun ../../src/cli/main.ts dev --run sent-order            # until Ctrl+C
bun ../../src/cli/main.ts test                            # 1 test: 1 passed, 0 failed, 0 could not run.
```

[`dev`](dev.md) asks the agent the question of the test, shows each step, and does so again after each file that you save. It also opens the [Console](console.md). [`test`](tests.md) runs every test of the package, each with a shop of its own, and compares what is true at the end with what the test expects.

Take the line of the policy out and save: the check says at once that nothing allows the read. Write another city into the `start` of the test, and the answer names that one.

## The next step: a decision in a run

An order that has arrived needs no agent. The second file of the example, `src/next-step.ts`, adds a workflow that looks the order up itself, as a step, and then decides:

```ts
// A read as a step of its own, and a decision that is made in the run.
export const whereIsItNow = workflow(
  'where-is-it-now',
  {
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.orderId },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { orderId: text({ maxLength: 40 }), question: text({ maxLength: 2000 }) },
    deadline: '1h',
  },
  (w) => {
    const found = w.read('look-up', getOrder, { orderId: w.input.orderId })
    w.choose('delivered', found.output.status.is('delivered'), {
      yes: (b) => b.end('already-there', { message: `The order ${found.output.orderId} was delivered in ${found.output.city}.` }),
      no: (b) => {
        const reply = b.agent('answer', orderHelper, { orderId: w.input.orderId, question: w.input.question })
        b.end('answered', { message: reply.output.answer })
      },
    })
  },
)
```

- `w.read` is a step like `w.agent`. What it found is `found.output`, with the fields of the read.
- `w.choose` decides in the run. Its condition is written with the methods of the value (`is`, `above`, `oneOf`, `and`, `not`), and a yes-or-no field can stand there alone. The steps of each way are written with `b`.
- An `if` of JavaScript cannot do this: `if (found.output.status.is('delivered'))` compiles, and `build()` refuses it, with the line and the reason.

The workflow uses the read itself now, so a policy has to allow that to the workflow, as the first one allowed it to the agent:

```ts
// The workflow reads by itself now, so a policy allows that to the workflow.
export const supportSteps = policy('support-steps', 'permit (principal == Workflow::"where-is-it-now", action == Action::"get-order", resource);\n')
```

The file exports version 1.1.0 of the package, with both workflows and a test for each way through the new one. To try it, name `src/next-step.ts` as the `entry` in `package.json`. Then `test` runs three tests, and all of them pass with the same shop.

## When something is wrong

A mistake shows at the earliest place that can see it.

| Where | What it finds | Example |
| --- | --- | --- |
| The editor and `tsc` | A field that is not there, a value of the wrong kind, an entry of the wrong kind, a rule of an action that is missing | `Property 'approval' is missing`, `Type '"actions"' is not assignable to type '"reads"'` |
| `build()` | What only shows when the code runs: an id that is there twice, an `if` or a sign of JavaScript on a value of the case, a value of another file that is `undefined`. And what `tsc` finds, when nobody ran it: a field or an option that the kit does not know | `The id "look" is there twice in this workflow`, `text() has no field "maxLenght". Did you mean "maxLength"?`, each with the file and the line of your code |
| The checks of the format | What needs the whole package: a read that no policy allows, an action without a way for its failure | `No policy allows the read "get-order" for the agent "order-helper"` |

A finding of the checks stands at the line of your code that wrote the place, and names the file of the package behind it. What it wants written into `policies/<name>.cedar` goes into a `policy('<name>', '…')` of your `contents`.

`check`, `build`, `sign` and `dev` run your code and do not look at its types. So let `tsc` run too before you build a release, as in any other project: it names every mistake at once, and `build()` stops at the first one that it meets in a word such as `text()` or `role()`.

More than thirty wrong programs with the message of each are in `packages/adk/src/kit/__tests__/wrong`.

## Values of the case

A condition is a small function, such as `when: ({ input }) => input.amount.above('500')`. It does not run when the agent runs. It is called once, when the package is built, and the kit writes down what it did: `${input.amount} > 500`, an [expression](expressions.md) of the format. So use the methods (`above`, `is`, `oneOf`, `and`, `or`, `not`), not the signs of JavaScript. `input.amount > 500` does not compile, and in plain JavaScript `build()` refuses it with a sentence that explains why.

For the same reason an `if` or a loop of JavaScript decides while the package is built. That is useful with what is known then: a loop over a list of yours that calls `w.read` ten times makes ten steps. With a value of the case it is a mistake, and `build()` says so. What has to be decided in a run is a step: `w.choose`, `w.each`, `w.repeat`.

**Who asks** is no value that a step gives. `fromPerson('email')` makes a field of the input of an action the person for whom the run works, and `run.person.email` stands in calls and
conditions ([the person in an action](package-format.md#the-person-in-an-action)). A step that calls the action cannot give this field: the type check says so. In Python it is `data.from_person("email")`.

## Tables and numbers that people may ask about

[Questions about data](questions.md) says what this is for. In TypeScript, `object('order', { … })` gets `columns`, `personal` and `questions`, with the words that people use, what an agent may do with each column (`agentsMay: ['show', 'group']`), and the rows of each role: `{ who: role('sales-de'), where: ({ row }) => row.region.is('DE') }`. `number('turnover', { object: order, formula: ({ row, sum }) => sum(row.net_amount), … })` is a number that means one thing for everybody. A column that the object does not have, or a sum of texts, does not compile. A whole package with three tables, two links and three numbers is `packages/adk/src/kit/__tests__/packages/sales.ts`.

## Decision tables, and what is different for a country or a plan

`rule('refund-by-country', { input, output, table: { rows } })` is a [decision table](decision-tables.md). `variants` says what is different in it for a region, a customer or a plan: `{ by: 'customer.region', whenNone: 'refuse', of: [{ id: 'austria', values: ['AT'], cells: { small: { when: { amount: { atMost: '300.00' } } } }, owner: role('austria-head') }] }`. The rows are the basis, and [everything that a variant does not say](decision-tables.md#variants-for-a-region-a-customer-or-a-plan) comes from it. The names of the rows in `cells` and `without` are those of `rows`, and the check names one that is not there. A test runs for all of them with `variants: { in: 'all', but: { austria: { output: [ … ] } } }`. In Python they are `decide.variants`, `decide.variant` and `decide.changed`, and `testing.in_variants` for a test.

## Skills with files

`skill('refund-letters', { description, body })` is a text that an agent reads when it needs it. `files` puts more beside it: `{ 'references/tone.md': '…', 'assets/paper.png': bytes }`. When the skill is a folder already, write `skillFolder(new URL('./skills/claim-letters/', import.meta.url))`, with `import { skillFolder } from '@nexgile/adk/folders'`: its `SKILL.md` and all its files are in the package byte for byte, and what a system keeps there for itself (`.DS_Store`, `__pycache__`) is left out. The [guide to skills](skills.md) says what makes a good one.

## Templates of files

`template('claim.docx', bytes)` puts a file of Word, Excel or PowerPoint into the package, and `w.writeFile('letter', { name, template, with })` fills its places from the data of the run. Without a template, `content` is a text in Markdown and `rows` a list that becomes a table. The step gives `output.file`, which an action or an agent takes like every other file. [Files that a workflow writes](written-files.md) has the marks and an example.

## Rules for texts

`contentRules` in `agentPackage({ … })` is what the content checks do more for the runs of this package: `{ data: [{ kinds: ['name'], places: ['to_model'], then: 'hide' }], ordersWait: true }`. [Content rules](content-rules.md#what-a-package-adds) says what each part does. `onlyTopics` names what the agents of the package speak about, and `sense: {}` stops texts without sense, both before a model is asked ([Only these topics](only-these-topics.md)). `judged` has rules in words that a model reads each text for, `severity` says what follows from a low, medium, high or critical find, and `then: 'by_severity'` lets an own word or a topic go by that table ([Checks by a model](checks-by-a-model.md)). The rules of the area hold beside them, and the stricter one wins.

## How long files are kept

`keepFiles: '30d'` in `agentPackage({ … })` asks that the files of a case go 30 days after its end, for data that the package does not need any longer. An area can have a shorter time, and the shorter one holds. [All files of an area](files.md#all-files-of-an-area) says what goes and what stays. A Runtime of before does not know the field and refuses the package.

## Decide and rank with a score, and try until it is good enough

[The guide of the scores](scores.md) says what each of these steps is for and how far a score can be trusted. In TypeScript they are three methods, and what each one gives has its type. Here nobody goes on by themselves below 0.8, and a person looks at an answer that is not good enough:

```ts
const about = w.classify('about', w.input.letter, {
  classes: {
    refund: { title: 'Money back', description: 'The customer wants money back.', examples: ['The lamp came broken.'] },
    other: { title: 'Something else', description: 'Everything else.' },
  },
  model: 'small',
  budget: { money: money('0.02', 'EUR') },
})
w.end('not-sure', { when: about.output.score.below('0.8') })

const reply = w.improve('reply', writer, { letter: w.input.letter }, {
  score: { judges: [goodReply] }, goodFrom: '4.5', atOnce: 2, max: 6, budget: { money: money('0.60', 'EUR') },
})
w.end('needs-a-person', { when: reply.output.score.below('4.5') })
```

`about.output.class` knows only the ids of your classes, so a branch for a class that is not there does not compile. A score is an amount: write it as a text, `'0.8'`. `w.rank('urgent', list, { by, max, model, budget })` gives `output.best` and `output.entries`, with the fields of the entries of your list.

## Plan the work and share it out

In [a step that plans its own work](plans.md) an agent writes the list of jobs, workers do them side by side, and the agent puts everything together. What it gives has the fields of the agent below `result`:

```ts
const overview = w.plan('overview', bookkeeper, { customerId: w.input.customerId }, {
  goal: 'One overview with a line for each open invoice.', tools: [listInvoices, getInvoice], atOnce: 8, max: 40,
  worker: { model: 'small', maxModelCalls: 8 }, budget: { money: money('2.00', 'EUR') },
})
w.end('not-whole', { when: overview.output.complete.not() })
```

`overview.output.result.text` is the text of the agent, and `overview.output.missing` says in words what nobody could find out. `tools` can only name what the agent has itself. An empty list lets the workers think and nothing more. With `approval: { to: role('finance-lead'), deadline: '4h' }` a person looks at the plan before anybody begins.

## Work on a computer

Some systems have only a page. In [a step on a computer](computer.md) an agent works there with a browser of its own, in a sealed box that opens the named sites and nothing else:

```ts
const prices = w.computer('prices', buyer, { supplier: 'Nordwind Parts' }, {
  goal: 'Fetch the price of every article and write them into prices.csv.',
  browser: { connection: 'portal', sites: ['portal.example.com'], start: 'https://portal.example.com/prices', signIn: 'vault' },
  files: true, ask: { to: role('purchasing'), deadline: '4h' }, budget: { money: money('1.00', 'EUR') }, timeout: '15m',
})
w.end('no-prices', { when: prices.output.files.length().is(0) })
```

`prices.output.result` is what the agent answers, and `prices.output.files` are the files of its folder. Without `ask` it only reads: whatever would send, buy, delete or accept something is refused.

## Work at a shell

Work that is not one program but an hour at a computer goes to [a step at a workbench](workbench.md): the agent runs commands, writes scripts, installs the named packages and hands out what is finished. It is a sealed box that reaches only what stands there and what the area allows:

```ts
const repaired = w.workbench('repaired', clerk, { delivery: w.input.file }, {
  goal: 'Unpack the delivery, repair the files that do not fit with a script, and hand out a table of them and the script.',
  workbench: { image: 'python', network: { connection: 'computers', packages: { pypi: ['pandas'] } }, keep: '14d', ask: { to: role('data-team'), deadline: '4h' } },
  budget: { money: money('2.00', 'EUR') }, timeout: '30m',
})
w.end('nothing-to-repair', { when: repaired.output.files.length().is(0) })
// with Git repositories in its folder. What the agent makes goes out by actions that people approve
w.workbench('repair', repairer, {}, {
  goal: 'Repair the mistake and open a pull request.',
  workbench: { image: 'node', repositories: [{ connection: 'code', repository: w.input.repository }], checks: { within: '2h', tries: 3 }, keep: '14d' },
  budget: { money: money('3.00', 'EUR') }, timeout: '3d',
})
```

`repaired.output.result` is what the agent answers, and `repaired.output.files` are the files that it handed out. An agent that needs a shell in many steps gets the same `workbench` in its own description. A test gives an archive with what lies in it: `{ name: 'delivery.zip', files: [{ name: 'north.csv', text: 'a;b' }] }`.

## Without internet

The kit has six small packages of others beside it, so its file alone is not enough. On a machine with internet, [get the file](program-libraries.md#without-internet) and begin a project with it. npm keeps everything that it fetches in one folder:

```sh
npm install ./nexgile-adk-1.8.0.tgz --cache ./npm-cache
```

Carry the project over without its `node_modules`: the `package.json`, the `package-lock.json`, the file of the kit and the folder `npm-cache`, about 14 MB. There:

```sh
npm ci --offline --cache ./npm-cache
```

If your company has a mirror of npm inside, put the file of the kit there, and `npm install @nexgile/adk` works as outside.

## What the kit does not do

- It does not run a package. [`nexgile-agents dev`](dev.md) does that on your machine.
- A workflow is not free code with `await`. It is data, so that the canvas can show it and the Runtime can continue it after a stop.
- A time such as `'2 d'` compiles, because TypeScript lets a blank through there. `build()` refuses it.
- What a test says under `start` below the name of the connection is not compared with the reads of the package. A field that is written wrong there shows only when the test runs.
- It does not start your systems. For its tests, each one has to be there, as the shop of this page is.
