# Who calls our API

"Can we remove this field?" An [API contract](api-contracts.md) says what is offered. The view **Callers** beside it says who uses
each route: code in the project's connected repositories, applications outside that a gateway's log has seen, and callers that
somebody added by hand. When the spec's contract breaks something, the comparison names the callers it touches, and the release gets a plan.

Contracts of a project with the same file name are of one API. So the contract of the next spec knows the callers that were found for the
last one's. Open a contract of a spec, then **Callers**.

## Callers in the code

**Search the code for callers** reads the files of the project's connected repositories that the agent keeps open (at most five,
[which five](../cloud/code-index.md#repositories-opened-on-demand)), on the machine of the project's agent. It takes seconds, or a few minutes when the
machine has to start first. A repository that it did not read is named with the reason. For each route it lists the file and the line, with a link
to your Git host:

| It finds | Example |
|---|---|
| The address in the code | `` fetch(`/orders/${id}`) ``, `requests.get("/orders/" + id)`, an `<a>` to a download, a `<form method="post" action="/orders">` |
| The address on a command line | `curl -X DELETE $BASE/orders/42`, with or without quotes, in a script, a Dockerfile or a Makefile |
| An address that a setting completes | `client.get(ordersUrl + "/" + id)`, with `orders.url` in `application.yml` or `ORDERS_URL` in `.env`, Docker or Kubernetes files. It names the setting and its line, never its value. The server, the start and the end of the address can each be a setting of its own, joined with `+`, by a function, with `uri.append(…)` or chosen with `a ? b : c` |
| An address that calls on a client put together | `REST('/orders').path(id, 'lines').get()`, `target.path("orders").path(id).request().get()`, `url.AppendPathSegments("orders", id)` |
| A method of a generated client | `ordersApi.getOrder(id)`, after the `operationId` of the route. The same when the code hands the method on: `useApi(ordersApi.getOrder, { id })` |

- Where an `if` gives the address one of two values before the request, each of them is a call at the line of the request, with its method.
- A call is marked **perhaps this route** when the code does not say for certain that it is this API: another API can have a route of
  the same name.
- The code says it when the call goes to a server of the contract. A contract that a build writes often names none (.NET, for one). Then it
  is certain when the address is the whole route and the file that calls is named after the API: `CatalogService` for
  `api/catalog/items/{id}` of the Catalog API. A call to another host that is written there stays **perhaps this route**.
- A generated client often has several classes with a method of the same name: `recordsApi.getAll()` for `/records` and
  `webHooksApi.getAll()` for `/hooks`. The client's own code says which class has the address of the route. Only a call on that class is a
  call of the route, and it is certain. A call on one of the other classes is none. Where the name of the variable does not say which class it
  is (`api.getAll()`), the call is **perhaps this route**. A method of the same name in another language than the client's (`AspectPersistence.getAll(…)` in
  Scala beside a client in TypeScript) is none, and neither is one of something that is no client (`new URLSearchParams(q).getAll("id")`).
- An address with a word where the route has a value, and a value where the route has a word, is another route: `/records/inFull/{id}` is
  no call of `/records/{id}/history`. The same goes for a word where the contract says that the value is a number (`type: integer`):
  `/items/newest` is no call of `/items/{id}`.
- An address that differs from the route only in capitals (`/catalogBrands` for `/catalogbrands`) is **perhaps this route**: some servers
  take both, others do not.
- An interface with its routes in notes (Retrofit, Feign, Refit: `@GET("orders/{id}")`) is a caller, with the method under the note. A call of a
  method of the same name on another such interface, whose note has another address, is none.
- An address that a function of the program puts together (`itemsUrl(base, page)`) is read with what the function is called with, and listed
  where the request is sent.
- A gateway that hands a route on (`MapForwarder`, `AddRoute`) is a caller of it. A rule for whatever follows (`/api/{*any}`, `/api/**`) is
  none: it names no route.
- A program often calls the API through a function of its own that adds the start of the address: `call("GET", "/orders/" + id)` for
  `/api/2/orders/{id}`. Such a call is found too, and is marked **perhaps this route**. The start that may be left out is `api`, `rest` and the
  version, no other word.
- The path of a file is no call, though a folder has the name of a route: `os.path.join(pack, "actions")`. Neither is what a dictionary or
  the arguments of a request are asked for (`context.get("user")`), nor an address in a log.
- Calls in tests, and in the examples of Storybook (`Button.stories.tsx`), are listed apart, and are not counted as callers that a
  change breaks: they change with their program. A route that a server offers is no call of it. So is a rule that says who may call it
  (`.requestMatchers("/orders").hasRole(…)`), and a list of requests that a program wrote down in a JSON file.
- Beside a call stand the **fields** of its route that the code near it names, and the **owners** of the file from the repository's
  `CODEOWNERS` ([code-owners.md](code-owners.md)). Near a call is its file, the types that the file names, and the files that use it. Where
  several files of the repository have the same name (`dataset.ts` in every package), only an import that leads to this one makes a file its
  user, and a file in another language is none.
- What is searched for are the routes of the contract as it is now, and those of what clients have. A caller of a route that the
  spec takes away is found too, and the route is marked **Not in the API contract**.

It is rules and not a model: the same code gives the same answer. Nothing is searched by itself. The page says when somebody did, at which
commit, and that the API was changed since. A repository that could not be read is named and keeps what was found in it before.

What it cannot see: an address that is put together at run time from a database, a call in a repository that the project does not have, and a
program that nobody gave Nexgile. That is what logs are for.

## Callers in logs

