# Promises and deadlines

"A colleague will call you on Friday." The letter is friendly, it goes out, and the run ends. On Friday only the customer knows of it.

"If we do not hear from you by 12 January, we will hand the matter to our lawyer." The letter comes on the 2nd, the agent has written the answer a minute later, and the answer waits for a yes. Whoever has to say it has forty others, and two weeks for each of them.

Both are a day that somebody outside counts on. The page **Promises and deadlines** in the Console (`areas/<area>/promises`) has them, with the sentence and its day, as long as nobody has them in hand
([#2215](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2215)). The first half of this page is about [what agents have promised](#what-counts-as-a-promise), the second one about [what letters want by a day](#what-a-letter-wants-by-a-day).

It is there in an area with the part [`organization_rules`](runtime.md#new-parts-of-an-area). Somebody with the role **Operator** says what became of each. An **Auditor** reads the page and changes nothing. Without the part nothing is looked for and nothing is kept.

Whether an agent may promise something at all is a matter of its instructions and of your [content rules](content-rules.md). Whether it is true when it says that something *was* done is [another check](sources-of-answers.md#what-was-done).

## What counts as a promise

A program without a model reads what goes out to people: the answer in a conversation, and the text of each action that writes to somebody, such as a mail, a message or a public answer to a ticket. It looks for a sentence in which **your company will do something for
this person**, in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

| Kind | Such as |
| --- | --- |
| Call or write | "A colleague will call you on Friday." "You will hear from us by 12 January." |
| Pay | "We will refund the amount within 14 days." "You will get your money within five working days." |
| Send | "We will send you a new lamp by the end of the week." |
| Do | "Our technician will visit you on Thursday." "The invoice will be corrected within 48 hours." |

It is narrow on purpose, because whoever is shown honest letters stops reading. These promise nothing: "your parcel comes on Friday" (the carrier does that), "if you send us a photo, we answer within two days", "we can call you on Friday", "please call us by Friday", "we will be closed on Friday". So it can miss
a sentence that says it in another way, or in another language.

**The day** is counted from the day of the letter, in the time zone of the area. "Within five working days" counts the days on which [people of the area work](approvals.md#only-while-people-work). When a sentence names a span, such as "3 to 5 days", its end counts. "We will get back to you" names no day: the page takes the third
working day, and says so.

## Who has it

Most promises are kept by what the same case does. So these do not wait for anybody:

- **A run of the case is still open.** It can still do it, until the day is over. A run that waits for a yes on the day after has not kept it.
- **The day is in a system.** Before the letter, or beside it, an action has put the same day somewhere: a call in a calendar, a task for a colleague. For money it is an action about money, and for everything else any action that does something. A label, a mark or a note inside does not count.
- **Something was done in the same case later:** by another run, or more than an hour after the letter. That can be another letter. The page shows it beside the promise, under **In hand**, until the day is over.

What an action has done counts when it is done. When it failed, or [was taken back](gateway.md#taking-an-action-back), the promise is open again. The other way round, a letter that did not go out has promised nothing.

What is left stands under **Nobody has it**, the nearest day in front. You say one of three things, and can take each back:

- **It is kept.** Somebody has done it outside of this Runtime, or has just seen to it.
- **It is no promise.** The program was wrong.
- **Another system does this.** Such as the shop system that sends each refund on its day. It holds for all promises of this kind from the same workflow or agent: none of them is listed any more, until somebody takes that back under **Over**.

## What a letter wants by a day

The same program reads what comes in: the letter, mail or form with which a run begins, a second one that joins its case, what an action reads from a mailbox or a ticket, what somebody writes in a conversation, and [a letter that is attached](letters-in-files.md), when an agent reads it. It looks for a sentence in which **whoever wrote it wants something from your company by a day**, in the same eight languages.

| Kind | Such as |
| --- | --- |
| An answer | "Please reply by 12 January." "If we do not hear from you within two weeks, we will hand the matter to our lawyer." |
| Money | "Payment is due by 15 January." "Please refund the amount by Friday." |
| Something sent | "We must receive the signed form no later than 11 January." |
| Something done | "I need the lamp by Friday." "Please correct the invoice by the end of the week." |
| An offer holds until then | "Our offer is valid until 31 January." |

"Within two weeks" counts from the day of the letter, and not from the day on which the agent has read it. When the next sentence says what happens otherwise, such as "Otherwise I will cancel the contract", it stands there too, and the page says so.

It is narrow as well. These set you no day: "I bought the lamp on Friday", "I will send it back by Friday" (they do that), "I have been waiting since Friday", "please do not call before Friday", "register now until Friday and get a discount" (that is for everybody). So nobody should lean on it alone: read a letter of a court or of an
authority yourself. It reads what the letter says, and does not know what the law says: not how long a period is that stands in no letter, and not whether the other side may set one.

### Where you see it

- **Above the yes.** An approval and a question in this case have the day at the top, with what they want, whether the letter says what happens otherwise, and that the day is over, or that what is asked here may wait longer than it. It says whether that stands in a letter or was said in a conversation. Whoever said it themselves does not read it above their own request. The cards in Slack and Teams and the email have it too, and so has [another program](asked-by-others.md) that asks its person.
- **The inbox is in the order of these days.** Each entry stands where its own deadline puts it, or the end of the day that the letter has set, where that comes first.
- **The agent hears it,** before it does anything: by when they want what, in how many days that is or how long it is over, and whether they say what happens otherwise. It does not agree to the day and does not ask for more time by itself, unless its instructions say so.
- **On the page, until it was done.** Under **Nobody has it** stands what no open run has in hand, and also what waits for a yes or for the answer to a question: then the page names it and leads to its run. The filter **Whose** shows one side alone.
- **The alert `promise_due`** tells it as it tells a promise, with a message of its own.

The deadline of an approval does not move. It says when a colleague is asked instead, and a person may have good reasons to let a day pass.

### When it is over

- **Something went out in the same case:** the mail, the message, the answer of a conversation. A mail that only says that the letter has come does not count, and neither does one that puts them off until a later day: then both stand there, theirs and [what was promised](#who-has-it).
- **For money only an action about money counts**, and no letter.
- **A later letter of the same case sets another day for the same thing.** The newest one holds.
- **Somebody says that it is done**, that it is no deadline, or that another system does this.

A letter that is read again, or that comes once more to another case of the same sender, is one day and not two. A day that is over for more than two weeks when the letter is read is not written down any more.

## How you hear of it

- **The [alert](alerts.md) `promise_due`** tells it one day before, or as many days as you set, and when the day is over. It says how many there are and for which day, and no word of them. The page **Alerts** proposes it.
- **The next agent hears it.** An agent that works on the same case later, or reads a letter of the same person in another case, is told what was promised, by which day, and that nothing was done since. So it does not promise the same again as if it were new, and says sorry when the day is over. In a conversation it
  hears so only when the day has come, because it reads what it has said itself.

## What is kept

- **The sentence** is encrypted with the key of its case and goes when [the data of the case](record.md#delete-the-personal-data-of-one-case) go. Who may read the values of the run reads it. What an agent said in somebody's own conversation stays theirs: the page says only what was promised, by when, and whom to ask.
- **Who got the letter** is kept as a digest with a key of the Runtime, by which a later letter of the same person is known.
- **How long:** what somebody has decided goes after 100 days, what was done 30 days after its day, and what nobody ever looked at 400 days after its day. What says that another system does it stays until somebody takes it back.
- **[The record](record.md)** has each decision, with the kind and the day and without the sentence: `promise.kept`, `promise.none`, `promise.elsewhere`, `promise.opened`.

**Not looked at:** runs that are [tests](tests.md), [automatic mails](old-mails.md), attached files that are [no letter, or that no agent reads](letters-in-files.md), letters to more than 20 people at once, drafts and internal notes that a colleague reads first, and templates that another system fills in. What a colleague promises on the telephone, or in a system outside of this Runtime, is not seen either, and neither is what they do there.

## For programs

`GET /api/v1/areas/<area>/promises?list=nobody|held|over` has them, 50 at a time, with `of=us` or `of=them` only one side, and `PUT /api/v1/areas/<area>/promises/<id>/state` says what became of one ([description of the API](runtime-openapi.json)). An access key can read them with the role `operator` or `auditor`. Only a person can decide. An approval, a question and each entry of the inbox have the field `wanted`: `{ what, day, isOver, inTalk, isLast }`, or null.

## Where it is in the code

| Part | Where |
| --- | --- |
| The words and the days | `packages/agent-spec/src/promises`: `words.ts`, `days.ts`, with what it finds and what it leaves alone in `__tests__/promises.test.ts` |
| What letters want | `packages/agent-spec/src/set-days`, with its own words and the same days |
| When it is written down, and who has it | `packages/agent-runtime/src/promises`: `keeper.ts`, `fits.ts`, `told.ts` for the next agent, `desk.ts` for people, `wanted.ts` for the days of letters |
| The table | `promises` ([database](database.md)), read and written in `src/store/promises.ts` |
| The routes | `apps/agent-runtime/src/routes/promises.ts` |
| The page | `apps/agent-console/src/promises` |
