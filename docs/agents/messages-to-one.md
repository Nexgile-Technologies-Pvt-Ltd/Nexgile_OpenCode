# How many messages one person gets from agents

On one morning the agent for deliveries writes that the parcel is late. The one for invoices sends a reminder. The one for appointments asks for a new day, and the one for reviews wants to know how it was. Each of them keeps to its own
limits, each was built by somebody else, and none knows what the others have sent. **The customer has seven emails of your company by noon**, and leaves.

So the Runtime counts for the whole area: what one email address or telephone number gets from **all agents and workflows together within 24 hours**. Above the number that you choose, a person decides, or the message does not go out. Nobody has to think of it
while building an agent.

It counts where somebody has written the rule. Without it everything is as before. The area needs the part [`organization_rules`](runtime.md#new-parts-of-an-area).

## Switch it on

| Where | How |
| --- | --- |
| For the whole organization | Studio, **Content rules**, the card **Messages to one person**. It holds [once the version is released](content-rules.md) |
| For one area | The [settings](area-settings.md) of the area in the Console (`content`), or the [settings file](runtime.md) |

```yaml
areas:
  support:
    features: [organization_rules]
    content:
      messagesToOne: { most: 3, over: ask, except: [acme.com] }
```

| Word | What it says | Without it |
| --- | --- | --- |
| `most` | So many messages go out to one person within 24 hours without anybody being asked: 1 to 100 | 3 |
| `over` | What follows with the next one. `ask`: a person decides. `refuse`: it does not go out | `ask` |
| `except` | Whose messages are not counted, up to 100: a domain such as `acme.com`, an email address, or a telephone number with its country, such as `+49 30 1234567` | Everybody is counted |

An empty rule, `messagesToOne: {}`, is one: three messages, and from the fourth on a person decides.

**Write your own domain into `except`.** Else a report that goes to the same five people of your company every hour stops at the fourth one. The Runtime does not know which addresses are yours.

With a rule of the organization and one of the area **the stricter of both holds**: the smaller number, `refuse` instead of `ask`, and only those are left out whom both leave out. In the Console
an area can only be stricter than its settings file, and a value that lets more through than the one before waits for a [second administrator](area-settings.md).

This is about how many. From when until when agents may make a telephone ring is [another rule](night-rest.md): what is ready at night waits for the morning, and is counted when it goes out.

## What is counted

Each action that goes out to somebody: an email, a message to a telephone number in a chat program, a call. The Runtime finds the email addresses and telephone numbers in the fields of the action that say who gets it, such as `to`, `cc` or `recipient`,
and not those that only stand in the text. Where an action of a [ready connection](ready-connections.md) sends a mail, they are also found in the fields in which its system has them, whatever the package calls them: a field `customer` that goes over as `to`, or the signers of Docusign.

| | |
| --- | --- |
| **Who is the same** | The same as in the list of those who have [said no](said-no.md#write-it-down): capitals, `eva+news@…` beside `eva@…`, `+49`, `0049` and `0`, spaces and brackets |
| **Several people in one message** | It is one message for each of them. Who has got the most decides what happens with it |
| **Address and telephone number** | Each has its own count: nobody can know that they belong to the same person |
| **24 hours** | They move on: what went out at 15:00 is counted until 15:00 of the next day, whatever the time zone |

**Not counted** is

- **what a person takes back,** also when the customer is told about it. Who takes something back decides by themselves. A run that a person has started is counted like all others;
- **the first answer to somebody who has written.** When a run began with their message, the first message of this run to them always goes out. From the second one on they are counted like all others. Who has written [through a form of your website](nobody-reads-it.md#whoever-has-filled-in-the-form-is-the-sender) has written too, and so has whoever wrote the letter that [a colleague has passed on](passed-on.md);
- **what has certainly failed.** Where nobody knows whether it went out, it counts;
- **tests of a package in Studio.** They have a count of their own, so a test shows the rule at work and takes nothing from the real one.

## What agents and people see

- **Asked:** the [approval](approvals.md) says "Somebody who gets this has had many messages from agents within 24 hours", how many they were and from which packages. Operators decide about it, as for other checks of the Runtime. What they say yes to counts too.
  No is a good answer here: the parcel and the invoice can stand in one letter of a person.
- **Refused** with the code `many_messages`: the agent reads how many there were, and that it must not send it in another way. The page of the run says the same.
- **At the same moment:** ten runs that write to the same person at once get no more through than one after another.

Whoever decides sees the names of the packages, and not what the others have written. They find that in the runs of these packages.

## What it cannot do

- **It does not choose what is important.** The first three of a day go out, also when the fourth is the one that matters. That is why `ask` is the usual word.
- **It does not join messages.** Seven notes do not become one letter by themselves.
- **It is no rest at night.** For that an operator [plans a pause](stops.md#a-pause-that-is-planned) of the tool that sends, from 20:00 to 8:00 each day.
- **What goes out without the Runtime is not counted:** the newsletter of your shop, and what people send from their own mailbox.
- **The answer in a conversation** is not counted. Whoever writes to an agent, on a page or in a chat, gets its answer there.
- **An email with a question to [somebody outside](outside-answers.md)** is not counted, and a day with many messages does not hold it back.
- **An agent that works on a screen** ([computers](computer.md)) types an address there, and no action says to whom.
- **Each area counts for itself.** Two areas with a rule of three can send one person six.

## What is kept

For each address that got something, a print made with a key of `encryptionKeys`, and when it was. Nobody can read the address in it. It is deleted after two days. When the Runtime comes [back from a copy](restore.md), the messages since the copy are not
counted.

## Where it is in the code

| Part | Where |
| --- | --- |
| The rule and its words | `packages/agent-spec/src/content-rules/messages-to-one.ts`, `messages-words.ts` |
| Who gets an action, and whom the rule leaves out | `packages/agent-runtime/src/messages-to-one`, asked by the [gateway](gateway.md) |
| The count, taken together with the key and the amounts of the action | `packages/agent-runtime/src/ledger/messages.ts`, and the table `messages_to_one` ([database](database.md)) in `src/store/messages-to-one.ts` |
| The pages | `apps/web/src/studio/content-rules/MessagesToOne.tsx`, `apps/agent-console/src/pages/ContentRules.tsx` |
