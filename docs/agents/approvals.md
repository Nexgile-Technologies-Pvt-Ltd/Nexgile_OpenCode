# Approvals and questions

A run asks people for two things: whether an action may be done (an approval), and what it cannot know by itself (a question). This page says who is asked, what holds, and what the emails say. The code is `packages/agent-runtime/src/people`.

## What an approval is bound to

An approval is for one action with one input. It is bound to a digest (SHA-256) of the action, its input, the release, the case, the amount, and the data that was seen before. When one of them changes, the approval does not fit any more, and people are asked again.

- An approval is used **once**. A second action is refused, also when two programs try at the same moment. The same action after a restart gets the same answer; the [ledger](database.md) knows whether it was done.
- A yes stays when nothing was done with it. A pause, or the end of the program, can hold the action back in the last moment, when its approval was already marked as used. Then the approval is given again, and whichever step asks next uses it. It stays used as soon as a call has left, whatever came of it.
- Two steps of a run that ask for exactly the same thing at the same time wait for one answer. The yes is for both, and it happens once.
- When a person has taken the action back since, a yes of before does not fit any more, and the page says that it [was done before](gateway.md#asked-again-after-it-was-taken-back).
- When the same was done for [a number that reads like this one](gateway.md#a-number-that-reads-like-one-that-was-done), a person is asked, and reads what was done then.
- When a run asks again for exactly the same after a no, it gets the no of before. An agent cannot wear a person down.
- When an operator lets a failed step [go again](console.md), a no from before that does not count for the steps of the workflow, and nor does a request that nobody answered: people are asked once more, and see what was said before. For an agent the no still counts.
- When a step asks for something else than before, what it asked for first is taken back.
- When a run ends, what it asked for is taken back. After a yes that led to nothing, the approval says why nothing was done. What a person asks for to [take an action back](gateway.md#taking-an-action-back) stays: that is done after the run as well.

## An amount that an agent has calculated

When an agent has [calculated with code](calculate.md#what-it-says-about-a-decision) and asks for an action with an amount of money that nobody else has said, a person is asked, also where the package asks for no approval. The page of the approval says so, and shows the program beside the values on which the action rests. The people who approve this action otherwise decide. Where the package names nobody, those who answer for the action (`owner`) are asked.

## An amount below zero

Many systems keep a credit note as an amount with a minus: -4,000. It is as much money as 4,000, and it is not "above 500". So an approval with `when: decimal(${input.amount}) > 500` asks nobody about it. [The check of a package](checks.md#approval_not_below_zero) warns where that can happen. Write one of the two:

- The amount is never below zero: `minimum: "0"` at the field in `input`. The Runtime refuses every other one, and nobody is asked because nothing is done.
- It can be: `when: decimal(${input.amount}) > 500 or decimal(${input.amount}) < -500`.

A [limit](package-format.md#limits) that adds amounts up (`sum_of`) refuses an amount below zero by itself: otherwise a credit note would make room for a payment. Where [small ones are added up](#a-large-amount-in-small-parts) for an approval, a person is asked about each one below zero. So the check is quiet in both cases.

Programs write the minus in many ways: `-500.00`, `−500.00`, `EUR -500.00`, `-€500.00`, and `500.00-` in lists out of SAP. The Runtime takes them for the same amount wherever it compares one text with another: an answer with what it was read in, a [translation](#in-another-language) with its text, and two sentences that an agent [remembers](memory.md). `(500.00)`, `500.00 CR` and `500,00 H` can mean either, so they are never taken for a mistake by themselves.

On an approval page, in emails and in chats the minus stands right at the digits, `EUR -4,000.00`, so that no line ends between the two.

## A day or a number that can be read in two ways

A letter says "Please deliver it on 03/04/2027". In London that is 3 April, in Chicago 4 March. "1.234 kg" is more than a ton in Berlin and a little more than a kilogram in Dublin. An agent that takes such a value over has chosen one of two, and a delivery that was moved to the wrong month looks like every other one.

How an agent writes days and numbers itself, [is looked at too](unfinished-letters.md#another-day-another-amount). This here is about what it takes over.

So before an action is done, the Runtime looks for each day and each number of its input in the texts of the case: what started it, what people wrote, what the systems answered and the files. Where it stands there only in a way that can be read in two ways, this is what happens:

| What says which one is meant | What happens |
| --- | --- |
| The text itself says the one that the agent took: "Saturday 03/04/2027", "28/03/2027" beside it, "3 April 2027" in another place, "1.234,50 kg" | Nobody is asked for this |
| The text itself says **the other one** | A person is asked, in every area, whatever the package says |
| Nothing in the texts but the language: in a French or a German letter the day comes first | A person is asked only when the agent took the month first, in every area. English says nothing |
| Nothing in the texts, and the area says how people write here | As the area says it: a person is asked only when the agent took the other one |
| Nothing in the texts, and the area says `ask` | A person is asked |
| Nothing at all | Nobody is asked for this alone. Where a person decides about the action anyway, they read it |

Whoever is asked reads above the buttons: "The text says “03/04/2027”. That can be 3 April 2027 or 4 March 2027. This request takes it as 3 April 2027." So do the cards in a conversation and in a [chat program](#in-a-chat-program). The button "No, take 4 March 2027" says no and gives the agent the input with the other day, and the agent can go on with it. Nobody is asked about the same day twice in a run. Such a request is never decided together with others (`approval.together`). The people who approve this action otherwise decide, also where somebody decides alone about what they asked for. Where the package names nobody, those who answer for the action (`owner`) are asked.

**Say once how people write here.** An administrator chooses it on the first page of the area, under **How people write days and numbers here** (with the part `settings`), or writes it into the settings file:

```yaml
areas:
  orders:
    writing:
      days: day_first      # 03/04/2027 is 3 April. month_first: 4 March. ask: people write both here, so a person decides
      numbers: comma       # 1.234 is more than a thousand, and 1.234,50 has a comma. point: 1,234.50. ask: a person decides
```

- **What can be two.** A day whose day and month are both 12 or less and not the same, with a year, or without one behind a word such as "on" or "by". With points, as in 03.04.2027, and with the year first it is never two. A number of one to three digits, one sign and three digits: `1.234`, `12,345`. An amount of money in euros or dollars is not one of them, because nobody writes a thousandth of a cent: EUR 1.234 is more than a thousand. Nor is a number of pieces or people.
- **What counts as one text.** A letter, a file, an email, all that one person wrote in a conversation. The values that a system gives are one text, and a letter in a field of it is a text of its own: each has a writer, and each writer one way.
- **What the texts say counts more than the setting.** One customer from Chicago writes 03/28/2027 in a letter to Dublin, and the other days of this letter are read like it. Where the setting says `month_first` and a letter is in French, each says something else, so a person is asked.
- **Only actions are looked at**, and only fields of the input that are a day (`format: date`), a moment (`format: date-time`), a decimal or a whole number. An answer that names its sources is held to them: where the document shows how it writes its days, [only the one that it means counts](sources-of-answers.md).
- **A day that an agent works out** stands in no text, so mostly nothing is said about it. By chance it can be the other one: 30 days after 04/03/2027 is 3 April. Then it is looked at like one that was taken over, and whoever is asked sees what it is.

## "Tomorrow" in a letter of last Friday

A customer writes on Friday evening: "Please come tomorrow." The agent reads it on Monday. Whoever counts from Monday sends somebody on Tuesday, three days too late, and a visit on a Tuesday looks like every other one.

So before an action is done, the Runtime counts for each day of its input: does one of the texts of the case say a word such as "tomorrow", and does this day only come out of it when somebody counts from today, or from the day on which the run began, and not from the day on which the text was written? Then a person is asked, in every area, whatever the package says. They read: "The text says “tomorrow” and is from Friday, 1 January 2027. Counted from there it is Saturday, 2 January 2027. This request takes Tuesday, 5 January 2027." The button "No, take 2 January 2027" gives the agent the other day. All the rest is as for [a day that can be read in two ways](#a-day-or-a-number-that-can-be-read-in-two-ways): who decides, the cards, the emails, and that nobody is asked twice.

| What | How |
| --- | --- |
| The words | "tomorrow", "yesterday", "the day after tomorrow", "in three days", "in 2 weeks", "a week ago", "on Friday", "next Tuesday", "Friday of next week", "at the end of the month", in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish |
| When a text was written | The day above a letter ("Hamburg, 1 January 2027") or in the head of a mail, also of an [older one below an answer](old-mails.md). Else the time that the system gives beside the text, such as `sentAt` or `created_at`. Else when a message of a conversation was sent, when an event came in, or when that with which the run [began](starts.md) happened over there, and when nobody says it, when the run was asked for |
| Nobody knows it | Nobody is asked. It is the same for a file without a day above it |
| The text says the day itself | "Tomorrow, that is Tuesday", "by 5 January": nobody is asked about it. "On Tuesday I am away" does not count |
| Two can be meant | "Next Friday" is for some the coming one and for others the one after it. Each of them is right, and so is each day of "next week" |
| Shortly after midnight | Until 4 o'clock in the morning "tomorrow" can also be the day that has just begun |
| A list of a system | The free days of a calendar do not say why one of them was taken. A day that a system says by itself does |

Nobody is asked about a word that gives no day without a calendar of work, such as "in three working days", or about "today". And what an agent writes in a text, such as "Somebody comes tomorrow", is not counted: there the [check of the sentences](sources-of-answers.md) and the one who reads it have to look.

## "At three", by another clock

"Please call me on Friday at 3 pm", writes a customer in Berlin. The agent asks for an appointment at `2027-01-08T15:00:00Z`. The digits are right, and the `Z` is the clock of Greenwich: in Berlin that is four o'clock. In the list everything looks as it should, and the call comes an hour late.

So before an action is done, the Runtime holds each moment of its input (`format: date-time`) against the times of day in the texts of the case. A person is asked, in every area and whatever the package says, when one of these is so:

| The text says | The request has | What the person reads |
| --- | --- | --- |
| A time without a clock: "at 3 pm", "um 15 Uhr", "à 15h30" | The same digits with the zone of Greenwich, or with the one that the place of the workflow has in the other half of the year, and the text says nowhere the time that this makes | "The text says “3 pm”. By the clock of Europe/Berlin that is Friday, 8 January 2027 at 15:00. This request takes Friday, 8 January 2027 at 16:00." |
| A time with a clock: "3 pm EST", "15:00 UTC", "9 am New York time", "15 Uhr Londoner Zeit" | The same digits by another clock | The same, with the moment that the text means |
| "3 pm my time", and not where that is | The same digits by the clock of the workflow | That nothing says where the writer is. There is no other time to choose |

The button "No, take 8 January 2027 at 15:00" gives the agent the right time. What begins later on the same day, such as the end of the appointment, moves along by the same hours, and the button names it. All the rest is as for [a day that can be read in two ways](#a-day-or-a-number-that-can-be-read-in-two-ways): who decides, the cards, the emails, and that nobody is asked twice about the same moment.

- **The clock** is the `time_zone` that the [package](package-format.md) gives the workflow, and in a conversation the one of its `chat`. In a text a time without a clock goes by it.
- **Times** are read in digits and in words, in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish: "3-4 pm", "half past three", "halb vier", "15.30 Uhr", "1500 hrs". "At three" can be 3:00 or 15:00, and each of them is right.
- **Clocks** are known by their letters (EST, CET, MEZ, GMT+2), and by the names of places: the cities of the list of time zones, and some large ones beside them. "EST" in summer can be the clock of New York or the distance of winter, and each of them is right. "All times in EST" holds for each time of its text.
- **What does not count:** the line above a mail that says when it was sent, and times with seconds and without a clock, as they stand in the log of a program.
- **Nobody is asked** where no text says a time of day, where the text says the time that the request takes as well, and where a system says this very moment in full, such as the start of an appointment in a calendar. One of several free hours that a system offers does not say why it was taken.
- **What an agent writes itself**, such as "He comes at 14:00" in a letter, [is looked at too](unfinished-letters.md#the-time-of-greenwich).
- **What it does not see:** a customer whose place only stands in another system, such as an address in Texas beside "at 3 pm". The Runtime takes the clock of the workflow there. And a moment in a field without `format: date-time` is a text like every other one.

## A text that nobody has finished

"Dear [Customer Name], please find the label attached", and there is no label. Or "call us at 0800 123 4567", and the agent has read that number nowhere. Or "Dear Mr Kim", and the case says "Mrs Kim". Or "3 × 49.90 EUR, that is 139.70 EUR", and that makes 149.70. Or "on 04/03/2027", and the calendar says 3 April. An agent hears that before its letter goes out and can finish it. What it sends again all the same, and what a step of the workflow sends, a person reads first, also where the package asks nobody. What is found, and what to write where a system fills the gaps in itself, stands in [a letter that nobody has finished](unfinished-letters.md).

## A letter that says that somebody was hurt

"The lamp has burnt my daughter's hand", or "you have sent me the invoice of another customer", in the middle of a question about a parcel. In an area with the part `organization_rules`, people of the company have such a letter at once, and what an agent sends, pays or orders because of it waits for a person, also where the package asks nobody. Whoever decides reads the sentence above everything else. What is found, what waits and until when, stands in [a letter that says that somebody was hurt or can be, or that data is in the wrong hands](danger-in-a-letter.md).

## Somebody has died

"My husband died on 3 December", in a letter about an invoice. Until somebody of the company has looked at such a letter, what an agent sends, pays or orders because of it waits for a person. The same holds for what goes out to somebody of whom one of your systems says that they have died, in a field such as `deceased`. What is found and what waits stands in [somebody has died](somebody-has-died.md).

## A day that is another one by now

"We come tomorrow" was written on Monday, and somebody says yes on Wednesday. Whoever decides reads above the buttons what the word meant and what it means on the day on which the letter goes out, and can change the text. A yes counts for the day on which it was said. When the letter goes out on another day after all, and its words say something else by then, an agent writes them anew, and otherwise a person is asked, also where the package asks nobody. Which words count, and what is not seen, stands in [the letter says "tomorrow"](days-that-move.md).

## It came in on another day

A cancellation came in on 30 November, and the agent books it for 2 December, when it has read it. The agent hears the right day first. When it stays with the other one, a person decides, reads both days above the buttons, and gives the agent the right one with one press: "No, take 30 November 2026". How the Runtime knows when something came in, and which fields and sentences it looks at, stands in [It came in on 30 November, and it is booked for 2 December](came-in.md).

## Something else stands in the calendar at this time

Ten o'clock was free when the agent looked, and a colleague has entered somebody else since. Or two customers have asked for the same hour in the same minute. Right before an appointment is made or moved, the calendar is asked once more, and the agent hears what is free instead. When it stays with its time, a person decides, also where the package asks nobody. They read above the buttons who is busy and from when until when, and give the agent a free time with one press. What is looked at, and how you name a calendar in which several appointments may stand at the same time, stands in [Two customers get the same appointment](appointments.md).

## A text that holds on other days

The new terms hold from 1 January and say 14 days, and the order is of 28 December. The agent hears that beside the document and once more before it writes. When it stays with its "14 days", a person decides and reads both days above the buttons, also where the package asks nobody. How the Runtime knows on which days a document holds and of which day a case is, and what you can do so that nobody has to be asked, stands in [which day counts](which-day-counts.md).

## One of several

Three customers are called Anna Miller, and the action names one of them. When nothing in the case says that it is this one, the agent hears that first and can look further or ask. When it stays with it, a person decides, sees all of them side by side and can give the agent the right one, also where the package asks nobody. What decides which one is meant, and what is not seen, stands in [one of several](one-of-several.md).

## Something for colleagues in a letter

The agent has read the price that you pay yourself, or a note "do not tell customers", and it stands in its letter to a customer. It hears that before its letter goes out. What it sends again all the same, a person reads first, with where it stood. What is found, and what is not, stands in [something for colleagues in a letter to a customer](for-colleagues.md).

## A right number that is the wrong amount

Anna has paid 100 euros, and the agent writes "You get 84.03 euros back", because it has read the amount without the tax. The same happens with cents that are taken for euros, and with francs that are. The agent hears that before its letter or the money goes out. What it stays with, a person decides, with the field in which it stood and how much it is. What is found, and what is not, stands in [a right number that is the wrong amount](right-amounts.md).

## Something of another customer in a letter

The letter goes to Anna, and the account in it is Ben's: the agent has looked at five orders and has taken a line of the wrong one. It hears that before its letter goes out. What it sends again all the same, and what a step of the workflow sends with its words in it, a person reads first, with whose it is. What is found, and what is not, stands in [something of another customer in a letter](of-somebody-else.md).

## Values out of two documents of one scan

Five invoices lie in one scan, and the agent takes the amount of one and the account of the next. It hears that first. What it asks for again all the same, a person decides, also where the package asks nobody, and reads which value stands on which page. When all of it stands in one of the documents, the page says above the file on which page. How the Runtime finds the documents, and what it does not see, stands in [several documents in one scan](files.md#several-documents-in-one-scan). For a program, it is `papers` of `GET /approvals/{approval}`.

## Somebody writes that we have promised it

"Your colleague promised me 200 euros back", and no system, no rule and no colleague has said 200 euros. The agent hears that before any money is gone, and can look whether it is so. When it asks for the same again, a person decides and reads the sentence, also where the package asks nobody. What counts as such a sentence, and who can say that an amount is right, stands in [somebody writes that we have promised it](said-to-be-promised.md).

The other way round, an agent wants to write "as my colleague promised you", and only the customer has ever said so. It hears that before its letter goes out. When it writes it again, a person reads the letter first: [when the agent itself writes that it was promised](said-to-be-promised.md#when-the-agent-itself-writes-that-it-was-promised).

## The text gives something away

"As a small thank you, you get 20 % off your next order", and no rule, no record and no colleague allows it. The agent hears that before its letter goes out. When it writes it again, a person reads the letter first, with the sentence above the buttons, also where the package asks nobody. What counts as giving something, what allows it, and how to tell an agent what it may give, stands in [what an agent gives away](what-an-agent-gives-away.md).

## Something was to be attached, and it is not here

"The receipt is attached", and no file came with the letter. Whoever decides reads that above the buttons, before they decide on what the receipt would show. An agent that thanks for the receipt all the same hears it first. When it writes it again, a person reads the letter before it goes out. What counts as such a sentence, and when a file came after all, stands in ["the receipt is attached", and it is not](not-attached.md).

## Somebody writes for a customer

"I am writing for my mother." Whoever decides reads that sentence above the buttons, that nothing that was read says that they may, and each thing out of the records of the customer that the letter would tell them. An agent that wants to tell them all the same, or to change something for the customer, hears it first. When it wants the same again, a person decides, also where the package asks nobody. Who counts as somebody who may, and what stays their own, stands in ["I am writing for my mother"](for-somebody-else.md).

## Only the customer says that it is so

"I have sent the lamp back, please refund me." Whoever decides reads that sentence above the buttons, what a system says of the same, such as `return_status: expected`, and where they can look. An agent that acts on it hears it first: money that goes back, a second parcel, no more reminders, an invoice marked as paid. When it wants the same again, a person decides, also where the package asks nobody, and a step of a workflow waits for a person at once. A letter of the agent that says "we have received your payment", and no system says so, waits in the same way. What counts as such a sentence, and how you say that you take the word of a customer for it, stands in ["I have sent the lamp back, please refund me"](their-word.md).

## The text says one thing, and a system says another

"Good news, your lamp is on its way", and at the order stands `status: label_created`. Whoever decides reads the sentence above the buttons, the field with what stands in it, when it was read, and where they can look. The agent hears it first and can write how it really stands. When it wants the same again, a person decides, also where the package asks nobody. It is the same with an invoice, a refund, a return, a contract, an application and the stock. What counts, and how you say what a word of your system means, stands in ["Good news, your lamp is on its way"](how-it-stands.md).

## Somebody wants to be reached in another way

"Please do not call me, I am at work." Whoever decides about a call, a text message or an email reads that sentence above the buttons, what this would do, and when they can be called. An agent that calls all the same hears it first. When it wants the same again, a person decides, also where the package asks nobody, and a step of a workflow waits for a person at once. After "only after 5 pm" the yes can wait: the call goes out as soon as somebody has said yes. What counts as such a sentence, and whose number is meant, stands in ["please do not call me, I am at work"](how-to-reach.md).

"I have written three times, please let a person answer me." Whatever an agent wants to send to them after that waits in the same way, [until somebody says that a person has answered](for-a-person.md).

## A letter of theirs still waits

On Monday a customer writes that the lamp came broken, and on Tuesday another workflow reminds them to pay for it. Before something goes out that wants something from somebody, the Runtime looks whether a letter of theirs waits for its answer in any work of the area. Whoever decides reads so above the buttons, with the day of the letter and the way to its run. An agent hears it first and can leave the reminder. When it wants the same again, a person decides, also where the package asks nobody, and a step of a workflow waits for a person at once. What counts as such a text, which letters wait, and what a package can say for an action stands in [a letter of theirs waits](letters-that-wait.md).

## Somebody has changed it by hand

The same was done at this record before, and somebody has changed it since in the other system: a yes changes that back. A person decides that, also where the package asks nobody, and sees what stands there now beside what would stand there again. After a no, a run that starts by itself does not ask again as long as the same stands there. What counts as changed, what an agent hears before anybody is asked, and how a package says that others change it all day, stands in [somebody has changed it by hand](changed-by-hand.md).

When it was not a person but another one of your agents, and the same field goes to and fro between the two, the page names both, and a yes holds for 30 days: [two agents that do not agree](changed-by-hand.md#two-agents-that-do-not-agree).

## Several of them at once

A letter that is wrong is seldom wrong in one way only. The agent hears all of it in one answer and writes its letter once more. Whoever decides reads all of it on one page, the gravest first, and one yes or one no is for all of it. **No, and put it right** gives the agent the right day, the right customer and the right address with one no. What comes in which order, and what it costs, stands in [one letter with several things wrong at once](several-reasons.md).

## The system keeps something else

A system cuts a text after 40 characters, counts an amount in cents or moves a day, and it has shown that before. Then it stands on the request, with the part of the text that would be missing: a yes to 63 characters would be a yes to 40. What counts, and what follows from it, stands in [the system says "done", and something else stands there](kept-otherwise.md).

## What a system asks for by itself

Some changes wait for a person, also where the package asks for no approval: a post that everybody can see, a mail to many people, something that is gone for good. The [description of the ready connection](ready-connections.md#a-person-says-yes-first) says which ones and why, and the page of the approval tells the reason. The people who approve this action otherwise decide. Where the package names nobody, those who answer for the action (`owner`) are asked. An administrator can write actions that need no yes in this area into the settings of the connection (`asks_nobody`). Whoever takes something back has decided it themselves, so nobody else is asked for that reason.

## Somebody has said no

Whoever does not want that a program decides about them stands in the [list of the area](said-no.md). Each action about them then waits for a yes, also one that the agent otherwise does by itself. The page says so, with the number of the entry.

A [file that says more than its pages show](more-than-its-pages.md), such as one with changes that nobody has accepted or with a hidden sheet, goes to somebody outside only with a yes. The page names each file and what is in it.

Whoever has had [many messages from agents](messages-to-one.md) within 24 hours gets the next one only with a yes, where the rules of the area or of the organization say so. The page says how many they were, and from which packages.

An address at which [the last mail of an agent came back](came-back.md#the-next-mail-to-the-same-address), because there is no such address, gets the next one only with a yes, until somebody has said that the address is right.

## What would come of it

For some actions the input does not say what a yes does: a letter from a template, a change of 200 records, a lead that becomes a customer. A ready connection then [asks its system first](ready-connections.md#what-the-person-sees-before-the-yes), and the page shows the finished text, the words that stand there now where it takes their place, who gets it, who is left out and why, what is there already and what it costs. The yes is for exactly this. The system is asked once more when the yes is there. When it says something else by then, because somebody changed the template or a receiver no longer wants mail, nothing is sent, and the people are asked again with what has changed. The record keeps what was shown with the decision.

Below an email stands [what the company has below each of them](below-emails.md), where the rules say so. The page shows these words too, and when the company writes others before the email has gone out, the person is asked again.

## Far above the ones before

For weeks the refunds were of 40 euros or so, and two hundred of them got a yes. The next one is of 12,000. Whoever has said yes two hundred times does not see that by themselves, so the page says it below the amount: "Far above the ones before. Since 4 Oct 2026, people said yes to 212 like it. The highest was EUR 900.00, and half were EUR 48.00 or less." The list of the inbox has a mark for it, and the cards in a conversation and in a [chat program](#in-a-chat-program) say it too. The buttons come after that sentence.

- **What is compared.** The amount, the number of people to whom something goes, and the number of records that it changes, as [the system says them](#what-would-come-of-it). An amount in a currency in which there was none before is said too.
- **With what.** Requests of the last 90 days that got their yes: for the same rule, in the same workflow, asked of the same role. So nobody reads here what other roles are asked for. Tests are compared with tests, and no area with another one.
- **When.** There have to be ten of them at least. It has to be above every one of them, and by half, or ten times what is in the middle. A little more than ever before is not said: what stands there every week is read by nobody.
- **It stays as it was.** It is worked out when somebody is asked, and everybody who looks at the request later reads the same.
- **It waits alone.** Where a package lets people decide equal small ones together (`approval.together`), such a one is never among them.

It is a help for whoever reads, and no limit. What must never happen without somebody else belongs into the package: a [limit](gateway.md#limits), or `approval.people: 2`.

## A large amount in small parts

The package asks a person from 500 euros on. A customer writes five letters, or an agent has seen that the smaller one works, and five refunds of 499 go out: 2,495 euros, and nobody was asked. So a package says with `in_parts` what belongs together, and a person is asked as soon as the small ones are a large one together:

```yaml
approval:
  when: "decimal(${input.amount}) > 500"
  by: role:finance-lead
  deadline: 48h
  stand_in: role:finance-head
  in_parts: { sum_of: "${input.amount}", currency: EUR, over: "500.00", within: 30d, same: ["${input.customerId}"] }
```

The first 499 go out. With the second ones it would be 998, so a person is asked, and the page says why above the buttons: "Small ones are added up. Since 2 Jan 2027, one other for cus-1001 went out without a yes: €499.00. With this one it is more than €500.00." The cards in a conversation and in a [chat program](#in-a-chat-program) say it too, and the record keeps the sentence with the decision.

| Field | What it says |
| --- | --- |
| `sum_of`, `currency` | What is added up. Without a currency it is a number of pieces. Another currency is never added to this one |
| `over` | A person is asked when it is more than this, together with the one that is asked for now |
| `within` | For how long something counts, from one hour to 366 days. It is a moving window and no month: there is no first of the month on which it begins again |
| `same` | What belongs together, over all cases, agents and workflows of the area: the number of the customer, the account that gets the money, or both |
| `name` | Actions of the package with the same name are added up with each other, such as a refund and a voucher. Without it, each action by itself |

- **Only what nobody was asked about is added up.** What a person has said yes to, for whatever reason, does not count for the next one. Otherwise people would be asked about each one of five euros for a month after a large one.
- **What counts is what may have happened.** What failed for certain, and what somebody [took back](gateway.md#taking-an-action-back), does not count. What nobody knows yet does, and what a system has done twice counts twice. What a step of a workflow books and another one cancels counts too: there, a person is asked once too often and never once too little.
- **Ten at the same moment** wait for each other for this one question, so exactly as many go out as fit.
- **When nobody can tell, a person is asked:** when the number of the customer is missing or empty, and when the amount is below zero.
- **One spelling.** `CUS-1001` and `cus-1001 ` are one customer. Two customer numbers for one person are two: the Runtime cannot know it, so take what the money goes to where the input has it.
- **Each request waits by itself**, also where the package lets people decide [equal small ones together](#what-a-person-can-say). A no stays a no, also when the ones of before have left the window.
- **Tests and tries** are counted for their own case, and never with the real ones.
- The database holds no number of a customer for this, only a digest with a key of the Runtime, and the amounts. They are deleted a month after the longest window.

The [check of Studio](checks.md) warns when an amount leads to a person, nothing is added up, and the same thing can be done several times: when the key of the action holds the case, for example, each letter of a customer pays the same invoice once more. It is quiet where the key is what the thing is found by, such as the number of the invoice alone, because each invoice is then paid back once at most. Several invoices of one customer are still several refunds there, and the check does not know whether that is right: say it with `in_parts` where the input has the customer. Where small ones are fine, write `in_parts: { over: none, reason: "…" }`, and whoever approves the release reads the reason.

In the kit for TypeScript it is `inParts: { sumOf: 'amount', over: money('500.00', 'EUR'), within: '30d', same: ({ input }) => [input.customerId] }`, and in the one for Python `in_parts=approval.added_up("amount", money("500.00", "EUR"), within="30d", same=lambda c: [c.input.customerId])`.

It needs a Runtime that knows the field. An older one refuses the release and says so.

## Something else came for the case

A customer wrote a second letter while the run waits for a yes, and it says another amount. Above the buttons stands what came, when and from whom, and each field that says something else. The list and the cards say it too. Whoever says yes says that they have read it, and a yes that was faster than the letter does not count. [A second letter about the same case](came-again.md) says what a package can do with it.

## Another bank account than before

A letter that looks like one of the supplier says: "We have a new bank. From now on, please pay to this account." Somebody writes it into the order of the agent, the next invoice is a small one, and nobody is asked about small ones. Or somebody is asked, and the page shows an account number like every other. The money is gone weeks before the supplier sends a reminder. So a package says with `as_before` what has to stay as it was, and for whom:

```yaml
approval:
  when: "decimal(${input.amount}) > 1000"
  by: role:finance-lead
  deadline: 48h
  as_before: { to: ["${input.iban}"], for: ["${input.supplierId}"], within: 366d }
```

When money for this supplier goes to another account than in the last 366 days, a person is asked, however small the amount is. The page says above the buttons where the last one went, where this one goes, and how to find out: "Before you say yes, ask them in a way that you knew before, and not by a telephone number or a link in a new letter." When a person is asked anyway, because of the amount, they read the same. So do the cards in a conversation and in a [chat program](#in-a-chat-program), and the record keeps the sentence with the decision.

| Field | What it says |
| --- | --- |
| `to` | Where it goes, one to three values: the number of the bank account, the address for the goods, the email address |
| `for` | For whom it goes there, one to five values: the number of the supplier, of the customer or of the person. It holds over all cases, agents and workflows of the area. A fixed word alone is refused, because all suppliers would be one |
| `within` | For how long a place stays known after something went there, from one day to 366 days. Each payment begins it anew |
| `first` | What happens when nothing went out for these values before. `ask` asks a person, and that is so when nothing is written. `fine` asks nobody |
| `name` | Actions of the package with the same name know the places of each other, such as a payment and a refund. Without it, each action by itself |

- **A place is known when something went there.** What failed for certain and what somebody [took back](gateway.md#taking-an-action-back) makes no place known. What nobody knows yet does not either, until somebody has looked.
- **A yes makes the place known,** as soon as the action is done. The next ones go there without a question. The old account stays known too until `within` is over, because a supplier can have two.
- **Two at the same moment** for the same supplier wait for each other for this one question, so the second one knows of the first. While one to a new account waits for a yes, the next ones to it wait for their own.
- **When nobody can tell, a person is asked:** when the account or the number of the supplier is missing or empty.
- **One spelling.** `DE02 1203 0000 0000 2020 51` and `de02120300000000202051` are one account.
- **Each request waits by itself,** also where the package lets people decide [equal small ones together](#what-a-person-can-say).
- **After an upgrade nothing is known.** With `first: ask`, a person is asked once about each supplier. With `when: "false"`, only about those.
- **Tests and tries** are kept for their own case, and never with the real ones.

**Hand the account in the input.** When the agent looks it up and writes it into the action itself, this question sees what it wrote. When your own system takes the account from its list of suppliers, the action never holds it, and somebody who changes the list has changed it for everybody. Then put `as_before` on the action that changes the list.

**Write `first: fine` only where the number cannot come from a letter,** because whoever makes up a new supplier number beside the new account is the first one for it. Where the number comes from your own system, a new supplier was looked at there.

**Those who decide may not see the account.** An account number is [personal data](personal-data.md), and without a setting, the page shows a sign in its place. It then says that the two cannot be compared. An administrator of the area can let those who decide read it, with `iban` in [`shownToPeople`](content-checks.md).

The database holds no account number for this, only a digest with a key of the Runtime. It is deleted a month after the longest time. The last account on the page is read from the record of the action that went there, and when the data of that case is deleted, the page shows only when it was.

The [check of Studio](checks.md) warns when an action has a bank account in its input, asks a person only sometimes, and says nothing of this. Where it may go to any account, write `as_before: { to: anywhere, reason: "…" }`, and whoever approves the release reads the reason.

In the kit for TypeScript it is `asBefore: { to: ({ input }) => [input.iban], for: ({ input }) => [input.supplierId], within: '366d' }`, and in the one for Python `as_before=approval.known_place(to=lambda c: [c.input.iban], whose=lambda c: [c.input.supplierId], within="366d")`.

It needs a Runtime that knows the field. An older one refuses the release and says so. And it is no proof: a person who says yes without asking the supplier has made the wrong account a known one.

## A colleague has answered already

An answer to a customer waits for a yes, and meanwhile a colleague answers by hand in the help desk. The page says so above the buttons: "Eddie Editor has answered the customer already", with the time and the beginning of what they wrote. So do the cards in a conversation and in a [chat program](#in-a-chat-program). While the page is open, the system is asked once a minute, and when nobody has answered, the page says that too, and when it asked.

- **It was there when this was asked.** Then a person is asked because of it (`answered-check`), also where the package asks for no approval. They say yes only when this still has to be said. Such a request is never decided together with others (`approval.together`).
- **It came afterwards.** After a yes the answer does not go out like this. The run reads the conversation and decides anew, or, where the package has no read for that, a person is asked once more with the new message on the page.
- **Nobody can tell.** When the system does not say it, the page tells whoever decides to look there first.
- **In the mailbox of a person** only they read what stands there. Others read that there is an answer and since when.

The decision keeps what stood there. [When somebody else has answered the customer](observations.md#when-somebody-else-has-answered-the-customer) says what counts as an answer, and [which systems can tell it](customer-systems.md#has-somebody-answered-already).

## An email stands behind it

Anybody can write any address into an email. When such a mail began the run, or the run has read one, and nothing proves that it comes from this address, the page says so above the buttons: "Nothing proves who sent the email behind this." So do the list and the cards. Whoever sees it asks the person another way before they say yes. [An email says that it comes from Anna. Does it?](who-sent-it.md) says which mails count, and what a package can do before anybody is asked.

A mail can also be written to somebody else, with this mailbox only in its copy. When such a mail began the run, the page, the list and the cards say that too: what it asks for may be done already, or is for its receiver to do. [An email is written to somebody else, and we stand in the copy](only-in-copy.md).

## Nobody would read it

Anna has written through the form on your website, and the answer goes to the `noreply@` from which the form has sent it on. The agent hears that first, with the address out of the form. When it stays with the other one, or when a step of a workflow sends it, a person decides, and gives the right address with one press: "No, take anna@hill.test". Which addresses these are, and how the Runtime finds out who waits for the answer, stands in [The answer goes to noreply@](nobody-reads-it.md).

## It is written for a customer, and it goes to a colleague

Eddie has passed on a letter of Anna, and the answer "Dear Ms Miller, …" goes to him, because the email came from him. The agent hears that first. When it stays with it, or when a step of a workflow sends it, a person decides, and gives the right address with one press. More on that, and on the day that counts for such a letter, stands in [A colleague passes a customer's letter on](passed-on.md).

## It goes to an address that the agent has read nowhere, or to people who do not know each other

An agent can write an address wrongly or make one up, and it can put customers of different companies into one line "To". It hears both once and can do it better. When it stays with it, a person is asked, and reads above the buttons which address stands nowhere and which one the agent has read. The button "No, take mara@hill.test" gives it the right one. [Who gets this email, and who sees whom](who-gets-it.md) says what counts.

A telephone number can have the wrong country in front, be one that costs some euros a minute, or belong to a country where you have no customers. [The right telephone, in the right country](telephone-numbers.md) says what the agent hears, and when a person decides. Below the values of each request that reaches a telephone stands in which country it is, and where its number is from.

The same happens when the letter is in German and whoever gets it writes in Polish. The agent writes it again in their language. When it stays with it, a person reads which language it is, and says yes, or no with the language that they want. Nobody is asked about it a second time in this case. [The language of whoever reads it](their-language.md) says what counts.

## In an area for tests, somebody outside would get it

An agent is tried with a real letter, and the area has a real mailbox. So a person decides before something goes from an area with `forTests` to somebody outside of the company, reads who that is, and has it sent to themselves with one press: [A test writes to a real customer](only-a-test.md).

## A rule that asks too often

Somebody who is asked 400 times and says yes 400 times does not read the next one either. The page **Which rules ask people most** (`inbox/asked-often`, a link below the list of the inbox, for builders, operators, auditors and administrators) shows each rule of the last 30 or 90 days or the last year, the one that asks most first: how often people said yes and no, how often nobody answered, and when the rule asks. For rules with an amount, a table says what a limit would change:

| If nobody were asked up to | People would not be asked about | Of these, somebody said no to |
| --- | --- | --- |
| EUR 20.00 | 210 of 412 | 0 |
| EUR 50.00 | 380 of 412 | 0 |
| EUR 20,000.00 | all 412 | 5 |

Where nobody has said no to at least half of them up to an amount, the page says so in a sentence, and where nobody has ever said no, it asks whether a person is needed each time. It says nothing about a rule with fewer than 20 answers. Whoever owns the package then changes the condition `approval.when`, and the next release has it.

**It is about rules and not about people.** The page and its route (`GET /api/v1/areas/<area>/asked-often?days=90`) name nobody who decided and no case, and they do not say how long somebody took. The Runtime counts that nowhere. Amounts stand there in round steps, never the one of a case. Tests and what takes an action back are left out, and of more than 50,000 requests the newest are counted.

**Whoever presses faster than they can read hears it.** When somebody says yes to ten requests in a row, each within three seconds after its buttons stood there, the next page tells them so, once and calmly: if there is nothing to read in them, the rule asks too often. Only the open page knows it. It is not stored, not even in the browser, it is not sent, and nobody else is told. It holds nothing up: every yes counts as before.

## Who may decide

The package names a role or a person (`approval.by`), and somebody who stands in (`stand_in`). Who may decide is looked up **when the person decides**, not when they were asked: who lost the role an hour ago cannot decide any more.

| Person | May decide |
| --- | --- |
| Has the role | Yes, until the last end |
| Stands in | From the deadline on, or earlier when an approver gives it to them |
| Started the run, or it happens in their name | No, unless the package allows it (`own`) with a reason. The reason is kept with the decision |
| Has the role, and somebody else wants it for themselves alone (`own.only`) | No, and they do not see it. See below |
| Said no before and wanted this instead | Never: it is [their own request](#what-a-person-can-say) now |
| Is the one whom it is about, and the package says so (`never_by`) | Never, and they do not see it. [See below](#when-it-is-about-somebody-of-your-own) |
| Has no role in the area any more, or a closed account | No |

With `people: 2`, two different persons have to say yes. One no is enough for a no.

**What somebody wants for themselves alone.** A help desk asks before it opens a ticket, and everybody in the company has the role `employee`. With `by: role:employee` alone, all of them would get an email about each ticket, and read what a colleague has written. With `only: true` the person themselves is asked, and nobody else:

```yaml
approval:
  when: always
  by: role:employee
  deadline: 24h
  stand_in: role:it-lead
  own: { reason: Everybody may open a ticket for themselves., only: true }
```

- It is the person in whose name the run works, or who has written in the conversation. They need the role in `by`.
- Until the deadline no colleague gets an email or a card, finds it in the inbox, or can open its address. The stand-in learns that something can come, and not what. Operators and auditors see it, as they see every case. From the deadline on, or when the person gives it away, the stand-in is asked too.
- A run that works for nobody, such as one of a schedule, asks everybody in `by`. So does one for somebody without this role. Otherwise nobody could answer.
- When a check of the Runtime has found something, such as an address in a text that leaves, the stand-in decides and not the person who wrote it.
- That the agent has looked into a guide before is no such finding: the person still decides alone, and their card says when the words rest on a page that nobody has approved.
- It does not go together with `people: 2`.

## When it is about somebody of your own

Anna leads the finances. Her expense report comes out of the travel program, an agent reads the receipts, and the payment waits for a yes of `role:finance-lead`. That is Anna. Nobody started the run, because a system did, so `own` keeps nobody out, and Anna says yes to her own 840 euros. The same happens with a pay rise of the head of personnel, with the leave of a manager, and with a voucher for somebody in the support.

Only the data know whom it is about. So the package says where their address stands there, and the Runtime keeps this person out of the decision:

```yaml
approval:
  when: always
  by: role:finance-lead
  deadline: 48h
  stand_in: role:finance-head
  never_by: ["${input.employee}"]
```

- **They are not asked, and they find nothing of it:** no email, no card, no line in the inbox. Its address answers as one that does not exist, because it can be their own pay rise. Who sees every case of the area, such as an operator, sees this one too, and reads why they cannot decide.
- **Nothing lifts it.** Not `own` with its reason, not that they stand in, not a stand-in for somebody who is away, not an approver who gives it to them, and not that two people decide. Who takes part in it through a card in a chat program is the same person there.
- **Whoever is left decides.** When nobody else has the role, the stand-in is asked at once and not after two days. When it is about the stand-in too, the time runs out, and the operators hear that nobody can decide, as with every request that nobody can.
- **The others read it:** "Not asked, because it is about this person: anna@acme.test." So nobody forwards it to Anna to hurry her up. The record keeps the sentence with the decision.
- **It is the person who counts, and not how the address is written.** Capital letters make no difference. Who got another address since they were asked is kept out, and so is who signs in for the first time after that. Somebody with two accounts is kept out with both, when the directory of the company [says that they are one person](change-sign-in.md).
- **When nobody can tell who it is, nothing happens.** The field is empty, or a name stands there in the place of an address: then the action is refused, nobody is asked, and the agent or the operators read which field it was. A yes of anybody would be a guess. Where there can be nobody, say so with a second action without `never_by`, or ask for the address first.

A value is an email address, or a list of them: the travellers of a team, the two people of a swapped shift. `never_by` takes up to 10 such values, also an address as it is, and keeps out at most 1,000 people. It can stand in each needed approval, beside `own`, `only` and [`in_parts`](#a-large-amount-in-small-parts), and in each [question](#questions) of a workflow:

```yaml
- id: fits
  title: Ask whether the receipts are all right
  kind: ask
  to: role:finance-lead
  never_by: ["${input.employee}"]
  question: "Two receipts are above our limit. Are these paid too?"
  form:
    - { id: decision, label: Are these paid too?, kind: choice, required: true, options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] }
  deadline: 48h
```

In the kit for TypeScript it is `neverBy: ({ input }) => [input.employee]`, and in the one for Python `never_by=lambda c: [c.input.employee]`. Studio has a field for it in the form of an action and of a question.

**Where the package says nothing, people hear it all the same.** When the email address of whoever decides stands in the input of an action, their page and their card say: "This may be about you. Your own email address stands in this request." They can still decide, because an address can also stand there as the one who wrote the order. The decision then keeps that their address stood in it, and everybody who sees it later reads that. The [check of a package](checks.md#approval_of_own) warns where an input has a field for somebody of the company and nothing is said.

What it does not do:

- It knows a person by the address that your sign-in service or your directory says. A private address of Anna in the travel program is somebody else for it. Take the address out of the system that has the right one.
- Two people who say yes for each other look like any two people. Nobody but you can see that, in the decisions of the record.
- The plan of an agent, what it does on a computer, and a change that it wants to push are decided without it. The actions that they lead to have their own approval with their own `never_by`.
- When somebody [takes an action back](gateway.md#taking-an-action-back) and that needs a yes, an address that nobody can read keeps nobody out. Otherwise a mistake would stay.

The database holds no address for this beside the request: only a digest of each, and the numbers of the accounts that had it. They go with the personal data of the case. It needs a Runtime that knows the field. An older one refuses the release and says so.

## Time

With a deadline of 48 hours:

| After | What happens |
| --- | --- |
| 0 | Everybody with the role hears that it waits. When fewer people have the role than are needed, the operators hear it now, not after the deadline. When too few of them [are here](#when-somebody-is-away), the stand-in is asked now |
| 24 hours | Who has not answered is reminded. When fewer are left than are needed, because somebody has gone or lost the role, the operators hear it |
| 48 hours | The stand-in is asked, and has the time until the end. When that is the same person, or nobody, or still too few, the operators hear it |
| 72 hours | The stand-in is reminded, and the operators hear it when too few are left |
| 96 hours | It is over: after twice the deadline, or after the time that the package names in `give_up`. **No answer is never a yes.** The step ends as the package says in `on_failure` |

**When people come and go while something waits**, the Runtime looks again within 10 seconds, or as soon as a program runs:

- Whoever gets the role hears what waits, all of it in one email. A new stand-in hears it once the stand-in is asked.
- When fewer people are left than are needed, the operators hear it, as at the beginning. A yes that somebody gave before they left counts.
- What an approver asked back goes to the operators when nobody of those who started the run is here any more.

**The whole case needs more time than that.** The `deadline` of the workflow counts from the moment when the case was taken, and it ends every question that is still open. With `deadline: 48h` here and in the workflow, the stand-in is never asked, and with `4d` in the workflow the steps of `on_failure` never begin. The check of the package says it, and counts the waits before the step too ([NO_TIME_LEFT](checks.md#no_time_left)).

Without a stand-in, those who were asked have all of this time: with a deadline of 48 hours they are reminded once, after 48 hours, and it is over after 96. When no program ran at the deadline, the stand-in is asked when one runs again, and has the whole time from then on. A decision after the last end is too late, also when no program has looked at it yet.

### Only while people work

Every hour counts, also at night and on weekends. An approval with `deadline: 24h` that is asked for on a Friday at 15:00 is over on Sunday at 15:00, before anybody has seen it. So the package can say which part of the time counts, with `clock` beside `deadline`:

```yaml
approval:
  when: always
  by: role:finance-lead
  stand_in: role:finance-head
  deadline: 1d
  clock: working_days
```

| `clock` | What counts | Asked for on Friday at 15:00 |
| --- | --- | --- |
| Not there | Every hour | With `deadline: 1d` the stand-in is asked on Saturday at 15:00, and it is over on Sunday at 15:00 |
| `working_days` | Each day on which people work, from midnight to midnight | With `deadline: 1d` the stand-in is asked on Monday at 15:00, and it is over on Tuesday at 15:00 |
| `working_hours` | Only the hours in which people work. `deadline` and `give_up` stand there in hours or minutes, because a day of work has not 24 hours | With `deadline: 8h` and work from 09:00 to 17:00 the same |

It holds for the reminders, the stand-in and the last end, for a question back, and for `remind` and `end` of [people outside](outside-answers.md). The places are the `approval` of an action, a step of the kind `ask`, and what is asked about a [plan](plans.md), a [computer](computer.md) and a [workbench](workbench.md). The `deadline` of a workflow, the `timeout` of a step and a step that waits go by every hour. The check of a package counts a weekend when it looks whether the case has enough time ([NO_TIME_LEFT](checks.md#no_time_left)).

**When people work** is said by an administrator of the area, in the Console under **People and keys**, **When people work**, or in the settings file:

```yaml
areas:
  finance:
    timeZone: Europe/Berlin
    features: [flows]
    workingTime:
      week: { mon: "08:00-16:30", tue: "08:00-16:30", wed: "08:00-16:30", thu: "08:00-16:30", fri: "08:00-14:00" }
      holidays: de-be
      closed: ["2027-12-24", "2027-12-31"]
```

- **The week** has from and until for each day on which people work. A day that is not there is free. A night shift ends on the next day (`"22:00-06:00"`) and belongs to the day on which it begins. `"00:00-24:00"` is a whole day.
- **The public holidays** are those of a [schedule](schedules.md): the rules of each place stand in the program, for every year, and no service is asked.
- **Until somebody says it**, Monday to Friday from 09:00 to 17:00 counts for a package with `clock`, in the time zone of the area and without public holidays. In the [tests of a package](tests.md) this usual week counts always, so that a test has the same result in each area.
- **What the Runtime asks by itself**, such as whether something [may go to a model](content-rules.md), has no package that could say it. It counts every hour, as before, until an administrator has said when people work. From then on it counts working days. Two questions keep their two weeks and their month of every hour: whether a person connects their account, and what happened before a restore.
- **What waits already keeps its time** when somebody changes the week. What comes later goes by the new one: a stand-in who is asked late, and a question back.
- **When the clock changes**, a working day is an hour shorter or longer, and the hours of work stay the same.

The page of an approval and of a question says "Only working days count" beside the time until which somebody can answer.

This is about your own people. From when until when agents may write to the telephones of others is [another rule](night-rest.md).

### When somebody is away

Whoever goes on holiday opens the [inbox](console.md#inbox), presses **I am away…** and chooses the last day. For somebody who is ill and cannot say it, an administrator does it on the page [People and keys](console.md#people-and-keys), for their area. Nobody is asked why.

| While somebody is away | |
| --- | --- |
| Something new waits, and enough others with the role are here | They are asked, as always |
| Fewer are here than have to say yes | **The stand-in is asked at once**, and not after the deadline. Nothing else changes: the first ones can still decide, and the last end stays. The page says "Not enough of those who are asked first are here" |
| There is no stand-in, or too few of them are here either | The operators hear it at once. They give somebody the role, or wait |
| Something waited already when they said it | The same, within 10 seconds |
| Something that only this person can answer: what was [asked back](#what-a-person-can-say) of the one who started the run | It goes to the operators at once |
| Messages | None comes to them: no email, no card in a [chat program](channels.md), no reminder. The first round on the day after the last one sends what still waits, all of it in one email. They can come back earlier with **I am back** |

- **Nobody gets a right by it.** The stand-in is the role that the package names, and has it already. Where two people have to agree it takes two, whoever started a run does not say yes to it, and a role that nobody has stays one that nobody has.
- **Whoever is away can still decide.** They keep their roles, their sign-in and their inbox.
- **A warning that somebody may be in danger** ([harmful content](harmful-content.md)) goes to them all the same. What nobody else would hear does too: when every operator of an area is away, they hear that something waits for nobody.
- **[Alerts](alerts.md) and reports** to an address go on, because they go to an address and not to a person.
- **The days** are those of the area, by its time zone, up to 400 days ahead. What the person says holds in every area in which they have a role. What an administrator says holds in theirs, and the person reads that an administrator has said it and can end it.
- **What stays of it.** The row goes as soon as the last day is over, so nobody can count later how often somebody was away. What an administrator says stands in the [record of the area](record.md) without the days (`person.away`, `person.here_again`), because it can bring a decision to somebody else. What people say of themselves does not stand there. Administrators and auditors see on the page of the people who is away and until when.

For programs: `PUT /api/v1/me/absence` with `lastDay`, and `firstDay` when it is a later one than today, and `DELETE`. The same of somebody else: `/api/v1/areas/<area>/people/<person>/absence`. `passedOn` of an approval and of a question says that the stand-in was asked before the deadline.

## What a person can say

- **Yes**, for exactly what is shown. A yes with changes does not exist. It can say [when it goes out](#a-yes-for-later).
- **No**, with a reason. The person can add what they want instead, such as 300.00 in place of 500.00. The run may then ask with that, as a new request.
- **"Change the text"**, where an agent wants to send or publish something and the page shows its text. The person writes it as it should be. For the Runtime this is a no with what they want instead: the agent reads it and can ask again with it, and another person says yes, because the text is theirs.
- **Whoever has said what they want instead does not say yes to it.** It is their own request then, and another person with the role decides, or the stand-in. The Runtime finds this out itself, in everything that was asked in the same case. A request is theirs when it says the same as what they wanted, or when a text that they wrote stands in it: also when the agent adds a hashtag, sends other pictures with it, or takes the same words for another network. So give a role that decides about texts to two people or name a stand-in, or nobody is left who can say yes. Whoever is asked [alone about something of their own](#who-may-decide) still decides it, also in their own words.
- **A question back.** The person who started the run answers it; when a schedule or an event started the run, or that person has left, the operators do. The clock goes on. The answer stands beside the request, and is a part of what the approver saw. At most 20 for one approval.
- **"Give it to the stand-in"**, before the deadline. The last end stays.
- **"Take it back"**, for some seconds after a yes or a no, and for as long as nothing has come of a yes ([I have pressed the wrong one](#i-have-pressed-the-wrong-one)).
- **Yes to several at once**, only when the package says why they are alike (`approval.together`), and only for open approvals of the same action, rule and currency that this person may decide. Each is a decision of its own: one that somebody was faster with does not hold up the others.

How the page of the [Console](console.md#inbox) shows all this, and what it hides from whom, stands there. Yes and no can also be said [in a chat program](#in-a-chat-program).

When two people answer at the same moment, the first answer counts, and the second person sees it.

## I have pressed the wrong one

Whoever decides the twentieth request of a morning presses Yes, and sees in the same moment that it was the wrong one. So a decision counts some seconds later, and until then whoever decided takes it back with one press. Then it is as if they had not decided: the request waits for everybody again, with its old deadline.

- **Until it counts, nothing happens.** The approval stays open with the time (`countsAt`), no step goes on, and nobody gets an email. Whoever else may decide it reads who has decided, and can do nothing meanwhile. Whoever pressed the wrong one sees it over the page on which they stand by then, with **Take it back** and the seconds that are left. On a keyboard it is Ctrl+Z, or ⌘Z on a Mac.
- **How long** an administrator says on the overview of the area: 5 seconds without that, at most 10 minutes, and 0 when a decision counts at once ([`takeBackSeconds`](area-settings.md)). Whoever listens to a page instead of seeing it needs 30 seconds or more. What follows from a yes waits as long, so an area in which people decide while a customer is on the telephone takes few.
- **"Do not wait"** lets it count at once. It is there when the time is longer than 15 seconds.
- **As long as nothing has come of a yes, it can be taken back without any time.** The first yes of two, until the other person has said theirs. A yes [for later](#a-yes-for-later), until its time. A yes whose action has not gone out, because the system does not answer, the work is paused, or [it is night there](night-rest.md). That one is not open any more, so the request ends, and the run asks anew when it comes to this place again.
- **What is done is never done with a yes that was taken back.** The action goes out with the yes in one transaction with its key, and so is the way back: of two that come in the same moment, one wins. Whoever was too late reads that it counts already. Then the way is to [take the action back](gateway.md#taking-an-action-back), where the package can.
- **Nobody takes back what somebody else has said.** When one of two has said yes and the other one no, a yes that is taken back in these seconds changes nothing in the no.
- **Everywhere the same.** In the inbox of the Console and for several at once, in a conversation, on a [card in a chat program](#in-a-chat-program), and on the page of [somebody outside the company](outside-answers.md).
- **Not for answers to questions.** An answer is the output of a step, and the run goes on with it at once.

The [record](record.md) keeps both: that it was said (`approval.said`) and that it was taken back (`approval.taken_back`), each with its person and its time.

For a program, `POST /api/v1/areas/{area}/approvals/{id}/decide` counts at once, as before, unless the body has `mayTakeBack: true`. Then the answer has `countsAt`. `POST …/approvals/{id}/take-back` takes back what the signed-in person has said: `taken`, `late` when something has come of it, or `refused` with `not_said` when nothing of theirs stands there. The same decision sent once more without `mayTakeBack` lets it count at once. With `sameAgain: true` as well it is no new answer: when the first one does not stand any more, because the person took it back in another window, it is refused (`not_said`) and nothing is decided. The yes of a tester who tries a draft, and the answers in a [test of a package](tests.md), always count at once. A yes never counts later than five seconds before the end of the request.

The record of the run keeps for each yes and each no the person, the time, the role, the rule that asked for the approval, and the text that the person saw, word for word, with the name and the SHA-256 of [each file](files.md#who-can-open-a-file) with which the run began. In that text, signs that nobody sees are written out, letters that only look like Latin ones are named, and a text that would look like no value, or that begins or ends with a space, stands in quotation marks. It is written at that moment, so of two people the first yes stands there too while the second person is still asked.

A field that [names the person](package-format.md#the-person-in-an-action) for whom the run works stands there with their name and "from the list of people": neither the agent nor a text has written it.

## A yes for later

Where the page shows [what would come of it](#what-would-come-of-it), such as a post or a mail, a yes can say when it goes out: tomorrow at nine, or a day and a time that the person names, in their own time zone. The Runtime waits until then, not the other system, so it works the same for every connection.

- **Nothing leaves before.** The approval stays open with its time (`goesAt`), and the step of the run waits. It is no answer yet for whoever asks whether there was one.
- **It can be stopped until then.** Everybody who may decide the approval can still say no, with a reason. Whoever has said yes can also name another time, or send it at once. After its time neither is possible.
- **It is looked at once more at its time.** The system is asked again what would come of it. When that is something else by now, such as another name of the account or another picture, the yes does not fit any more, and people are asked anew with what is different. When what it is about is gone, the step fails and nothing is written.
- **Whoever said yes must be allowed to decide at that time too.** When they have lost the role or their account is closed, somebody is asked anew.
- **Not at night.** When the area lets [nothing go out at that hour](night-rest.md), it goes out in the morning after it, and the yes holds until then.
- **An hour late is too late.** When no program ran at its time, or a stop held everything back, it still goes out within one hour. After that somebody is asked anew: a greeting for the morning is wrong in the evening.
- **What the words say on that day.** The Console says beside the chosen time when a word such as "tomorrow" [means another day by then](days-that-move.md).
- **The latest time** is the end of the step or of the workflow, the time until which the system takes it (Instagram takes an answer for 24 hours), or 90 days, whichever comes first (`latest`). A yes is for now alone where the action has nothing to show, where something is taken back, in a test, and where another program than a run waits for the answer, such as one that calls over MCP.
- **Where two people are needed**, each names a time or none, and it goes out at the later one.
- In the inbox of the Console it leaves the list of what waits, and stands under **Goes out later**, in the order of its times. The overview counts it apart.
- **Whoever said yes can take it back** until its time ([I have pressed the wrong one](#i-have-pressed-the-wrong-one)). Then the request waits for everybody again, and not as with a no, for nobody.
- A card in a chat program has a yes for now alone. When somebody has put the approval off in the Console, their card says so.

The [record](record.md) keeps each yes with its time (`approval.said`, `goesAt`), also when the same person names another one. `POST /api/v1/areas/{area}/approvals/{id}/decide` takes `goesAt` with a yes; the answers `time_wrong`, `time_over`, `time_too_late` and `no_later` say why a time was not taken.

## Questions

A step of the kind `ask` has a form: choices, numbers, dates, texts, yes or no, files. The first answer that fits the form is the output of the step. An answer that does not fit is refused with a sentence for each field, and the question stays open. Who started the run may answer, because a question is not a permission. Where the answer is one all the same, such as whether a receipt is all right, [`never_by`](#when-it-is-about-somebody-of-your-own) says who is not asked because it is about them. An answer is [looked at](content-checks.md) before it is kept: what the area hides stands as a sign in the inbox, in the record and in the output of the step, also for the person who wrote it.

| Limit | |
| --- | --- |
| Fields in a form | 30, without fields inside of fields |
| A text | 20,000 characters |
| A day | From the first to the last day that the form names, with both |
| A file | 1 byte to 50 MB, or to `max_bytes` of the field, and only of its `types`. The type is what the browser says, so it helps a person and is no check of the content. Kept in the object store with its run, and only usable by the person who gave it |

The words of the form go with the question: the label and the help of a field are its `title` and `description`, and `details` holds the words of each choice, the possible days, and the kinds and the size of a file (`formDetails` in `@nexgile/agent-spec/schema`).

Numbers with decimals are text (`"300.00"`), so that no amount is rounded.

**Open a file that somebody gave.** The answer holds the number of the file, `file-0193…`, and so does everything that the package hands it to. The Console shows the file with its name wherever its number stands, and a click saves it. Programs ask `GET /api/v1/areas/{area}/files/{file}` for what it is, and `…/content` for the file itself.

- **Who can open it:** whoever sees the answer (operators, auditors, and those who could have answered), and whoever has to decide or answer something in the same case that names the file. Nobody else hears that it is there. Before the answer, only the person who gave it opens it. One that they replaced before they sent the answer, nobody opens.
- **A browser saves it and never shows it as a page**, whatever is in it. Its name and its type are what the browser of that person said. Nobody has looked for a virus: that is for the program on your computers that does so for every file from outside.
- **An agent reads its text** when its input has a field [with the format `file`](agent-step.md#a-file-in-the-input). A business system gets the number alone: no connection sends a file.
- **When it is lost** in the object store, or other bytes lie there, the page says so. The [check of the backup](restore.md) finds such files too. With the [personal data of the case](record.md#delete-the-personal-data-of-one-case) it is deleted.

## In a chat program

An area can let its people answer approvals and questions in Microsoft Teams and in Slack, on a card in the chat with them alone ([channels](channels.md#approvals-and-questions)). An administrator chooses for each chat program which approvals: none, those up to an amount, or all, and whether also those that cannot be undone. Without a choice there are none.

- **It is the same answer.** It goes through the same check of who may decide, the same limits, content checks and look at the data of now, and the first answer counts, wherever it was given. The record names the chat program beside the person, the time and the text that they saw, which is then the text of the card.
- **Only yes and no**, with a reason, and the answer to a question. Asking back, giving it to the stand-in, wanting other values and saying yes to several at once stay in the Console.
- **"Take it back" stands on the card** until the answer counts. That is at least 15 seconds there, because a chat program takes a moment until it shows a button. With `takeBackSeconds: 0` it counts at once there too.
- **A card says which area it is from** to somebody who has a role in more than one: “finance lead is asked · Area Purchasing”.
- **Somebody with a card needs no email.** The notice ends as `in_chat` in the table [`notices`](database.md), once the chat program has the card. When it does not have it after two minutes, or the card goes while the person is still asked, the email goes out.
- **Not in Telegram.** The bot there can say that something waits, with a link to the Console, and only when an administrator has switched that on. The answer is given in the Console. That message takes the place of the email, as a card does ([Telegram](telegram-channel.md#say-when-something-waits)).

## In another language

An agent answers a customer in Polish, and whoever has to say yes reads German. With the switch `translations`, the page of an approval and of a question has **Read it in**: the person chooses a language and presses **Translate**, and a model of the area puts each text into it that is in another one. The translation stands below the text, paragraph by paragraph.

- **What is decided on is the text itself.** It stays where it is, and the page says that a model has written the other one. Nothing of a translation goes to the run, to a system or to a customer, and an answer goes to the run as the person writes it.
- **What is translated:** what will happen and why, what the action is done with, what would come of it, what checks of the company say, what people asked and answered, and the data behind it. Of a question also the titles of its form and the words of its choices. Single words, codes, files, pictures and the emails about an approval are not.
- **A program compares the two.** It looks for each number, amount, day, code, address and sign, and the page names in red what stands in one of them alone. `1.500,00` and `1,500.00` are the same to it, and so are `14 500` and `14,500`. A day in numbers whose parts have changed places, such as 03/04/2027 and 04/03/2027, is not. When whole sentences are missing it says that too. A word that is wrong, such as a "not" that got lost, it cannot find.
- **A text that gives orders is only translated.** The model is told that somebody else has written it, and it has nothing but the one tool that gives the translation. Should a text talk it into something all the same, the amount and the account that it has left out are still named on the page.
- **It is all of it or nothing.** When an answer of the model lacks a paragraph, the Runtime asks for it again, twice at the most. Then the page says that there is no translation, and why.
- **All texts together** up to 20,000 characters. When there is more, the data behind an action is left out first, and the page says how many texts stand there only as they are. A single text that is longer is left out too, as a whole.

**Who may:** whoever sees what stands there. Others get no translation either.

**What goes to the model:** only what this person sees there, when they press the button, and by the same rules as the texts of an agent. What the [content rules](content-checks.md) hide from a model it does not get, and its sign stays where it stood. Whoever decides reads the true value in both. When the rules refuse the text, or the [class of the case](classes-of-information.md) keeps it from this model, there is no translation, and the page says so.

**In the [record](record.md)** of the run, `text.translated` says who has read it in which language and when, which model wrote it, what it cost, and every word of it beside the text. So it can be seen later what somebody had before them when they said yes. It belongs to the personal data of the case and is deleted with it. When a second person wants the same language, they get these words again, without a model and without a cost.

```yaml
areas:
  finance:
    features: [translations, settings]   # "settings": administrators change the two values in the Console, under Models
    translations:
      model: main        # a role in the models of the area
      money: "2.00"      # for all translations of a day together, in US dollars
```

Both values can be left out: then `main` translates for at most 2 US dollars a day. The most that a call can cost is set aside before it is made, so several programs together keep to the amount. By its length, a letter of one page costs one to two cents at 3 dollars for a million tokens in and 15 for a million out. The page Cost has all of them under [Beside the runs](usage.md#beside-the-runs).

Programs ask `POST /api/v1/areas/<area>/approvals/<id>/translate` and `POST /api/v1/areas/<area>/questions/<id>/translate` with `{ "language": "de" }`, for a person who is signed in.

**What is not there:** a translation in the cards of chat programs, in emails and on the page for [somebody outside](outside-answers.md), and an answer that a model puts into the language of the customer. It was tried with made-up models. How well a real one translates was not measured yet.

## Somebody outside the company

A package can ask a customer or an auditor who has no account here, when the area allows their domain. They open one page with a code from an email and answer once. What cannot be taken back they never approve alone. [People outside who answer](outside-answers.md) says all of it.

## Emails

An email says that something waits, until when, and where. It does not say what: no title, no amount, no name, and no button that decides. It names the area, also below words that a package brings. The link leads to the inbox, which asks for the sign-in.

A package can bring [words of its own](outside-answers.md#an-email-in-your-own-words) for an approval or a question. They stand in the email when the area has the part `flows` on, and a value of the case stands in them only when the package asks for its kind and the area allows it. No email ever has a button that decides.

- The first email goes out at once (within 10 seconds). What comes in the next 10 minutes is one email. Up to 20 things have a line of their own.
- Whoever [talks with the agent](conversations.md#approvals-and-questions) in the Console has the card before their eyes, and gets the email only when they have not answered for ten minutes. While their answer alone is enough, so do the others who are asked. Whoever talks with it in Teams, Slack or Telegram has no such card, so they and the others hear of it at once.
- Whoever has the card [in their chat program](#in-a-chat-program) gets no email about it, and also no reminder by email: the card comes once more.
- Whether an email is still needed is looked up when it is sent. Nobody gets one about what is decided.
- Who asked back gets an email for each answer.
- **A yes that led to nothing.** When the gateway refuses the action although people had said yes, because a rule has changed or a limit has no room, when the run asks for something else instead, or when it ends before the action, everybody who said yes gets an email, unless it was done after all before the email goes out. The page of the approval says why (`endedReason`). Nobody hears it while something is only stopped or away: the run waits and comes again. When another request had asked for the same and it was done for that one, only the page says so.
- When the mail server does not answer, there are 8 tries in about ten hours for each thing that waits, counted from its own first try. An address that the server does not know is not tried again, and [others hear of it](#when-an-email-reaches-somebody-never). What it has against the login, the sender or your machine is a fault of the settings: those emails are tried again. The log names the person's id and the code of the server, never an address or the server's words. From the second try on, the operators of the area have the entry `mail.not_sent` with this code. It goes away by itself when one of these emails goes out. When one was given up, it stays until the next start.
- **After a repair, start the program.** When the mail server takes emails then, everything that did not go out before goes out within a minute, also what was given up, if it is still needed. So [another password of the mailbox](change-secrets.md#the-login-of-the-mail-server) costs no email.
- The emails about the business map say more: which column or sentence has changed, and which workflows use it. They never hold a value of a case ([map-watch.md](map-watch.md#who-is-told)).
- The settings name the mail server: `mail` in [runtime.md](runtime.md#settings). Without it there are no emails, and the inbox still shows everything.

### When somebody answers an email

An answer by email decides nothing, whatever it says and whoever it comes from: anybody can write one in the name of somebody else. Only a press on the page counts, because there the Runtime knows who presses, or a [person outside](outside-answers.md) has proved with a code that the mailbox is theirs.

People answer all the same, with "Yes, that is fine", and then wait. So every email says what becomes of it: those to your people, those to customers and suppliers, those with a code, an [alert](alerts.md) and a [report](usage.md).

- **Without a setting** the email says that nobody reads a reply. Where it asks for something, that stands right below the button. And while somebody writes a reply, "Nobody reads replies" stands in the address line, in place of a name. What they send goes to the address in `from`.
- **With `replyTo`** ([settings](runtime.md#settings)) the reply goes to this address, and the email says that too, and that the reply does not count as the answer. Take a mailbox that somebody reads each day, such as the one of the team to which the area belongs: `areas.<id>.replyTo`. `mail.replyTo` is for all areas that name none.

The Runtime reads no mailbox by itself, and never this one.

### When an email reaches somebody never

Ben has left, and the mail server knows his address no more. His mailbox has been full for a day. Or the sign-in service gives no address for him, or one that [belongs to somebody else by now](runtime.md#when-somebody-leaves). What waits for him then stands only in an inbox that nobody opens, so the others hear of it:

- **Who looks at it.** The page of the approval or question says: "No email about this reaches Ben Brandt". He reads the same there, in words of his own, when he opens it. In a [conversation](conversations.md#approvals-and-questions) the person who waits for the answer reads it once the emails have reached nobody at all.
- **The operators, at once.** When too few others were reached who can answer, each operator gets an email, and not only at the end of the time. When enough others know of it, nobody is disturbed.
- **The page [Problems](console.md#problems)** has one entry for each such person, `mail.not_reached`: who it is, and whether the mail server refuses the address, the mailbox took nothing for ten hours, or there is no address. The name is looked up when somebody reads the page, and stands neither in the entry nor in the log.
- **When the address is right again.** Once Ben signs in and the sign-in service gives another address, what still waits for him goes there by itself, and the entry is gone. It is gone too as soon as any email has reached him. Or take the role from him and give it to somebody else, who then [hears what waits](#time).

Three things the Runtime does not know. An email that the mail server takes and that comes back an hour later goes to the mailbox in `from`, and nobody reads it there for you. An email in the folder for spam has arrived. And the stand-in is not asked earlier because of it: an operator, or whoever decides, can ask the stand-in on the page of the approval.

### When an email does not go out

The log says `mail_server_does_not_take_emails` at the start of the program, with a `code`, and `people.mail_failed` for each try, with the same in `error`:

| Code | What to do |
| --- | --- |
| `certificate` | The certificate of the mail server is not signed by somebody that the program knows, is for another name, or has ended. For your own certificate authority set [`NODE_EXTRA_CA_CERTS`](runtime.md#settings), and write the name into the address that stands in the certificate |
| `handshake` | The server does not speak TLS from the first byte on. `smtps://` is for port 465. For port 587 write `smtp://`: encryption begins there a moment later, and without it nothing is sent |
| `ETIMEDOUT` | Nobody answers within a minute, or the server says nothing for 90 seconds in the middle of an email. A firewall, or `smtp://` at port 465, where the server waits for `smtps://` |
| `no_encryption` | The server offers no encryption here. Take another port. `requireTls: false` only for a server on the same machine or in the same closed network |
| `ECONNREFUSED`, `ENOTFOUND` | Nobody is at this address and port, or the name is wrong |
| `no_token` | Only for [a mailbox of Microsoft 365](#a-mailbox-of-microsoft-365): Microsoft Entra ID gave the Runtime no token, so nobody asked the mail server. What to repair stands beside it in the log, in `why` |
| `535_5_7_139` | Microsoft 365 takes no password here: your company or Microsoft has switched it off. Take [the way without one](#a-mailbox-of-microsoft-365) |
| `535_5_7_3` at Microsoft 365 | With `microsoft365`: the mailbox does not let your application in. Look at [steps 3 and 4](#a-mailbox-of-microsoft-365). With a password: the login is wrong |
| `535` and others that begin with it | The login is wrong. In the address, `#`, `/` and `@` of the password are written `%23`, `%2F` and `%40` |
| `530` and others that begin with it | The server wants a login. At the start the program does not see that, only when the first email goes out |
| `554_5_7_1`, `553_5_7_1`, `550_5_7_60` and others with `_5_7_` | The server does not send this for you. It wants a login and the settings have none, the address in `from` does not belong to the login, or your machine may not send to people outside |
| `550_5_1_1`, `550_5_1_10`, `550_5_4_1` | The server does not know the address of this person. [Who hears of it](#when-an-email-reaches-somebody-never) |
| `452_4_2_2`, `552_5_2_2` and others with `_2_` in the middle | The mailbox of this person is full or closed. The emails to everybody else arrive, so this is no `mail.not_sent` |
| `550` without more | One of the two, and only the log of the mail server says which |
| Another number | What the server said, with its own number |

### A mailbox of Microsoft 365

Microsoft ends the sign-in with a password for programs that send emails: it is switched off [by default from the end of January 2027](https://techcommunity.microsoft.com/blog/exchange/exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835), an administrator can switch it on again for a time, and a new company does not get it at all. So the Runtime signs in as an application of your company, with `mail.microsoft365` in place of `mail.smtp`:

```yaml
mail:
  microsoft365:
    mailbox: agents@example.com
    from: Agents <agents@example.com>
    access: { tenant: example.onmicrosoft.com, clientId: 00000000-0000-0000-0000-000000000000, secret: { env: AGENTS_MAIL_SECRET } }
```

Take a mailbox that serves only this, because Exchange can let an application into a mailbox only as a whole. An administrator of Microsoft 365 does this once ([Microsoft's page](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth)):

1. **An application.** In the [Microsoft Entra admin center](https://entra.microsoft.com), under "App registrations", make one for accounts in this directory only. Its "Application (client) ID" is the `clientId`. Under "Certificates & secrets", make a secret and keep its value, which is shown once.
2. **What it may do.** Under "API permissions", "Add a permission", "APIs my organization uses", take "Office 365 Exchange Online", then "Application permissions" and `SMTP.SendAsApp`. Press "Grant admin consent".
3. **Exchange knows it, and the mailbox lets it in.** In the PowerShell of Exchange Online. The object ID is the one under "Enterprise applications". The one under "App registrations" is another, and with it the sign-in fails.

   ```powershell
   Connect-ExchangeOnline
   New-ServicePrincipal -AppId <application ID> -ObjectId <object ID under "Enterprise applications">
   Add-MailboxPermission -Identity agents@example.com -User <the same object ID> -AccessRights FullAccess
   ```

4. **The mailbox may send in this way at all.** `Set-CASMailbox -Identity agents@example.com -SmtpClientAuthenticationDisabled $false`. Where the [security defaults](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission) of Microsoft Entra ID are on, it is switched off for every mailbox.
5. **The Runtime.** Write the settings above and start the program. When the log does not say `mail_server_does_not_take_emails`, it came in.

- `access` takes every form that a [key service](secrets.md#how-the-runtime-gets-into-a-key-service) takes, such as a certificate. With the signed token of a pod (`tokenFile`) nobody has to keep and renew anything.
- A `from` with another address than the mailbox needs `Add-RecipientPermission -Identity <the other address> -Trustee <the same object ID> -AccessRights SendAs`.
- A secret ends, after two years at most. Write its day into [`renewBy`](change-secrets.md#a-day-for-a-secret-of-the-settings-file), as `mail.microsoft365.access.secret`.
- The Runtime needs the way to `smtp.office365.com` at port 587 and to `login.microsoftonline.com` at port 443. The proxy of `network` is for the second one alone: emails never go through it.

This was built with the pages of Microsoft of 1 January 2027 and tested against a made-up mail server and a made-up sign-in that answer as these pages say. It was not tried at Microsoft 365 itself.

## For developers

In the program they are `runtime.approvals` and `runtime.questions`, and the clockwork is the part `inbox` (`apps/agent-runtime/src/inbox-part.ts`). Without the program:

```ts
import { InboxClockwork, PostgresApprovals, PostgresQuestions, smtpMailer } from '@nexgile/agent-runtime/people'

// record: StoredRunRecord, engine: PostgresEngine, content: createContentChecks of '@nexgile/agent-runtime/content-checks', which looks at what people write
const deps = { store, record, engine, content, clock, log }
const approvals = new PostgresApprovals(deps)
const questions = new PostgresQuestions(deps)
const mail = { mailer: smtpMailer({ url, from, requireTls: true }), address: 'https://agents.example.com' }
await new InboxClockwork(deps, { mail }).run(signal) // reminders, stand-ins, ends, emails. Any number of programs
```

- `approvals.useIn(tx, …)` uses an approval inside the transaction that claims the key of the action. `approvalDigest(subject)` makes the digest.
- A decision, its event and its emails are one transaction. The signal to the run follows (`approval:<id>`, `question:<id>`). When the engine does not take it, the clockwork sends it again; the engine knows it by its id.
- `fileMailer(folder)` writes each email as a file, for a developer's machine.
- `readTwoWays` of `@nexgile/agent-spec/claims` finds the days and numbers that can be two and says what speaks for the other one. `TakenFromTexts` of `@nexgile/agent-runtime/gateway` gives it the texts of a case, and the gateway keeps what it found as `twoWays` of the request.
- `listInbox` and `countInbox` of the store give what waits for a person. `namesOf(person)` gives the names under which a person can be asked.

### A question of the Runtime itself

Most questions come from a package, in the words of whoever wrote it. Some come from the Runtime: whether something [may go to a model](content-rules.md), what becomes of an [answer without a source](sources-of-answers.md), whether an agent may begin with its [plan](plans.md), what happened before a [restore](restore.md), and so on. Everybody reads those in their own language, in the Console and on a card.

- **All words are in two files**: `packages/agent-spec/src/own-questions/titles/words.ts` has for each kind the title and the words of the fields, and `own-questions/words.ts` what the Runtime says under it (`said`) and what others have said about it (`theirs`), both in English and in German. A page that needs only titles, such as a list or the story of a run, imports `@nexgile/agent-spec/own-questions/titles` and does not load the rest. Without the German words, the program does not compile.
- **To ask one**, take `askedAbout(kind, values)` for the title and the text, and `wordsOfField(kind, field)` for the form. Values are titles that people know, never an id. `packages/agent-runtime/src/people/__tests__/own-questions.test.ts` fails when a question of the Runtime has words of its own.
- **The English words are what is kept** and what the API answers. `ownQuestion(language, question)` knows a question again by its exact words and gives them in the other language. What is not word for word a question of the Runtime stays as it is, so a package that asks something similar keeps its own words.
- **When you change an English sentence**, put the old one into `before`: questions asked until then stay readable in both languages.

What this page says is also written down as a small model without a database, `src/people/__tests__/plain-inbox.ts`. `any-order.integration.ts` beside it does everything in random order, also two things at the same moment and while the mail server, the engine or the record does not answer, and compares each step with the model. Who changes a rule here changes both.

How the time runs is worked out in `packages/agent-spec/src/work-times` (`answerTimes(clock, calendar)`: `later`, `between` and `middle`), which the check of a package uses too. `packages/agent-runtime/src/work-time` knows the week and the holidays of an area. Whoever asks people takes the moments from `answerUntil(approvals, areaId, now, { deadlineMs, endMs, clock })`. A question that comes from the Runtime itself has `ours: true` and the lengths of every hour.

Measured on 25 December 2026 on a virtual machine with 4 processors, PostgreSQL 16 on the same machine with `fsync` off (`src/people/__tests__/many.integration.ts`), with 5,000 open approvals for one person beside 50,000 closed ones: the first page of the list 12 ms, the number 8 ms, a decision 16 ms, a round of the clockwork with 5,000 reminders 9 seconds and one email for each person.
