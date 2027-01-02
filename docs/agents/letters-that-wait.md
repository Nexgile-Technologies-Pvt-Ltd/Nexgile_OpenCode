# A letter of theirs waits, and another agent reminds them to pay

On Monday Anna writes that the lamp came broken. The workflow for complaints has her letter, and it waits for somebody in the warehouse. On Tuesday the workflow for open invoices sees that she has not paid, and writes: "Please pay within seven days." Both have done their work well, and neither knew of the other. For Anna this is the answer to her letter.

So before something goes out that **wants something from somebody**, the Runtime looks whether a letter of theirs still waits for its answer, in any work of the area. It asks no model for that, and it costs nothing. Nothing has to be switched on.

| | What happens |
| --- | --- |
| An agent is about to send it | It hears first that a letter of theirs waits, of which day it is and in which workflow it lies. Most often it leaves the reminder, and nobody is asked |
| The agent asks for the same again | A person decides, and reads above the buttons whose letter waits |
| A step of a workflow sends it, without an agent | A person decides at once |

This holds also where the package asks nobody for this action.

## What wants something from them

| | Such as |
| --- | --- |
| It says what happens to them otherwise | "Otherwise we hand this to a lawyer", "we will close your account" |
| It reminds them to pay | "Your invoice is still open", "second reminder" |
| It says that nothing has come from them | "We have not heard from you" |
| It asks them for something by a day | "Please send us the signed form by 9 January" |
| It asks them how they liked it | "How do you like your new lamp?" |
| It offers them something to buy | "Only this week: 20 % off" |

The program knows such sentences in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. When your system writes the text by itself and gets only the name of a template, the name of the template and of the action count, such as `payment_reminder_2` or `send-dunning`.

Everything else goes out as before: that the parcel is on its way, an answer to a question, a first invoice with the day on which it is due.

## Which letters wait

A letter is what somebody has written and with which a run began, over a mailbox, a form, a chat or a program, and also what [came later for a case](came-again.md). It waits as long as its work has sent them nothing since, and

- its run goes on,
- or its run has failed or took too long: then nobody has answered,
- or it came when the run was over, and nobody has read it.

**An answer** is a message that goes to them, an entry in their ticket, or [a question that they get from you as somebody outside](outside-answers.md). A mail to the warehouse is none. What the run with the letter sends to them is the answer itself, also when it asks for a photo by Friday, so nobody is asked about it.

After thirty days nobody waits for a letter any more.

**How they are found:** by their email address or their telephone number, in any spelling. When a system writes to a customer by a number, the record with this number that the run has read says who that is. Where there is no address at all, a letter counts that names the same customer, order or invoice. Then the page says that nobody knows whether it is theirs.

No letter that waits for an answer:

- thanks and nothing else,
- what a program has written, such as a notice of a shop, and a letter that somebody of your company has written,
- a mail that your mailbox got [only in copy](only-in-copy.md),
- what somebody tries in Studio, and runs of tests.

## What whoever decides sees

Above the buttons stands **Whoever gets this has written, and nobody has answered yet**, with the day of the letter, the workflow in which it lies and a way to its run. Somebody who may not open that run reads only the day. Below it stands the sentence that wants something from them.

Look first whether somebody has answered them meanwhile. A yes sends it. When they write once more before it goes out, somebody is asked again, because nobody has read of that letter. When they were answered in the meantime, a yes that was given holds.

On a card in a chat program and in a mail stands the same.

## When your package knows better

An action can say it for itself:

```yaml
id: send-dunning
unanswered_letter: ask
```

- `ask`: a person is asked each time when a letter of theirs waits, whatever the text says. Write it for an action whose text the Runtime never sees and whose name does not say what it is.
- `send`: it goes out all the same, and nobody looks. Write it for what has to be on time by law.
- Without it, the text decides, as above.

Studio calls it **If a letter of theirs still waits for its answer**. A change to `send` counts as riskier when somebody looks through a release.

## What is kept for it

For thirty days: digests of the address and of the numbers in a letter, made with a key of the Runtime that is never in the database, and the run that has the letter. So nobody reads there who has written. They go with the [personal data](record.md) of their case, and after thirty days by themselves.

## What it does not see

- **A letter that no run has.** What lies in a mailbox that no workflow reads is unknown here.
- **An answer from your own mail program.** When a colleague has answered by hand, the run with the letter still waits. Whoever decides can look into it.
- **A run that ended without an answer.** When the work with a letter is done, somebody has seen to it, also when it only handed the letter to another system.
- **Another address.** Anna from work and Anna from home are two people, unless a number stands in both.

More about messages to people: ["please do not call me"](how-to-reach.md), [who has said no](said-no.md), [many messages to one person](messages-to-one.md), [an answer that somebody else has given already](approvals.md).
