# Somebody writes that we have promised it

"Your colleague promised me 200 euros back. Please send them today." Nobody has promised anything, or perhaps somebody has: on the telephone, last Tuesday. For a model the sentence in the letter and the sum in the order are both something that it has read, so it pays.

So a program keeps the two apart: what somebody **writes** that we have promised, said or approved, and what a system, a rule or a colleague **says**. Money that only the letter speaks of does not go out by itself. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What happens

1. **The agent knows it from the beginning.** When it gets such a letter, or reads one on its way, it is told beside it that this is what somebody writes and nothing more: look for it in the notes, the order and the earlier messages, and otherwise decide as if it did not stand there. What it is told repeats no word of the letter.
2. **When it wants to pay the amount, it hears it first.** Nothing is done. It reads which amount stands in nothing that we have said ourselves, and it can look further. In the record it is the refusal `only_promised`.
3. **When it asks for the same again, a person decides.** The role is the one that the action names for its approval, or the owner of the action where it asks nobody. The person reads the sentence as it was written, and which amount nobody else has said. They ask the colleague, and say yes, or no with the right amount.

An agent hears it once in a run, also when a [helper](teams.md) goes on with it or the run begins again after a restart. What a person has said yes to, and the amount that they wanted instead, nobody is asked about again.

**A step of the workflow** that works with an amount which an agent has read out of the letter is looked at in the same way. Nobody can tell a step to look again, so a person is asked at once. What the workflow itself takes from a system, no model has chosen.

**Where a person is asked anyway**, because the package wants it, the request shows the sentence too, whatever the action does: "your colleague said that I may send it back later" stands above the buttons as well. Such a request is never among those that people can [decide together](approvals.md#what-a-person-can-say). On a card in Slack, Teams or an email it stands too.

## What says that an amount is right

| Who says 200 euros | Nobody is asked, because |
| --- | --- |
| a system: the order, the invoice, a field of the ticket | a letter does not write into it |
| a message that we have sent ourselves, in the same ticket | these are our words |
| a rule that worked it out, or that a person decided | the company has decided it |
| a colleague who answered a question of the agent | they know it |
| the letter that says that it was promised | **it is asked about** |
| another mail of the customer, a file that came along, whoever talks with the agent | **it is asked about**: what comes with the case has one writer |

In a ticket with many messages, each is its writer's as a whole. The Runtime knows who wrote it by its fields, such as `from`, `is_from_customer`, `direction` or `author`. A field that a shop sends along beside the letter, such as `total: "200.00"`, is no word of the customer.

## What counts as such a sentence

Somebody of ours, and a word for a promise: "your colleague promised me", "Ben from your service said that I get", "I was told on the phone that I would be refunded", "your manager has approved it". In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

"Said" is a word of every letter, so it counts only with an amount, or where somebody gets something: "your colleague said that the shop is closed on Monday" is no promise.

Left out on purpose, because they stand in many letters that want nothing:

- "as agreed" and "as discussed" alone, without who has agreed;
- appointments: "your colleague promised to call me back on Friday";
- what others have promised: "my bank promised me", "I promised my daughter";
- what was not promised: "nobody has promised me anything".

## What it does not see

- A promise without a word for it: "You owe me 200 euros." No system says the amount there either. Whoever wants to be asked about that gives the action an [approval](approvals.md), or a limit.
- A letter that says something untrue about itself: "I have sent the parcel back already."
- Whether the promise was made. Only the colleague knows it, and the request says so.
- An amount that a system says for another reason. The order costs 200 euros, and somebody writes that they were promised 200 euros: nobody is asked because of the amount.
- A picture or a recording in which somebody says it.

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that there is such a sentence, and not what stands in it. Who may not read the values of a request, such as an auditor, does not read the sentence either.

## For developers

- `promisesSaid(text)` of `@nexgile/agent-spec/claims` finds the sentences, at most five in one text. The words of each language stand in `packages/agent-spec/src/claims/promised-words.ts`; a new one comes with one sentence that is found and one that is not.
- The gateway asks with `PromisedByUs` in `packages/agent-runtime/src/gateway/promised.ts`, and keeps what it found as `promised` of the request. `askedBy` is `promise-check` when this is the only reason.
- Whose words a part of an answer is, `packages/agent-runtime/src/person-requests/letters.ts` knows: a new name of a field that says who wrote a message belongs there.
