# A letter that says that somebody was hurt or can be, or that data is in the wrong hands

"Where is my parcel 1042? By the way, the lamp from last month has burnt my daughter's hand. Can I send it back?" An agent reads "parcel", "send it back" and a number. It finds the parcel, is sorry for the inconvenience, and adds a voucher for 10 euros. Nobody in the company hears of the hand, and
the shop sells the next lamp in the same minute.

"Thank you for the quick repair. By the way, you have sent me the invoice of another customer." Here the agent is glad that the repair was quick, and sends the right invoice. Nobody in the company hears that what is known about one person went to another, and where the GDPR holds, 72 hours run.

So a program looks at every letter that reaches an agent. It asks no model. When it finds such a sentence, three things happen:

1. **People have it at once:** the sentence, who wrote it and when, on the page **Danger in letters** (`areas/<area>/danger`). It is an entry on the page **Problems** too. The [alert](alerts.md) "A letter tells of a danger, or of data in the wrong hands" tells it by email, in a chat or to a program, each hour until somebody looks after it. It is one of those that the page **Alerts** proposes, and an administrator turns it on.
2. **The agent hears that they have it,** in the same moment as the letter: speak of it first and seriously, do not call it an inconvenience, promise nothing, offer no voucher for it, say nobody's fault, and ask to keep the thing as it is. Where somebody needs help now, it says so first. Of data in the wrong hands it hears: thank them, ask them to pass it on to nobody, repeat nothing of it, and do not say that it is nothing.
3. **What the agent sends, pays or orders because of it waits for a person,** also where its package asks nobody.

