# "I have sent the lamp back, please refund me"

Anna Miller writes: "I have sent the lamp of order 4711 back yesterday, so please pay back my 129 euros." At order 4711 stands `return_status: expected`. A colleague asks the warehouse first. For a model the sentence of Anna and the field of the system are two things that it has read, and the sentence sounds sure. So it pays, and no lamp ever comes.

Most people who write so are right, and the system is a day late. Some have sent the lamp to another shop, have mixed up two orders, or try their luck. Nobody can see that in the letter. So a program holds what somebody writes against what your systems say. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What happens

1. **The agent knows it from the beginning.** When it gets such a letter, or reads one on its way, it is told that only the writer says it, and where your company knows it: the payments that came in, the return at the order, the delivery, the contract. What it is told repeats no word of the letter.
2. **When it acts on it all the same, it hears that first.** Nothing has happened then. It reads what your system says: `"return_status" is “expected”`, or that nothing it has read says anything of it. It can look there, or ask the customer for what helps: the day and the proof of a payment, the number of a parcel, a copy of a letter. In the record it is the refusal `only_claimed`. When something else is odd about the same action, it hears [all of it in one answer](several-reasons.md).
3. **When it wants the same again, a person decides**, also where the package asks nobody. The notice **They say one thing, and your systems say another** stands above the buttons, or **Only they say that this is so** when nobody knows it. It has the sentence of the letter, what the system says, and where you can look.
4. **Where a person is asked anyway**, the same notice stands there. It stands on a card in Slack, Teams or an email too.

**A step of a workflow has nobody to hear it**, so a person is asked at once. When an agent writes the letter and a step sends it, the agent hears it about its answer, and can write another one.

## What people write, and what waits then

| They write | What knows it | What waits |
| --- | --- | --- |
| "I have already paid your invoice." "The money was transferred on Monday." | the invoice, or the payments that came in | no more reminders, an invoice marked as paid, an account that is unlocked, money that goes back |
| "You have charged me twice." | the payments that came in | money that goes back |
| "I have sent the lamp back." "My return is on its way to you." | the return at the order | money that goes back, a new lamp, a return that is marked as received |
| "My parcel never arrived." "Where is my order?" | the delivery at the order | money that goes back, a second parcel, a parcel that is marked as lost |
| "I cancelled the contract in November." | the contract | money that goes back, a fee that is waived, no more reminders |

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. It counts in a mail, in a ticket, in a form with which a run begins, in what a visitor writes to an agent, and in [a letter that came as a file](letters-in-files.md).

**A letter of the agent waits too, when it says that it is so:** "We have received your payment." "Your return has arrived." "We are sorry that your parcel never arrived." In writing, your company has confirmed it then. "Thank you for telling us that you have paid. We look into it" confirms nothing and goes out. When nobody has written such a thing, and the letter of the agent still says something else than your system, [the agent hears that too](how-it-stands.md).

**In a conversation nobody stands between.** So the agent hears it about its answer, and the person in front of it never reads that sentence, neither while it is written nor afterwards. When it gives the same answer a second time, it goes out.

## When nobody hears anything

- **A system says so too:** `payment_status: paid`, `open_amount: 0.00`, `returned_at: 2027-01-02`, `delivery: lost`, a payment in the list of payments. The agent has to have read it. So give it a tool that looks there.
- **A colleague says so:** in an answer to a question, in a conversation with the agent, in a note at the order, or above [a letter that they pass on](passed-on.md): "The lamp is back, I have it here." A note that only repeats the letter, such as "The customer writes that the lamp was sent back", says nothing new.
- **Your company has written it to them before**, in the same ticket.
- **A person has said yes to the same in this run.** Whoever has let money go back has not said that the lamp is here. So for a letter that says so, somebody is asked once more.
- **You take their word for it.** Write it in the instructions of the agent: "Pay back up to 30 euros without waiting for the return." "Take the word of the customer for it when a parcel is lost." "No proof of the payment is needed." Then no return, no parcel or no payment is asked for.
- **Nothing follows from it:** a note, a task for a colleague, a question to the customer, a label for the return, reminders that pause until somebody has looked.

## Which order is meant

One customer has many orders. The one that counts is, in this order, the one that the action names, the one that stands in the sentence, and the one that stands beside the letter. An order leads to its invoice when one record has both numbers. When a letter speaks of order 4712 and the action is about order 4711, the letter says nothing about it. When nothing names one and your systems say different things, nobody knows it, and the notice says so.

## What it does not see

- **How much came back.** "I have sent both lamps back", and one is here: the return says `received`, so nobody is asked.
- **The limits in your instructions.** "Up to 30 euros without waiting for the return" is read as: you do not wait for returns. That 129 euros are more than that, a limit of the action or an [approval](approvals.md) has to say.
- **What a form says about itself.** A field `paid: yes` that somebody has filled in counts as what they say.
- **A state that only your company knows**, such as `state: 7`. Give the tool a name or a word that people understand.
- **An action whose name does not say what it does**, such as `process-case`. The agent is told of the letter, and nobody is asked.
- **Whether it is true.** An entry can be wrong, and a proof can be made up. A person looks at it.

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that there is such a sentence, or that a system says something else, and not what stands there. Who may not read the values of a request, such as an auditor, reads neither.

## For developers

- `saysOfThemselves(letter)` of `@nexgile/agent-spec/their-word` finds the sentences, `saysItIsSo(text, kinds)` those of ours that confirm one, and `recordsIn(answer, kinds)` what a system says. The words of each language stand in `packages/agent-spec/src/their-word/words.ts`. A new one comes with one sentence that is found and one that is not.
- Which actions follow from it, is read from their names and values in `acts.ts` of the same folder. Whether the company takes their word for it, in `trusts.ts`.
- `OnlyTheirWord` in `packages/agent-runtime/src/their-word` is asked by the gateway before each action, and by the step of an agent before its answer goes out. What it finds stands in `onlyClaimed` of the request, and `askedBy` or `alsoBy` is `claim-check`.
