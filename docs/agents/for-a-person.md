# "Please let a person answer me"

Anna Miller writes for the fourth time: "My lamp flickers again. I have written three times, please let a real person answer me and no robot." An agent reads the letter for what is wrong with the lamp, and answers. It is the fourth answer that no person has written, and it is the last one that she reads before she buys her lamps elsewhere.

So a program looks for such a sentence in each letter that comes in, and what it finds stands before people until one of them has answered. No model is asked, so it costs nothing and takes no time.

## What happens

1. **People see it at once.** On the page **Requests of people** there is a list **They want an answer from a person**, with the sentence, who has written it and when, and a link to the run. It stands on the page [Problems](problems.md) too (`request.person_wanted`). So it is there also when the agent does nothing, and when its run ends without a word.
2. **The agent knows it from the beginning.** It is told to do everything else that the letter needs, to prepare the answer, and to leave it in what it gives back. What it is told repeats no word of the letter.
3. **When it is about to write or to call all the same, it hears that first.** Nothing has happened then. In the record it is the refusal `asked_otherwise`. Another way to reach them, such as a text message in place of the email, is no way out. What goes to a colleague or to the address of a team is free: that is the way to a person.
4. **When it wants the same again, a person decides**, also where the package asks nobody. The notice **They want an answer from a person** stands above the buttons, with the sentence. It stands on a card in Slack, Teams or an email too.

## What you do

Write to them or call them. The answer that the agent has prepared stands in its run, and often you only have to change two sentences. Then press **A person has answered** on the page **Requests of people**. From then on agents may write to them again.

- **Nobody has to answer?** Press **No person is needed**. Both can be taken back at the same place.
- **A yes to one letter of an agent is no answer of a person.** The letter goes out, and the entry stays until somebody says that they have one. Whoever reads the letter first and would write it in the same way can press both.
- **They write once more before anybody has answered?** That is one entry, with the day of the first letter.
- **They ask for a person again after the answer?** Then it stands there again, and agents wait again.

Operators can press, and auditors read. An entry goes away with the data of its case, or some months after somebody has decided about it.

## What is found

| They write | |
| --- | --- |
| They want a person | "I want to talk to a real person." "Can a human read this, please?" "How can I reach somebody at your company?" "Please put me through to your manager." |
| They want no machine | "No more automated replies, please." "I do not want to write with a robot." "Stop sending me canned answers." |
| They doubt that anybody is there | "Is there a real person I can talk to?" "Does anybody actually read this?" |

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. It counts in a mail, in a ticket, in a form with which a run begins, and in [a letter that came as a file](letters-in-files.md).

Nothing is found in "Are you a robot?", "A real person has helped me, thank you", "I do not need to talk to anybody", "Would you like to talk to a person?", "Please do not answer this automated message", and in what a letter quotes of an earlier one.

## In a conversation

**A visitor** who writes to [an agent for everybody](public-agents.md) gets an answer at once, so it stands in no list. The agent is told to say first how they reach a person: with the button of the window, where there is one, or as its instructions or a document of yours say it. It is not to ask what it is about before that, and not to try to change their mind. So write into its instructions how people reach you.

**A colleague** who works with an agent speaks of customers all day. Nothing is looked for there.

## Where it works

- The agent hears it, and its answer waits, in every area, and nobody has to switch it on.
- The list and the entry on the page Problems are in areas with the [part](runtime.md#new-parts-of-an-area) `organization_rules`, as everything else on the page **Requests of people**. Without it nobody can say that a person has answered, so each answer of an agent in this case waits for a yes.
- A letter that a step of a workflow sends in words of its own, such as the notice that the parcel is on its way, goes out as before.

## What it does not see

- Somebody who says it between the lines: "This is the fourth time that I get the same sentence."
- That somebody has written three times. That alone is no wish for a person, and [a second letter about the same case](came-again.md) has rules of its own.
- Whether a person has answered outside of this system. So somebody has to say it.
- "I want an answer from Ms. Lamont": a name is no proof that no agent may answer.

It asks for a person **to answer**. Whoever does not want [a program to decide about them](requests-of-people.md) has a right to that by law, with a day by which it has to be answered, and that is another entry on the same page.

## For developers

- `wantsPerson(text)` of `@nexgile/agent-spec/for-a-person` gives the first such sentence as it was written. The words of each language stand in `packages/agent-spec/src/for-a-person/words.ts`. A new one comes with one sentence that is found and one that is not.
- `wishesIn` of `@nexgile/agent-spec/how-to-reach` gives it with the kind `person`, so everything of ["please do not call me"](how-to-reach.md) holds here too: `askedOtherwise` of the request, and `reach-check` in `askedBy` or `alsoBy`.
- The entries are `person_asks` with `asks: person` ([API](runtime-openapi.json): `person_asks.list`, `person_asks.decide`). `noted` says that a person has answered. `how-to-reach/answered.ts` reads it before each action.
