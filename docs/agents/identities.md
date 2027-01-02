# Who acts, and who answers for it

Each agent that uses a business system has an identity in its area: a person who answers for it, a last day, and the connections that it may use. **Without one, nothing leaves for it.** The same holds for a workflow whose steps call a system themselves. The code is in `packages/agent-runtime/src/identity`, and the gateway asks for it at each call.

A package says which connections its agents need. It cannot say that they get them: that is for an administrator of the area, after the release is installed.

## What an administrator sets

| Field | Means |
| --- | --- |
| `sponsor` | A person with a role in the area. They answer for what the agent does |
| `until` | The last day, in the time zone of the area. It is at most a year away, so somebody says once a year that the agent is still wanted |
| `connections` | For each connection that the package names: the connection of the area whose address and secret are used. Mostly both have the same name |

In the Console, the page **People and keys** has a section for it, [Who answers for agents, and what they may use](console.md#who-answers-for-agents-and-what-they-may-use). A program does the same with the API:

```sh
PUT /api/v1/areas/finance/identities/agent/refunds/refund-agent
{ "sponsor": "<id of a person>", "until": "2027-12-31", "connections": { "ledgerly": "ledgerly" } }
```

| Request | Does | Who |
| --- | --- | --- |
| `GET /api/v1/areas/<area>/identities` | All of them with their state. `missing` lists the agents and workflows of the active packages that still have no access | Builder, operator, auditor, administrator |
| `PUT …/identities/<agent or workflow>/<package>/<id>` | Sets one, or puts another in its place. It holds from the next call on, without a restart | Administrator, signed in as a person |
| `GET …/releases/<release>` | `missingAccess`: the agents and workflows of this release that still have no access. Whoever installs or activates it reads the same | Every role |
| `DELETE …` | Nothing leaves for it any more. What is out at a system comes to its end, and an operator can still take back what it did | Administrator, signed in as a person |

Each change stands in the record of the area, with the person who made it.

Two administrators can change the same agent at the same time. Send `seen` with the `changedAt` that you have read, or `null` when there was no entry. When another one stands there by now, the answer is 409 `conflict` with the reason `changed`, and nothing is changed. The page of the Console always does this. Without `seen`, whatever stands there is replaced.

## Where nothing is real

In an area with [`forTests`](runtime.md#settings), nobody has to give an identity first. Whoever has none may use each connection of the area by its own name, so a new package and a draft from Studio work at once. An agent that has an identity has there what the identity says, and nothing else: so you can try out what you will give it in the area with real work.

A connection that a package needs and that such an area does not have at this moment is waited for, as in every other area: the case goes on by itself once it is there. Only a test from Studio ends at once, because somebody waits for its result.

This is one more reason to give such an area no connection to a system with real work. In every other area the rule holds without exception.

## An account of its own

The business system knows only accounts. When two agents use the same one, it cannot say who of them did what, and each has the rights of both. This is allowed, and the operators are told (`identity.shared_account`).

To give an agent an account of its own, add a second connection to the [settings](runtime.md#settings) of the area, with the same address and another secret, and name it in the identity:

```yaml
connections:
  ledgerly: { kind: http, settings: { url: https://ledgerly.example.com, sign_in: bearer }, secret: { file: /run/secrets/ledgerly } }
  ledgerly-refund-agent: { kind: http, settings: { url: https://ledgerly.example.com, sign_in: bearer }, secret: { file: /run/secrets/ledgerly-refund-agent } }
```

```json
{ "sponsor": "…", "until": "2027-12-31", "connections": { "ledgerly": "ledgerly-refund-agent" } }
```

- The account of a call is written down with the action. Every later look at what became of it, and taking it back, uses the same account, whatever changed in the meantime.
- What the gateway asks beside the agent, such as the check of an action, can go through the access of another agent or workflow of the same package. When nobody in the package has it, the action is refused before it leaves.
- Both connections have to lead to the same system. The digests of the tools of an MCP server hold for both.
- With [the accounts of people](person-access.md) there is nothing to give: the system sees the person behind each call, whichever agent works for them. Such a connection is never told as shared.

## When somebody leaves, and when the time is over

The Runtime looks once an hour, and after each change of an administrator.

| What happens | Then |
| --- | --- |
| The sponsor has no role in the area any more, or no account | The operators are told at once (`identity.sponsor_gone`). The agent works on for 14 days, then it pauses |
| 14 days before the last day | The operators are told (`identity.ends_soon`) |
| The last day is over | The agent pauses |

Pausing is a [stop](stops.md) that the Runtime sets by itself (`server:identities`): the runs wait where they are and lose nothing. It goes away by itself as soon as an administrator names another person or a later day, or when the person is back. An operator who takes the stop away by hand does not repair the reason: the next look sets it again. The entry for the operators goes away in the same moment as the stop: [what stands there, and when it goes](problems.md).

A stop knows an agent by its id. When two packages of the area have an agent with the same id, both wait.

## For developers

- `Identities` (`runtime.identities`) has `list`, `put`, `remove` and `round`, the look of each hour.
- The refusal of the gateway is `no_access`. A test that builds a `Gateway` with `StoredFacts` calls `openConnections(store, area, package)` of `@nexgile/agent-runtime/store/testing` once.
- Tests: `bun run test:platform agent-runtime/src/identity`, `bun run test:platform agent-runtime/src/__tests__/identities`, `apps/agent-console/e2e/identities.e2e.ts` and `bun run test:platform agent-runtime/src/gateway/__tests__/accounts`.