Nexgile does not read your gateway or your log system. Somebody exports a table from it, and an editor uploads it with **Import a log**: one
row for each route and caller, with the number of calls and the day of the last one, or one row for each call. CSV or Excel, at most 50,000 rows
and 10 MB. The guide [export-api-logs.md](export-api-logs.md) has the queries for common gateways and log systems. In the app it is at
`/guides/api-logs`, and needs no account.

1. Choose the file. Nexgile proposes which column is what; change it where it is wrong.
2. Give the log a **name**, and the **first and the last day** that it covers.
3. The dialog says before you import what it would do: how many rows are for routes of the contract, which routes are not in it, and whether an
   earlier import is replaced.

A path such as `/shop/v2/orders/4711` is the route `GET /orders/{id}` when `/shop/v2` stands in the contract's `servers`, or under **In front of
the routes**. Nexgile proposes the latter when it finds many more routes with it. A path in other capitals (`/catalog/Brands` for
`/catalog/brands`) counts as the same route, because many servers answer both.

**The next import under the same name continues the log.** One whose days hold those of an earlier import takes its place. So import every
month under one name, also when your system keeps only 30 days.

### A file with people in it is refused

A file that has a column with names or accounts of people, email addresses, phone numbers, whole network addresses, or keys is refused as a whole,
and the message names each column. Nothing of it is kept. The headings count, and so do the values: `Who` with email addresses is refused as well.
The numbers of a mobile network's subscribers (`IMSI`, `MSISDN`) are accounts of people too.
A network range such as `203.0.113.0/24` and the name of a key may stay.

Of a file that is taken, Nexgile keeps for each route and caller the number of calls and the day of the last one. The file, its other columns, and
routes that the contract does not have are not kept.

## Callers by hand

**Add a caller** is for a partner whom no log knows, with a contact, and the routes if you know them. A caller with the name of one in a log
adds the contact to it. Write a team, a mailbox or a channel, not a person's private address. When somebody else changed the caller while you
had it open, the dialog shows what they wrote. Save again to put yours in its place. The same goes for the plan below.

## What the list says

For each route: the calls in code, the callers outside, the last use, and **whom to tell**: the owners of the code that calls it and the
contacts of the callers outside. The filter shows the routes with a known caller, those without, those that nobody called for a while, and those
that the contract does not have.

**"Not called for 13 months" always stands with the days it was looked at.** Those are the days that every imported log covers together: a log
of one gateway says nothing of what came through another. The page says them as "Every log covers …". The last call of a route can be on
another day, where one log covers more days than the others. Months are whole ones, and a gap between two imports ends the period. It says that no
imported log saw a call. It does not say that nobody calls: the code can, and a caller past the gateway too.

## A change that breaks somebody

**Changes** compares the contract with **what clients have now**: the newest release that holds this API, or its last approved version, or else its
file in the repository. Under each breaking change stands whom it touches:

- A route that is gone touches everybody who calls it.
- A field that is gone, renamed or of another type breaks the calls whose code names it. Where the code does not say which fields it reads, it
  **may** break the call.
- Something new that must be sent breaks the calls whose code does not send it.
- A call that is only **perhaps** one of this API **may** break, whatever the change is.
- Callers outside are touched as far as anybody knows: a log does not say which fields somebody reads.
- A route can come into the comparison after the code was searched, for instance when somebody chooses the contract's file in the repository. Then
  the change says that the code was not searched for it, and not that nobody is touched. **Search again** on the Callers page answers it.

A new optional field breaks nobody, and is not listed ([what breaks a client](api-contracts.md#what-breaks-a-client)).

**The plan** for the changes has the version that brings them, the day, who is told, and a note. Nexgile proposes the owners and contacts of those
who are touched. It tells nobody by itself. A breaking change that comes later makes the plan incomplete, until somebody looks at it again.

The [Impact](impact.md) tab of the spec has each contract with its breaking changes, the numbers of those touched, and the plan. The **Approve**
dialog of the design has them too. With **Breaking changes of an API need a plan before the Design approval** in the spec's [approval settings](approvals.md), the design cannot
be approved while a contract breaks somebody and has no complete plan. It also cannot while the change could not be worked out. The plan is kept
with the approval.

## Who sees what

- Everybody who may read the spec reads the callers and the plan. Editors of the project search, import, add, plan, and take out.
- Calls in a repository that you cannot open on your Git host are counted, without a name.
- A guest, and somebody who sees only a part of the project, does not see callers.
- The Specs agent reads the callers of a contract with [`read_spec_document`](mcp.md#read_spec_document) and what a spec breaks with
  [`get_spec_impact`](mcp.md#get_spec_impact). It imports nothing and writes no plan.

## Limits

An API keeps 60 imports and 200 callers added by hand. An import has at most 5,000 pairs of a route and a caller. The page lists 2,400 routes,
1,000 calls and 2,000 callers outside, and counts the rest. A plan names 50 who are told.

## For administrators

- The kill switch `specs.api_callers` turns it off ([kill-switches.md](../runbooks/kill-switches.md#specsapi_callers)). What is there stays, and the
  approval setting then stops nobody.
- The audit log has `specs.api_callers.asked`, `.found`, `.log_imported`, `.log_removed`, `.caller_added`, `.caller_changed`, `.caller_removed`,
  `.plan_set` and `.plan_removed`: ids and counts, never a caller, a route, a file or a contact.
- A name of a caller is what your gateway calls it. If one is a person's, take the import out, rename the application, and import again.

For developers: `apps/platform-api/src/specs/api-callers/` (described in `apps/platform-api/README.md`), the finder in
`packages/shared/src/codebase-index/api-calls/`, the routes in `packages/platform-client/src/schemas/specs-api-callers.ts`.
