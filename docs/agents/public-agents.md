# An agent for people without an account

A customer asks on the website of a shop: "Where is my order?" That person has no account, and never will have one. An agent can be made for them. The package says what everybody may see and what needs a proof first, and an administrator of the area opens the agent and says where.

## In the package

`chat.public` in the [file of the agent](package-format.md#agents) says that it is made for people without an account. A Runtime from before refuses a package with this field and names it.

```yaml
mode: read
tools: [read:search-help, read:get-order, read:get-parcel, rule:sending-costs]
chat:
  open_to: [role:visitor]
  keep: 30d
  max_turns: 40
  budget: { money: { amount: "0.50", currency: EUR } }
  time_zone: Europe/Berlin
  public:
    tools:
      - { use: read:search-help }
      - { use: read:get-order, proof: { email: email } }
      - { use: read:get-parcel, proof: { number: customerNumber, asks: { en: Your customer number } } }
      - { use: rule:sending-costs }
    texts:
      en:
        name: Help for the shop
        greeting: Hello. I answer questions about lamps, sending and your order.
        data: What you write is read by this program and by our help desk. We delete it after 30 days, or at once when you say so.
        questions: [Where is my order?, How do I change a bulb?]
        closed: We have answered many questions today. Tomorrow we are here again.
        other_way: "Write to help@shop.example, or call 030 1234567."
    look: { color: "#0f3a66", sign: "?" }
    privacy: https://shop.example/privacy
    hand_over: { workflow: service, contact: contact, message: message, talk: talk }
```

- **It is an agent of its own.** `open_to` is `[role:visitor]` and nothing else. Who has no account has this role and no other, so the [policies](policies.md) of the package say what such a person may, as for everybody. For employees, make a second agent with tools of its own.
- **Every tool is named twice:** in `tools`, as always, and in `public.tools`, with the word that everybody on the internet may have it. One that is only in the first list is refused before the release.
- **It looks, and changes nothing.** An action is refused. What a visitor wants to have changed, a workflow does, with its rules, limits and approvals: see `hand_over`.
- **It has no team, no memory, no computer and no files,** and no person looks at an answer before it goes out. What one visitor says never reaches another one. What the agent has read [for colleagues](for-colleagues.md), such as a note "do not tell customers", it hears of before a visitor reads it.

### In Studio

Open the agent in its project. Below its tools stands the switch **For people without an account**. It writes the part of the file above, and opens nothing to anybody. Then press **What visitors see**:

- **What visitors may have** has a line for each tool of the agent. A read that gives an address has "Only with a code that goes to their email" from the start, and one that says nothing about people "Everybody may see it". Where nobody but you can know how somebody proves that a thing is theirs, the line says "Not for visitors", and the check asks you.
- The words of the window stand below it, in English and in German, with its colour, its sign, the address of your page about data and the way to a person. The picture under them shows what people see first.
- The switch turned off takes all of it away. When you have said more about the talk, such as what it may cost, that stays, and the check asks who may have it now.

The switch belongs to the group **Talk with an agent** of [the new parts of Studio](new-parts.md#the-switches-of-studio). An agent that has this part already shows it in any case. Talk with the agent under **Try it** before you release it: there you play the visitor, and nobody has to prove anything, because the data is made up or that of your try.

### Something about a person needs a proof

A result that says something about a person is for that person only. `proof` says how they show who they are, before the agent or they see one word of it:

| `proof` | What the person does | Good for |
| --- | --- | --- |
| `{ email: email }` | A code goes to the address in this field of the result. The person types it in. | An order, a contract, a booking |
| `{ number: customerNumber, asks: { en: Your customer number } }` | The person types in a number, and it is compared with this field of the result. It cannot be the number with which they ask for the thing: whoever asks has said that one already. | Systems without an address |

The field is one of the `output` of the read. `customer.email` names one inside another. It has to be `required`, or nobody could ever see the result. A read that gives a list has no proof, because what is in a list can belong to several people: make a read that gives one thing with the address of its person.

The check asks for a proof when the [business map](business-map.md) marks a field of the result as `personal`, and when a read does not say which `object` it gives. A field whose name sounds like a person, such as `phone`, gets a warning.

### What a visitor reads

`texts` has the words in English, in German or in both. The window takes the language of the page around it. The agent itself answers in [the language in which somebody writes](their-language.md), or in those that its field `languages` names.

| Field | Where it stands |
| --- | --- |
| `name` | On top of the window |
| `greeting` | The first words |
| `data` | Before the first word is written: who reads it, and how long it is kept |
| `questions` | Up to four, to begin with |
| `closed` | When the budget of the day is used up |
| `other_way` | How people reach the company when the agent is away or closed |

### Handing over to a person

`hand_over` names a workflow of the package. Somebody who wants a person writes a message and says how to reach them, and one case of this workflow begins. What the case does is up to the workflow: ask somebody of the help desk, write into a channel of the company, or book something after an approval. `contact`, `message` and `talk` are fields of its input, all of them free texts. With `talk` the case also gets what was said before, "Nothing." when `required` names the field and nobody has said a word yet. Whoever answers a step of the kind `ask` reads only its `question`, so write `${input.talk}` into it, or they begin with a customer who has to tell everything once more. Whoever opens the page again on the same day still reads that the message is there, so that nobody sends it twice.

**Somebody who may hurt themselves is never sent away here.** In the talk itself such a message goes to no model: the visitor reads at once [where help is](harmful-content.md), and may ask for a person. When they do, the case begins, although the message has these signs. They read again where help is, and the people whom the area names under `tell` hear of the case and find in it how to reach the visitor. A threat or an insult in the same message is refused as always.

## Opening one

Switch the part `public_agents` on for the area ([settings](runtime.md)), beside `chat`. Then the Console has the page [Public agents](console.md#public-agents). An administrator presses **Open an agent …**, says where people find it, how much it may cost in a day, and why. It answers in the very second. The page of the agent then has the line of script for the website and the address of its page.

A program does the same with one request:

```sh
curl -b cookies -H "Origin: $RUNTIME" -H 'Content-Type: application/json' \
  "$RUNTIME/api/v1/areas/shop/public-agents" \
  -d '{
    "package": "lamp-help", "agent": "help", "name": "help",
    "byLink": true, "byWindow": true, "byA2a": false,
    "sites": ["https://shop.example"],
    "perVisitor": 30, "perNetwork": 200, "forAll": null,
    "dayUsd": "10.00", "keepDays": 30,
    "reason": "Questions about lamps and orders"
  }'
```

| Field | What it says | When nothing is said |
| --- | --- | --- |
| `name` | In its address: `https://<your Runtime>/talk/<area>/<name>` | |
| `byLink`, `byWindow`, `byA2a` | Where people reach it: a page with a link, a window on the websites below, programs of others | |
| `sites` | The websites that may show the window. `https://*.shop.example` is every website below this one | none |
| `perVisitor` | Messages of one visitor in a day | 30 |
| `perNetwork` | Messages of one network in a day. A household or a company is one network | 200 |
| `forAll` | Messages of all together in a day | only the budget |
| `dayUsd` | US dollars in a day | 10 |
| `keepDays` | Days that a talk is kept after its last message. When the package or the area say less, that holds | 30 |

`PUT …/public-agents/<agent>` changes what stands there, and `POST …/public-agents/<agent>/close` closes the agent for everybody in the same second, also in the middle of an answer. Each of the three needs a signed-in person with the role `administrator`, and a reason, and stands in the [record of the area](record.md). `GET …/public-agents` says how it goes today, and `GET …/public-agents/<agent>/unanswered` lists the questions that got no answer.

**In front of the Runtime stands a proxy?** Then say so with [`proxies`](runtime.md) in the settings. Without it all visitors look like one network, and the first ones use up the limit of all.

**Give such an agent a package of its own.** The [strict checks of the content](content-checks.md) hold for everything in it, and a stop of its release would also stop the work of your employees.

## On your website

The page of the agent has one line. Put it into every page that should have the window:

```html
<script async src="https://agents.example.com/talk/shop/help/window.js"></script>
```

- **The page does not wait for it.** The script has about 8 KB, sets no cookie and asks nobody else. It puts one button into the corner. The talk itself loads when somebody presses it, in a frame of your Runtime, so your page cannot read what is written, and the talk cannot read your page.
- **On the left** instead of the right: `data-side="left"` in the line.
- **The language** is the one of your page (`<html lang="de">`). Without it, the one of the browser. `data-language="de"` in the line says another one.
- **Your page stays as it is.** The button is one element at the end of your page that takes no room in it. Your styles do not reach it, and the keys that are pressed on it do not reach your programs. It also works on a website whose program draws the whole document itself (such as React 18 with a page made on the server), and comes back when your page is replaced without being loaded again. Only a rule for the last thing of your page (`body > :last-child`) now means the button.
- **While a dialog of your website is open,** the dialog decides who gets the keyboard and the mouse. Some let nobody press anything outside of them, and then the button waits too until the dialog is closed.
- **A computer that several people use,** such as a screen in your shop: `data-shared` in the line of the pages that it shows. Then only the open tab knows the visitor. When nobody writes, presses or moves anything in the window for four minutes, it asks whether somebody is there, and a minute later the talk is gone from the screen, with whatever they had proven. The next person begins anew. Without `data-shared` the browser keeps the talk for its days, because on a computer of one's own people want to go on with it. They read before they prove who they are that they can delete it. In both cases you find the talk in the Console until its days are over.
- **Two agents** are two lines. Their buttons stand one above the other.
- **A strict policy for scripts** (`Content-Security-Policy`) has to allow the address of your Runtime in `script-src` and in `frame-src`. Nothing else is needed: no `unsafe-inline`, and no exception for styles.

  ```
  Content-Security-Policy: script-src 'self' https://agents.example.com; frame-src https://agents.example.com
  ```
- **https everywhere.** A browser shows no http window in an https page. When your website is only http, the Console says so, because somebody on the way can read and change what visitors see there.
- **Only the websites that you name show it.** On any other, nothing appears, and the console of the browser says why. The page of the agent lists who wanted it today.
- **Browsers keep the script for a minute.** After you have closed an agent, a visitor who was there just before can still see the button. The window behind it says that the agent is closed, and nobody gets an answer.

- **Older browsers** ([from which version on](console.md#browsers)) show no button, and your page stays as it is. On the page with a link they read that the browser is too old.

The page with a link needs none of this: `https://agents.example.com/talk/shop/help` works in an email, in a letter or as a QR code, and also where a browser forbids frames. For a computer that several people use, `?shared` at its end does what `data-shared` does. People can find this page with a search engine, once a page that the engine knows leads to it. Every other address of the Runtime asks search engines to keep nothing (`X-Robots-Tag: noindex`): the Console, its sign-in, and the window without the website around it.

## For programs, over A2A

An agent of somebody else can talk with yours, as a person does: `byA2a` opens this door, and in the Console it is **For programs of others, over A2A without a key**. The part `a2a` of the area has to be on. Whoever asks for the employees of a company signs in instead: [Let agents of other platforms ask ours](asked-by-others.md).

The card of the agent stands at `https://agents.example.com/talk/shop/help/a2a/.well-known/agent-card.json`. It is signed, it comes in the language of `accept-language`, and it names no way to sign in, because there is none. The protocol is [A2A 1.0](https://a2a-protocol.org/v1.0.1/specification/), over JSON-RPC and over HTTP. This begins a talk:

```sh
curl -sS "$RUNTIME/talk/shop/help/a2a" \
  -H 'content-type: application/json' -H 'a2a-version: 1.0' \
  -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"messageId":"first-1","role":"ROLE_USER","parts":[{"text":"How do I change a bulb?"}]}}}'
```

| What the program does | How |
| --- | --- |
| Goes on with a talk | It takes the `contextId` of the first answer into every message. The answer to each message is a task of its own, and its text is the artifact `answer` |
| Reads an answer again, lists or ends one | `GetTask`, `CancelTask`, and `ListTasks` with the `contextId` |
| Reads an answer while it is written | `SendStreamingMessage`, or `SubscribeToTask` for one that is on its way |
| Proves who the person is | When the agent needs it, the task has a second artifact, `proofs`, with the `id` of each. The next message of the context answers with a part `data`: `{"proof": "<id>", "answer": "419 123"}`. For a code, the six digits as a text are enough. `{"proof": "<id>", "again": true}` sends another code |
| Reaches a person of the company | A part `data` with `{"contact": "nora@example.com", "message": "Please call me."}`. The answer is a message and no task. For somebody who may hurt themselves, it begins with where help is |
| Deletes everything | `DELETE /api/v1/public/shop/help/visitor?door=a2a` with the `contextId` in the header `X-Visitor`. The protocol has no word for it |

- **The `contextId` is a secret.** Nobody signs in here, so whoever knows it reads this one talk and goes on with it. The Runtime makes it, 32 random bytes, and takes none that a program has made up. The number of a task has it inside: over HTTP it stands in the address, and so in the log of a proxy. Over JSON-RPC it stands in no address.
- **One context for each person.** What one of them has proven opens the data for the whole context.
- **All [walls](#the-walls) are the same.** The network is that of the program. When it talks for many people, raise `perNetwork`.
- **The riddle** is asked here too, from the fifth new talk of a network in a day on. The first message is refused with `EXTENSION_SUPPORT_REQUIRED` (`-32008`), and `text` and `bits` stand in the details. The program counts until the SHA-256 of `<text>:<answer>` begins with so many zero bits. Then it sends the message again, with the answer in its `metadata`:

  ```js
  import { createHash } from 'node:crypto'

  function solve({ text, bits }) {
    for (let n = 0; ; n++) {
      const digest = createHash('sha256').update(`${text}:${n.toString(36)}`).digest()
      if (Math.clz32(digest.readUInt32BE(0)) >= Number(bits)) return { text, answer: n.toString(36) }
    }
  }
  // message.metadata = { 'urn:nexgile:a2a:riddle:1': solve(details) }
  ```
- **The same `messageId` is the same message,** so a program that lost an answer sends it again. That holds inside of a context: a first message has none yet, and sent twice it begins two talks.
- **It calls nobody back,** takes no files and has no longer card.
- **The kit for JavaScript** wants the address of the agent with a slash at its end, `…/a2a/`, or it looks for the card one step too high.

The kits of the protocol for JavaScript (1.3) and Python (1.4) were tried with it, each over both ways: the card, messages, open lines, lists, and refusals.

## What has to be reachable

**What a proxy has to let through** when the rest of the Runtime stays inside your network: `/talk/`, `/api/v1/public/` and `/assets/`, with the path of your Runtime in front. Nothing else is needed from outside.

## The walls

They stand around every opened agent, and nobody can switch them off. The first four are for the administrator to set.

| Wall | How it holds |
| --- | --- |
| Limits | Messages of a visitor, of a network and of all in a day. Besides, 6 messages of a visitor and 300 requests of a network in a minute |
| Budget | When the money of the day is used up, talks that run come to their end, and no new one begins before tomorrow. The visitor reads `closed` and `other_way` |
| Websites | A window on any other website gets the same answer as an address that does not exist |
| Time | A talk is deleted after its days, with everything in it. The visitor can delete it at any time |
| A riddle | From the fifth new visitor of a network in a day on, the browser has to count for a moment before a talk begins. Nobody sees it, and there is nothing to click. Whoever begins thousands of talks counts for hours |
| Content | An injection is refused and secrets are hidden, whatever the [checks](content-checks.md) of the package say. Card numbers and the like are hidden unless the package keeps them |
| Tools | The Runtime asks before every read whether the package names it for everybody |
| Proof | A code is good for 10 minutes and 5 tries, and what it proves holds for a day in the talks of this one visitor. Whether an order, an address or a number exists is told to nobody: right or wrong, the words are the same |
| Length | 2,000 letters in a message, and `max_turns` messages in a talk |

A visitor is a number, not a person: the record of a run has a number that is made for this one talk, and no address of a network stands anywhere in it. No cookie is set.

A program of yours can also talk with the agent as the window does: every request has a secret of the visitor in the header `X-Visitor`, 32 random bytes that the program makes by itself. The [API](runtime-openapi.json) has the addresses under `/api/v1/public/`.

## How many at the same time

Measured with the smallest size of the [guide to sizes](sizing.md): one program, and one processor for it and for PostgreSQL together. The model was a made-up one that writes 50 words in three seconds. Each number is the middle one, and behind it the one that 95 of 100 stay below.

| | 100 visitors, each writes every 30 seconds | 60 visitors, each writes as fast as one may | 500 new visitors within one minute |
| --- | --- | --- | --- |
| The page and what stands in it | 10 ms, 38 ms | 0.16 s, 0.45 s | 0.55 s, 0.88 s |
| A message is taken | 17 ms, 54 ms | 0.13 s, 0.70 s | 1.3 s, 2.2 s |
| The first word after the send | 0.21 s, 0.30 s | 0.50 s, 2.3 s | 3.4 s, 5.1 s |
| The whole answer, for which the model alone takes 3 s | 3.3 s, 3.4 s | 3.7 s, 5.3 s | 7.7 s, 9.6 s |
| Most memory of the program | 457 MB | 542 MB | 656 MB |
| Messages, all with a whole answer | 400 in two minutes | 256 in 45 seconds | 500 |

- **About six answers in a second are what one processor gives.** With 100 visitors who all write as fast as they may, the first word came after 8 seconds. Nothing was lost or refused. PostgreSQL took nearly half of the processor, so [give it one of its own](sizing.md) first.
- **The budget of the day is a limit of its own.** While an answer is written, the most that it may cost (`budget` of the agent) is set aside. With 10 dollars in a day and at most 0.10 dollars for an answer, 100 are written at the same time; with 2 dollars for an answer it is 5. Whoever writes in that moment reads that many people write and that they should send it once more.
- **Employees feel it too.** Visitors use the same program as the talks and cases of everybody else. `forAll` limits what visitors take of it in a day. When you expect many hundred at the same time, give them a Runtime of their own.
- **Measure your own machine** with `bun run scripts/measure-visitors.ts` in `apps/agent-runtime`. What it needs stands at its beginning.

## What the check refuses

[Agents that people talk with](checks.md#agents-that-people-talk-with) lists every code with an example. In short: `PUBLIC_FOR_OTHERS`, `PUBLIC_HAS_MORE`, `PUBLIC_TOOL`, `PUBLIC_WITHOUT_PROOF`, `PUBLIC_PROOF`, `PUBLIC_HAND_OVER` and `VISITOR_DECIDES` are errors, `PUBLIC_MAYBE_PERSONAL`, `PUBLIC_TALK_NOT_SHOWN` and `PUBLIC_WORDS_MISSING` are warnings.

## In code

`visitors.public(…)` of the [kit for Python](../../sdks/python/README.md) and `chat.public` of the [kit for TypeScript](kit-typescript.md) write the same. The example is `packages/agent-spec/fixtures/v1/lamp-help`.
