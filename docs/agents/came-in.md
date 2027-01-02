# It came in on 30 November, and it is booked for 2 December

Anna Miller cancels her contract on 30 November at ten to midnight. That is the last day on which she can. An agent reads the email on 2 December, writes "Received on: 2 December" into the contract system, and sends her: "We received your cancellation on 2 December. It came too late, and your contract goes on for a year."

Every word of hers was right and in time. Nobody has made a mistake in reading. The agent has taken the day on which it works for the one on which something came in. It happens wherever work lies for a while: over a weekend, behind a queue, while somebody was asked, or when a run is done again. Periods for a cancellation, an objection, a complaint, a claim to an insurance or an answer to a request for data all count from that day.

So the Runtime knows of each case on which day something came in, and holds the day in a field or in a sentence against it. Nobody has to switch it on. No model is asked, so it costs nothing.

## On which day something came in

| Who says it | For example |
| --- | --- |
| The start of the run, when something in a [ready connection](ready-connections.md) has begun it | the time at which the email came into the mailbox, also when it was fetched two days later |
| A field of what the run began with that says so | `received_at`, `Eingangsdatum`, `date_de_réception` |
| The time at which an email or a message was sent, when a program sends many of them at once | `{ "from": "anna@one.test", "sent_at": "2026-11-30T22:50:00Z" }`, and the run began at night on 2 December |
| When the run was started, when a program or an event has started it and nobody says more | |
| [What came later for the same case](came-again.md), such as a second letter | each on its own day |
| What a system says about a ticket, an email or a form that was read | `received_at` of a ticket, `date` of an email |
| A person outside who has answered a question | the day of their answer |

**A letter that a colleague has passed on** came in on the day on which its writer has sent it, and not on the day on which the colleague has pressed **Forward**. [More on that](passed-on.md).

**The nearest word counts.** When a run has read the mailbox at night and has started one run for each mail, the day is the one of that mail. When an answer of a system holds several mails or tickets, it is the one that has a number or an address in common with the action, such as the number of the contract. Where none has, all their days are right, and of more than three days nobody knows which one is meant, so nothing is said. A run that somebody [repeats](repeat.md) keeps the day of the first one.

**The day is the one in the time zone of the workflow.** Ten to midnight in Berlin is still 30 November, although it is the next day further east.

**When nobody knows it, nothing is said.** So it is when a colleague has started the run by hand or in a conversation, or a [schedule](schedules.md) has, and no system says when the letter came. Then today is as good as any other day.

What a colleague or a rule says is right as well: "The letter lay in the house since 27 November."

## Where a day is looked at

**A field of an action** that holds the day on which something came in, by its name or by its title: `received_on`, `notice_received_at`, "Date of receipt", `Eingangsdatum`, `reçu_le`, `fecha_recepcion`, `data_ricezione`, `ontvangen_op`, `data_recebimento`, `data_wpływu`. So give such a field a name that says it. A field for goods, a parcel or a payment is none of them: these come on a day of their own.

**A sentence of a text** that says so: "We received your cancellation on 2 December", "Ihre Kündigung ist heute bei uns eingegangen", "Received on: 2 December 2026". "Your letter **of** 2 December" is the day in the letter, and "**by** 2 December" a day until when, so they say nothing of the kind.

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

## What happens

1. **The agent hears it first.** Nothing has happened. It reads which field or which sentence says which day, and on which day something came in: "received_on" says 2026-12-02. What this work is about came in on 2026-11-30. It writes the right day, and counts every period from there. In the record this is the refusal `came_earlier`.
2. **When it sends another day all the same, a person decides**, also where the package asks nobody. They read both days above the buttons, in the Console and on the card in Slack, Teams or an email:

   > **It says another day than the one on which something came in**
   > Something of this case came in on 30 November 2026. The request says:
   > - Received on: 2 December 2026
   >
   > A period counts from the day on which something came in. Say yes only when the other day means something else.

   With "No, take 30 November 2026" the agent gets the right day and books it. A sentence they can change under **Change the text**. In the request, `askedBy` is `received-check` when a person is asked because of that alone.
3. **For what a step of the workflow sends** and an agent has written, a person decides at once: nobody can tell a step to look again. What the workflow itself puts there, no model has chosen, so nobody is asked.

A day that somebody has said yes to, or has wanted in the place of another one, nobody is asked about again in this run.

An earlier day than the first one is asked about only when it stands nowhere in the case: "her first letter of 27 November" in a note is enough. So is a day after the first one that stands in a system, and that is not the day of the work.

## "Your cancellation came too late"

No field and no sentence says a wrong day here. But whoever writes it has often counted from today. So where a letter says to somebody outside that they were too late, and something of the case came in on an earlier day, **the agent hears once since when it is here**, and that it shall look whether it was in time on that day. When it was too late then as well, it sends the letter again, and the letter goes out. No person is asked because of this alone. Whoever is asked for another reason reads it above the buttons.

Nothing is said when the letter names the day on which it came in: then whoever gets it can count for themselves.

"Our delivery came too late" and "sorry for our late answer" are about us.

## What it does not see

- **Paper.** The day on a stamp stands in the picture. The agent reads it there, and here it counts as a day that somebody has named. When a scanned letter begins a run, its day is the one on which the scan was there.
- **Whether it was in time.** Which period holds and when it ends is a matter for a [rule](rules-for-laws.md) or a [decision table](decision-tables.md). Give it the day on which something came in, not `today()`.
- **What an agent answers in a conversation,** and the output of a step that no action sends.
- A day without a year or a month in a field of text, such as "last Monday".
- Somebody who sends the letter to the wrong place, where it lies for a week before it comes to you.

## What was read with the access of a person

When only a system that was read [with a person's own access](person-access.md) says on which day something came in, others read that there is such a day, and not which one.

## For developers

- `isDayOfReceipt(name)`, `saidToHaveCome(text, today)` and `saidTooLate(text)` of `@nexgile/agent-spec/came-in` find the fields and the sentences. A new word comes with one sentence that is found and one that is not.
- The gateway asks with `DaysOfReceipt` in `packages/agent-runtime/src/gateway/came-in.ts`, and keeps what it found as `cameIn` of the request.
