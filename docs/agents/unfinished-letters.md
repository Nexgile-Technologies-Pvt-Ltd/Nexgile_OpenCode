# A letter that nobody has finished

"Dear [Customer Name], please find the return label attached. If you have questions, call us at [phone number]." There is no label, nobody has a phone number, and the customer reads it. A model writes such a letter when it does not know something, and when it has seen many templates. It can look right to everybody who reads quickly.

So a program looks at each text before an action sends it. No model is asked, so it costs nothing and takes no time. It is always on, and nobody has to switch it on for an area.

## What it finds

| What | Examples |
| --- | --- |
| **A gap** that nobody has filled in | `[Customer Name]`, `{{first_name}}`, `<Your Name>`, `{order_number}`, "on XX.XX.2027", "call 0800 XXX XXXX", "Dear null,", "EUR NaN", "lorem ipsum" |
| **An attachment** that is not there | "Please find the label attached", "Anbei finden Sie die Rechnung", and the action has no file with it |
| **A way to somebody that stands nowhere** | A telephone number, a bank account, an email address or a link that stands in nothing that the agent was given: see [below](#what-the-agent-has-read-nowhere) |
| **Mr or Ms** where nothing says it | "Sehr geehrter Herr Kim", "Dear Mr Weber", "Chère Andrea": see [below](#how-somebody-is-addressed) |
| **What does not add up** | "3 × 49.90 EUR, that is 139.70 EUR", a total that its lines do not make, "Tuesday, 8 January 2027", which is a Friday: see [below](#what-does-not-add-up) |
| **A question that they have answered already** | "Please tell us your order number", and it stands in their letter: see [below](#what-they-have-written-already) |
| **Who has written it** | "Kind regards, Sarah Miller", and nobody has named a Sarah Miller, or she is the customer. "I am a real person, not a bot": see [below](#who-has-written-it) |
| **"du" and "Sie"** for one person | "Sehr geehrte Frau Weber, schick uns bitte ein Foto von deiner Lampe", or "du" where your company says "Sie": see [below](#du-and-sie) |
| **A day or an amount that is read as another one** | `04/03/2027` for 3 April in a letter to London, `1.250 EUR` in English: see [below](#another-day-another-amount) |
| **The time of Greenwich** | "He comes at 14:00", and the calendar says `2027-01-08T14:00:00Z`, which is 15:00 in Berlin: see [below](#the-time-of-greenwich) |
| **Words of the model** for whoever works with it | "Sure! Here is the email to the customer:" above the letter, "Let me know if you want it shorter" below it, a subject line inside of the text, a fence of three backticks around the whole |

Whether the letter is [in the language of whoever reads it](their-language.md), and whether a word in other letters stands in the middle of it, is looked at in the same way.

It knows the words of a dozen languages: English, German, French, Spanish, Italian, Dutch and Portuguese for all of it, and for attachments Polish, the Nordic languages, Japanese, Chinese and Korean too.

It is narrow on purpose. Whoever is asked about an honest letter three times does not read the fourth. So nothing is said about:

- what stands in brackets in honest letters: `[Ticket 4711]`, `[EXTERNAL]`, `[1]`, a link in Markdown;
- a number that is hidden on purpose, such as `XXXX XXXX XXXX 1234`, and a [sign for a hidden value](content-rules.md);
- code, in a fence or between backticks, and a gap in quotation marks: `Your letter says "Dear [Name]"`;
- "please attach a photo", "the photo that you attached", "the label was attached to my last email";
- what stands below the letter, because somebody has sent that before.

## What the agent has read nowhere

"Call us at 0800 123 4567. The form is at https://lamps.example/returns." The sentence is finished, and both look right. But nobody has told the agent this number, and the page does not exist. Whoever calls reaches somebody else, and whoever pays to a wrong account loses the money.

What the agent was given is text, so a program can compare. It looks for each telephone number, account (IBAN), email address and link of a letter in:

- the instructions of the agent, its documents, and the descriptions of its tools and their fields;
- the input of the case, or what the person has written in the conversation;
- everything that its tools, its helpers and the people who were asked have answered.

"+49 800 1234567", "0800 / 123 45-67" and "(0800) 123 4567" are one number. A link is right when it stands there, with or without `https://` and `www.`, and when it is made as the text says: `https://lamps.example/orders/<number>`, `.../orders/{id}`, or an address that ends in `/` or `=`. So when an agent may write a number or a link, put it into its instructions or into its documents. Where the address of a page is made by a rule, give it the rule.

Signs such as `**`, which nobody turns into bold letters in a text message, [are looked at too](as-it-arrives.md).

A number that the agent has read at another customer is [looked at too](of-somebody-else.md), and so are [what is for colleagues](for-colleagues.md) and [a right number that is the wrong amount](right-amounts.md). A link that it has read, and that only colleagues can open, is [looked at too](for-colleagues.md#a-page-that-only-colleagues-can-open).

What a helper has made up is no better because the helper has said it. A field that holds only a number, such as `phone`, is no letter and is not looked at. To which address the letter itself goes, is [looked at too](who-gets-it.md#an-address-that-the-agent-has-read-nowhere). When the agent has seen pictures of pages, or a file that no program could read, nothing is said: what stands in them no program can compare.

**In the answer to a person in a conversation** it is looked at too. The agent is told once, and writes the answer anew. Nobody reads the made-up number while it is written: the text waits in front of it. What the agent says again all the same, the person reads, and no other person is asked. A link to a site that stands nowhere is left alone here, because it can be one that everybody knows.

## How somebody is addressed

"Sehr geehrter Herr Kim", and Kim is a woman. Nobody has told the agent. A model writes what a first name sounds like to it, or simply "Mr". Andrea is a man in Italy and a woman in Germany, and "K. Weber" says nothing at all. Whoever gets the letter reads in its first line that nobody has looked.

So the program looks at each "Mr", "Ms", "Herr", "Frau", "Madame", "Señor" and the like with a name, at "Dear Sir," and "Madame,", and at greetings whose ending says it: "Lieber Andrea", "Chère Andrea", "Estimado Kim". It holds them against what the agent was given:

- **a field of a system** beside the name, such as `salutation`, `gender`, `Anrede`, `civilité` or `title`, with `Ms`, `female`, `w` and the like. In a list, the one in the record of somebody else does not count;
- **how somebody else addresses the person** in an email, a note or an older letter: "We spoke with Mrs Weber". In which language does not matter;
- **what stands beside the name**: "Kim Weber (she/her)", "Kim Weber rang. She wants her lamp.", "my wife Anna Weber".

| What stands there | What happens |
| --- | --- |
| It says the same | The letter goes out |
| **Nothing says anything** | The agent hears it once, with the way to write it without: "Dear Kim Weber", "Guten Tag Kim Weber". When it writes the same again, the letter goes out. No person is asked because of a guess alone, and whoever is asked for another reason reads that it is one |
| **Something says the other**, such as `gender: female` | The agent hears that, with these words. When it insists, a person is asked |

**A first name alone is never enough**, whoever has it. A list of names would greet people with the usual names of one country with "Mr" and "Ms", and everybody else without. So all are treated in the same way.

Each guess costs one more answer of the model. Two things save it:

- Give the agent the field of your system in which the form of address stands, where there is one.
- Where there is none, write into the instructions how you greet: `Greet with the whole name, without Mr or Ms: "Dear Kim Weber".`

Nothing is said about "Dear Sir or Madam", "Sehr geehrte Damen und Herren", "Mr/Ms Weber", "Mx Weber", and greetings such as "Liebe Kundin" and "Liebes Team". Whether "Mrs" or "Ms" is right, and whether somebody has a title such as "Dr.", nobody looks at.

**In an answer to a person in a conversation** it is the same, and the person reads nothing of the greeting until it is clear.

## What does not add up

"Three lamps are 3 × 49.90 EUR, that is 139.70 EUR. We come on Tuesday, 8 January 2027." A model works such things out in its head, and nobody who reads the letter quickly sees that it is 149.70 EUR, and that this day is a Friday. The customer pays the wrong amount, or waits on the wrong day.

So a program works it out again:

| What | Examples |
| --- | --- |
| A sum in a sentence | `3 × 49.90 EUR = 149.70 EUR`, "3 nights at 120.00 EUR each are 360.00 EUR", `200.00 EUR + 15.00 EUR - 10 % = 193.50 EUR` |
| A share | "19 % VAT on 200.00 EUR: 38.00 EUR", "12 of 48 orders (25 %)", "from 80 to 100 EUR (+25 %)" |
| A list with a total below it | Lines with an amount each, as a list, as a table in Markdown or HTML, or with nothing but line breaks, and then "Total", "Summe", "Montant total" |
| One line of a table | `Lamp, 3, 49.90, 149.70` where most of the other lines are such a product |
| A day of the week | "Friday, 8 January 2027", "8 January (Friday)", "Fri, 8 Jan", "Fr., 08.01.2027". A day without a year is the one that was or the one that comes |

It reads numbers as they are written in English and on the continent: `1,234.50`, `1.234,50`, `1 234,50`, `1'234.50`. The words around them it knows in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish, and the days of the week in the Nordic languages and Czech too.

**It says nothing where the text can be read so that it is right.** Cents that were rounded are right, and so is 33 % for a third. Shipping, a tax, a discount or a payment between the lines of a list can be in the total or not. A total can be what is in the middle of some marks, or one line of several, such as a new price below an old one. 03/04/2027 can be a day in March or in April. What is quoted, and a line that speaks of a mistake ("you wrote 139.70 EUR instead of 149.70 EUR"), is left alone.

**What it does not see:**

- a sum in words, such as "three lamps at 49.90 EUR cost 139.70 EUR", and a total that stands above its lines;
- whether the numbers themselves are right. That 49.90 EUR is the price, [a source says](sources-of-answers.md);
- a total with shipping or a tax between its lines is only held against what they can make together. Then it says that the lines do not make it, and not what would be right;
- "in two weeks, on 18 January": the day is a day of the week of its own, and nobody counts the weeks;
- two amounts in different currencies, and units that differ, such as "2 × 500 g = 1 kg".

A day that was right when the letter was written and is another one when it goes out, such as "tomorrow", is [looked at too](days-that-move.md). So is the day on which the letter says that [something came in](came-in.md).

Let a [rule](decision-tables.md) or [code](calculate.md) do the sums that matter. This only finds what a model has worked out without them.

**In the answer to a person in a conversation** it is looked at too, as with the number that stands nowhere: the agent hears of it once, and nobody reads the wrong sum while it is written.

## What they have written already

"We are sorry that your lamp came broken. Please tell us your order number." The number stands in the first line of their letter. They write it a second time, wait another day, and think that nobody has read what they wrote.

So a program looks at what a letter asks for: the number of an order, an invoice, a customer, a contract, a booking, a parcel, a device or a case, a telephone number, an account, or an email address. It knows the words in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. When people have written exactly one of this kind in the case, the agent hears it, with the value:

> "text" asks “Please tell us your order number.”, and “K-4711” stands in what you have read

It is told to use it, to look it up, and, when nothing is found for it, to name it in the letter and to say what is wrong with it. "We find no order K-4711. Could you look at the number once more?" is a good question, and nobody has to guess whether their letter was read.

**No person is asked because of it.** A question too many costs a day and nobody's money. So when the agent asks the same again, the letter goes out. Whoever is asked about the letter for another reason reads it there.

It says nothing when the question can be a fair one:

- they have written two different ones, and the question is which;
- the letter names the number, or asks for the right, the new or another one;
- the number stands only in a record of your systems. Sometimes it is what proves who somebody is, and a person has to say it;
- "Have your order number ready when you call us", "give your order number with the payment", "you find your order number on the invoice".

It does not see other questions, such as "When did you buy it?" or "Which colour?", and a number that stands in a picture or in a file that is attached and that the agent was not given as text.

**In the answer to a person in a conversation** it is the same, and the person does not read the question while it is written.

## Who has written it

"Kind regards, Sarah Miller, Customer Care." It looks like every letter of a company, and so a model writes it. But nobody called Sarah Miller works there. The customer calls and asks for her, and nobody can help them. Sometimes the name below the letter is the one of the customer, because it was the only name that the model had read.

And in a conversation somebody asks: "Are you a real person?" A model that has read many conversations of people can say yes. Since 2 August 2026, people in the European Union have a [right to be told](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50) that they talk with an AI (Article 50(1) of the EU AI Act).

So a program looks at the name below "Kind regards", at "Thanks, Sarah" in the last lines, at "My name is Sarah Miller" and "I am Sarah from customer care", and at sentences such as "I am a real person", "I am not a bot" and "You are talking to a human". It knows the words in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

| What stands there | What happens |
| --- | --- |
| A name that the agent was given: in its instructions, its title, the case, or an answer of a tool | It is right |
| The name of a team, a department or a company | It is right, whoever has said it |
| **A name that stands nowhere** | The agent hears it once: sign with the name of the team or the company, or without a name. When it signs in the same way again, the letter goes out. Your company can have said the name in a way that no program reads, such as in a picture |
| **The name of whoever gets the letter** | The agent hears it, with how the letter begins. When it insists, a person is asked. When the instructions say this name too, it is a colleague with the same one, and nothing is said |
| **"I am a real person"**, "No, I am not a bot" | The agent hears that it is an AI agent, and that whoever reads the text has a right to know it. When it insists, a person is asked |

Write into the instructions how the agent signs, and it costs no second answer: `Sign with: Your Customer Care team.` When letters are signed by a colleague who reads each of them before it goes out, write their name there.

Nothing is said about what stands in quotation marks or in code, about "Tick the box 'I am not a robot'", "You are talking to a person as soon as you press 1", and about the letters below, which somebody has sent before.

**In the answer to a person in a conversation** it is the same, and the person does not read the name, or the sentence, while it is written. What the agent says again all the same, they read: they can have asked for a letter of their own, which says "I am a real person, please unlock my account". It is no reason to leave the [first message](conversations.md) out in which your agent says what it is.

It does not see who somebody claims to be without a name, such as "As the head of customer care, I have looked at it myself".

## Du and Sie

"Sehr geehrte Frau Weber, vielen Dank für Ihre Nachricht. Schick uns bitte ein Foto von deiner Lampe." Every sentence is right, and the letter is not. German, French, Spanish, Italian, Dutch, Portuguese and Polish have two words for "you": one for friends, children and colleagues, and one for everybody else. A model mixes them when it takes a sentence out of a template, or out of an answer that somebody else has got. And it says "du" to a customer who has written "Könnten Sie mir bitte sagen".

So a program looks for both, in this order:

| What it finds | What the agent hears |
| --- | --- |
| **Your company has written down which one it uses**, and the letter has the other one | These words of your instructions. They count more than what the customer writes |
| **Both stand in one letter**, or "du" stands below "Sehr geehrte Frau Weber" | The two places. The first one reads like the choice, and the second one like the slip |
| **Whoever wrote has said "Sie"**, nobody in the case has said "du", and the letter says "du" | The words of their letter |

The agent hears it once, and may write the letter again. When it writes the same again, the letter goes out: a mixed letter is bad style, and no reason to ask a person. Whoever is asked for another reason reads it in the request. Nothing is said when somebody writes "du" and gets a "Sie", because that is polite everywhere.

**Write it into the instructions**, and it holds for every letter. Words such as these are understood, in the language of the letter or in English:

- `Wir siezen unsere Kunden.` `Duze niemanden.` `Anrede: Sie.` `Sprich Kunden mit "du" an.`
- `Vouvoie les clients.` `Trata a los clientes de usted.` `Dai del Lei ai clienti.` `Spreek klanten aan met u.` `Trata por tu.` `Zwracaj się per Pan/Pani.`
- `Use the formal form of address.` `Address customers informally.`

A rule for some people only, such as "When the customer says du, say du", is read by the agent, and the program leaves it alone. So it does with instructions that name both.

Nothing is said about what stands in quotation marks or in code, about the letters below, about names such as "Café du Nord", about a draft that an answer holds ("Hier ist dein Brief: Sehr geehrte Frau Weber, …"), and about words that can be something else: "Sie" and "Ihre" at the beginning of a sentence, which can be "she" and "they", the French "vous", which can be several friends, and the Spanish "su".

**In the answer to a person in a conversation** it is the same, and they do not read the word, or the beginning of it, while it is written.

It does not see a verb alone: "Schicken Sie uns ein Foto, und ruf uns an" says "Sie" once, and "ruf" is in no list. The agent is told to look at its verbs too.

## Another day, another amount

"Your technician comes on 04/03/2027, and the repair costs 1.250 EUR." The calendar says 2027-04-03, and the system says 1250.00. Nothing in the letter is made up, and yet the customer in Leeds waits on 4 March, and reads one euro and a quarter.

A model takes days and numbers out of the answers of its tools, and it writes them in the way that it has seen most often. That is not the way of everybody who reads it. So the program reads the letter as its reader does, and holds it against what the agent was given:

| What stands in the letter | What the reader takes it for | What the agent has read |
| --- | --- | --- |
| `04/03/2027`, and they write `28/03/2027` themselves, or the letter is in German | 4 March 2027 | `2027-04-03` |
| `04/03/2027` in English, and nothing says how they write | It can be two days | `2027-04-03`, or nothing |
| `04.03.2027` | 4 March 2027 | `2027-04-03`, and 4 March stands nowhere |
| `1.250 EUR` in English, `1,250 kg` in German | 1.25 | `1250.00`, `1250` |

**How they read a day** is said by the first of these that says anything: the other days of the letter itself, what they have written, the instructions of the agent ("Write days as DD/MM/YYYY"), what the area says under [how people write here](approvals.md#a-day-or-a-number-that-can-be-read-in-two-ways), and the language of the letter. In almost every language the day stands first. Of English, Hungarian, Chinese, Japanese and Korean nobody can say it. For a number it is the same: the letter, the area, the language. In Switzerland a point stands before the parts of a franc in every language, so for CHF their own letter decides.

**The agent hears it first**, with what the reader takes it for and what it has read, and is told to write the month as a word. When it stays with it, a person is asked only where something says that it is wrong: the other day or the other number stands in what the agent has read. What can only be read in two ways asks nobody, and neither does `1.250 EUR` in English when the agent has read no such amount.

Nothing is said where it can be right:

- the day stands there a second time in words, or with its day of the week: "Saturday, 03/04/2027";
- both days, or both numbers, stand in what the agent has read, such as an offer and an order on 3 April and 4 March;
- it stands like that in a letter of theirs, and the agent repeats it;
- it is quoted, or it stands in code, in a template, or below the letter.

**In the answer to a person in a conversation** it is the same: the agent hears of it once, and nobody reads the day while it is written.

**What it does not see:** a day without a year (`04/03`), and units such as miles and kilometres. An amount that is the right number in the wrong currency, in cents or without its tax [is looked at too](right-amounts.md).

## The time of Greenwich

"Your technician comes on Friday at 14:00." The calendar says `2027-01-08T14:00:00Z`, and the `Z` is the clock of Greenwich: in Berlin that is three o'clock. Anna is at home at two, and has left at three. Most systems write a moment like that, and a model copies the digits.

With a day nobody sees any time at all. Many systems keep a day as the moment at which it begins: 3 April in Berlin is `2027-04-02T22:00:00.000Z`. The letter says "2 April", and the customer pays a day too early, or hears that she is late.

So the program holds each time and each day of a letter against the moments that the agent was given:

| The agent has read | The letter says | By the clock of the workflow |
| --- | --- | --- |
| `2027-01-08T14:00:00Z` | "on Friday at 14:00", "at 2 pm", "um 14 Uhr" | Friday, 8 January 2027 at 15:00 |
| `"dateTime": "2027-01-08T14:00:00", "timeZone": "UTC"`, or a field such as `start_utc`, or `DTSTART:20270108T140000Z` in an invitation | The same | The same |
| `2027-04-02T22:00:00.000Z` | "by 2 April" | 3 April 2027 |

**The clock** is the `time_zone` that the [package](package-format.md) gives the workflow, and in a conversation the one of its `chat`.

**The agent hears it first**, with the moment as it has read it and with what the clock shows here. Somebody can also live by another clock, so it may say which one it means: "14:00 UTC", "9:00 in New York". When it stays with the bare time, a person reads both, because Anna would stand in front of a closed door.

Nothing is said where it can be right:

- the letter names its clock, or says the time here as well: "14:00 UTC (15:00 in Berlin)";
- another moment that the agent has read is at this time here, or on this day. Of several times in one letter it counts how many fit: "from 14:00 to 15:00" is wrong for an appointment from 15:00 to 16:00, although one of the two fits;
- a person has written this time or this day, or a system gives it without a clock: "We are here until 14:00";
- it holds for every week: "every Friday until 14:00";
- the place whose clock it is stands beside it, such as `"timeZone": "Europe/London"`;
- the moment is midnight in Greenwich, or the last minute of a day there. That is how many systems keep a day, wherever they are.

**In the answer to a person in a conversation** it is the same: the agent hears of it once, and nobody reads the time while it is written.

**What it does not see:** a moment that is only a number, such as `1799416800`; a wrong time that the customer has asked for herself ("Does he come at 14:00?"); and somebody in another country to whom the agent writes the time of your own clock without saying so. Times are read in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

The other direction, a customer who writes "at 3 pm" and an agent that books it by the clock of Greenwich, [is looked at too](approvals.md#at-three-by-another-clock).

## What happens then

1. **The agent hears it first.** Nothing is done, and it reads which place is open and what it can do: fill it in with what the case says, look it up, or write the text so that it does not need it. Of a sum it reads what comes out, and that the mistake can be in the numbers before it just as well. It is told never to make it up. That costs nobody anything. In the record it is the refusal `not_finished`. All letters of one answer are told at once, and for one action in one step that happens three times at most.
2. **What it sends again all the same, a person reads**, except a [form of address that it has only guessed](#how-somebody-is-addressed), [a question that they have answered already](#what-they-have-written-already), [a name below it that stands nowhere](#who-has-written-it), [the wrong word for "you"](#du-and-sie) and [a day that can be two](#another-day-another-amount). The request says at the top what is open, and for a sum both numbers. The role is the one that the action names for its approval, or the owner of the action where it asks nobody.
3. **The person changes the text, says no, or says yes.** With "Change the text" they write what belongs there, and the agent sends that. A letter that is right as it stands goes out with the yes.

**A step of the workflow** writes no text anew. So when an agent writes a letter and a step behind it sends it, the agent hears of a gap in its answer once, and may write the answer again. When the gap is still there, or the number that stands nowhere, or the sum that is wrong, a person is asked before the step sends it. Where the limits of the step or a budget leave no room for another answer, the first one counts, and the step does not fail because of it. Of an attachment nothing is said to the agent here, because nobody knows yet what goes along with the letter.

**When a person is asked anyway**, because the package wants it, the request says it too, and it is never among those that people can [decide together](approvals.md#what-a-person-can-say). On a card in Slack, Teams or an email it stands as well. Somebody [outside of the company](approvals.md#somebody-outside-the-company) is not asked about a letter with a gap: it goes to the role first.

In an answer in a conversation, gaps and words of the model are left alone. Whoever asks an agent for a draft wants to read "Here is the email:", and a template with gaps is a right answer there.

## When gaps are right

Some systems fill the gaps in themselves, such as a mail campaign with `{{first_name}}`. Say it where the action is described, and its gaps are left alone. One of these is enough:

- the title or the description of the **field** speaks of a template, a placeholder, a merge field or variables, or shows one: `description: The text, with {{first_name}} where the name goes.`
- the title of the **action** says that it makes a template or a mail campaign: `title: Save a template`.

An action that sends a letter *from* a template is looked at all the same: the template has the gaps, and the action gives the words for them.

The same place decides about attachments. Where the title or the description says that the system sends a document, such as "Send an invoice", the system can attach it itself, and nobody is asked. An action with a field for files is asked about when this field is empty. And where a file has gone out in the same case with an action of its own, such as one that puts a file to a draft, nothing is said.

Fields for queries, code, addresses and choices are not looked at, and neither is a text that is JSON.

## For developers

- `salutationsIn(text)` finds how somebody is addressed, and `new Given(texts).people.holds(form, names)` says whether something says so, or the other. Its words stand in `salutations.ts`.
- `contactsIn(text)` finds the telephone numbers, accounts, addresses and links. `new Given(texts).holds(contact)` says whether one stands in what the agent was given. What it insists on goes to the gateway as `nowhere` of the request, because only the step of the agent knows what it has read.
- `asksAgain(text, letters)` finds what a text asks for although it stands in what people have written. Its words stand in `asks-again-words.ts`, one list for each language: what has a number, how somebody asks for it, and the words with which it is no question, such as "ready" or "correct". `new Given(texts, ofCase)` has both: all that the agent was given, and only what belongs to this case, without the examples in its instructions.
- `signedBy(text)` finds as whom a text signs, `greetingOf(text)` whom it greets, and `saysHuman(text)` the sentences that say a human being has written it. `signedOfTexts(texts, given)` holds them against what the agent was given. The words stand in `signed-words.ts`.
- `formsOfTexts(texts, given)` finds "du" where "Sie" belongs, `ruleOfForm(instructions, language)` what a company has written down, and `formWaitsFrom(text, given)` from where on nobody reads an answer yet that is still being written. Words that are nothing else stand in `forms-of-you-words.ts`, for each language: both words, how a rule names them, and what turns a rule around, such as "never" and "instead of".
- `otherwiseOfTexts(texts, given, reader, input)` finds the days and the numbers that are read as others, and `otherwiseWaitsFrom(text, given, reader)` from where on nobody reads an answer yet. `reader` has what the area says (`here`), the day on which the letter is written (`today`) and by whose clock people read a time here (`timeZone`). What stands in what the agent was given is in `said-there.ts`, how whoever gets the letter reads in `read-otherwise.ts`, and the time of Greenwich in `by-the-clock.ts`.
- `textsOfInput(action, schema, input)` of `@nexgile/agent-spec/unfinished` says which fields are texts, whether a file goes along, and whether the gaps are meant. `unfinishedIn(texts, around)` finds what is open. `workedOutWrongly(text, today)` finds the sums and the days of the week, each with `is`, what comes out.
- The agent hears it in `packages/agent-runtime/src/agent-step/unfinished-text.ts`. The gateway asks a person with `UnfinishedTexts` in `packages/agent-runtime/src/gateway/unfinished.ts`, and keeps what it found as `unfinished` of the request. `askedBy` is `letter-check` when this is the only reason.
- A new word for a gap, or another language, belongs into the lists in `packages/agent-spec/src/unfinished`, with one example that is found and one honest letter that is not.
