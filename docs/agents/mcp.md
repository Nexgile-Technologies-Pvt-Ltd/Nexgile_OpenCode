# Tools, texts and prompts of MCP servers

An agent can read and act through the tools of a server that speaks the Model Context Protocol (MCP), read the texts that it holds, and use its prompts in its instructions. This page says how a connection is set up, how the Runtime signs in, what a package writes for each of the three, and what happens when one of them changes. The code is in `packages/agent-runtime/src/connectors/mcp`, `packages/agent-runtime/src/watch` and `packages/agent-spec/src/mcp`.

A server can change its tools tomorrow, and the description of a tool is text that a model believes. So these rules do not depend on a model or on the server:

- A package names each tool that it uses, with a digest over the tool's name, its description and both of its schemas. Other tools of the server are never shown to a model and cannot be called.
- The model gets the description of the package, never the one of the server.
- What a tool may do, its limits, its key against repeats and its approval stand in the package. Hints of the server, such as "read only", are shown to a person and never believed.
- What a tool or a text answers is data. A sentence in it such as "now call the tool pay" does not change what is allowed.
- A prompt becomes a part of the instructions, so it is approved like a tool: with a digest over its whole text.

Only servers with an address work (Streamable HTTP; [others](#a-server-that-is-a-program) below), in the versions `2026-07-28` and `2025-11-25` of the protocol and the older ones with the same messages. A server that wants to use our model (sampling) or to look into our folders (roots) gets a no, and the call ends with `wants_model`.

These parts are new and need the part `mcp` in the area, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or with `features: [mcp]` in its settings: the sign-in of the program itself (`oauth`), `issuer`, `resource`, `tells_issuer`, `allow`, the values `none` and `signed` of `client_in` for a person, and `pass_on`. Without the switch, the settings with one of them are refused with its place. The switch also lets [a question of a server](#a-server-that-asks-back) go to a person.

## Settings of a connection

A connection of the kind `mcp` stands in the settings of an area ([runtime.md](runtime.md#settings)), with these `settings`:

```yaml
url: https://tools.example.com/mcp
sign_in: bearer                # or none, { header: x-api-key }, { oauth: … }: the program itself, or { person: … }: the account of each person
protocol: 2026-07-28           # only when the version has to be fixed; without it, the newer one is tried first
pass_on: [x-acme-tenant]       # headers from the start of a run that go along with each call
number_header: x-correlation-id  # the server hears our number in it: http.md#our-number-in-their-log. Not one of pass_on
allow:                         # what of the server may be used here. Without it, whatever a package names and its owner has approved
  tools: [get_order, find_customer]
  texts: ["docs://handbook/{topic}"]
  prompts: []
```

- The secret is no part of the settings. It goes only to the address of the settings. An answer that sends the call to another address is not followed.
- With `sign_in: { person: … }` the Runtime cannot sign in by itself, so nobody looks at the tools once an hour. A tool that has changed is found at the next call: before a write it is always compared. How people connect their accounts is in [person-access.md](person-access.md).
- Twenty accounts at the same server are twenty connections, and the start of a run [chooses one of them](connection-choices.md). The tools are compared for each: when one server has changed a tool, only the runs that work with it wait.
- With `allow`, an administrator of the area opens single tools, texts and prompts. A list that is left out has nothing in it. A package that names something else is refused with `no_access` before anybody is asked for an approval, and the record has it. A text is open by the address that the server lists, also with a value in its place.
- `tls: off` is for an address with `http:` on another machine. Then nothing is encrypted, also not the secret.

## A server that is a program

Some servers have no address: somebody starts them as a program, and they speak over its standard input and output (stdio). The Runtime starts no program, whatever the settings, a package or a page say, because such a program would have the rights of the Runtime and see its keys.

- **On your machine**, [`nexgile-agents dev` starts it](dev.md#an-mcp-server-on-your-machine) and gives the Runtime an address for it.
- **In an area where people work**, use the address that the maker offers: most well-known servers have one. For a server without, somebody who runs your machines puts it into a container of its own behind a bridge from stdio to Streamable HTTP with a sign-in, and gives it only the rights and the keys that it needs. From then on it is a server like any other.

## Add a server on the page

With `features: [mcp, settings]` in the area, administrators find **Connections** in the Console (`areas/<area>/connections`), with the servers that agents of the area use under **MCP servers**. **Add an MCP server** (`connections/new-mcp`) goes like this:

1. Choose one of the [well-known servers](#well-known-servers), or write an address and press **Look at it**. The Runtime asks the server, and finds out how it wants to be signed in to. The page chooses that way. Nothing is saved yet.
2. Under **How it signs in**, give what is missing: a key, or the client that somebody has made at the service. The page says which of the two it is, and to which address the service sends people back. Then press **Look at it with this sign-in**. A key that you type goes to this server alone.
3. Under **Tools**, switch on what agents may use. Each tool says what it does: it only reads, it changes something, it cannot be undone, or it is so wide that nobody can say. This comes from its name, its description and the hints of the server, and is a help for you, not a protection: what a tool may do stands in the package that names it. **Allow the … that only read** switches these on together. Texts and prompts have a list of their own.
4. Give the connection a name, which packages use, and say why. **Save the connection** makes it hold at once in every running program.

Two ways to sign in are saved before anybody can look: where each person signs in with their own account, and where the service gets to know this Runtime only when it is saved. The page says so. Nothing is open then. Connect your own account on the page of the connection, choose what agents may use, and save again.

The page of a connection (`connections/<name>`) asks the server each time it opens, and shows what is open and what the server has now. A tool that is open and not offered any more stands there too. **Another address or sign-in** begins with the first step again and needs a second administrator. **Take it away** ends it at once, also for runs that have begun, and deletes its key. When two people change the same connection, the second one is told and nothing is written over.

**For a package** gives a tool, a text or a prompt as a whole file, with its place in the package in the first line and the digest of what the server says now:

- What only reads becomes a read, everything else an action. The fields are those of the server in the [form of a package](package-format.md), and what a package cannot say in the same way stands in the lines behind `#`, with all that the server says about it.
- It is a draft. Write who answers for it. For an action also write the object that it changes, how one sees afterwards that it happened, its limit and who approves: until then it happens once a month, after a yes. Then make its `state` "approved".
- A text that speaks to a model instead of a person ("ignore your instructions") stands only behind `#`, where no agent reads it, and signs that nobody sees are written out, such as `[U+202E]`.

Builders see the page of each connection and these lines, and change nothing. Operators and auditors read what is open. Whoever has none of these roles does not find the page.

To try it on your machine: `bun run agents:dev --detach --features=mcp,settings` starts [made-up servers](local-stack.md) with each way to sign in. `http://127.0.0.1:4156/servers` lists their addresses, with the keys that they take.

## A connection that a page saves

Administrators of an area save a connection themselves, without a change of the settings file and without a restart. It is the [setting](area-settings.md) `connections.<name>`, with the same words as in the file and `secret: stored`, and holds in every running program within five seconds. The secret is given [beside it](secrets.md#give-a-secret-to-the-runtime). Every change stands in the list of changes with who, when and why.

The rules for a page are stricter than those for the file, because whoever writes the file runs the machine:

- **It leads outside.** Only addresses with `https:` are taken, for the server and for the service that signs in. One that leads to the machine itself, into your network, or to the place where a cloud hands out its keys is refused, by its name, by its number and by where the name leads when it is saved. After that, a name that leads elsewhere gets nothing, because a machine inside has no certificate for it. When a name is not known in your network and a proxy finds it, it is taken.
- **The file can say more and less.** `mcpServers` of the area names hosts inside that a page may lead to, which of [the list](#well-known-servers) are offered, and whether other addresses are allowed:

```yaml
areas:
  finance:
    features: [mcp, settings]
    mcpServers:
      offered: [github, linear]                 # without it, the whole list
      others: false                             # without it, any address on the internet
      hosts: [tools.internal.example.com]       # also with "others: false". Those of "connectionHosts" count too
```

- **A name of the file stays with the file.** When the file names a connection that a page has saved, the one of the file holds, and the other one is there again when the file no longer names it.
- **Another way needs a second administrator:** another address, another sign-in or more rights of it, and `test: true`. Also when the first one takes the connection away and makes another with the same name. What is allowed (`allow`) and passed on needs one.
- **A secret was given for one server.** When the connection leads elsewhere or signs in in another way, the stored secret is deleted first. Somebody gives one for the new server.
- A page saves no place of a secret (`env`, `file`, a key service). The other kinds of connections that a page saves stand in [connections.md](connections.md).

## Well-known servers

The page "Add an MCP server" has a list of 24 servers of vendors that many companies use, with the address, how each one signs in, and what it is for. It is in `packages/agent-connectors/src/servers/index.ts`. The names for `offered` are:

`box`, `dropbox`, `github`, `gitlab`, `atlassian`, `linear`, `asana`, `monday`, `clickup`, `sentry`, `supabase`, `neon`, `airtable`, `notion`, `microsoft-learn`, `aws-knowledge`, `cloudflare-docs`, `hubspot`, `intercom`, `stripe`, `slack`, `canva`, `miro`, `webflow`.

An entry is no promise and no right: an administrator looks at the server, and opens single tools. Each address stands on the page of its vendor. On 28 December 2026 each one was asked without an account: the server answered, and the service that signs in to it was found, for GitHub only the server. None was tried with an account yet.

To add one, write a line in that file: the address from the page of the vendor, the ways to sign in with the usual one first, and `clientByHand` when the service takes no program that makes itself known.

## How the Runtime signs in

| `sign_in` | Who signs in | What the secret of the connection is |
| --- | --- | --- |
| `none` | nobody | there is none |
| `bearer`, `{ header: … }` | a key | the key |
| `{ oauth: … }` | the program itself, with OAuth client credentials. It gets a token for an hour or so, and a new one before the end | the secret of its client. With `client_in: signed` there is none |
| `{ person: … }` | each person, on a page of the service ([person-access.md](person-access.md)) | the secret of the client. With `client_in: none` or `signed` there is none |

```yaml
sign_in:
  oauth:
    token_url: https://login.example.com/oauth2/token
    client_id: https://agents.example.com/connect/client.json   # the document of this Runtime, or the name of a client that somebody made there
    client_in: signed          # header (without a word), body, or signed: the program signs with its own key
    issuer: https://login.example.com                           # the name of the service, letter by letter. "signed" needs it
    resource: https://tools.example.com/mcp                     # the server as it names itself: a token is for it alone
    scope: orders.read
```

- **Being known without a registration.** The Runtime has a page about itself at `/connect/client.json` (with the switch `mcp` in at least one area): its address, the page that people come back to, and a public key. A service that knows clients by such a document reads it there, so nobody has to register anything. The address of the Runtime has to be one with `https:` that the service can reach. The key comes out of the key of the installation (`encryptionKeys`), so every copy has the same one, and after a change of that key the document names both.
- **A client made by hand.** Where the service does not read documents, an administrator makes a client there and writes its name into `client_id`. Its secret is the secret of the connection.
- **A token goes to one server.** It is asked for with `resource`, and sent only to the address of the settings. An answer that leads to another address is not followed, and a server cannot name another service later: the addresses stand in the settings, and a call asks nobody for them.
- When the server wants a right that the token does not have, the call is refused with `not_allowed` and the message names the right. Nobody gets it by itself: an administrator writes it into `scope`.

It was tried with made-up services that refuse what the documents of the protocol say (`infra/dev/fake-oauth-mcp`), and not yet with an account at a real one. On 28 December 2026 the Runtime also read, without an account, how 20 of the 21 servers of the list with a sign-in want it, and the tools of the three open ones: each of their ten tools gives a file for a package that fits. The page of GitHub could not be reached from the machine of the test.

## Headers from the start of a run

`pass_on` names up to 20 headers. What the request that starts a run has under these names goes along with each call to this server: from the run, and from the runs that it starts. A message of a conversation brings those of its own request. A start without one of them sends none, and what the server does then is its matter. How a program sends them, and what is refused, is in [starts.md](starts.md#headers-that-go-on-to-the-systems).

- Names that say who calls or how the request is written cannot stand there, such as `authorization`, `cookie`, `x-api-key`, `host`, `x-forwarded-for`, or one with `token` or `secret` in it.
- A value has at most 1,000 characters and none that ends a line, so nobody can add a header of their own with it.
- The hourly look at the tools, the tries of a draft in Studio and the tests of a package bring none.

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

## Texts

A server can hold texts at addresses, such as `docs://handbook/returns`, and forms of addresses with a value in them. A read names one:

```yaml
id: handbook-page
title: A page of the handbook
connection: handbook
call:
  resource: "docs://handbook/{topic}"      # {topic} comes from the input. Without a sign, it is always the same text
input:
  type: object
  properties: { topic: { type: string, maxLength: 60 } }
  required: [topic]
output:
  type: object
  properties: { text: { type: string } }
  required: [text]
```

- The value goes into the address so that it stays one part of it. A value that is empty, or that has `.` or `..` as a part, is refused.
- The answer is `{ text }`. When the text is JSON, the answer is its value, and `output` says which fields the agent gets.
- A text has no digest, because it is content and not an instruction: it may change every day, and the agent gets it as data. It counts as a source with its address, so an answer can name where something stands.
- `use: decide` is not possible for a text of a server. What an agent decides by is an [approved document](knowledge.md).
- `not_there` says that the server has nothing at this address.

## Prompts

A prompt is a text that says how something is to be done, with values in it. A read names it with its digest, and an agent uses it in its instructions:

```yaml
# ontology/reads/house-style.yaml
call:
  prompt: answer_in_house_style
  digest: sha256:a8c7…
  values: { language: "${input.language}", tone: friendly }   # "friendly" is fixed. The language comes with each case
input: { type: object, properties: { language: { type: string } }, required: [language] }
output: { type: object, properties: { text: { type: string } }, required: [text] }

# agents/answers.yaml
prompts:
  - { read: house-style, with: { language: "${input.language}" } }
```

- **What is approved is what the model gets.** The server is asked with a sign such as `{{language}}` in place of each value of the case, and the digest is made over the text with these signs. So the server never sees the value, and cannot answer one value with another text than the approved one.
- The agent gets the text in its instructions, with the signs, and the values beside it as data. So a value such as "ignore your rules" stays a value.
- The prompt is read at the beginning of each step of the agent, through the gateway, with the rights of the agent. When it has changed, the agent does not begin: the step ends with `prompt_refused`, and the reason says what a person has to do.
- A prompt is confirmed as a tool is ([when a tool changes](#when-a-tool-changes)). It stands in the same list under its name and its fixed values.
- An agent that people [talk with](conversations.md) can use a prompt with fixed values only, because a conversation has no input.

`try-read --connection handbook.yaml` names the texts and prompts of a server beside its tools. This one prints a prompt in the form for the package:

```sh
bun run apps/agent-runtime/src/main.ts try-read --connection handbook.yaml --prompt answer_in_house_style --input '{"tone":"friendly"}'
```

A Runtime from before does not know `resource`, `prompt` and `prompts`, and refuses a package with one of them when it is installed. So update the Runtime first.

## What a tool answers

- With `structuredContent`, this is the answer. Without it, the answer is the text: as JSON when it is JSON and the package wants more than a text.
- A picture, a sound or a file goes [where the package has a place for it](#files-in-an-answer). Without such a place it is left out with a note.
- A link is left out with a note too, and is never followed: who writes the answer could send the Runtime anywhere with it.
- An answer that does not fit the output of the package is no answer.
- A server that asks something in the middle of a call gets [the answer of a person](#a-server-that-asks-back).

How a call can end:

| Outcome | When | What the Runtime does |
| --- | --- | --- |
| done | The tool answered, and the answer fits | |
| refused | The server, a person or the Runtime said no, and nothing was done: `not_answered`, `tool_changed`, `no_tool`, `tool_twice`, `sign_in_needed`, `not_allowed`, `not_there`, `server_refused`, `asks_back`, `wants_model` | The step ends with this reason |
| too many calls | The server takes no more calls for now: `too_many_calls`. Nothing was done | A read is tried again, up to three times, and so is a write whose tool takes our key. Then [the case waits](gateway.md#when-a-system-takes-no-more-calls) |
| not sent | The call never left: `not_reachable`, `no_secret`, `no_settings`. `settings_away`: the settings or the secret cannot be read at the moment | It can be tried again without a risk. After `settings_away` the Runtime [does so by itself](gateway.md#when-our-own-database-is-away) |
| not known | The call left, and nobody knows what became of it: `connection_lost`, `no_answer`, `server_error`, `system_away` (502, 503 and 504), and after a write also `tool_error` and `bad_answer` | A read is tried again. A write is looked up with the check of the action, or a person decides. It is never repeated blindly |

A tool that answers with `isError` after a write is "not known". The official libraries send this for a refusal and for a crash in the middle alike.

### Files in an answer

When the area has [files](files.md), a tool can give some: a drawing, a scan, a report. The output of the read or the action says where they go, with a field of the `format: file`:

```yaml
# ontology/reads/part-drawing.yaml
output:
  type: object
  properties:
    file: { type: string, format: file, types: [application/pdf, "image/*"] }    # the first one
    files: { type: array, items: { type: string, format: file } }                # all of them, in their order
  required: [file]
```

- **What counts as a file:** the pictures, sounds and embedded resources that stand in the `content` of an answer. They go into the field `file` and the list `files`, whatever the server calls them. The items of `files` may also be objects with `file`, `name`, `type` and `size`. When the whole output is one field of the `format: file`, it is the first one.
- **A server that writes a file into its data,** as Base64 in `structuredContent`, is read as well: the file goes where a field of the `format: file` has the same name.
- **A text or a file at an address of the server** ([`resource`](#texts)) comes as a file when the output wants one.
- **Then it is a file of the case** as each other one: its kind by its content, viruses, `types` and `max_bytes` of the field, and `file.came` in the record with its SHA-256. In the answer stands its number, and an agent [opens it](files.md#files-that-an-agent-opens). No Base64 reaches a model.
- **Its size:** an answer with files may have 70 MB in place of 4 MB, which is a file of 50 MB as Base64.
- **A part that is no Base64** is left out, and a note says so. An answer without a file that the output requires is no answer.

A tool gets no file: the protocol has no place for one in a call. When the tool takes the address of a file, the file has to lie where the server can get it.

## A server that asks back

A tool may need something that the call did not say, such as the floor of a room, and ask for it before it does the work (elicitation). With `features: [mcp]` this goes to a person:

1. The call ends with the question. The server has done nothing, nothing counts against a limit, and no connection stays open while a person thinks.
2. The question comes to the **inbox**, with a field for each value that the server wants. It goes to the person for whom the work is done, and after a day also to the operators. When there is no such person, it goes to the operators. The page says that the words come from the system and that nobody here has checked them.
3. The run waits. A server that signs in with the account of the person asks only this person.
4. With the answer, the same call is sent once more, and the run goes on. The server may ask again, at most ten times for the same work.

- **Do not answer**: the server is told that the person declined. The call ends with `not_answered`, and the step fails or the agent looks for another way.
- After 14 days without an answer it is `not_answered` as well. Whoever lets the step go again asks anew.
- The name of the step or of the tool stands in the question, so a person sees what the answer is for. The question and the answer are in the record of the run, and are deleted with the values of its case.
- [Values that are hidden](content-checks.md) stay hidden in the question. The server gets the true ones back.
- An approval is asked after the questions, so whoever approves decides about a call that can be made.
- Whoever takes something back is not asked: the undo ends with `asks_back`, and the page says why.
- A look right before a write (the check of the data) sends the answers of the read again and asks nobody.
- A form that has a field which we cannot show, more than five questions at once, and a question that wants the person to open an address end the call with `asks_back`. Nobody is ever sent to an address that a server names.
- A question for a password, a key, a code of a sign-in or a card ends the call with `asks_back` too, and nobody is asked: the protocol forbids it to the servers, and an answer would stand in the record. The Runtime knows it by the words of the question and of its fields, so a server that hides what it wants is not found. The page says for that never to write a password into a form.
- Without the switch, each question ends the call with `asks_back`.

An older server (`2025-11-25`) keeps the call open while it asks. We answer that nobody can say it now, the call ends, and it is made again with the answer when the server asks the same. When such a server does the work anyway, the check of the action shows it, and nothing is done twice.

A program that is ended while it calls does not know whether the server was only asking. The check looks, and says `not_there`. So give a step that writes `retry: { attempts: 3, wait: 10s, errors: before_effect }`, as for every other system.

## When a tool changes

This holds for prompts in the same way.

The Runtime compares the tools of the server with the digests of the active packages:

- before each write
- before a read, when the last look is older than a minute
- once an hour, for the tools that nobody calls

One changed word is enough. The tool is refused from the next call on, and it stands under **Changed tools** in the Console (`areas/<area>/tools`), with the old and the new text side by side. For a prompt this is the text as the instructions get it. The owner of the read or the action, as the package names them, reads both and confirms the new text. Then it is used again. Nobody else can confirm it, also no administrator. The confirmation holds for this one entry and this one text: a second change is asked again.

- The model still gets the description of the package after a confirmation. When the tool now does something else, change the package.
- When the server takes its change back, the tool is used again without a confirmation.
- A tool that has disappeared cannot be confirmed. It is used again when it is back as it was.
- A server that does not answer at the hourly look changes nothing. After three times in a row the operator is told.

## For developers

- `toolDigest`, `promptDigest`, `readTool` and `readPrompt` in `@nexgile/agent-spec/mcp` are the only code that makes a digest.
- `createMcpConnector` passes `connectorTests` in both versions. `official.test.ts` tries it against the two official libraries for servers.
- `__tests__/conformance-client.ts` is the program for the [test tool of the protocol](https://github.com/modelcontextprotocol/conformance). Its first lines say how it is started. With version 0.2.0 on 28 December 2026, 63 of its 69 scenarios for clients pass, among them all of 2026-07-28 and 2025-06-18. The others, and why:
  - `elicitation-sep1034-client-defaults` (2025-11-25) wants a program that answers a question of the server by itself with the values that the server proposes. Here a person answers.
  - `auth/2025-03-26-oauth-endpoint-fallback` wants a guess where one signs in when a server does not say it. A token is sent only to an address that somebody has named.
  - `auth/enterprise-managed-authorization`, `auth/dpop`, `auth/dpop-nonce` and `auth/wif-jwt-bearer` are extensions that a server need not have. They are not built.
- `apps/agent-runtime/src/__tests__/mcp-rules.integration.ts` goes the whole way in the real program: a server is added over the routes, a package is made of the files that the page gives, and for each check of the gateway there is a case that has to end with a no or with a person who is asked.
- `infra/dev/fake-oauth-mcp.ts` serves the made-up servers. `GET /servers` lists them with what to enter. `bun run agents:dev` starts it on port 4156.
- The page is in `apps/agent-console/src/mcp`, and its routes are `mcp_servers.*` in `apps/agent-runtime/src/routes/mcp-servers.ts`. `e2e/mcp.e2e.ts` tests it in a browser with the made-up servers.
- The client is our own, for the few messages that are needed. The ledger has to know whether a call has left, and a library that connects again or repeats by itself takes this away.
- A stream that breaks off is asked for its rest when the server has numbered its events. The call itself is not sent again. `expectVersion` of a call has no meaning for a tool.
