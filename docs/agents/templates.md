# Five templates to begin with

An empty canvas invites people to draw a team of seven agents. A team that nobody has measured can be worse than one agent, and cost
several times as much. So begin with a shape that is known to work, and [compare it with one agent](#one-agent-instead) before you release it.

Each template is a whole package on the [made-up systems](local-stack.md): agents, a workflow, a business map with its sources, limits,
approvals, policies and at least ten test cases. They lie in `packages/agent-spec/templates`.

| Template | Take it when | Do not take it when | What is fixed in it |
| --- | --- | --- | --- |
| [`fixed-flow`](#fixed-flow) | You can write down the steps before the case begins | What to look at next depends on what was found | A model works only at named steps |
| [`supervisor`](#supervisor-with-helpers) | There is much to read, and it falls into parts that need nothing of each other | One agent can read everything in a few calls | Helpers only read |
| [`side-by-side`](#side-by-side-with-a-check) | Many equal items arrive together | The items have to be compared with each other | Code checks each result before they come together |
| [`maker-reviewer`](#maker-and-reviewer) | A mistake is costly, and somebody who sees the source can find it | A rule can find the mistake. Then write the rule | The reviewer sees the source and the result, and not why the maker is sure |
| [`handover`](#handover) | Another department goes on, or other rights are needed | Both may see and do the same | One owner at a time |

When two of them fit, take the one that stands higher in this table. It has fewer agents.

**The same in all five:** a model reads and proposes. Code looks at the business system again, a rule decides, and the action has its limit
and its approval. No model decides about money.

## Try one

In Studio, a new project begins empty or with one of the five. It becomes a package with the name of your project, and you change it on the canvas, in the forms or in its files.

With the [command](command-line.md):

```sh
nexgile-agents init claims --template side-by-side   # a folder with the whole process, under your name
bun infra/dev/fake-business.ts --port 4151           # the made-up business systems, in another window
export LEDGERLY_KEY=made-up-ledgerly-key             # `curl http://127.0.0.1:4151/_dev` names all of them
nexgile-agents test claims                           # its tests, with the model of your ANTHROPIC_API_KEY
nexgile-agents test claims --against one-agent       # is it worth it that several agents work on it?
```

Before the first test, write down which systems are there for tests, in `claims/.nexgile-dev.yaml`. [Test an agent](tests.md) explains each line:

```yaml
connections:
  ledgerly:
    kind: http
    settings: { url: "http://127.0.0.1:4151/ledgerly", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: ledgerly }
```

## Fixed flow

**The example:** a customer asks in a letter for money back. `letter-reader` fills in a form: what the customer wants, which invoice, how
much and why. Then code reads the invoice, the rule `refund-allowed` decides, and `book-refund` books. Above 500 euros a person says yes
or no first.

- **Take it** for most work. The agent has no tools and no rights, one small call is enough, and a test that fails shows at which step.
- **Do not take it** when you find yourself writing a branch for each kind of letter. Then the agent has to choose, so give it tools.
- **To make it yours,** change the form in `agents/letter-reader.yaml`, the read and the action, and the rows of the rule. Then change the
  tests: they say what your process does.

## Supervisor with helpers

**The example:** a customer complains. `case-lead` asks three helpers at the same time: `customer-file` looks at the customer, `purchases`
at the invoices and `money-back` at earlier refunds. The lead says which invoice it is about and how bad it is. A rule calculates the
goodwill, and code books it.

- **Take it** when the reading takes long and can be split: many letters, several systems, long documents. Each helper sees only its own
  part, so its text stays short.
- **Do not take it** when one agent gets the same with three calls of its own tools. Each handover costs a call and can lose something.
  An example as small as this one is easily such a case, so compare it before you release it.
- **What is fixed:** the helpers read and cannot change anything. The lead has no tools; it only asks. [Teams of agents](teams.md) has all rules.

## Side by side with a check

**The example:** all claims of a day. Every claim has a `claim-reader` of its own, five at a time, and none of them sees the others. For
each result, code reads the invoice, and the rule `claim-holds` says pay, refuse or person. Only what passed is booked, one after another.

- **Take it** when the items are equal and independent. A claim that nobody can read holds up no other one, and an order that somebody hid
  in one text does not reach the others.
- **Do not take it** when the result for one item depends on another, such as "the best three of them".
- **What is fixed:** the check stands inside `each`, in front of the join. A list that is joined first and checked later shows a wrong item to
  everybody who comes after it.

## Maker and reviewer

**The example:** a supplier writes that it has a new bank account. `clerk` takes the account out of the letter. `reviewer` gets the letter
and the account, and says "right" or "wrong". When it is wrong, the clerk reads the letter once more, with the objections. When they do not
agree then, a person reads it. A person says yes to every change, also when both agree.

- **Take it** when a mistake costs much more than one more call, and the reviewer can see in the source that something is wrong.
- **Do not take it** for what a program can check. In the example a rule compares the sender with the address that we know.
- **What is fixed:** the reviewer does not hear why the maker is sure. A reviewer that reads good reasons agrees with them.
- **Test the reviewer alone, with planted mistakes.** Five tests give it a wrong result, such as the old account or the letter of another
  company, and one gives it a right one. A reviewer that always says yes finds 0 of 5, and the release fails.

The models do not see the account numbers. The Runtime shows them a [sign](content-checks.md#signs) instead, so no model can mistype one. It
can still take the wrong one, and that is what the reviewer looks for.

## Handover

**The example:** a customer writes to the front desk. `front-desk` knows what was bought and answers questions itself. When it is about
money, it fills in a form, and from then on the case belongs to `finance-clerk`, which may see earlier refunds. Finance proposes, a rule
checks the proposal, and code books.

- **Take it** when the second one has other rights, or when another team is responsible for its instructions and its tests.
- **Do not take it** to give one agent "less to do". Two agents with the same rights are one agent with a longer way.
- **What is fixed:** the case has one owner at a time, and what is handed over has a form. Finance gets the form and not the message, so an
  order that somebody hid in the message does not reach the agent that proposes money. A form with a gap goes to a person.

## One agent instead

For every package with several agents, `oneAgentOf` makes the same package with one agent, without a change by hand:

```ts
import { oneAgentOf } from '@nexgile/agent-spec/one-agent'
import { runTests } from '@nexgile/agent-runtime/evals'

const one = oneAgentOf(pkg)
if (one.ok) await runTests(bench, one.package, { runs: 3 })
else console.log(one.message) // Together they use 130 tools, and one agent has at most 100.
```

| The team | The one agent |
| --- | --- |
| A supervisor with helpers | The supervisor does the work of its helpers itself. It has their tools and their instructions |
| Any other workflow | One agent does the whole case. It gets the steps as they stand in the file, the instructions of every agent, and a tool for each read, rule, action and question |

It has the same budget, the same actions with their limits and approvals, the same policies and the same tests. Only the answers of people
move to the step of the one agent. It is there for tests and never becomes a release.

In a package that also has workflows with one agent, only those with a team change.

**Before a release** the [test report](test-report.md#a-team-beside-one-agent) has this comparison. A team that is not clearly better than
one agent needs a person who says why it is worth it.

It is not possible, and the message says so, when

| Word | Why |
| --- | --- |
| `too_many_tools` | One agent has at most 100 tools |
| `too_long` | The instructions together are longer than one agent can have |
| `waits` | A step waits for a time or an event |
| `own_code` | A step calls a function of the company, or starts another workflow |
| `budgets_differ` | The agents have budgets in several currencies, and the workflow has none |

## A new template

1. Write the package into `packages/agent-spec/templates/<id>`, only on the connection `ledgerly` and with the model `main`.
2. Add its id and its words to `packages/agent-spec/src/templates/index.ts`, and run `bun packages/agent-spec/scripts/templates.ts`.
3. Write a made-up model for each of its agents into `apps/agent-runtime/src/package-tests/__tests__/template-workers.ts`. The test
   `templates.integration.ts` beside it runs all cases in the real program, with the team and with one agent.
