# "Good news, your lamp is on its way"

Ben Okafor asks where his lamp is. The agent looks at order B-4711. There stands `status: label_created`: somebody has printed a label, and the lamp lies in the warehouse. The agent writes: "Good news, your lamp is on its way to you." It has read the right field of the right order, and has written what sounds like it. Ben takes a day off work to be at home, and no lamp comes.

A customer takes such a sentence for what it is: your company has said it. The same happens with an invoice that is "paid" and stands open, an application that is "approved" and has not been decided, a refund that is "done" and waits for a yes, and an article that is "in stock" when none is left. So a program holds each such sentence against the record that was read. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What happens

1. **The agent hears it first.** Nothing has gone out then. It hears its own sentence and the field: "“Good news, your lamp is on its way to you.” What you have read says something else: "status" is “label_created”." It can write how it really stands, or read the record once more when that may have changed. In the record it is the refusal `stands_otherwise`. When something else is odd about the same letter, it hears [all of it in one answer](several-reasons.md).
2. **When it wants the same again, a person decides**, also where the package asks nobody. The notice **The text says one thing, and your systems say another** stands above the buttons, with the sentence, the field, when it was read, and where you can look. You can change the text there.
3. **Where a person is asked anyway**, the same notice stands there. It stands on a card in Slack, Teams or an email too.

**In a conversation nobody stands between.** So the agent hears it about its answer, and the person in front of it never reads that sentence, neither while it is written nor afterwards. When it gives the same answer a second time, it goes out.

**When an agent writes the letter and a step of a workflow sends it**, the agent hears it about its answer. When it stays with it, the step asks a person.

## What an agent writes, and what can stand in the record

| It writes | It hears of it when the record says |
| --- | --- |
| "Your lamp is on its way." "Your order was shipped on Monday." | `label_created`, `packed`, `processing`, `backordered`, `cancelled`, `shipped_at` is empty |
| "Your parcel is on its way." | `delivered`: it came long ago, or to somebody else |
| "Your parcel was delivered on Tuesday." | `in_transit`, `lost`, `delivered_at` is empty |
| "We have received your payment." "Invoice R-7 is paid." | `open`, `overdue`, `paid: false`, an open amount |
| "Invoice R-7 is still open." | `paid`, an open amount of 0.00 |
| "We have refunded you 129 euros." | `refund: requested`, `refund: rejected` |
| "Your return has arrived." "We do not have your return yet." | `expected`; `received` |
| "Your contract has ended." "Your subscription is still active." | `active`; `terminated` |
| "Your application was approved." "… was turned down." "We are still looking at it." | `in_review`, or the other decision |
| "The lamp is in stock." "The lamp is sold out." | `stock: 0`; `stock: 12` |

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish, the letter and the names of the fields.

**Only what cannot both be true counts.** `shipped` can mean that the parcel travels, and that it came last week. So "it was delivered" goes out with it. So do a part payment, half an order, and two systems of which one knows more than the other. A parcel that comes in the place of another one is another parcel.

## When nobody hears anything

- **Nothing was read that says it.** Then nobody knows. What only a customer says, is looked at [elsewhere](their-word.md).
- **The agent has done it itself since**, such as sent the order, or has read the record once more and there it stands now.
- **The workflow does it right behind the letter.** "We have refunded you" can go out before the step that pays the money back.
- **A colleague says so:** in an answer to a question, in a conversation with the agent, or above [a letter that they pass on](passed-on.md): "It went out with the courier this morning."
- **A rule or a person has decided it** in this run, and the application says `in_review` until somebody enters it. The same when the instructions let the agent decide: "You decide about requests up to 500 euros."
- **The customer knows it better:** "The lamp came broken", and the order says `in_transit`.
- **Your words mean something else.** Write it in the instructions of the agent: "An order with `label_created` is on its way, because the carrier comes every evening." Then nobody asks about it any more.
- **A person has said yes to the same in this run.**
- **It is a note** that stays in your company.

## Which order is meant

The one that the sentence names, or else the one that the action or the letter names, or else the one beside the letter of the customer. When two orders are left and one of them is on its way, nobody hears anything. An article is known by its name: "The lamp is in stock" is held against "Lamp Luna", and not against "Chair Nora". An order that was never read is another one.

## What it does not see

- **A state that only your company knows**, such as `state: 7`. Give the tool a name or a word that people understand, or say in the instructions what it means.
- **When.** "It comes on Thursday", and the order says Friday. Days, amounts and names are held against what was read with [`every_sentence`](sources-of-answers.md), when an agent asks for it.
- **How many.** "Both lamps are on their way", and one of them is: `partially_shipped` leaves that open.
- **What was not asked.** When the agent leaves out that the order was cancelled, no sentence says it.
- **Whether the record is right.** A parcel can have left an hour ago. So read shortly before you write, and a person can say yes.

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request then says that a system says otherwise, and not what stands there. Who may not read the values of a request, such as an auditor, reads neither.

## For developers

- `saysHowItStands(text)` of `@nexgile/agent-spec/how-it-stands` finds the sentences, and `statesIn(answer)` what a record leaves open. `otherwiseIn` says whether both can be true. The words of each language stand in `packages/agent-spec/src/how-it-stands/words.ts`, and those of records in `records.ts`. A new one comes with one sentence that is found and one that is not.
- `HowItStands` in `packages/agent-runtime/src/how-it-stands` is asked by the gateway before each action, and by the step of an agent before its answer goes out. What it finds stands in `standsOtherwise` of the request, and `askedBy` or `alsoBy` is `state-check`.
