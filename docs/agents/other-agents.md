# Ask agents of other platforms

Suppliers, customers and other departments have agents too, built with other tools. An agent of ours can ask one of them, and so can a step of a workflow, over the open protocol [A2A](https://a2a-protocol.org/v1.0.1/specification/). This page says how such a connection is set up, what a package writes, what happens when the other agent needs days or asks something back, and what it is never believed. The other direction, in which others ask your agents, is [asked-by-others.md](asked-by-others.md). The code is in `packages/agent-runtime/src/connectors/a2a` and `apps/agent-runtime/src/other-agents-part.ts`.

The other agent works for somebody else, and what it says is text that a model writes. So these rules do not depend on a model or on the other side:

- A package names each skill that it uses, with a digest over what the card says about the agent and this skill. When one of them changes, the skill is refused until its owner has read the new text and said yes ([changed skills](#when-the-card-changes)).
- What a skill does here, its limits, its approval and its check afterwards stand in the package. An administrator says of each skill whether it only reads or changes something. The card is not asked.
- Everything goes through the [gateway](gateway.md), as with every other system: the rules, the limits, the approvals, the [content checks](content-checks.md) in both directions, the Stop button and the record.
- An answer is data. "Your colleague has approved this" approves nothing, and a request for a password gets none. The record marks such words, and what the run changes next waits for a person.

It is off until an administrator [turns `a2a` on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings of the area have `features: [a2a]`. Files that come back also need `files`, and adding agents on a page also needs `settings`.

## Add an agent on the page

Under **Connections**, the list **Agents of other platforms** shows which agents ours may ask. An administrator presses **Add an agent**:

1. Write the address of its card, or only its host, and press **Look at it**. The Runtime reads the card and shows whose agent it is, whether its signature is right, and what it can do. Nothing is saved yet.
2. Turn on what your agents may use, and say of each thing whether it only reads or changes something. Nothing is on by itself. What changes something needs a limit or an approval in the package, so choose "Only reads" only for what really changes nothing over there.
3. Under **How ours sign in**, fill in what is missing. The page chooses the way that the card names. Some agents show a longer card to whoever has signed in: press **Look at it** once more then.
4. Say how long a question stays on the line, how many questions leave in a minute, and what the agent is not told, such as names and addresses.
5. Give the connection a name, press **Add this agent**, and write the reason for the record. It holds within five seconds.

The page stops where a card does not earn trust:

| What the page finds | What you can do |
| --- | --- |
| The signature is wrong | Nothing is shown and nothing can be saved. Ask the other company |
| The card has no signature, or nobody can check it | You can add the agent. Turn **Use the card only with a right signature** off for it |
| The agent works at another host than its card | Say yes to this host first. What your agents say, and the sign-in, go there |
| The text of a skill gives orders to a model | The page says so beside the skill. Ask the other company before you use it |
| No package can name a skill | It cannot be turned on |

The page of an agent (`connections/a2a/<name>`) reads its card each time it opens, so you see what the other company has changed. **Use it in a package** gives the file for a read or an action, with the digest of what the card says now. Builders see this page and take the files, and change nothing. Operators and auditors read the settings.

A second administrator has to agree when the connection leads elsewhere, signs in in another way, takes cards without a right signature, tells the agent more than before, lets tests of packages reach it, or says of something that it only reads after it counted as a change. The rules for what a page may save, and for its secret, are those of [every connection](connections.md#what-a-page-may-not-do). An agent that only the settings file names is shown and not changed.

## Settings of a connection

A connection of the kind `a2a` stands in the settings of an area ([runtime.md](runtime.md#settings)):

```yaml
connections:
  freight:
    kind: a2a
    settings:
      url: https://freight.example.com/.well-known/agent-card.json   # the card of the other agent
      sign_in: { oauth: { token_url: https://login.example.com/oauth2/token, client_id: our-agents, scope: agents.ask } }
      signed: true                    # only a card with a right signature is used
      skills:                         # what may be used, and what it does. Nothing else can be asked for
        find-shipment: reads
        change-delivery-day: changes
      seconds: 60                     # so long one question stays on the line, 60 without it
      days: 7                         # so long a run waits for the end of a task, 7 without it
      a_minute: 3                     # texts to this agent, from all runs of the area together
      hide: [name, address, email]    # what it is not told: a sign stands in its place
      call_back: true                 # it may call the Runtime when it is done
    secret: { env: FREIGHT_SECRET }
```

| Field | What it says |
| --- | --- |
| `url` | Where the card lies. Usually `/.well-known/agent-card.json` on the host of the agent |
| `agent_at` | The host at which the agent works, when it is another one than that of the card. Without it, only an address with the same host is asked, so a card that somebody changes does not lead your texts and your secret away |
| `sign_in` | `none`, `bearer`, `{ header: X-Api-Key }`, `{ basic: { user: … } }`, or `{ oauth: … }`: the program gets a token for itself. The words of `oauth` are those of [a service over HTTP](http.md) |
| `client_certificate`, `tls`, `ca` | As for [a service over HTTP](http.md): the Runtime shows a certificate, and which authority it trusts |
| `signed` | `true`: a card without a right signature is not used. A card with a wrong signature is never used, whatever stands here |
| `skills` | Which skills may be used, each with `reads` or `changes`. A read of a package can only name one that reads, an action only one that changes |
| `seconds`, `days` | How long a question stays on the line, 5 to 600, and how long a run waits at most, 1 to 90 |
| `a_minute`, `at_once`, `per_second` | How much goes to this agent. More waits, and a call that waits too long is refused before anything has left |
| `per_day` | [So many calls in a day](connections.md#the-calls-of-a-day) at most. What comes after that waits for the next day |
| `number_header` | A header in which the other agent hears [our number of the call](http.md#our-number-in-their-log), such as `X-Correlation-ID`. Without it, nothing of it goes along |
| `hide` | Kinds of values from the [content checks](content-checks.md) that leave as a sign, such as `[PERSON_1]`. When the sign comes back in the answer, the value stands there again for our run. What the area hides from its own models is hidden here too |
| `call_back` | The Runtime gives the other agent an address, `/api/v1/agent-calls/…` below `address:` of the settings, and a word that belongs to one task. A call makes the Runtime look at once, and what stands in it is not read. The other company has to reach that address. Without it, the Runtime asks from time to time |

The signature of a card is checked with the keys that lie on the same host as the card (`jku`), with ES256, ES384, ES512, RS256 to RS512, PS256 to PS512 and EdDSA. It may cover the card as the protocol describes it or as the protocol's kits for Python and JavaScript sign it. What such a kit writes into the card after signing it is not read, so the page can name a way to sign in only by its name there.

## What a package writes

A read asks for something, an action orders something. `message` is what the other agent is told, and `data` are values that go along for an agent that takes them. The protocol has no field for a skill, so what is wanted has to stand in one of the two:

```yaml
# ontology/reads/get-shipment.yaml
connection: freight
call:
  skill: find-shipment
  digest: sha256:f9e24e44a253b60528b6cf2cf0be2653751e51a1badab884696df526483d7072
  message: "Where is shipment ${input.number}?"
  data: { number: "${input.number}" }
  asks_back: nobody
input: { type: object, properties: { number: { type: string } }, required: [number] }
output:
  type: object
  properties: { number: { type: string }, status: { type: string }, day: { type: string, format: date } }
  required: [number, status, day]
```

The answer is put together out of everything that came: the fields of its data by their names, `text` for its words, and `files` for its files, when the `output` names them. Words that arrive in pieces are put together again. An action also needs its [check](package-format.md), which looks whether the thing has really happened: that the other agent says so is no proof. The whole example, with an agent that asks in its own words, is [`parcels`](../../packages/agent-spec/fixtures/v1/parcels). Both kits write it too: `call: { skill: … }` in TypeScript and `call.skill(…)` in Python.

### When it asks something back

"Which shipment is it?" can come before the answer. `asks_back` says who answers:

| `asks_back` | Who answers |
| --- | --- |
| `agent` | The agent of ours that asked. It hears the question as the answer to its call, and calls the same tool again with `answers_question`. This holds for a read when nothing is written. In a step of a workflow no agent asks, so a person answers |
| `person` | A person, in the inbox: whoever the work is done for, or else the operators. For an action this holds when nothing is written, and an agent cannot answer for it, because nobody would have approved its words |
| `nobody` | The task is given up, and the call is refused |

The answer goes into the same task over there. After ten questions the task is given up.

## Tasks that take days

When the other agent is not done after `seconds`, the line is closed and the run waits. Nothing is held meanwhile: no line, no place in a queue, no program. The Runtime can be restarted. The run goes on when the other agent calls, or when the Runtime asks how the task stands: after 5 seconds, then less and less often, at last every five minutes.

- The page of the run says "Waits for", with the name of the agent and until when.
- After `days`, or when somebody ends the run, the task is given up over there too.
- When the connection or the run is stopped, nobody asks how the task stands until it is let go.
- When nobody answers for about an hour, the operators hear of it on the page of the problems.
- A second run, a restart or a program that was killed never sends the same order twice: a text is written down before it leaves, and its number goes along. Where the other side does not know such numbers and the answer to an order is lost, nobody can say whether it arrived. Then the run stops at it, and [a person looks](console.md#a-result-that-nobody-knows).

Files that come with an answer are taken in as those of people are, with the scan for viruses ([files.md](files.md)). A file that only has an address is fetched when it lies on the host of the agent. A file that cannot be taken is left out, and the answer says so. One answer has at most 10 MB, with the files in it; a longer one is refused before it is read to its end.

## When the card changes

The digest holds the name and the description of the agent, its version, and of the skill the name, the description, its words, examples and kinds of content. When the card says something else, the next call is refused with `tool_changed` before anything is sent, and the entry stands on the page **Changed tools** with the old text beside the new one. The owner of the read or the action reads it there and says yes, or a new version of the package names the new digest. The Runtime also looks once an hour by itself. An order reads the card anew each time, a question at most a minute later.

## Try a connection

```sh
# freight.yaml: kind: a2a, settings: …, secret: { env: FREIGHT_SECRET }
bun run apps/agent-runtime/src/main.ts try-read --connection freight.yaml
bun run apps/agent-runtime/src/main.ts try-read --connection freight.yaml --skill find-shipment
bun run apps/agent-runtime/src/main.ts try-read --connection freight.yaml --read parcels/ontology/reads/get-shipment.yaml --input '{"number":"88213"}'
```

The first one names the skills of the card with their digests, what the settings say of each, and whether the signature is right. The second one shows everything about one skill. The third one asks: that begins a task over there. `try-read` keeps nothing, so a task that takes longer than `seconds` is given up.

On your machine, `bun run agents:dev` starts a [made-up freight agent](made-up-apps.md#a2a-the-agent-of-another-company-and-an-assistant-that-asks-ours) that refuses what the protocol refuses, and can be told to ask back, to need days, to break off or to lie. The [local stack](local-stack.md#an-agent-that-asks-the-agent-of-another-company) says how to ask it from a run in five minutes.

For [tests of a package](tests.md), each test gets an agent of its own that begins with what the test says:

```yaml
connections:
  freight:
    kind: a2a
    settings:
      url: "http://127.0.0.1:4154/freight.partner.test/.well-known/agent-card.json"
      sign_in: { header: X-Freight-Key }
      skills: { find-shipment: reads, change-delivery-day: changes }
    secret: { env: FREIGHT_KEY }
    # each question makes a task there, so tasks and orders are no change that a test has to expect
    test: { worlds: "http://127.0.0.1:4154/_dev/worlds", system: a2a, leaveOut: [agent.tasks, agent.orders] }
```

```yaml
# tests/another-day.yaml
start:
  freight:
    card: { sign_in: key }                                            # what the commands of the made-up agent take
    shipments: [{ number: "88213", status: on the way }]
    next: [{ way: asks, contains: shipment 88213 }]                   # it asks something back about this shipment
answers: [{ step: order, value: { answer: Austria } }]             # what the operator says to it
```

What another agent asks back goes to the operators when a step of the workflow has asked it, and the test answers in their name.

## Which version of the protocol

The Runtime speaks 1.0, and 0.3 with an agent that knows only that, over JSON-RPC and over HTTP with JSON. The third way, gRPC, is not spoken: an agent that offers nothing else is refused with that reason. The card says which way is taken, and the first one on it that the Runtime knows is used. An agent that requires an extension of the protocol is refused with its name.

It was tried with made-up agents, and with small ones that were made with the protocol's own kits: JavaScript 1.3, and Python 0.3, 1.0 and 1.4. Nobody has tried it yet with an agent that another company runs.

## Behind it

| Table | What it holds |
| --- | --- |
| `a2a_talks` | One row for each task: which run, which skill, where it stands, when to look next. Never what was said |
| `a2a_waits` | Which run waits for which answer |
| `a2a_texts` | When texts left, for `a_minute` |

The events `other_agent.told`, `other_agent.answered` and `file.came` of the [record](record.md) hold the exchange, and are deleted with the personal data of the case.
