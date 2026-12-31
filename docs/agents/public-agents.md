# An agent for people without an account

A customer asks on the website of a shop: "Where is my order?" That person has no account, and never will have one. An agent can be made for them. The package says what everybody may see and what needs a proof first, and an administrator of the area opens the agent and says where.

> The format and its checks are here (TLK-2, [#2177](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2177)). A Runtime that opens such an agent follows in the same task. Until then nobody without an account reaches one.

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
- **It has no team, no memory, no computer and no files,** and no person looks at an answer before it goes out. What one visitor says never reaches another one.

### Something about a person needs a proof

A result that says something about a person is for that person only. `proof` says how they show who they are, before the agent or they see one word of it:

| `proof` | What the person does | Good for |
| --- | --- | --- |
| `{ email: email }` | A code goes to the address in this field of the result. The person types it in. | An order, a contract, a booking |
| `{ number: customerNumber, asks: { en: Your customer number } }` | The person types in a number, and it is compared with this field of the result. | Systems without an address |

The field is one of the `output` of the read. `customer.email` names one inside another. It has to be `required`, or nobody could ever see the result. A read that gives a list has no proof, because what is in a list can belong to several people: make a read that gives one thing with the address of its person.

The check asks for a proof when the [business map](business-map.md) marks a field of the result as `personal`, and when a read does not say which `object` it gives. A field whose name sounds like a person, such as `phone`, gets a warning.

### What a visitor reads

`texts` has the words in English, in German or in both. The window takes the language of the page around it. The agent itself answers in the language in which somebody writes.

| Field | Where it stands |
| --- | --- |
| `name` | On top of the window |
| `greeting` | The first words |
| `data` | Before the first word is written: who reads it, and how long it is kept |
| `questions` | Up to four, to begin with |
| `closed` | When the budget of the day is used up |
| `other_way` | How people reach the company when the agent is away or closed |

### Handing over to a person

`hand_over` names a workflow of the package. Somebody who wants a person writes a message and says how to reach them, and one case of this workflow begins. What the case does is up to the workflow: ask somebody of the help desk, write into a channel of the company, or book something after an approval. `contact`, `message` and `talk` are fields of its input, all of them free texts. With `talk` the case also gets what was said before.

## What the check refuses

[Agents that people talk with](checks.md#agents-that-people-talk-with) lists every code with an example. In short: `PUBLIC_FOR_OTHERS`, `PUBLIC_HAS_MORE`, `PUBLIC_TOOL`, `PUBLIC_WITHOUT_PROOF`, `PUBLIC_PROOF`, `PUBLIC_HAND_OVER` and `VISITOR_DECIDES` are errors, `PUBLIC_MAYBE_PERSONAL` and `PUBLIC_WORDS_MISSING` are warnings.

## In code

`visitors.public(…)` of the [kit for Python](../../sdks/python/README.md) and `chat.public` of the [kit for TypeScript](kit-typescript.md) write the same. The example is `packages/agent-spec/fixtures/v1/lamp-help`.
