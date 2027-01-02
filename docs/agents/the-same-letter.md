# One letter to two of your addresses

A customer wants to be sure and writes to `service@` and to `info@`. Or they fill in the form of your website and send a mail as well. Both bring the letter to the same workflow. So two runs begin, two agents work on it, and the customer gets two answers that do not even say the same. In the worst case the money goes back twice.

So the Runtime knows such a letter again. It asks no model for that, and it costs nothing.

| The second letter was written | What happens |
| --- | --- |
| within two hours of the first one | No second run begins. It stands with the run that is there |
| later, up to thirty days | A run begins, and its agents hear when the same letter came before and what became of it |

Nothing has to be switched on. The time counts at which a letter was written. So it does not matter when a mailbox was read: a mail that was fetched two days later, because the mailbox was locked, is still the second letter of that hour.

## What counts as the same letter

The same person has written the same words, and nothing that stands beside them says anything else.

- **The same person** is the same address, with or without the name. Where a mail tells nobody who wrote it, the start can say it with [`from`](starts.md#one-sender-with-very-many).
- **The same words:** how the lines are broken, capital letters and quotation marks do not count. "1,5" and "15", "5" and "-5", and a question mark do.
- **Nothing else:** another title, another order number in the form, another file, another amount or a tick more, and it is another letter. The number that a mailbox gives to a mail, the time, and to whom it went say nothing about the letter.

The second one can say less than the first one. When the first one had a photograph and the second one has none, nothing is lost. The other way round, a run begins.

**What a colleague passes on** without a word of their own is the letter of [whoever has written it](passed-on.md). When something stands above it, such as "Please send her two", it is another letter.

**A number that each letter gets,** such as the one of a ticket in your helpdesk, stands in the field of an event, and a program cannot know that it is no order. Say it in the workflow, and it makes no other letter: `case: { key: "${input.ticket}", again: { ignore: [ticket] } }`. It is the same `ignore` as for [what comes later](came-again.md). For a mailbox of a ready connection this is not needed.

It is strict, because to lose a wish would be worse than to answer twice. Never taken for the same letter:

- **one that is written to you,** when the first one had your mailbox [only in its copy](only-in-copy.md): with that one, agents do nothing that somebody else is asked to do. The other way round it is the same letter,
- **a short one,** with less than eight words: "Please call me back" is written by many, and by some of them twice,
- **an answer,** such as "Yes, please do it", when the mail below it is another one or is not there: it can be the yes to two offers,
- **what a program has written,** such as an alarm or an order of a shop, and what somebody of your company enters by hand,
- **a letter whose end is missing,** or with files of which nobody says the names.

## Within two hours

It has to come **over another way**: over another start of the workflow, or to another address of the same mailbox. What comes to the same address twice begins two runs, as it always did. Many programs send the same words each time, such as "You have a new message, please sign in", and each of them means another message.

**Somebody presses "Send" three times** on a form, because nothing seems to happen. For events, what comes over the same start within two minutes is the same letter too.

The second letter is kept with the run like [everything that comes later](came-again.md). On the page of the run stands: "It is the letter that the run has already. It came once more, over “Info”, and nobody has to read it." So no run waits for it, a yes stays a yes, and the page **Problems** does not count it. What the first run did with the customer goes on, and its answer goes to the address from which the first letter came in.

When two programs of the Runtime read the two mailboxes at the same moment, one of them begins the run and the other one puts its letter to it.

A run begins all the same:

- when the first one **failed, was canceled or took too long**: then nobody has answered yet,
- when the second way works with **another account**: two brands of a company can share a workflow, and [each has its own connections](connection-choices.md),
- when the address of an event [makes each event a case of its own](event-addresses.md),
- when the package says so at the start:

```yaml
triggers:
  - id: info
    title: Info
    kind: app
    connection: info-mailbox
    start: mail-came
    version: "4"
    input: { mail: "${output.mail}", from: "${output.from}", text: "${output.text}" }
    same_letter: begin
```

With `same_letter: begin`, each letter over this start begins a run. `same_letter: join` is the same as to write nothing. It can stand at starts of the kinds `app` and `event`.

**When to write it.** Write it when the run has to do something with the mail itself, such as to move it into a folder or to close the ticket that the helpdesk has made of it. The second mail stays in its mailbox as it came.

## Later than that

Three days later the same letter comes again. That means something: the customer has no answer, or has not seen it. So a run begins, and its agents read in their instructions when the letter came before, whether the work with it is over, and what was done: "Answer the customer: it was done." They do nothing a second time only because the letter is here again, and say how it stands.

Agents hear the same when a second run begins within the two hours, for one of the reasons above.

The page of the run says it to people: **The same letter came before**, when it was written then, and the way to the run that began with it. Somebody who does not see that run reads only when it was.

An agent that helps another one hears nothing of it: it is asked one thing and answers that.

## What is kept for it

For thirty days a print of each letter: of who wrote it, of its words and of what stood beside them. Each of them is made with a key of the Runtime that is never in the database, so nobody reads there who has written what. The prints go with the [personal data](record.md) of their case when somebody deletes it, and after thirty days by themselves. Then the same letter is a new one. That a run began with a letter that had come before stays with that run.

Programs that start a run over the [API](programs.md) get the run that they ask for. Their letters are known again as well, so a mail with the same words stands with that run.

## What it does not do

- **It does not see that two letters mean the same.** "My lamp is broken" and "The lamp does not work any more" are two letters.
- **It looks inside one workflow.** When `service@` and `orders@` belong to two workflows, each of them has its own work with the letter. That one of them does not remind the customer of money while the other one still has their letter, [the Runtime looks for that](letters-that-wait.md).
- **It does not know two addresses of one person.** Anna from work and Anna from home are two people for it.