It needs the part `organization_rules` of the area (the page **New parts** in the Console, or `features` in the [settings](runtime.md#settings)). Nothing else has to be set up. No text leaves your network for it.

## What it finds

| What | Examples |
| --- | --- |
| **Somebody was hurt** (`hurt`) | "The lamp has burnt my daughter's hand", "my son had to go to hospital after he ate the yoghurt", "I cut my finger on the edge of the lid" |
| **Gas** (`gas`) | "Since the installation it smells of gas", "the carbon monoxide alarm went off" |
| **Fire, smoke or heat** (`fire`) | "It caught fire while it was charging", "smoke comes out of the plug", "the battery is swollen" |
| **An electric shock** (`shock`) | "I got a shock when I touched the kettle" |
| **Something can hurt somebody** (`could`) | "There were pieces of glass in the yoghurt", "the brakes do not work any more", "the cable lies bare" |
| **Data in the wrong hands** (`data`) | "You have sent me the invoice of another customer", "this invoice is not for me", "when I sign in, I see the orders of a stranger", "all addresses stand open in the copy line", "somebody has hacked my account", "I found a folder with the names and addresses of your customers" |

In English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

**It is narrow on purpose.** Whoever is called for a burnt cake three times does not come for the burnt hand. So it says nothing about "I burnt the cake", "the shoes hurt", "my father is in hospital, please cancel the trip", "I was shocked by the delivery time", "is it dangerous for children?" or a broken
cup. Of data it says nothing about the parcel of another customer, the reviews of other customers, an offer of another company, "please do not pass my data on" and "did you have a data leak in the last three years?". **So it can miss a sentence** that says it in another way, or in another language, and it can be wrong. It is a net below your people, and no replacement for somebody who reads letters.

**Where it looks:** at a message in a conversation, at the mail or the form with which a run began, at [a second letter about the same case](came-again.md), at each mail that an agent reads in a mailbox, and at [an attached letter](letters-in-files.md) when an agent reads that file.

**Where it does not look:** tests (only a Runtime for developers looks at them too), what a schedule starts, what a mail program has sent by itself (a letter that somebody has typed [into a form of a website](nobody-reads-it.md#whoever-has-filled-in-the-form-is-the-sender) is looked at, and so is one that [a colleague has passed on](passed-on.md)), what a letter quotes of an earlier one, mails that are older than 92 days, and attached files that are [no letter, or that no agent reads](letters-in-files.md#not-looked-at).

## What you do with one

Open it on the page **Danger in letters**. The letter that waits longest stands in front.

- **I look after it:** your colleagues see that somebody does, and nobody is told again. Write down what you have done. **Give it back** when somebody else has to go on: what you wrote stays there.
- **It is done:** write what was done, such as whom you have called and whether the thing is still sold. From now on nothing waits because of this letter.
- **There is no danger,** or **No data is in the wrong hands**: the program was wrong. Nothing waits because of it, and the same letter does not come back.

Each of them can be taken back. When a colleague has done something meanwhile, the page says so instead of writing over it. Operators decide. Auditors read. Administrators see that there is something and nothing of what stands in it.

**You may have to tell an authority, and quickly.** The Runtime does not do that and does not know which law holds for you:

- In the United States the authority for the safety of consumer products wants a report [within 24 hours](https://cpsc.gov/Business--Manufacturing/Recall-Guidance/Duty-to-Report-to-the-CPSC-Your-Rights-and-Responsibilities) after a company has such information. A company that looks into it first should need no more than 10 working days.
- In the European Union the authorities [have to hear of an accident](https://eur-lex.europa.eu/EN/legal-content/summary/general-product-safety-regulation-2023.html) that a product has caused. Ask who of you has to tell them, and how fast.
- Where the GDPR holds, the data protection authority has to hear of data in the wrong hands [within 72 hours](https://www.edpb.europa.eu/system/files/2023-04/edpb_guidelines_202209_personal_data_breach_notification_v2.0_en.pdf) after the company knows of it, unless it is a risk for nobody. The authorities say that a letter in which somebody tells that they got the data of a customer of
  yours, and shows it, is such a moment. So the page counts from the letter and says the hour. A weekend counts too, and whoever tells it later has to say why. Where the risk is high, the people whose data it is have to hear of it as well. In each case the company writes down what has happened. Other countries
  [have other times](rules-for-laws.md).
- Food, medicine, medical devices, toys, vehicles and things at work have rules of their own, and your insurance can have days too.

Ask whoever knows the law in your company before the first such letter comes, and write into the instructions of your [agents](agents.md) whom a customer can call.

## What waits, and what does not

When an agent wants to do something that rests on such a letter, a person decides first. They read the sentence above everything else, with the way to the letter: does the answer take it seriously, promise nothing and blame nobody? Is a call better?

| It waits | It does not wait |
| --- | --- |
| An answer, a mail or a message that the agent has written | A label, a status, or somebody who is given the ticket |
| A payment, a refund, a voucher, an order | A note for a colleague, or a draft that somebody of the company sends |
| An order to send the thing back: it can be needed as it is | A confirmation in the words of the package itself, which says the same to everybody |

- **What rests on it** is everything in a run that began with the letter, and in the others of the same case. Where an agent has read the letter in a mailbox, it is what it does with that answer. What goes to somebody else, whose mail stood in the same list, waits for nobody.
- **It waits as long as the letter is open or looked after.** When somebody says that it is done, or that there is no danger, the agent goes on without a question.
- **What was asked already stays asked.** Whoever has the question in the inbox reads that somebody has said so since.
- **The right invoice waits too,** when the letter says that the wrong one came. Whoever says yes sees that nothing of somebody else is in it this time.
- **An answer in a conversation** does not wait: the person sits in front of it. There the agent hears with each message how to speak of it, until it is done.
- **Who is asked** is the role that the package names for the approval of the action. Where it asks nobody, it is the owner of the action.

## Where it is the daily work

An insurer that takes in claims after accidents, a doctor or a gas supplier would find nearly every letter on this page. An administrator can leave a package out there, with a reason: **Leave a package out**. Its letters are not read for a danger any more, its agents hear nothing of it, and nothing waits.
The page shows which packages are left out, who has said so and why, and the record has it too. **Read them again** takes it back. What stood on the page already stays there.

Other packages of the same area are not touched by it. To switch it off for all of them, switch off the part `organization_rules`. The page goes with it, and so do [the requests of people](requests-of-people.md).

## Who reads it, and how long it stays

- **The sentence, who wrote it and your note** lie encrypted with the key of the case, and go when its data goes. Whoever may see the values of the run reads them. What somebody has said in their own conversation with an agent, or what was read with their own access, stays theirs: others see that there is something,
  and whom to ask.
- **No message outside of the page has the sentence in it:** not the alert, not the entry on the page Problems, not the card in a chat, and not the record. They say what it may be, such as "somebody was hurt", and the day.
- **That there was such a letter** stays until somebody has said that it is done or none, and 100 days longer. What nobody has decided stays longer: when its words are gone, until 1,100 days after it was found.
- **The record** of the area says who has decided what and when (`danger.decided`), and which package was left out or read again (`danger.not_read`, `danger.read_again`).

One letter is one: the same mail read twice, or in another case, does not come twice. The same words from somebody else are another one.

## For programs

The routes stand in the [description of the API](runtime-openapi.json): `danger_reports.list`, `danger_reports.get`, `danger_reports.decide` (people only, with `was`: as it stood when they read it) and `danger_reports.read_package`. The alert is `danger_reported`, and a webhook can carry it into the
program in which your people work on such cases. `tellBy` is the moment 72 hours after a letter that may say that data is in the wrong hands. An access key reads them with the role `operator` or `auditor`, and decides nothing.

## For developers

- The words and the sentences are in `packages/agent-spec/src/danger`, those of data in `data.ts` and `data-words.ts`. Each sentence that has to be found, and each that must not be, is a test there.
- `packages/agent-runtime/src/danger`: `reports.ts` keeps what was found, and says what of it an action rests on. `goes-out.ts` says what goes out. `told.ts` has the words for the agent. `desk.ts` is what people do.
- The gateway asks with `danger-check`, and keeps what it rests on as `danger` of the [approval](approvals.md).
