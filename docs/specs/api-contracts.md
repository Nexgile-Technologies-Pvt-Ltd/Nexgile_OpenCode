# API contracts

A spec that changes an API can hold the API itself: an OpenAPI or AsyncAPI file beside its requirements, design and
tasks (DSI-1, #1095). People comment on it line by line and approve it with the design, someone who does not read YAML
reads its routes in a plain list, and every version is compared with the one before it, so a change that breaks a
client is seen before it is built.

A contract describes an API. Nexgile does not run it, does not call it, and never fetches an address that stands in it.

## Add one

**+ API contract**, after the tabs of a spec's documents, adds a file in one of three ways:

| Start from | What it does |
|---|---|
| **A file or text** | a file from your computer, or its text pasted. It is kept byte for byte: comments, the order, line ends |
| **A file in the repository** | reads an API file of a connected repository, by its path. The contract is compared with that file from then on |
| **A small file to start from** | one example route (OpenAPI) or message (AsyncAPI) to change into your own |

- A file is YAML or JSON, at most 2 MB. A spec holds at most 10 contracts, each with a file name of its own
  that ends in `.yaml`, `.yml` or `.json`. Capital and small letters are the same name.
- OpenAPI 3.0, 3.1 and 3.2 and AsyncAPI 2.0 to 2.6, 3.0 and 3.1 are checked. Swagger 2.0 is not.
- Editors of the project add, change, rename and delete contracts. Everyone who can read the spec can read them.
- A deleted contract leaves the spec for everyone. For 30 days it is listed under **Deleted specs and documents**, at the end of the page
  **Requirements**, where an admin or owner can **Restore** it with its text, comments and versions. The design must not be approved then,
  and no other contract of the spec may have the name by now.
- Contracts belong to the Design phase. While it is approved, **+ API contract** says so and adds nothing: reopen the
  design first ([below](#approve-it)).
- **Replace with a file** puts another file's text in place of the whole. The text before it stays under **History**. When
  somebody else changes the contract while you choose the file, the dialog says so first, and the next press replaces their
  text. What you typed yourself is no reason to ask again.
  A paste of up to 900 KB can also go straight into the text.

A contract is a document like the others: people edit it together, comment on a line, suggest a change, see its
versions and restore one, mention it, share it. The [search](search.md#what-is-searched) finds it by its name, and its
routes, its fields and the comments on it. A file with the name `orders.openapi.yaml` in the
spec `checkout` has the address `…/specs/<KEY>/s/checkout/contract/<id>`.

## Four ways to look at it

- **Source**: the text with line numbers. Mistakes are underlined and listed under **Checks**, each at its line.
- **Read**: the routes (or the messages it sends and receives) by group. A route opens to its inputs, its body, its
  answers with every field, and an example. Where the file has no example, one is made from the types and marked as such.
  Descriptions are Markdown, as in the standards: lists, code and links are drawn, pictures and HTML are not.
  Each route names the requirements it is for, and leads to its line in the text.
- **Changes**: what is different from another text of it, [below](#what-breaks-a-client).
- **Callers**: who calls each route, in code and from outside, and which routes nobody called for a while
  ([api-callers.md](api-callers.md)).

## The requirements of a route

A route names the acceptance criteria it is for in `x-requirements`, a list of their numbers:

```yaml
paths:
  /orders/{id}:
    get:
      x-requirements: ["1.2", "3.1"]
```

**Read** shows them, and a route without one says so. Tools that do not know the field leave it alone, as OpenAPI and
AsyncAPI ask of every field that starts with `x-`. In the other direction, a requirement links to a contract by its
path, `[the orders API](api/orders.openapi.yaml)`, as a design links to an image.

## What is checked

The section **Checks** reads the file while you type. An error stands at its line:

- YAML or JSON that cannot be read, a key that is there twice, and text that is not JSON in a file whose name ends in `.json`
  (a comma too many, a comment);
- everything the OpenAPI or AsyncAPI standard asks for: a missing or unknown field, a wrong type or value;
- a reference that leads to nothing, or only back to itself;
- two routes that are the same, two operations with one `operationId`, a path that names a parameter nobody declares.

A route whose `x-requirements` names a criterion or a requirement the spec does not have gets a warning at that line: the
number is mistyped, or its requirement was moved or deleted. The service checks this against the stored requirements, so
the warning comes and goes up to half a minute after a change. In a spec without requirements nothing is said.

References lead inside the file or to another contract of the project, by its path from this one:
`./items.openapi.yaml#/components/schemas/Item` in the same spec, `../../stock/api/stock.openapi.yaml#/…` in another.
**A reference to a web address is refused**, and the address is not asked. Put that file in the project instead.

A file cannot hang the check. A structure deeper than 200 levels is refused, and so is one that would have more than 500,000
values with every alias written out. References that lead in a circle are read once, and a contract that reaches more than 50 other
contracts of the project, or 20 MB of them, is not checked, and the tab says so. The check runs outside the page and outside the service's main thread, and is
stopped when it takes too long: the tab then says that the contract was not checked.

## What breaks a client

**Changes** compares the contract with what clients have now (chosen at first: the newest [release](releases.md) that holds this
API, or its last approved version, or else its file in the repository), with any earlier version, the text a frozen release holds, or
the file in the repository. It lists what breaks a client that works today, and under each change
[who is touched by it](api-callers.md#a-change-that-breaks-somebody):

| Change | Example |
|---|---|
| A route, a channel or a message is gone | `DELETE /orders/{id}` was taken away |
| An answer with this status is no longer given | `404` is no longer described |
| A body in this format is no longer taken or given | `text/csv` is gone |
| A field of an answer is gone or has another name | `total` is now called `amount` |
| A field that every answer had can be missing | `id` is no longer in `required` |
| A value has another type | `id` was an integer and is a string |
| Something must be sent that did not have to be | a new required query parameter |
| Fewer values are taken | `state` takes `open` and no longer `paid` |
| A client must sign in, or needs more rights | the route now asks for a key |

The direction counts. A new field in an **answer** breaks nobody, and so is not listed. In a **request**, a new field
breaks a client when it is required. An answer that can hold a value it never held (a new entry of an `enum`), an
input that is no longer read, and the parts that are not compared (such as `not` or `patternProperties`) stand under **Other changes to know about**. New routes are listed too.

A change in a schema that many routes use is said once, with the routes it reaches. The order of the file, comments,
descriptions, and a schema moved to `components` or given another name are no changes.

At most 500 breaking and 500 other changes are listed, and the rest are counted. A comparison that reached its limit says
that there may be more.

## Approve it

Contracts belong to the **Design** phase. The step says "with 2 API contracts"; approving it approves the contracts as
they are and keeps a version of each, and they are locked with the design. Reopening the phase, or a phase before it,
makes them editable again.

The Approve dialog compares each contract with its last approved version and says "2 breaking changes", with the list. One that nobody
changed since then says so: when the design was opened again for a change, look whether the contract has to say it too.
With **Ask for a reason for each breaking change of an API contract** in the spec's
[approval settings](approvals.md), the phase is approved only with a reason for each, or for all of them at once. The
reasons stand in the history of the approvals with the changes they are for. A contract that changed, came or went since the
dialog opened is named and compared again first, and only the next press approves.

## In the repository

- **Export** writes each contract to `<specs folder>/<spec>/api/<file name>`, and **Import** reads it back, byte for byte
  ([repository](repository.md)). The specs download holds the same files.
- **Repository file** links a contract to the API file of the service, such as `services/orders/openapi.yaml`, on the
  default branch. **Changes** can then compare with it.
- A [drift check](drift-checks.md) compares the linked file of the pull request with the contract. A pull request
  that changes the API file so that the contract no longer holds does not pass; a file that it leaves alone is
  reported only.

## The agent

[Ask the agent](ask-the-agent.md) drafts a contract from the spec's requirements, or takes over an API file it finds
in a connected repository. It proposes the file with the requirements each route is for, and nothing is added before you press
**Create**. It changes a contract that is there with suggestions, as it does with any document. A coding agent reads a
contract with [`read_spec_document`](mcp.md#read_spec_document), and a [cloud run](run-in-cloud.md) gets the contracts of its spec as files in
the checkout, with the instruction to follow them.

## For operators

- Kill switch: [`specs.contracts`](../runbooks/kill-switches.md#specscontracts). Contracts that exist stay readable,
  editable and approvable.
- The checks and comparisons run in worker threads of platform-api (`apps/platform-api/src/specs/contracts/runner.ts`)
  and in a worker of the browser. The rules are in `packages/spec-model/src/contracts`, without a network call.
- Routes: `packages/platform-client/src/schemas/specs-contracts.ts`; audit actions `specs.contract.created`,
  `.updated`, `.replaced` and `.deleted`, with the size of a file and never its name or text.

## What it does not do

There is no graphical editor, and Nexgile does not run or mock the API.
