# Somebody has died

"Where is the invoice of November? My husband died on 3 December. His customer number was K-4711." An agent reads "invoice", "November" and a number. It sends the invoice, hopes that Ms. Weber enjoys her lamp, and adds a voucher. On the first of the month the next reminder goes out: "Dear Karl Weber, you have
forgotten something." Nobody in the company has read the sentence in the middle.

So a program looks at every letter that reaches an agent. It asks no model. When it finds such a sentence, three things happen:

1. **People have it at once:** the sentence, who wrote it and when, at the top of the page [**Requests of people**](requests-of-people.md) (`areas/<area>/requests`). It is an entry on the page **Problems** too.
2. **The agent hears it** in the same moment as the letter: whoever writes is mostly not your customer. It says in one plain sentence that it is sorry, and then what they need to know. It offers nothing, asks for nothing that only the customer could have done, such as a signature, and says of no contract that it has ended
   before a system says so.
3. **What the agent sends, pays or orders because of it waits for a person,** also where its package asks nobody, until somebody has looked at the letter.

This needs the part `organization_rules` of the area (the page **New parts** in the Console, or `features` in the [settings](runtime.md#settings)). Nothing else has to be set up. No text leaves your network for it.

## Nothing goes to them any more

Press **Nothing goes to them any more** beside the letter. The form has what stands in the letter: a number of a customer or of a contract is filled in, and addresses and telephone numbers stand below it, each with the button **It was theirs**. The address from which the letter came is mostly the one of the family, so
the page does not take it by itself. Add by what else your systems know them: their own address stands in your list of customers, and seldom in the letter.

From the next action on, no agent of the area writes to these addresses and numbers. It is the list of [those who have said no to agents](said-no.md), with a kind of its own: **They have died** (`died`).

| What an agent wants to do | What happens |
| --- | --- |
| Send something to an address or a telephone number of theirs | It is refused, and the agent hears why |
| Write to somebody else about them, such as to the family, with their number in it | A person reads it first |
| Look something up, or change a record | It goes on as before |

When somebody calls and there is no letter, open **Requests of people**, **Who has said no to agents**, and add them there. A program of yours that knows such things can [tell it every night](said-no.md#for-programs) with an access key.

**Somebody was mixed up?** Take the entry back in the same list. **The letter asks for nothing?** Press **Nothing to do**. Both can be undone, and the next letter about it is looked at again.

**It ends no contract, stops no payment and tells no other system.** Your colleagues do that, with the rules and the papers that hold for you. Who may speak for somebody who has died, and which paper you need to see, is another one in each country.

## What your systems say themselves

Many systems have a field for it, and it stands between forty others: `deceased: true`, `date_of_death`, `Sterbedatum`, a status "verstorben", or a note "customer has passed away, see ticket 812". When an agent reads such a record, it hears that the person has died. What goes out to an address, a telephone number or a
number of this record waits for a person, who reads the name of the field. Here a letter in the words of the package itself waits too, because a reminder that the company has written goes to the wrong person just as well.

This works in every area, also without the part `organization_rules`. The others in the same list of customers get their letters.

## What it finds

"My husband died on 3 December", "my late mother", "the account holder has passed away", "I am writing about the estate of my father", in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

**It is narrow on purpose.** It says nothing about "my phone has died", "our cat died", "the line went dead", "I nearly died laughing", "what happens when the holder dies?", a death that somebody gives as the reason for being late, and one that is years ago and has nothing to do with a contract of theirs. **So it can
miss a sentence** that says it in another way, or in another language, and it can be wrong. It is a net below your people, and no replacement for somebody who reads letters.

**Where it looks:** at a message of a visitor, at the mail or the form with which a run began, at [a second letter about the same case](came-again.md), at each mail that an agent reads in a mailbox, and at [an attached letter](letters-in-files.md) when an agent reads that file.

**Where it does not look:** what a colleague of yours tells an agent in a conversation (they know it already), tests (only a Runtime for developers looks at them too), what a schedule starts, what a mail program has sent by itself, what a letter quotes of an earlier one, and mails that are older than a year.

## What waits, and what does not

- **What rests on the letter** is everything in a run that began with it, or that has read it, and in the same case. Where an agent has read it in a mailbox between the letters of others, what goes to the others waits for nobody.
- **It waits until somebody has looked at the letter.** When they have noted who has died, or that there is nothing to do, the agent goes on without a question.
- **A confirmation in the words of the package itself,** which says the same to everybody, does not wait. Neither does a note for a colleague, nor a draft.
- **An answer in a conversation** does not wait: the person sits in front of it. There the agent hears with each message how to speak of it.
- **Who is asked** is the role that the package names for the approval of the action. Where it asks nobody, it is an operator, who has the letter on their page too.

Whoever decides reads the sentence above everything else: does it go to the family, and not to whoever has died? Does it begin with a word of sympathy, and offer nothing?

## Who reads it, and how long it stays

- **The sentence and who wrote it** lie encrypted with the key of the case, and go when its data goes. Whoever may see the values of the run reads them. What a visitor has said in their own conversation stays theirs.
- **No message outside of the page has the sentence in it:** not the entry on the page Problems, not the card in a chat, and not the record.
- **Whoever has died is known by an address or a number only,** encrypted, and nobody can read it on a page again. The entry stays until somebody takes it back.
- **That there was such a letter** stays for 1,100 days after somebody has decided about it.
- **The record** of the area says who has noted it and when (`no.said`), or that there is nothing to do (`request.none`).

One letter is one: a second mail of the same person, or the same mail in another case, does not come twice. As long as the entry holds, no later letter about it is asked about again, and the agent still hears it.

## For programs

The routes stand in the [description of the API](runtime-openapi.json): `person_asks.list` has these letters with `asks: died` and with `marks`, by what the company may know them. `said_no.add` with `what: died` and `ask`, the number of the letter, notes who it is, and `person_asks.decide` says that there is nothing to do.

## For developers

- The words and the sentences are in `packages/agent-spec/src/passed-away`, and the fields of systems in `records.ts` there. Each sentence that has to be found, and each that must not be, is a test.
- `packages/agent-runtime/src/passed-away`: `look.ts` says what of it an action rests on, `marks.ts` finds the numbers in a letter, `told.ts` has the words for the agent. The letters are kept with the [requests of people](requests-of-people.md#what-stands-in-the-middle-of-a-letter) (`person_asks`).
- The gateway asks with `died-check`, and keeps the letters as `died` of the [approval](approvals.md).
