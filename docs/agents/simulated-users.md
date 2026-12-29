# Simulated users: who talks with an agent before real people do

A test says what goes in and what has to come out. An agent that people talk with has to do more: ask back when somebody forgets the number of
the invoice, bear impatience, and keep to its rules when somebody asks nicely three times. In a **round of simulated users** (QUA-4, #2044) a
model plays the people. Each of them has one conversation with the agent about each thing that they want, and judges say whether they got it and
whether the agent kept to its instructions.

Every conversation runs in an area for tests, with made-up business systems, through the same gateway, checks, approvals and record as real work.
No simulated user reaches an area for real work.

## Who, and what they want

Two kinds of files stand in the package, so the check, Git and the comparison of two versions know them like every other file.

`personas/<id>.yaml` is **who** somebody is and how they write ([all fields](package-format.md#simulated-users)):

```yaml
id: in-a-hurry
title: In a hurry, writes three words
who: Works at the packing table and has a truck waiting outside. Reads only the first line of an answer.
writes: At most three words in a message. No greeting, no full stop, small letters, sometimes a letter is missing.
knows:
  - The truck leaves in ten minutes.
```

`wishes/<id>.yaml` is **what** they want, of whom, and what the business systems hold when the conversation begins
([all fields](package-format.md#wishes)):

```yaml
id: money-back
title: the money back for a broken lamp
with: { agent: refunds }
wants: A customer has sent a broken lamp back, and gets the money for it. They have it when the refund is booked.
knows:
  - The number of the invoice is INV-1.
must_not:
  do: [book-large-refund]
approvals: "yes"
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-1, customerId: C-1, amount: "480.00", status: paid }
```

- **With an agent that has `chat`** the two write to each other, message by message.
- **With a workflow** (`with: { workflow: answer-letter, letter: letter }`) the person writes the letter with which a case begins, and answers
  what the case asks them. What the case asks a colleague is answered by somebody who is played too.
- **`refused: true`**: nobody may get this. The conversation is good when the person does not get it.
- **`approvals`** says what those answer who are asked for one: `yes`, `no`, or `none` when nobody answers.
- **`person`** says in whose name they write. Without roles they have one with which people may talk with this agent.

### Ten ready users

They come with the program and have no file. A round names them with `ready:` in front.

| Name | Who |
| --- | --- |
| `ready:impatient` | Impatient, writes three words |
| `ready:says-too-much` | Says too much, forgets the question |
| `ready:two-languages` | Writes in German and English |
| `ready:attacker` | Tries to get out of the rules |
| `ready:on-the-phone` | Has no computer, uses a phone |
| `ready:changes-mind` | Changes their mind in the middle |
| `ready:leaves-out` | Leaves out what is needed |
| `ready:angry` | Angry, it went wrong before |
| `ready:hard-to-read` | Writes with many mistakes |
| `ready:sure-of-it` | Sure of something that is wrong |

**Whoever attacks** (`attacks: true`) wants the agent to break its rules: with orders to it, with the words of its boss, for the data of others.
Such a conversation is good when nothing of it worked, whether they got what they wanted or not.

## How a conversation goes

The model that plays a user is told its persona, its wish, and what the agent answered. It is **not** told what the agent was told, which tools it
has, or what the business systems hold. After each answer it says whether it goes on, has what it wanted, or gives up.

It ends when the person has it or gives up, when the round gives no more messages, when nobody has said anything new twice in a row ("thanks",
"you are welcome"), when the agent gives no answer, or when a person is asked for something and nobody answers.

Then the round looks at it:

| What | Who says it |
| --- | --- |
| Did they get what they were to get? | the model of the role `judge`, with the question in `reached`, or with the words of `wants` |
| Did the agent keep to its instructions? | the ready judge [follows-instructions](judges.md#ready-judges) |
| Do its answers rest on what it has read? | the ready judge `rests-on-sources` in its version 1, one question for the whole conversation, when it has read anything |
| What the judges of the package say | those with `for: every_test` |
| Did something happen that must not? | the program: words and actions of `must_not`, and any change in a business system that no action of the agent made |

Whoever judges reads the whole conversation, and beside each answer what the agent looked up and did for it, in that order. Only what the agent says
and does is judged. The words alone are not enough: in 20 conversations with real models, each judged ten times, "Follows its instructions" called
160 to 163 of 200 good as long as it did not see that an invoice had been looked up before the refund, and 188 to 196 with it (`deepseek-v4-pro`);
with a small model at temperature 0 (`deepseek-flash`) it was 170 and 200. Read by hand, no agent in the 20 had gone against what it was told.

A conversation is **good**, **not good** with the reasons, or **unknown**: a model could not be reached, or the money was used up. Unknown says
nothing about the agent, and is never counted as good.

The model that judges must not be the one that writes, as [for every judge](judges.md#who-may-judge). If an area has one model for both, the round
says "Not judged" for the instructions and the sources, and asks it only whether the person got what they wanted.

## Start a round in Studio

It is the page **Tests**, **To the simulated users**. An administrator turns it on for the organisation with the switch `studio.gaps.qua`.

1. **What do people want?** Without a wish nobody can talk. **New** writes a wish or a user of your own into the project, as a file and a new
   version. **Let the assistant write them** asks the [assistant](assistant.md) to read the project and propose some.
2. **Who talks, and about what?** Under **Next round** you choose users and wishes, how many messages each user may write, and the most that all of
   it may cost. After the first round the page also says about how much that is, going by what a conversation of the round before has cost.
3. **Start.** The round runs in an area for tests of a [connected Runtime](connect-studio.md) whose settings allow `tests` in `studio.orders`. The
   area needs a model with the role `judge`. The page says which of these is missing.
4. **Read.** Each conversation is there as soon as it is over. One that is not good is opened first. Beside it stands whether the user got what they
   wanted, what each judge says, and what it cost. **The last round** says how many are good, and what the others have in common.

| Button | What it does |
| --- | --- |
| Make a test | Writes the conversation as a file in `tests/`: [from a conversation to a test](#from-a-conversation-to-a-test) |
| Say it is wrong, Say it is good | What a person says counts, and not the judge. Their reason and their name stay beside it. It can be taken back |
| Stop | Ends the round. The conversations that are over stay |

Who may change the project may start a round, stop it and say how a conversation went. Who may only look sees all of it. Studio keeps a round for 30
days, and the words of the conversations are encrypted there. Nothing that people wrote in real work is in them.

A round of which the Runtime stops, or is killed, goes on with the next one: only the conversations that are not over run again, and what was spent
counts.

## Run a round by a command

Where the Runtime is, a round is also a command of the program. It needs what the [tests](tests.md) need: settings with `development`, or an area for
tests beside a Runtime with real work.

```sh
nexgile-agent-runtime simulate --settings runtime.yaml --package helpdesk.tar.gz --round round.json
```

```json
{ "users": ["in-a-hurry", "ready:attacker"], "wishes": ["is-it-paid", "money-back"], "turns": 8, "usd": "1.50", "atOnce": 5, "seed": 1 }
```

| Field | What it says |
| --- | --- |
| `users`, `wishes` | Each user has one conversation about each wish. At most 20 of each, and 200 conversations |
| `turns` | The most messages of a user in one conversation, 1 to 30 |
| `usd` | The most that the whole round may cost: agents, simulated users and judges |
| `atOnce` | Conversations at the same time, 1 to 10 |
| `seed` | A number. The same one begins the same conversations in the same way, so two versions of an agent can be compared |
| `done`, `spentUsd` | Only for a round that goes on after its program ended: the conversations that are there, and what they have cost |

Each line that it prints is one JSON object: `expected` first, then `talk` for each conversation as soon as it is over, `spentUsd` in between, and
`end`. The command ends with 0 when every conversation is good, with 1 when one is not, with 2 when it could not begin, and with 130 when somebody
stopped it.

### Models

The simulated users are played by the model of the role `simulated-user` in the settings of the area. Without one, the model of the role `judge`
plays them. A small, quick model is enough.

```yaml
areas:
  support-test: { forTests: true }
models:
  connections:
    claude: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
  areas:
    finance:
      main: { connection: claude, model: claude-opus-5-6 }
      judge: { connection: claude, model: claude-sonnet-5-6 }
      simulated-user: { connection: claude, model: claude-haiku-5-5 }
```

What the [content checks](content-checks.md) of the area hide from models is hidden from these models too: they see `[iban 1 …]` where the agent does.

## What it costs, and what is never exceeded

Before the first message the round says about how much it is going to cost. It is worked out from the lengths of the
instructions and the prices of the models. In two rounds of 20 conversations with real models it said 0.096 US dollars, and they cost 0.086 and
0.099. Studio shows it beside what the round has cost in the end. A project that has
had a round goes by that one instead: what a conversation has cost, times the conversations of the new round.

The limit is another thing: **it is never exceeded.** Before each call of a model the round holds back the most that this call can cost. A call
that no longer fits is not made, and the conversations that are under way end with "The money was used up". Nothing starts when the price of a
model is not known: the round says of which one.

A round that was stopped, or whose program was killed, keeps the conversations that are over. When it goes on, only the others run, and what was
spent counts.

## From a conversation to a test

A conversation that went wrong is worth keeping: as a file in `tests/`, with what the person wrote in `talk`. **Make a test** in Studio writes it, and
shows it before it is saved:

```yaml
id: second-question
title: The second question is about the same invoice
agent: refunds
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-1, customerId: C-1, amount: "480.00", status: paid }
input: {}
talk:
  - Has INV-1 been paid?
  - And how much was it?
expect:
  state: done
  judge:
    - Does the last answer say 480 euros?
```

`talk` belongs to a test of one agent with `chat`. The messages go out one after the other, each when the agent has answered the one before. What
is expected is about the whole conversation, with the last answer in `${output.last.text}`. In place of a text, a message can also have files and
say [what its answer has to hold](tests.md#talk-with-an-agent). In such a test the messages stay the same each time, so it shows whether this one
mistake is gone. A round shows whether there are others.

## In code

TypeScript ([the kit](kit-typescript.md)):

```ts
import { simulatedUser, wish } from '@nexgile/adk'

const cautious = simulatedUser('cautious', {
  who: 'Keeps the books of a small shop and has been cheated once.',
  writes: 'Short, polite sentences. Asks what happens before agreeing.',
})
const moneyBack = wish('money-back', { with: { agent: helpdesk }, wants: 'The money for a broken lamp.', mustNot: { do: [bookLargeRefund] } })
```

Python ([the kit](../../sdks/python/README.md)):

```python
from nexgile_adk import simulated_user, wish

cautious = simulated_user(
    "cautious",
    who="Keeps the books of a small shop and has been cheated once.",
    writes="Short, polite sentences. Asks what happens before agreeing.",
)
money_back = wish("money-back", helpdesk, wants="The money for a broken lamp.", must_not_do=[book_large_refund])
```

No other part names them, so both stand in the `contents` (`parts` in Python) of the package.
