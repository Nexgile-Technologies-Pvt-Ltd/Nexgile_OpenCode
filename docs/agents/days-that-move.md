# The letter says "tomorrow", and it goes out three days later

On Monday an agent writes "We come tomorrow between 9 and 11". A person has to say yes first and is on a trip until Wednesday. They read the letter, nothing in it is wrong, and they say yes. The customer gets it on Wednesday and stays at home on Thursday. Your people were there on Tuesday and nobody opened.

Nobody has made a mistake here. The letter was right when it was written, and it was right when it was read. Between the writing and the sending there can be days: a person decides, [nothing goes out at night](night-rest.md), a connection is down, or the workflow waits for a part. A person who sends their own letter sees today's date beside it. A program has to look.

So the Runtime knows of each text that an action sends when it was written, and until when its words say the same. Nobody has to switch it on.

## Which words count

| What stands there | Written on Monday, 4 January | Until when it is right |
| --- | --- | --- |
| "today", "tomorrow", "the day after tomorrow", "yesterday", "in three days", "a week ago" | "tomorrow" is the 5th | Only on the 4th |
| "on Friday", "next Friday", "Friday next week", "last Friday" | "on Friday" is the 8th | "on Friday" until Friday. After that it is the next one, or nobody knows which |
| "this week", "the weekend", "next week" | "next week" begins on the 11th | Until Sunday |
| "the end of the month", "next month" | the 31st, February | Until the end of January |
| A day with its date that is still to come: "until 8 January", "on Friday, 8 January" | the 8th | Until the 8th. After that it is over |
| A field of its own that is a day or a moment (`format: date`, `format: date-time`) and still to come | as it stands there | Until this day, or 15 minutes after this moment |

It knows these words in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

**The day is the one of the area** (`timeZone`), or of the workflow where it has its own. In the first hour after midnight the day before still goes on: whoever says "today" at ten past twelve means the day that has just ended.

**Nothing is said about:**

- what somebody else has written: words in quotation marks, and the older mail below the letter;
- a day from which something holds, such as "from 5 January" and a field like `valid_from`: that is still true on the 7th;
- a day that was over already when the letter was written, such as "your order of 2 January";
- "Monday to Friday", "every Friday", "Guten Morgen", and web addresses;
- a template, because that is for each day on which somebody uses it.

Words that only look back, such as "I looked at it yesterday", are shown to whoever decides, and hold nothing up by themselves: nobody waits at the door because of them.

## What happens

**An agent hears it first.** When its text goes out on another day, and a word in it means another day by then, the agent reads that before anybody is asked: "“tomorrow” was Tuesday, 5 January when it was written. Whoever reads it when it goes out takes it for Thursday, 7 January." It looks whether what it says is still right, writes the day with its date, and sends it again. In the record that is the refusal `days_moved`. For a letter that is ready at 22:10 and waits for the morning, this happens at 22:10, and not in the morning.

**What it sends again all the same, a person decides.** So they do for what a step of the workflow sends, because a step writes no text anew. The role is the one that the action names for its approval, or the owner of the action where it asks nobody. In the request, `askedBy` is `days-check`.

**Whoever decides reads it above the buttons**, in the Console and on the card in Slack, Teams or an email:

> **A day in the text means another one by now**
> Text: “tomorrow” was written on Monday, 4 January 2027 and meant Tuesday, 5 January 2027. Whoever reads it on Wednesday, 6 January 2027 takes it for Thursday, 7 January 2027.

They change the text, say no, or say yes when it is right as it stands. This is there on every request that waits long enough, whatever the reason was for asking. A card that came on Monday says something else on Wednesday: whoever presses "Yes" on the old one gets the new one first.

**A yes counts for the day on which it was said.** When it goes out on another day after all, because the connection was down until Friday, it is looked at once more. Nothing happens when the words say the same on both days. Otherwise the agent writes anew, or a person is asked.

**[A yes for later](approvals.md#a-yes-for-later)** counts for the day that was chosen. Beside the field "When" the Console says at once what is no longer right at that time, so nobody finds out afterwards.

**When people decide [several at once](approvals.md#what-a-person-can-say)**, a request with such a day is not among them from the day on which it says something else. Somebody reads it alone.

## When an agent writes and a step sends

A workflow lets an agent write the letter, waits for the delivery, and sends it three days later with an action. "Tomorrow" counts from the day on which the agent has written it, and not from the day on which the step sends it. The same holds for what a person has written in an answer to a question.

Text that stands in the package itself, such as `text: "We come tomorrow. ${steps.write.output.text}"`, is made when the step runs. So its "tomorrow" is right, and the one of the agent beside it is looked at.

## Write days with their date

The best letter needs none of this. An agent reads in the description of each action that can wait for a yes that it has to write each day with its date. Say it in the instructions too, where your agents write letters:

```
Write each day with its weekday and its date: "on Friday, 8 January". Never write "tomorrow" or "next week".
```

And let the step before the sending look up what can change, such as the day of a visit. This check knows what a word means, and not whether somebody comes.

## What it does not see

- "In two hours", "this afternoon" on the same day, "at 3 pm", "in a moment": only whole days are counted. A letter that says "in two hours" and goes out four hours later is not stopped.
- Words of other languages, and what is said in another way: "the day after your birthday", "before the holidays", "soon".
- A date that can be read in two ways, such as 03/04/2027, and days in pictures and in files that go along.
- When a text came into a run from outside, with the input of the run or from another system, nobody knows when it was written. Its words count from the moment at which the action is asked for.
- Somebody [outside of the company](approvals.md#somebody-outside-the-company) who is asked for a yes reads the words of the package, and not this hint. So their yes alone is not enough here: when a day has moved, somebody of the company decides.
- What a person sends themselves, such as when they try an action: they have just written it.

## For developers

- `@nexgile/agent-spec/moved-days` says of a word until when it is right (`isMoved`) and what somebody takes it for on a day (`readsOn`). It imports nothing, so the Console counts with the same code.
- `movingWordsIn` of `@nexgile/agent-spec/claims` finds the words. A new language belongs into `counted-days.ts`, with one example that is found and one honest sentence that is not.
- The gateway compares in `packages/agent-runtime/src/gateway/days-that-move.ts`. The request keeps what it found as `moving`, with the day for which somebody was asked (`askedFor`). `written` of an `ActionRequest` says when its text was written, and `written.earlier` which parts are older: `packages/agent-runtime/src/interpreter/written-earlier.ts` knows them in a workflow.
- The field `moving` of an approval in the REST API has each word with its day, what it means on the day `on`, and whether that is something else (`isMoved`).
