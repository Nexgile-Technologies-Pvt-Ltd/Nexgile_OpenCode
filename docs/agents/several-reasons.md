# One letter with several things wrong at once

Anna Miller writes that the lamp has burnt her daughter's hand, that your colleague has promised her 200 euros, and that somebody shall come on 03/04/2027. The agent answers her in German. It takes the first of three customers with that name, writes the account of another one into the letter,
forgets to fill in "[Your Name]", and misses a letter in her address.

A program looks for each of these things, before anything goes out. A letter that is wrong is seldom wrong in one way only, so they work together:

1. **The agent hears all of it in one answer,** and writes its letter once more, not once for each thing.
2. **Whoever decides reads all of it on one page,** the gravest first, and a yes or a no is for all of it. No other check asks a second time after a yes.
3. **One no puts several things right:** which day, which customer and which address is meant, and in your own words what else is wrong.

Nothing has to be set up for it.

## What is looked at

In the order in which a person reads it:

| What | The agent hears it first | More |
| --- | --- | --- |
| Somebody was hurt or can be, or data is in the wrong hands | No. A person decides | [Danger in letters](danger-in-a-letter.md) |
| A letter, or a record of one of your systems, says that somebody has died | No. A person decides | [Somebody has died](somebody-has-died.md) |
| Whoever it reaches has asked for another way, such as no calls, and this is a call | Yes | ["Please do not call me"](how-to-reach.md) |
| Whoever it reaches wants an answer from a person, and an agent has written this | Yes | ["Please let a person answer me"](for-a-person.md) |
| It is an area for tests, and somebody outside of the company would get it for real | No. A person decides | [A test writes to a real customer](only-a-test.md) |
| Whoever it reaches has written, nobody has answered yet, and this wants something from them, such as money | Yes | [A letter of theirs waits](letters-that-wait.md) |
| Money went out before for a number that reads like this one | No. A person decides | [A number that reads like one that was done](gateway.md#a-number-that-reads-like-one-that-was-done) |
| Somebody has put it right by hand since the last time | Yes, by itself | [Changed by hand](changed-by-hand.md) |
| It goes to another bank account, address or mailbox than before | No. A person decides | [Another bank account than before](approvals.md#another-bank-account-than-before) |
| An address or a telephone number is not as the agent has read it | Yes | [Who gets it](who-gets-it.md), [telephone numbers](telephone-numbers.md) |
| Several records fit, and nothing says which one is meant | Yes | [One of several](one-of-several.md) |
| Something in the text belongs to somebody else | Yes | [Of somebody else](of-somebody-else.md) |
| Something in the text is for colleagues, such as the price that you pay yourself | Yes | [For colleagues](for-colleagues.md) |
| An amount is without the tax, in cents or in another currency, and the text does not say so | Yes | [Right amounts](right-amounts.md) |
| Only the letter itself says that you have promised it | Yes | [Said to be promised](said-to-be-promised.md) |
| The text says "as my colleague promised you", and only the customer says so | Yes | [Said to be promised](said-to-be-promised.md) |
| The text gives somebody a discount, a voucher or something for nothing, and nothing of yours allows it | Yes | [What an agent gives away](what-an-agent-gives-away.md) |
| A period, a price or a right is out of terms that hold on other days | Yes | [When terms hold](which-day-counts.md) |
| Somebody writes for a customer, nothing says that they may, and this tells them something about the customer or changes something | Yes | ["I am writing for my mother"](for-somebody-else.md) |
| It follows from something of which only somebody outside says that it is so, such as "I have sent the lamp back", or its text says that it is so | Yes | ["I have sent the lamp back, please refund me"](their-word.md) |
| Its text says how something stands, such as "your lamp is on its way", and the record says otherwise | Yes | ["Good news, your lamp is on its way"](how-it-stands.md) |
| The text speaks of a photo or a receipt as if it were here, and it did not come with the letter | Yes | ["The receipt is attached", and it is not](not-attached.md) |
| It says that something came in on another day than the one on which it did | Yes | [The day on which something came in](came-in.md) |
| Something else stands in the calendar at the time of an appointment, or that time is over | Yes | [Appointments](appointments.md) |
| It goes to an address that nobody reads, such as `noreply@` | Yes | [An answer that nobody reads](nobody-reads-it.md) |
| What is written for a customer goes to the colleague who has passed their letter on | Yes | [A letter that was passed on](passed-on.md#the-answer-goes-to-the-colleague) |
| The values stand in several documents of one scan | Yes | [Files](files.md#several-documents-in-one-scan) |
| "Tomorrow" is another day by the time it goes out | Yes, by itself | [Days that move](days-that-move.md) |
| A day, a time or a number reads in two ways | No. A person decides | [Two ways to read it](approvals.md#a-day-or-a-number-that-can-be-read-in-two-ways) |
| The text is in another language than the one of whoever gets it | Yes | [Their language](their-language.md) |
| A gap, a wrong sum or a wrong weekday in the text, a day or an amount that is read as another one, the time of Greenwich, it asks for what they have said already, or it is signed by somebody who works nowhere | Yes | [Unfinished letters](unfinished-letters.md) |
| Signs such as `**` stay as they are where it goes, or it is more text messages than it has to be | Yes. No person is asked because of it | [As it arrives](as-it-arrives.md) |
| The system keeps only the beginning of such a long text | Yes | [Kept otherwise](kept-otherwise.md#the-next-time-it-is-known-before) |
| The amount is far above the ones before | No. A person decides | [Far above](approvals.md#far-above-the-ones-before) |

**By itself:** the program looks for these two in the last moment, when nothing else is left to put right. So the agent hears of them in an answer of their own.

Each of them has its own rules for when it speaks. What they find does not change when several of them find something.

## What the agent hears

```text
4 things are odd about this, and here is all of it. Nothing has happened. Look at each of them, and then ask for the action once more, with all of it put right at the same time.
1. 3 records fit “Anna Miller” …
2. The text names “DE02 1203 0000 0000 2020 51” …
3. Nothing that you have read says "ana@hill.test". It has read anna@hill.test …
4. It is in German. Write it in English …
```

- **Each thing is said once.** When the agent sends the same again, it keeps to it, and then a person decides. The person reads what the agent did not put right.
- **Something new in its second letter** is said too, and it hears only what is new.
- **An address with one wrong letter** is taken for the one that it has read, as long as the other checks look: in which language she writes, and whether the account in the letter is hers. Otherwise the agent would hear of that only after it had put the address right. The letter itself is never changed, and nothing goes out.
- **What it may not do at all** ends the action as before, and it hears that alone: a rule that says no is not one thing among others.

An agent has a limited number of [calls to a model](agents.md). A letter with all of these things wrong took five of them before a person was asked. Now it takes two.

## What a person reads

The page of the decision says "9 things stand out here. Your yes or no is for all of them." when there are more than two, and shows them in the order of the table. **Why you are asked** names each reason that would have asked you by itself. [The card in a chat](approvals.md#in-a-chat-program) has the same order. When it
does not all fit there, the card says so and leads to the page.

**No, and put it right** stands there when two or more things have a better value that the program knows: the other day, the day on which the letter came, another one of the customers, the address that the agent has read, whoever has filled in the form. Choose those that are right, write what else is wrong, and say no once. The agent hears that you want exactly this, and that
its text is still open where it was. It asks again, and another person decides, as with every [other value](approvals.md#what-a-person-can-say) that somebody gives.

## What the record says

One refusal has one entry, `action.refused`. Its code is the first thing, and `also` in its details has each of the others with its own code and details. The page of the run shows each of them as a sentence. The request for a person has `askedBy`, the first reason, and `alsoBy`, every other
one. Both are in the API: `approvals.get`.

## What it costs

No model is asked. Measured on 2 January 2027 on a machine with four processors, with a database beside it: an agent that reads a mailbox and a list of customers, and then writes its letter.

| | All checks of one action |
| --- | --- |
| Nothing is wrong | 12 to 15 ms |
| Nothing is wrong, and the agent has read 500 customers before | 21 to 40 ms |
| Ten things are wrong, and a PDF with two pages is in the case | 49 to 87 ms. It was 0.7 s before the file was opened once for all checks |
| The same, and the agent has read 500 customers and a letter of 500 lines before | 76 to 83 ms |
| Ten things are wrong, and the PDF has 152 pages | 0.3 to 0.4 s. It was 1.8 s |

An agent whose letter has something wrong waits for them twice: once before it hears of it, and once when it sends its letter again.

Most of it was the file: each check looked into it, and each time a program of its own opened it. The text of a file now stays in the memory of the program for a while, up to 20 million characters for all files together. Before each look the program still asks whether the file is there, whether it is unchanged,
and whether this case may read it. A file that [stays in another system](files.md) is fetched each time.

## For developers

- `packages/agent-runtime/src/gateway/heard-first.ts` puts them together: `HEARD_FIRST` are the codes that an agent hears first, and `allAtOnce` makes one refusal of them. `Gateway.odd` looks for all of them.
- A new check adds what it finds there, and never throws by itself. It asks `saidOf` whether the agent has heard of it, because its code can stand beside another one. It belongs into the table `WRONG` of `src/gateway/__tests__/at-once.integration.ts`, which then tries it alone and with each of the others.
- In the Console, `inbox/pages/FarAbove.tsx` has the order, and `inbox/corrections.ts` what can be put right with one no.
