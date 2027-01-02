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

## When the agent itself writes that it was promised

"As my colleague promised you, you will get your 200 euros back." When all that the agent has is the sentence of the customer, its own letter makes the promise. So a program reads what an agent wants to send, and what it answers, for a sentence of this kind too:

1. **The agent hears it first.** Nothing has gone out. It reads the sentence and that only whoever wants something says so. It can look whether it is true, or write the letter without it. In the record it is the refusal `confirms_promise`.
2. **When it sends such a sentence again, a person reads the letter first**, also in other words, and also where the package asks nobody. The notice **The text confirms a promise** stands above the buttons, and below it what the customer has written. They say yes, change the text, or say no and write what the answer should say.
3. **An agent that only writes, and a step of the workflow that sends it:** the agent hears it about its answer. When it gives the same answer again, a person is asked before the step sends it.
4. **In a conversation** the agent hears it too, and the person does not see the sentence while it is written. When it gives the same answer again, the person gets it, like every answer: nobody stands in between there. Whoever does not want that lets the agent answer with an action that needs a yes.

Something of ours that says so is enough, and nobody hears of it: a note ("I have promised a refund of 200 EUR. Berger"), a message that we have sent, an earlier answer of the agent in the same conversation, a field that is called `goodwill`, `promised` or `zugesagt` and holds something, a rule, a colleague who was asked and says yes, or what the page [Promises](promises.md) has for the same person. So is a yes to the same amount in the same run. A note that says what the customer claims, or that nobody has promised it, is not enough.

These sentences confirm nothing: "You write that my colleague promised you 200 euros", "I am checking whether we promised you this", "As promised, here are the photos", "We refund 200 euros to your card". Where nobody in the case speaks of a promise, nothing is looked for: then the agent has it from its instructions.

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
- Something that the agent gives away by itself, with no word of a promise: [what an agent gives away](what-an-agent-gives-away.md) is about that.
- A letter that says something untrue about itself: "I have sent the parcel back already."
- Whether the promise was made. Only the colleague knows it, and the request says so.
- An amount that a system says for another reason. The order costs 200 euros, and somebody writes that they were promised 200 euros: nobody is asked because of the amount.
- A picture or a recording in which somebody says it.

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that there is such a sentence, and not what stands in it. Who may not read the values of a request, such as an auditor, does not read the sentence either.

## For developers

- `promisesSaid(text)` of `@nexgile/agent-spec/claims` finds the sentences, at most five in one text. The words of each language stand in `packages/agent-spec/src/claims/promised-words.ts`; a new one comes with one sentence that is found and one that is not.
- The gateway asks with `PromisedByUs` in `packages/agent-runtime/src/gateway/promised.ts`, and keeps what it found as `promised` of the request. `askedBy` is `promise-check` when this is the only reason.
- `promisesConfirmed(text)` of the same package finds the sentences of ours, with the words in `packages/agent-spec/src/claims/confirmed-words.ts`. The gateway and the step of an agent ask with `PromisesConfirmed` in `packages/agent-runtime/src/gateway/confirmed.ts`. What it found stands in `unfinished` of the request with the kind `promised`.
- Whose words a part of an answer is, `packages/agent-runtime/src/person-requests/letters.ts` knows: a new name of a field that says who wrote a message belongs there.
