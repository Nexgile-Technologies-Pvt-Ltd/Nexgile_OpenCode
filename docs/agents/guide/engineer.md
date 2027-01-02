# Engineer: make an agent in TypeScript

You write code, and you want what you know from other code: types, tests, a review in Git, a build. Studio is not needed for any of it. At the end of this page a signed release works in a Runtime.

**You need:** [Bun](https://bun.sh) 1.4.4 or later, Node.js 22 or later, a checkout of this repository (the kit is not on npm yet), PostgreSQL 16 for the tests, and the address of a database or the description of a service that the agent uses.

```sh
bun install
bun packages/adk/scripts/build.ts ~/bin      # the command line, one file
alias nexgile-agents="node ~/bin/nexgile-agents.mjs"
```

## 1. Begin

`nexgile-agents init my-agent` writes a small package that works. `--template maker-reviewer` and four others write a [whole process](../templates.md).

Is it your first one? Then build the first agent of [Write an agent package in TypeScript](../kit-typescript.md). It takes half an hour, and this page goes on where it ends. Python has [a kit of its own](../../../sdks/python/README.md).

## 2. Take the types from your systems

```sh
export ORDERS_DATABASE_URL=postgres://...    # a login that can only read
nexgile-agents map draft my-agent --from-sql ORDERS_DATABASE_URL --choose 'sales.*' --owner role:finance-lead --from-day 2027-01-01
nexgile-agents map check my-agent --from-sql ORDERS_DATABASE_URL       # holds the drafts against the real rows
nexgile-agents keygen ~/keys/mine.pem        # once: your private key, and mine.pem.pub for everybody
nexgile-agents map approve my-agent --by person:mia@acme.test --key-file ~/keys/mine.pem
nexgile-agents map types my-agent --typescript src/map.ts
```

A draft is a file with `state: draft`, and what nobody could know stands on top of it as a question. Whoever knows the business reads each entry and approves it: that can be the [expert](expert.md), at your terminal. An approval needs the owner and the first day of an entry: `--owner` and `--from-day` write them into each draft. Only approved entries become types.

More: [From a database to typed code](../map-to-code.md), [a service with OpenAPI](../drafts-from-openapi.md), also [on a page in Studio](../drafts-from-openapi.md#in-studio).

## 3. Write the package

An agent gets a role, instructions, tools and a budget. A workflow says who does what: a read, an agent, a rule, a person, an action. The compiler refuses a field that is not there, and `nexgile-agents check` names what no compiler sees, such as an action without a limit.

| You want | Look at |
| --- | --- |
| a rule that decides, with a table | [Decision tables](../decision-tables.md) |
| two helpers and a lead | [Teams](../teams.md) and the example `packages/adk/examples/returned-goods` |
| two lists as one, a sum for each group, a day or a number written in another way | [Reshape data](../reshape-data.md): a step without a model and without a program of your own |
| an agent that reads long lists, for half of the tokens | [Long lists in a short form](../short-lists.md): one line in the file of the agent |
| a few lines of Python or JavaScript, such as the days between two dates | [Scripts](../scripts.md): they are in the package and run in a sealed box, without a network and without a secret |
| a function of your own, such as a price list | [Workers](../workers.md): your process fetches the calls, nobody opens a door to it |
| an agent that is built with another kit | [The open door](../open-door.md): it gets its tools over MCP, with the same limits and approvals |

## 4. Run it and test it

```sh
nexgile-agents dev my-agent                  # on your machine, and again after each saved file
nexgile-agents tests make my-agent           # the tests at each edge of your rules and limits
nexgile-agents test my-agent --report report.json    # each case three times
```

A test says what the business systems hold before a case, and what they hold after it. It does not ask what the model said. `test` starts a Runtime of its own beside your PostgreSQL, and needs to know where your systems for tests are and which model answers: the file `.nexgile-dev.yaml` beside the package, as for `dev`.

More: [Try a package on your machine](../dev.md), [Test an agent](../tests.md). `test` also starts [the worker with your own functions](../tests.md#your-own-functions).

The report says which [rules](../test-report.md) it keeps. With helpers in a team, each case runs with one agent alone too, and the team has to be better. About 14 cases are needed to see that.

## 5. Sign it

```sh
nexgile-agents keygen ~/keys/mine.pem        # once, when you have no key yet
nexgile-agents diff my-agent-0.9.0.release.tar.gz my-agent    # what the change means, the riskier parts first
nexgile-agents sign my-agent --released-by person:mia@acme.test --key-file ~/keys/mine.pem --report report.json
```

Let a second person read the output of `diff` with the pull request. Did the tests break a rule that you can answer for? `sign --allow <rule> --reason "…" --until <day>` writes your name, the reason and the last day into the release, and the operator reads them before they activate it. With `--refuse-riskier`, a build stops when a version may do more than the last one. A build server keeps the key in its secrets, or in a [key service](../release.md).

The administrator of the Runtime needs `mine.pem.pub` once: they write it into the settings.

## 6. Install it

An administrator makes [an access key](../console.md#people-and-keys) of the role **Operator** for your build, and says [who answers for the agent](operator.md#before-an-agent-works-for-the-first-time) after the first release.

```sh
export NEXGILE_RUNTIME=https://agents.example.com
export NEXGILE_ACCESS_KEY=...                # from the secrets of the build
release=$(nexgile-agents install my-agent/.nexgile/my-agent-1.0.0.release.tar.gz)
nexgile-agents activate "$release" --reason "Build $BUILD_NUMBER"
```

Many companies let the build install, and a person [activate in the Console](operator.md#install-and-activate-a-release), where the comparison stands above the button.

## 7. Start cases from your program

```sh
curl -X POST "$NEXGILE_RUNTIME/api/v1/areas/finance/workflows/refund/runs" \
  -H "Authorization: Bearer $NEXGILE_ACCESS_KEY" -H "Content-Type: application/json" \
  -d '{ "input": { "letterId": "4711", "customerId": "cus-1001", "letter": "..." } }'
```

This key has the role **Builder**: it starts cases and does not see the values of others. The package says which input is the key of the case, so the same letter twice is one case. Events with a signature and the clock start cases too: [Starts](../starts.md).

## Another bank account than before

A letter says that the supplier has a new bank. A small payment to it goes out without a question, unless the action says what has to stay as it was:

```yaml
as_before: { to: ["${input.iban}"], for: ["${input.supplierId}"], within: 366d }
```

This line stands in `approval`, beside `when`. Then a person [is asked about each other account](../approvals.md#another-bank-account-than-before), however small the amount is.

## What others change by hand

An agent closes a ticket, and a colleague opens it again. An agent sets a credit limit, and finance lowers it. The next run does not simply change that back: the agent hears it, and about a value or money a person [is asked](../changed-by-hand.md). The same goes for [two of your agents](../changed-by-hand.md#two-agents-that-do-not-agree) that set one field to different values: let only one of them set it. You write nothing for it. What counts is the `expect` of the check, so let it ask for the value that the action sets, and not only whether the record is there:

```yaml
check: { read: get-customer, with: { customerId: "${input.customerId}" }, expect: "decimal(${output.credit_limit}) == decimal(${input.limit})" }
```

Where others change the same field all day, such as the stock of an article, write why nobody has to be asked: `changed_since: { then: do_it, reason: "The stock changes all day." }`.

## What the system makes of it

A system cuts a text after 40 characters and says "done". The program [compares](../kept-otherwise.md) what was sent with what the `check` reads, so let this read show the fields that the action sets. Under the same names nothing else is needed. Where a field has another name there, write it down, and where the system may change one, write why:

```yaml
check:
  read: get-customer
  expect: "${output.id} == ${input.customerId}"
  same: { note: "${output.remarks}" }
  may_differ: { amount: The read shows the whole invoice. }
```

On the page **Problems** of the Console stands which field of which action a system keeps otherwise. For a text that is cut, write `maxLength` at the field: then every agent writes to fit.

## The same invoice under another number

An invoice comes by email, and a week later on paper. When the number on both is the same, it is paid once. When an agent reads it with another sign in it, a person [is asked](../gateway.md#a-number-that-reads-like-one-that-was-done). You write nothing for both.

Nobody notices it by the number when the second one has none in common with the first, such as a reminder that names only the order. Then look for the invoice by what does not change:

1. Give the map a read that finds the invoices of this supplier with this amount and this day, such as `find-invoices` with `supplierId`, `amount` and `day`.
2. Let the workflow read it before it pays, and decide with a rule: one result with another number goes to a person, with both numbers in the question.
3. Make the supplier a part of the key of the action, as in `key: ["${input.supplierId}", "${input.invoiceId}"]`. Two suppliers can have an invoice 4711. With `${run.caseId}` in the key, the same invoice in another case is other work. That is right only when the number of the invoice is the key of the case.

## When a system does not answer

You write nothing for it. The gateway gives every action a number, asks the system again whether it knows this number, and never sends an action twice on its own. For that, the action in the map has to say how to look it up (`check`). Without it, a person looks. What happens step by step: [The gateway](../gateway.md).
