# Checks for programs: a program with a model of its own asks before and after

Your company has a chat on its web page, an assistant in another program, or an agent that somebody else has built. It talks with a model of its own, and it stays as
it is. With this page it asks the [Runtime](runtime.md) before a text goes to its model, and again before the answer goes to a person or a tool. The Runtime looks with the same checks and
the same rules as for its own agents: personal data, hidden orders, words that hurt, [allowed topics](only-these-topics.md), the [rules](content-rules.md) of the organization
and of the area, the [servers](content-checks.md#a-check-from-outside) that your company has. It says: go on, go on with a changed text, ask a person first, or stop.

**What it does not do.** It never calls your model, and it never does what a tool does. And it cannot make a program ask: a program that does not ask is not checked.
When the Runtime should hold what a program *does* in your business systems, whatever that program forgets, let it work through the [open door](open-door.md).

It needs the parts `organization_rules` and `settings` of the area ([runtime.md](runtime.md#new-parts-of-an-area)). Nothing is there until an administrator has written a policy.

## In ten minutes

1. **Write a policy.** In the Console, open **For programs**, then **Guardrails as a service**, and press **New policy**. Give it a short name such as `shop`, because the program writes this name into its
   requests. Choose what is hidden and what is refused, and keep it.
2. **Make a key.** Under **People and keys**, make an access key with the role **Program with its own model**. Choose the policies it may name. It can do nothing else: it sees no run, no
   agent and no other page.
3. **Take the code.** The card **How a program asks** on the same page has the ready request in cURL, Python, TypeScript, Java and C#, with your area and your policy in it. **Try it**
   sends it as you, and shows what comes back.

```sh
curl -sS -X POST "$NEXGILE_RUNTIME/api/v1/areas/finance/guard" \
  -H "Authorization: Bearer $NEXGILE_ACCESS_KEY" -H "Content-Type: application/json" \
  -d '{"kind": "prompt", "policies": ["shop"], "talk": "chat-7", "text": "My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?"}'
```

```json
{
  "result": "changed",
  "text": "My name is [person 1 kfzqt], IBAN [iban 1 kfzqt]. Where is my money?",
  "found": [
    { "what": "value", "kind": "name", "name": null, "rule": "hide", "severity": "medium", "count": 1, "at": ["/text"] },
    { "what": "value", "kind": "iban", "name": null, "rule": "hide", "severity": "high", "count": 1, "at": ["/text"] }
  ],
  "says": null, "ask": null, "map": "map_0f3c…", "policies": ["shop@4"], "call": "0199f0c1-…"
}
```

The [client libraries](program-libraries.md#checks-for-a-model-of-your-own) do the same in one line: `area.guard("shop").prompt(text, talk="chat-7")`.

## The four questions

A turn of a talk has four places at which something can go wrong. Ask at each of them, in this order:

| `kind` | When | What you send | What it looks for |
| --- | --- | --- | --- |
| `prompt` | Before the model reads it | `text`, or `messages` with the whole talk (at most 200) | Everything that holds for what a person sends and for what goes to a model. A message with the role `tool` is judged like something from outside |
| `tool_call` | The model wants to call a tool, and it has not been called | `tool: { name, values }` | The [rules for tools](#rules-for-tools), and what holds for a value that leaves. The signs in the values become the true ones |
| `tool_answer` | The tool has answered, and the model has not read it | `tool: { name, answer }`, or `text` | Hidden orders and personal data, as for everything that comes from outside |
| `reply` | Before a person reads it | `text`, and `"restore": true` | What the model may not say. With `restore`, the signs become the true values again. The libraries send it by themselves |

`answer` and `values` can be any JSON: it comes back in the same form, with only the texts changed that had to be.

## What comes back

| `result` | What your program does |
| --- | --- |
| `go_on` | Goes on. Nothing had to change |
| `changed` | Goes on **with what stands in the answer**, in `text`, `messages` or `tool`, and not with its own |
| `ask_a_person` | Shows the question in `ask` to a person. [How they say yes](#a-person-says-yes) |
| `blocked` | Does not go on. `says` is a sentence for the user: yours from the policy, or one of ours in English or German |

- **`found`** names each thing once: what it is, the rule that decided, how severe it is, how often it was there, and the first ten places as JSON Pointers (`/messages/3/text`, `/tool/values/to/iban`).
  It never has the words that were found.
- **`gaps`** names what nobody could look at, such as a picture inside of a text.
- **`only`**: the person wants two things, and only one of them is an [allowed topic](only-these-topics.md). Let the model answer the subjects in it, and show `says` with its answer.
- **`policies`** has the versions that were asked, and **`call`** the number in the [record](#what-is-written-down).

An answer other than 200 says that **nothing was looked at**. Do not take it for a yes:

| | Why | What to do |
| --- | --- | --- |
| 400 `policy` | The area has no policy of this name, or no such version | Write the name as the page has it |
| 400 `ticket` | The yes belongs to another request, or it is older than a day | Ask without it |
| 403 | The key may not name this policy | An administrator changes the key |
| 404 `map_ended` | The map of the talk is gone, because its time is over | Ask without it. The signs of before stand for nothing any more |
| 413 | More than 500,000 characters in one request, or more than 10,000 hidden values in one talk | Send less, or begin a new talk |
| 429 | Too many requests in this minute, or `money`: the money of the day for questions to a model is spent | `Retry-After` says how long to wait |
| 503 | A server that has to look first does not answer, and the rules say that nothing goes on without it | Wait `Retry-After` seconds. The libraries do it by themselves |

What happens while the Runtime itself is away is **your program's decision**, because then nobody answers it. The libraries raise an error, so nothing goes on. A program that has to go on says so on purpose:
`area.guard("shop", when_away=write_it_down)`. Then each text that nobody has looked at goes through this function of yours, and its answer has the gap `not_checked`.

## Policies

A policy is a setting of the area with a name of its own, `guards.<name>`, so it has versions, a reason for each of them, and [a second administrator](area-settings.md#change-agree-go-back) where a change makes it looser. It stands
in no settings file. The page writes it for you, or as text:

```json
{
  "title": "Shop chat",
  "rules": {
    "data": [{ "kinds": ["name", "email", "iban"], "then": "hide" }],
    "orders_wait": true,
    "only_topics": { "topics": [{ "name": "Orders and parcels", "about": "Where a parcel is, and what was ordered." }] }
  },
  "tools": [
    { "tool": "pay", "value": "amount", "moreThan": "1000", "then": "ask", "reason": "More than 1,000 EUR." },
    { "tool": "fetch*", "value": "url", "notTo": ["*.acme.example"], "then": "refuse" }
  ],
  "map": { "kept": "here", "minutes": 1440 },
  "says": "I cannot help you with this here. Please write to our office.",
  "perMinute": 600,
  "usdPerDay": "10"
}
```

| Field | What it says |
| --- | --- |
| `rules` | [Content rules](content-rules.md) in the words of a package. **They can only add**: what the organization and the area ask holds for every program, and the strictest rule wins |
| `tools` | Up to 100 [rules for tools](#rules-for-tools) |
| `map` | [Where the hidden values are kept](#hidden-values-and-their-map), and how long |
| `says` | What the user reads when a text is blocked |
| `perMinute` | So many requests with this policy from one key in a minute |
| `usdPerDay` | The most that questions to a model may cost in a day, for all requests with this policy. Only topics ask one. Without it 10 US dollars. Requests that are under way at the same moment are not counted yet, so a day can end a little above it |

An area has up to 50 policies. **A request names one to ten of them, and all of them hold together**: `["shop", "finance"]`. Of two rules for the same thing the stricter one wins, and of two ways to keep a map the one that
keeps less.

**Versions.** Each change makes the next version, and a request that names `shop` always gets the newest one, within five seconds. `shop@3` names the third one: for a program that was tested with it. An old version keeps its
own rules, and the rules of the area and of the organization hold beside it as they are today.

## Rules for tools

A rule names a tool, a value in the call, and what makes it hold:

| Field | What it says |
| --- | --- |
| `tool` | The name of the tool. With a `*` at the end each name that begins so, and `*` alone is every tool |
| `value` | The value, such as `amount`, `to.iban`, or `items.price` for the price of each item. Left out, `to` and `notTo` look at every value of the call |
| `moreThan`, `lessThan` | A number, in quotes. `"4.800,00"`, `4800` and `"4800 EUR"` are all read. What can be read in two ways holds when one of them does, and what is no number at all is held |
| `is`, `isNot` | A list. Small and large letters are the same, and spaces inside of an IBAN do not count |
| `to`, `notTo` | Servers of web addresses and of email: `evil.example`, `*.acme.example` for all below it, `inside` for every place inside of a network, such as `10.0.0.1`, `localhost` and `169.254.169.254` in each way to write it |
| `then` | `note` (only written down), `ask` (a person), or `refuse` |
| `reason` | The words of the question to a person. Without it the Runtime says which value holds, in English or German |

One of the conditions stands in a rule. A rule without any holds each call of this tool: `{ "tool": "delete*", "then": "refuse" }`.
A value that is missing, `null` or empty is compared with nothing: where a tool takes the whole invoice when no amount is given, hold each call of it.

A sign that nobody sees, such as a space without a width, helps nobody around a rule: an amount of 9000 with one in its middle is more than 1,000, and an IBAN with one is the same IBAN. Where a rule names what is allowed (`isNot`), the value has to be written without one.

The values are judged **with the true values in them**, not with the signs. So a rule for an IBAN works also when the model has only seen `[iban 1 kfzqt]`.

After something in the talk has looked like an [order from outside](content-checks.md#marks-for-hidden-orders), the next call of a tool asks a person, as with an agent of ours. Write `"onlyReads": true` into the call of a tool that changes nothing, as in `"tool": { "name": "search", "values": { … }, "onlyReads": true }`: then it goes on.
The Runtime cannot check that, so do not write it for a tool that sends something.

## Hidden values and their map

A hidden value comes back as a sign, such as `[iban 1 kfzqt]`. The letters at its end belong to the talk, so nobody can write a sign that means something. The same value has the same sign in the whole talk, so the model can still say "the same account as before". A name of several words that one message gives away (`My name is Summer Rain.`) is hidden in all of them, also where nothing says that it is a name (`Summer Rain, 4 pieces`). The **map** says what each sign stands for. It is needed again at
each `tool_call` and `reply`, so a program has to say which talk it is in. There are two ways, and one of them is enough:

- **`talk`**: the number that your program has for the talk anyway, up to 200 characters. This is the easy way. It is not kept as you write it, only in a form that finds it again.
- **`map`**: what the answer before gave. Send always the newest one.

Where the values are is a choice of the policy, `map.kept`:

| | |
| --- | --- |
| `here` | With us, locked, under a number, for as many `minutes` as the policy says: from the last request of the talk on, and at most 30 days. Then they are deleted. A day when nothing is written |
| `program` | **Nothing stays here.** The answer gives the map to your program as a locked text, and only the Runtime can open it. `talk` does not work then. It grows with the talk, and it holds as long as `minutes` says. When two requests with the same map run at once, each gives a map of its own back: ask one after the other |
| `nowhere` | Nobody can put anything back. The signs stay in the text |

A map belongs to the key that has made it. Another key, also one of the same area, gets the answer 404, the same as for a map that has never been there. **Passwords and keys are never kept**: they stay a sign for ever. A model that writes a sign a little differently, such as `[Iban 1]` without the letters, is understood where only one value can be meant.

In a `tool_call` the true values stand again by themselves, and in a `reply` with `"restore": true`. Without it the signs stay in the text, for a program that puts the values back at the very end.

To put values back without a check, for a text that was looked at already, there is `POST /api/v1/areas/{area}/guard/restore` with `policies` and with `text` or `value`. A sign that stands for nothing is named in `notPutBack` and stays as it is. A number
comes back the way that it is written without spaces.

## A reply that is still being written

A reader does not want to wait for the last word. Ask with `"isBeginning": true` and **everything that the model has written so far**, as often as you like. The answer has only what may be shown already, in `text`:
whole words, or whole sentences where a rule needs the sentence, such as one for names or for words that hurt. `settled` says how many characters of yours they are. Show the text of the answer in the place of the one before it. When the model is done, ask once more without `isBeginning`: this one also has what stands after
the last sentence, and only it is judged as a whole.

`blocked` in the middle ends the reply: take away what stands there, and show `says`.

## A person says yes

`ask_a_person` has a question and a ticket:

```json
{ "result": "ask_a_person", "ask": { "question": "More than 1,000 EUR.", "ticket": "ask.…", "until": "2027-01-13T10:12:00Z" } }
```

Show the question with the call to somebody who may decide. After their yes, send **the same request again**, with `"yes": { "ticket": "ask.…", "by": "clerk-17" }`. The answer is then `go_on` or `changed`. The ticket holds for a day, for this request
alone, and for the key that has asked: with another amount, it asks anew. What is *refused* cannot be allowed by anybody.

`by` is the number or the short name that your program has for the person. It stands in the record, so write no address of email. **Who the person is and whether they may decide, only your program knows.** Where the
Runtime has to know it, use a real [approval](approvals.md): that needs an agent of a package or the [open door](open-door.md).

## In front of any model, without a change in the program

Many programs can only talk with a model that has the interface of OpenAI, and nobody wants to change them. For these there is
[one small program](../../sdks/clients/typescript/examples/in-front-of-a-model.mjs) that stands in between. Your program gets its address in the place of that of the model, and notices nothing else:

```sh
npm install @nexgile/runtime
MODEL=https://models.acme.example/v1 NEXGILE_RUNTIME=https://agents.acme.example NEXGILE_ACCESS_KEY=nxg_… \
  AREA=finance POLICIES=shop node in-front-of-a-model.mjs          # listens on http://127.0.0.1:8787/v1
```

It asks before the model reads the messages, for each call of a tool that the model wants, and before the reply goes back, also while it is being written. What the model may not get comes back as a normal answer of the
model with the sentence for the user. It is an example, and yours to change. Read these before you use it:

- **It knows no person.** A question to a person ends the call with the question as the answer.
- **It lets through only what it knows**: `/chat/completions` with texts and tools. A field that it does not know, such as `user`, is left out. A picture or a sound is refused with 400, because nobody can look at it.
- **Whoever reaches it uses your key.** It listens on this machine only. Put it beside the program, not into the open network.
- The key of the model comes from your program and is handed on. It is written down nowhere.

## What is written down

For each request one row: when, which key, the kind, the policies with their versions, the result, what was found by kind, rule and number, how many characters, how long it took, who said yes, and what a model has cost.
**No text, no value and no word of what was found.** The name of the talk is not there either.

In the Console, **Content rules** has the section **Programs with a model of their own**: how many requests, what was found and how long it took, today and in the last 7 or 30 days, for each program. **Each call** shows the single rows. The rows stay
for 30 days, and the sums for 400. The name of a person who has tried a policy is only shown to auditors and administrators.

An answer goes out only after its row is written. While the database is away there is no answer, so nothing goes on without a row.

[A stop](stops.md) of the area stops these requests too: each one is `blocked`.

## For the person who runs the Runtime

- **Where it runs.** In the same process, with no part of its own to start. Every copy answers every request, also in the middle of a talk.
- **How quick.** An answer to a text of 2,000 characters takes 10 ms, and 17 ms for 95 of 100, with one processor for the Runtime and PostgreSQL together. The same processor gives 119 answers in a second when 16 programs ask at once, and two processors about 160. Measure yours with
  `scripts/measure-guard.ts` in `apps/agent-runtime`. For topics a model is asked, and then an answer takes as long as this model needs.
- **Limits.** One key has 6,000 requests in a minute, or fewer as its key or a policy says. Each copy of the Runtime counts for itself, so three copies let up to three times as many through.
- **What it keeps.** `guard_maps` (locked with the [key of the Runtime](runtime.md)), `guard_calls`, `guard_days` and `guard_day_finds`, each closed by area ([database.md](database.md)). Once a minute it deletes what is too old.
  A map is in the backup of the database like everything else: a policy with `program` keeps nothing here.
- **What it says in the log.** `guard_too_many_requests` once a minute for a key above its limit, and `guard_cleaned`. Never a text.
- **Rights.** Policies are changed by administrators, and read by builders, operators, auditors and administrators. Builders, operators and administrators can also ask, to try one. A key with the role `guard` can ask and see its own policies, and nothing else.
- **Studio** has the same code on its page **For programs**, behind the switch `studio.gaps.opn`.

## The routes

| | |
| --- | --- |
| `POST /api/v1/areas/{area}/guard` | The four questions |
| `POST /api/v1/areas/{area}/guard/restore` | Puts values back, and looks at nothing |
| `GET /api/v1/areas/{area}/guard/policies` | The policies in their newest version. A key sees those that it may name |
| `GET /api/v1/areas/{area}/guard/policies/{policy}` | One policy with all of its versions |
| `GET /api/v1/areas/{area}/guard/use` | The sums of the last days, by program and by what was found |
| `GET /api/v1/areas/{area}/guard/calls` | The single requests |

A policy is changed with the routes of the [settings of the area](area-settings.md): `PUT /api/v1/areas/{area}/settings/guards.shop`.
