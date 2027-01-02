# One of several

A letter says: "I have moved to 5 Lime Street, please change my address. Anna Miller." The agent looks for Anna Miller and finds three of them. It takes the first, and from now on the parcels of somebody else go to Lime Street. Nobody sees a mistake: one Anna Miller was looked for, and one was found.

So a program looks at each action of an agent: does it name a record that stood in the answer of a search beside others that fit just as well? No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What decides it

What the case says decides which one is meant. Nobody is asked when it says something that only the right one has:

| The case says | It decides, because |
| --- | --- |
| the number, or the address of the sender | only one record has it |
| a town, a company, a telephone number | only one of those with this name has it |
| something that is known of one of them, such as the number of an order that the agent has looked up | that answer belongs to this one |
| "both of them", and a person has said yes to two | all with this name are meant |

"The case" is what people have written, what is known of the person in front of the agent, and what systems say that nobody has asked with a number of one of these records, such as a ticket with the address of its sender. That the agent has looked at the record of the Anna Miller in Hamburg does not say that she is meant.

Names are compared as people write them: "Miller, Anna", "MÜLLER" and "Mueller" are found.

## What happens then

1. **The agent hears it first.** Nothing is done. It reads how many fit, and in which fields they differ: the town, the address. It can look for that in what was written, read more about each of them, or ask. It is told never to tell a customer what stands in the records, because they belong to other people. In the record it is the refusal `one_of_several`.
2. **When it asks for the same again, a person decides.** The role is the one that the action names for its approval, or the owner of the action where it asks nobody.
3. **The person sees all of them side by side**, with what is another one at each. They say yes, or press "No, take K-2 (Berlin)". Then the agent works with that one, and nobody is asked about it again.

Of each name the agent hears once in a run, also when a [helper](teams.md) goes on with it or the run begins again after a restart. It hears of it a second time only when it had not looked for others before.

**Only the first one was asked for.** An agent that searches with a limit of 1 never sees that there are others. The same is true when the answer says that there are more than it holds (`total: 3`, `has_more: true`, a next page). The agent hears that nobody has looked, and searches again. When the second search shows only one, nobody is asked.

**A step of the workflow** that works with what an agent has chosen is looked at in the same way. Nobody can tell a step to look again, so a person is asked at once. What the workflow itself takes, such as `${steps.search.output.customers[0].id}`, no model has chosen: of that the check [FIRST_OF_FOUND](checks.md#one-record-out-of-several) warns before it is released.

**Of a list, it is only told.** Where nobody has named one, such as "send the last order again" with five orders of one customer, the agent has chosen too, and mostly rightly. So nobody is asked because of it. When a person is asked anyway, the request has a folded line with the others.

**When a person is asked anyway**, because the package wants it, the request says it too, and it is never among those that people can [decide together](approvals.md#what-a-person-can-say). On a card in Slack, Teams or an email it stands as well.

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that there are others and how many, and nothing of what stands in them.

Who may not read the values of a request, such as an auditor, does not read them here either.

## What it does not see

- A name that nobody in the case has said. An agent that works through a whole list has chosen nobody.
- An answer that is a text and no list of records, such as the page of a website.
- What a program of a step (`script`, `code`) takes out of a list.
- A read whose own call has a limit: where `call` always asks for one record and the answer does not say that there are more, nobody can know it. For a workflow the check FIRST_OF_FOUND sees it.
- Whether the right one is among those that were found at all.

The way to have fewer questions is a read that can search by more than the name. When `find-customers` takes a town or an address too, the agent finds the right one by itself.

## For developers

- `oneOfSeveral({ input, answers, texts })` of `@nexgile/agent-spec/claims` finds it, with the values that tell the records apart and with what the input would be with another one (`puts`). `isCut` says that nobody has seen the others.
- The gateway asks with `SeveralRecords` in `packages/agent-runtime/src/gateway/several.ts`, and keeps what it found as `oneOf` of the request. `askedBy` is `one-of-several-check` when this is the only reason.
- A new word for a name, a number or "there are more" belongs into the lists in `packages/agent-spec/src/claims/one-of-several.ts`, with one example that is found and one that is not.
