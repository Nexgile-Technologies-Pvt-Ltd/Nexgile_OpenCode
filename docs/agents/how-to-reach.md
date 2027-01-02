# "Please do not call me, I am at work"

Anna Miller writes: "My lamp flickers again. Please do not call me, I am at work, and my boss sits beside me. You can always write to me." An agent reads the letter for what is wrong with the lamp. Two steps later it has a date for the repair, takes the telephone number out of the customer record, and the telephone rings on her desk.

The sentence was there. It was only not what the letter was about, so nobody thought of it again. So a program looks for it, and holds each call, each text message and each email against it. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What happens

1. **The agent knows it from the beginning.** When it gets such a letter, or reads one on its way, it is told how the writer wants to be reached, and to write it down when it hands the work on. What it is told repeats no word of the letter.
2. **When it is about to call all the same, it hears that first.** Nothing has happened then. It can write in place of the call, or say in its answer what is still to be done. In the record it is the refusal `asked_otherwise`. When something else is odd about the same action, it hears [all of it in one answer](several-reasons.md).
3. **When it wants the same again, a person decides**, also where the package asks nobody. Sometimes there is no other way, and she has to know it today. The notice **They have asked to be reached in another way** stands above the buttons, with the sentence and with what this would do. Only [a danger](danger-in-a-letter.md) and [somebody who has died](somebody-has-died.md) stand above it.
4. **Where a person is asked anyway**, the same notice stands there. It stands on a card in Slack, Teams or an email too.

**A step of a workflow has nobody to hear it**, so a person is asked at once.

## What people can ask for

| They write | Then a person decides before |
| --- | --- |
| "Please do not call me." "No calls, please." "I cannot take calls at work." "Only in writing, please." | a call |
| "Please do not text me." "I do not read text messages." | a text message, and a message in a chat program |
| "Please do not send me emails." "I hardly ever read my emails." "Only by phone, please." | an email that an agent has written |
| "Please do not write to this address, my boss reads it." "Please do not use this number any more." | what goes to this address or this number. The other ones are free |
| "You can only call me after 5 pm." "Please do not call before noon." "Please call me only in the evening." | a call at another time, by the clock [where the telephone is](night-rest.md) |
| "I have written three times, please let a person answer me." "No more automated replies." | each answer of an agent, [until a person has answered](for-a-person.md) |
| "It is a surprise for my husband, so please do not tell him." | what goes to an address or a number of their record that they have not used or named themselves |

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. It counts in a mail, in a ticket, in a form with which a run begins, in what a visitor writes to an agent, and in [a letter that came as a file](letters-in-files.md).

**After another hour, the yes can wait.** The page says when they can be called and what the clock shows there. After a yes the call goes out at once. So say yes at a time at which they can be called.

## For whom it holds

For whoever has written it, and for nobody else. In one answer of a system there can be ten letters, and in the next one a hundred customers. An address or a number is theirs when

- it stands in their letter, or the letter came from there,
- it stands in a record with their address, with the number of their ticket or order, or with their name,
- no system says whose it is, and nobody else has written in this case.

**What they write later counts.** "You can call me now" after "please do not call me" ends it. So does a number that they give for it in the same letter: "Do not call me at work. Call me at home, +49 30 5550111."

**It holds in the whole case,** for each agent and each step that looks at it later. It is kept nowhere else: the letter is looked at again before each action. When the case is deleted, it is gone too.

## "Never call me again"

Then somebody means more than this case, and the page says so. Your yes or no counts for this request only. When nothing of your agents is to reach them any more, note it under [Who has said no to agents](said-no.md). Whoever may do that finds the way there in the notice. No entry is made by itself: whoever wants no calls often still wants an answer by email, and that list stops both.

## When nobody hears anything

- **Somebody asks you to call:** "Please call me", "You can reach me at this number".
- **It is about one day:** "Please call me on Friday after 5 pm." That is an appointment and no rule, and it is over on Saturday.
- **It is about something else:** "You did not call me." "Nobody answers the phone." "Please do not send the lamp to this address."
- **A colleague says it** in a conversation with an agent, or **the company has written it** itself, such as "Please do not answer this email".
- **What a letter quotes** of an earlier one. In a letter that [a colleague has passed on](passed-on.md), the wish of whoever has written it counts.
- **A letter that a program sends to everybody** and that no agent has written, such as the notice that the parcel is on its way. It goes out by email also to somebody who wants no emails. A call and a text message wait.

## What it does not see

- Somebody who says it between the lines: "My boss always looks at me when the phone rings."
- A wish that stands only in a field of your system, such as `contact_by: letter`. The agent reads the field, so say in its instructions what it means.
- An action whose names do not say what it does. A telephone number in an action that is called `notify` can be a call or a text message, so a person is asked for both wishes.
- Who sits beside the telephone. Where somebody near them must hear nothing of it, only what they have used or named themselves is free.

## What was read with the access of a person

Where the agent reads [with a person's own access](person-access.md), what it finds is for nobody else. The request says that there is such a wish, and not what stands in the letter. Who may not read the values of a request, such as an auditor, does not read the sentence either.

## For developers

- `wishesIn(text)` of `@nexgile/agent-spec/how-to-reach` finds the sentences, and `asksToBe(text)` the ways that somebody asks for. The words of each language stand in `packages/agent-spec/src/how-to-reach/words.ts`, the hours in `hours.ts`. A new one comes with one sentence that is found and one that is not.
- `HowToReach` in `packages/agent-runtime/src/how-to-reach` is asked by the gateway before each action. Which actions reach somebody, and whether they call or write, is read by `night-rest/reaches.ts` from their names and fields. What it finds stands in `askedOtherwise` of the request, and `askedBy` or `alsoBy` is `reach-check`.
