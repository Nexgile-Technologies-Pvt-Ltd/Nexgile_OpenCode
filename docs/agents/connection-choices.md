# One agent and several accounts

A company has one agent for its orders and twenty subsidiaries, each with its own account at the same supplier. The agent is written once. Which account a run works with is said when it begins, and stays the same until the run has ended.

This page is for whoever administers an area and for whoever writes a program that starts runs. It needs the part `connections` or `mcp` in the [`features`](new-parts.md) of the area. Without them nothing of this page is there, and every start is as before.

These rules do not depend on a model:

- **A start can only name what an administrator has set up.** It sends a word, such as `south`. No request can hold an address or a key.
- **A choice gives no right.** The agent needs the connection in its identity as before ([connections.md](connections.md)), and every rule, limit, approval and check holds as it does for one account.
- **A run never changes its account:** not after a stop, not when it is tried again, not when somebody changes or takes away the choice meanwhile.

## Set it up

A package names its connections by what they are for: `supplier`. Without a choice the area has one connection with this name, or the settings say which one is meant ([runtime.md](runtime.md#settings)). With choices, the area has several under this one name:

| Key | Leads to | Who may choose it |
| --- | --- | --- |
| `north` | MCP server mcp.north.example | Everybody who may start the workflow |
| `south` | MCP server mcp.south.example | Everybody who may start the workflow |
| `west` | MCP server mcp.west.example | Only the role "purchasing-head" |

1. Add each account as a connection of its own under **Connections** ([connections.md](connections.md#the-page)), with a name such as `supplier-south`. Each has its own address, its own secret, its own test and its own limits.
2. Open **Connections**, then **Choices** (`areas/<area>/connections?list=choices`). The page has every name of an installed package for which the area can have several connections, also of a release that nobody has activated yet: it can be activated as soon as the area has a connection with this name, or choices for it. Press **+ Choice**, give it a name and a key, and choose the connection behind it. With more than ten of them, a field above the list finds one by a part of its name, its key or its address.
3. Say **who may choose it**: everybody who may start the workflow, or only some roles and access keys. A role that the area does not know yet is written into the field below the list. From then on the page **People and keys** offers it, says what it may choose, and shows when nobody has it.
4. Say which one is **the usual one**. A start that names none gets it. Without a usual one such a start is refused, which is safer where a wrong account would do harm.

Every kind of connection can stand there: HTTP, MCP servers, databases, the systems of the catalogue, agents of other platforms. All choices of one name are of the kind that the package names, because its actions are written for that kind. Documents, tables and knowledge bases of a package have no choices: what they hold belongs to the package and not to an account.

One name can have up to 1,000 choices. A company with more accounts than that puts them behind an address of its own.

It is the [setting](area-settings.md) `connectionChoices.<package>_<connection>`, so the settings file can have it, too:

```yaml
areas:
  finance:
    features: [connections, mcp, settings]
    connectionChoices:
      order_supplier:
        title: Supplier              # what the form of a start asks
        usual: north                 # leave it out, and a start has to say it
        choices:
          north: { title: North, connection: supplier-north }
          south: { title: South, connection: supplier-south }
          west: { title: West, connection: supplier-west, for: { roles: [purchasing-head], keys: [] } }
        starts:                      # for something at which nobody can say it, see below
          order.order.new-order: south
```

Two packages that both say `supplier` have a setting each and know nothing of each other.

A second administrator agrees before a choice leads to another connection than before, and before more people may use it. A new choice, another title and a choice that goes need one.

## Name it when something starts

| How a run begins | How it names the choice |
| --- | --- |
| **By hand** in the Console | The form asks "Which supplier" and shows the choices. One that is not for you is not there. Administrators and auditors see it in grey, with who may use it |
| **Over the API** | `"connections": { "supplier": "south" }` beside `input` ([starts.md](starts.md#a-person-or-a-program-over-the-api)) |
| **With a library** | Python `runtime.start("order", {...}, connections={"supplier": "south"})`, and the same in TypeScript, Java and C# ([program-libraries.md](program-libraries.md)) |
| **By the clock** | The schedule says it, under **Schedules** ([schedules.md](schedules.md)) |
| **By an event of another system** | Its address says it: always the same one, or the one that belongs to a word in the message, such as `body.branch` with `berlin` for `south`. Another word is refused, and a message without the word gets the usual one ([event-addresses.md](event-addresses.md)) |
| **By something that happens in a ready connection** | `starts` of the setting says it for this start, else it is the usual one |
| **By a step of another workflow** | `connections: { supplier: south }` at the step of the kind `workflow` ([package-format.md](package-format.md)). It works with what the run above works with, unless the step says another one. That one must be there for whoever began the whole run: a package cannot give away what is kept for others |
| **In a chat** | The person chooses before the first message. It holds for the whole conversation, and for each run that comes from it |
| **From ready code, a chat program over MCP, or an agent of another platform** | The header `Nexgile-Connections: supplier=south`, with commas between several ([ready-code.md](ready-code.md), [open-door.md](open-door.md)) |
| **Again** | A run that is tried again, and a step that is done again, have what the first one had |

A schedule and an address are written by an administrator, so they can name every choice, also one that is only for some.

A draft that somebody tries in Studio or on the page of its tests works with the usual ones.

## When a start is refused

Nothing has run then, and nothing has been sent.

| `error.reason` | Status | Why |
| --- | --- | --- |
| `choice_wrong` | 400 | The choice is missing and there is no usual one, it is not there, or it is not for this caller |
| `other_choice` | 409 | The case is open, and its run works with another account. Wait until it has ended, or leave the choice out to get the run that is there |
| `other_input` | 409 | The same `Idempotency-Key` came with another choice before |

```json
{ "error": { "code": "bad_request", "reason": "choice_wrong",
  "message": "This start has to say which connection it works with. \"supplier\": This choice is not there for you. You may use \"north\", \"south\".",
  "fields": [{ "field": "connections.supplier", "message": "This choice is not there for you. You may use \"north\", \"south\"." }] } }
```

A choice that is not there and one that belongs to somebody else get the same answer, with the choices that this caller may use and no others. So nobody finds out with it what the area keeps for others.

A schedule or an address whose choice has been taken away starts nothing. It stands in the list of [what an operator has to repair](runtime.md#what-an-operator-has-to-repair), with the name and the way to the page that says it.

## See with which account a run worked

- **The list of runs** has the column **Choice of a connection** and a filter with the same name: `?choice=supplier:south` finds the runs of one account. The search over the API has the same field `choice` ([console.md](console.md#finding-runs-by-everything)).
- **The page of a run** says "Supplier: South" at its top, and the record of the run has it from its first line.
- **A request for a yes** says "Supplier: South" below the amount, so whoever says yes sees which account pays.
- **Use and cost** can be put together by choice: what the runs for the south cost in December ([usage.md](usage.md)).

They have the key that was chosen. When somebody gives the choice another title, old runs show the new title. When it is taken away, they show the key.

## When something changes

| What happens | What it means for runs |
| --- | --- |
| A choice leads to another connection | New runs work with the new one. A run that has begun goes on with the connection that it began with |
| A choice is taken away | New starts cannot name it. A run that has begun goes on, also one that waits for a person |
| Somebody wants to take away the connection behind it | The page refuses it and names the choices that lead to it. Take these away first |
| The secret of one account does not work any more | Runs that need it wait until it is repaired, as with every connection ([connections.md](connections.md#runs-wait-until-it-is-repaired)). Runs with the other choices go on |
| An MCP server changes a tool | The tools are compared for each choice. Only runs with the choice whose server has changed something wait ([mcp.md](mcp.md)) |
| A new release does not name the connection any more | The setting stays and does nothing. The page says so |

## For programs

`GET /api/v1/areas/<area>/connection-choices` lists the names and their choices for whoever sees connections: administrators, auditors, operators and builders. `GET /api/v1/areas/<area>/starts/<start>/form` has what one start can choose, for whoever may start it. Changes go through the [settings](area-settings.md#over-the-api).

What a caller may not choose stands in neither of them, unless the caller is an administrator or an auditor.

## Where it is in the code

`packages/agent-runtime/src/connection-choices` decides what a start gets, once, before anything runs. The run keeps it (`runs.connections`), and the gateway takes the account from the run at each call (`packages/agent-runtime/src/gateway/facts.ts`). The pages are in `apps/agent-console/src/choices`.
