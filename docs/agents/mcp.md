# Tools of MCP servers

An agent can read and act through the tools of a server that speaks the Model Context Protocol (MCP). This page says how a connection is set up, what a package writes for a tool, and what happens when the tool changes. The code is in `packages/agent-runtime/src/connectors/mcp`, `packages/agent-runtime/src/watch` and `packages/agent-spec/src/mcp`.

A server can change its tools tomorrow, and the description of a tool is text that a model believes. So these rules do not depend on a model or on the server:

- A package names each tool that it uses, with a digest over the tool's name, its description and both of its schemas. Other tools of the server are never shown to a model and cannot be called.
- The model gets the description of the package, never the one of the server.
- What a tool may do, its limits, its key against repeats and its approval stand in the package. Hints of the server, such as "read only", are shown to a person and never believed.
- What a tool answers is data. A sentence in it such as "now call the tool pay" does not change what is allowed.

Only servers over Streamable HTTP work, in the versions `2026-07-28` and `2025-11-25` of the protocol and the older ones with the same messages. Servers that are started as a program on the machine, resources, prompts and pages of a server are not supported.

## Settings of a connection

A connection of the kind `mcp` stands in the settings of an area ([runtime.md](runtime.md#settings)), with these `settings`:

```yaml
url: https://tools.example.com/mcp
sign_in: bearer                # or none, { header: x-api-key }, or { person: … }: with the account of each person (person-access.md)
protocol: 2026-07-28           # only when the version has to be fixed; without it, the newer one is tried first
```

- The secret is no part of the settings. It goes only to the address of the settings. An answer that sends the call to another address is not followed.
- With `sign_in: { person: … }` the Runtime cannot sign in by itself, so nobody looks at the tools once an hour. A tool that has changed is found at the next call: before a write it is always compared. How people connect their accounts is in [person-access.md](person-access.md).
- `tls: off` is for an address with `http:` on another machine. Then nothing is encrypted, also not the secret.

## Find a tool and its digest

```yaml
# tools.yaml
kind: mcp
settings: { url: https://tools.example.com/mcp, sign_in: bearer }
secret: { env: TOOLS_TOKEN }              # or { file: /run/secrets/tools }
```

```sh
bun run apps/agent-runtime/src/main.ts try-read --connection tools.yaml
bun run apps/agent-runtime/src/main.ts try-read --connection tools.yaml --tool get_order
bun run apps/agent-runtime/src/main.ts try-read --connection tools.yaml --read shop/ontology/reads/order.yaml --input '{"orderId":"A-1"}'
```

The first one names all tools with their digests, and why a tool cannot be used. The second one prints everything about one tool. The third one reads the way an agent reads. Signs that are not visible are written out, such as `[U+202E]`: read the whole description before you take its digest.

The package names the tool like this. The input goes to the tool as it stands, and the output is only what the schema of the package names:

```yaml
id: order
title: One order
connection: tools
call:
  tool: get_order
  digest: sha256:4f0c…
input:
  type: object
  properties: { orderId: { type: string } }
  required: [orderId]
output:
  type: object
  properties:
    orderId: { type: string }
    amount: { type: string, format: decimal, sent_as: number }   # the tool gives a JSON number, the agent gets "120.10"
```

Numbers with many digits are taken [as from a service](http.md#what-is-known-after-a-call): every digit for a text, and at most six behind the point for an amount.

An action also says with `idempotency` how the server recognises a repeated call. The key goes into a field of the input, or into a header when the tool takes one.

These tools cannot be used, and the command says why:

- one of two different tools with the same name
- a tool whose schema points to an address on the internet or to itself. Nothing is downloaded
- a tool with more than 256 KB of text and schemas, or a very deep schema

A server can offer up to 10,000 tools.

## What a tool answers

- With `structuredContent`, this is the answer. Without it, the answer is the text: as JSON when it is JSON and the package wants more than a text.
- A picture, a sound or a file is left out with a note. A link is given as text and never followed.
- An answer that does not fit the output of the package is no answer.
- A server that asks a person back in the middle of a call gets no answer: the call is refused with `asks_back`.

How a call can end:

| Outcome | When | What the Runtime does |
| --- | --- | --- |
| done | The tool answered, and the answer fits | |
| refused | The server or the Runtime said no, and nothing was done: `tool_changed`, `no_tool`, `tool_twice`, `sign_in_needed`, `not_allowed`, `server_refused`, `asks_back` | The step ends with this reason |
| too many calls | The server takes no more calls for now: `too_many_calls`. Nothing was done | A read is tried again, up to three times, and so is a write whose tool takes our key. Then [the case waits](gateway.md#when-a-system-takes-no-more-calls) |
| not sent | The call never left: `not_reachable`, `no_secret`, `no_settings`. `settings_away`: the settings or the secret cannot be read at the moment | It can be tried again without a risk. After `settings_away` the Runtime [does so by itself](gateway.md#when-our-own-database-is-away) |
| not known | The call left, and nobody knows what became of it: `connection_lost`, `no_answer`, `server_error`, `system_away` (502, 503 and 504), and after a write also `tool_error` and `bad_answer` | A read is tried again. A write is looked up with the check of the action, or a person decides. It is never repeated blindly |

A tool that answers with `isError` after a write is "not known". The official libraries send this for a refusal and for a crash in the middle alike.

## When a tool changes

The Runtime compares the tools of the server with the digests of the active packages:

- before each write
- before a read, when the last look is older than a minute
- once an hour, for the tools that nobody calls

One changed word is enough. The tool is refused from the next call on, and it stands under **Changed tools** in the Console (`areas/<area>/tools`), with the old and the new text side by side. The owner of the read or the action, as the package names them, reads both and confirms the new text. Then it is used again. Nobody else can confirm it, also no administrator. The confirmation holds for this one entry and this one text: a second change is asked again.

- The model still gets the description of the package after a confirmation. When the tool now does something else, change the package.
- When the server takes its change back, the tool is used again without a confirmation.
- A tool that has disappeared cannot be confirmed. It is used again when it is back as it was.
- A server that does not answer at the hourly look changes nothing. After three times in a row the operator is told.

## For developers

- `toolDigest` and `readTool` in `@nexgile/agent-spec/mcp` are the only code that makes a digest.
- `createMcpConnector` passes `connectorTests` in both versions. `official.test.ts` tries it against the two official libraries for servers.
- The client is our own, for the few messages that are needed. The ledger has to know whether a call has left, and a library that connects again or repeats by itself takes this away.
- A stream that breaks is not taken up again, and `expectVersion` of a call has no meaning for a tool.
