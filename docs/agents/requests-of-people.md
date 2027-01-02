# What people ask about their own data

"Which data about me do you have? Send me a copy. Delete it." Laws such as the GDPR and the CCPA of California give people a right to ask this, and a number of days for the answer. The page **Requests of people** in the Console
(`areas/<area>/requests`) takes such a request from the day it came to the day it was done: it counts the days, looks for the person in every place where the Runtime keeps something, deletes what you say, and keeps a
proof without a name (GRD-2, [#2180](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2180)).

It is there in an area with the part [`organization_rules`](runtime.md#new-parts-of-an-area). Somebody with the role **Operator** works on requests. An **Auditor** reads them and changes nothing. Nobody else sees that there is one.

**It is a help and no legal advice.** Whether a person has a right in their case, and what has to stay, you decide.

## From the letter to the answer

1. **Note the request.** What the person asks, their name, where the answer goes, how and when it came, and which laws hold for them. The page says at once by when they need an answer.
2. **Say who asks.** Before somebody says how they know that it is this person, the program looks for nothing, gives nothing out and deletes nothing. Do not keep a copy of a passport for it. Whoever only says no, such as "do not sell my data",
   needs no proof: California forbids to ask for one.
3. **See where something of them is.** The program looks through every place and lists what it found: cases, memories, kept values, documents, accounts in a chat, messages of other systems, lines of a start list. Each leads to its page.
4. **Decide.** For each thing, or for all in a place: delete it, it stays, or it is of somebody else with the same name. For a request to correct something you correct it where it stands, and say so here; of somebody who [has another name from today](another-name.md), look for the one before too.
5. **Look yourself where the program cannot:** in the systems behind your connections, in Studio and in backups. The page lists them, and you say for each what you found.
6. **Hold agents back** when the person asks that their data are used no more, or that no program decides about them alone: [the list of those who have said no](said-no.md) is asked before each action of an agent. What to write into it is filled in.
7. **Answer the person** in your own letter, and say on the page what they were told: done, done in part, or refused, and why. "Done" is refused as long as it is not true: a place was not looked through, something is
   undecided, not deleted yet, or stays.

**Save what was found** gives one file with everything that was found, one JSON object on each line, for a request to see the data or to get a copy. What you called the data of somebody else is not in it. Read it before it goes out: a case can hold something of others, too.
Who saved it stands in the record.

When nothing is open any more, the request is over. **Then the name, the address and the list of what was found are deleted.** What stays for three years: the number, what was asked, by which laws, the days, the answer and its reason.

## What stands in the middle of a letter

"Where is my parcel? … And please delete everything that you have about me." An agent answers the first question, and the month of the law runs from the day on which the letter came. So a program looks at every letter that reaches an agent: a message in a
conversation, the mail or the form with which a run began, [a second letter about the same case](came-again.md), and each mail that an agent reads in a mailbox. It asks no model. What it finds stands on this page at once, under **Somebody may have asked this**, with the
sentence, who wrote it, the day on which it came and the day by which the law wants an answer.

- **Note the request** opens the form, filled in with what stands in the letter. Look at it, choose the laws and note it. Its days count from the day of the letter, and not from today.
- **It is none** takes it away. Nobody is asked about this letter again, and you can take it back.

**What it looks for:** somebody wants to know which data you have, wants a copy, wants something corrected or deleted, wants no advertising any more, wants their data not to be used or not to be sold, wants no decision by a program alone, or wants one explained. In English, German, French, Spanish,
Italian, Dutch, Portuguese and Polish. It is narrow on purpose: "please delete item 3 from my order", "change my address" and a line at the end of a mail with which everybody can leave its list are none of these. So it can miss a sentence that says it in another way, or in another language.
Whoever reads letters themselves still looks.

- **One request is one.** The same letter in another case, the same mail read twice and a reminder behind it are no second one. When an older letter of the same person turns up later, the days count from that one.
- **The agent hears it too.** Its instructions say that people of the company have this part of the letter now. So it tells the person that it has come and that somebody takes care of it, and not that something was deleted.
- **Who reads the sentence:** whoever may see the values of the run. What somebody said in their own conversation with an agent, or what was read with their own access, stays theirs. The page then says only that there is something, and whom to ask.
- **How you hear of it:** it stands on the page **Problems** (`request.may_have_come`), and the [alert](alerts.md) `request_due` tells it at once, and a request that was noted some days before its day.
- **The same look finds a letter that says that somebody was hurt, or that data is in the wrong hands,** and that has [a page of its own](danger-in-a-letter.md). One that says that [somebody has died](somebody-has-died.md) stands at the top of this page, and below it one whose writer [wants an answer from a person](for-a-person.md).
- **Not looked at:** runs that are tests, schedules, what a mail program has sent by itself, such as an answer while somebody is away (a letter [through a form of a website](nobody-reads-it.md#whoever-has-filled-in-the-form-is-the-sender) is looked at, and so is one that [a colleague has passed on](passed-on.md), under the name of whoever has written it), what a letter quotes of an earlier one, and mails that are older than 92 days. Of attached files it looks at [the letters that an agent reads](letters-in-files.md).
- **It lies encrypted** with the key of its case, and goes when the data of the case go. That something was asked and on which day stays until somebody has decided, and 100 days longer. The record says what was decided, without the sentence.

## The days

| Law | See, copy | Correct | Delete | No sale, limit, no decision by a program |
| --- | --- | --- | --- | --- |
| GDPR | 1 month, once up to 3 | 1 month, once up to 3 | 1 month, once up to 3 | 1 month, once up to 3 |
| CCPA | 45 days, once up to 90 | 45 days, once up to 90 | 45 days, once up to 90 | 15 working days |
| PDPA Singapore | 30 days, longer when the person hears by when | 30 days, longer when the person hears by when | no right of its own | 10 working days, for whoever takes back their yes |
| HIPAA | 30 days, once up to 60 | 60 days, once up to 90 | no right of its own | |

- **The earliest day counts** when several laws hold. With none, the page counts 30 days as a goal of your own, and says that it is one.
- **Put it off once** takes the longer time of the law. The person has to hear within the first time that it takes longer, and why. It is there only until the first day is over.
- **For California** the page also names the day by which the person has to hear that their request has come: ten working days.
- **Working days** leave out Saturdays, Sundays and the holidays of the whole country: those of the United States for the CCPA and HIPAA, else those of the country of the area's time zone in Europe. For Singapore only weekends are known, so
  look at your calendar there.
- A request that waits for longer than its law allows is **late**. The list says so in front, and the rule "Requests are answered in time" of the [sets](rules-for-laws.md) is not kept on that day.

## Where the program looks

| Place | What it reads | What "Delete" does |
| --- | --- | --- |
| Cases and runs | The same as [`record find`](record.md#when-a-person-asks-for-their-data): every run of every case in the area, with what came in, what was read and how the documents are called that it read, asked, answered and done, conversations, names of files and what was read from scans | Destroys the key of the case and empties every value of its runs, [as `record forget` does](record.md#delete-the-personal-data-of-one-case). What the case has put into a knowledge base is a line of its own there |
| Memory | What [agents remember](memory.md): entries about this person and entries that name them, older versions, and proposals that wait for a yes | Deletes the entry in all its versions, also at an outside memory service |
| Kept values | [Values and lists](kept-values.md) that workflows keep, and what their history says. Of a long list of which only digests are kept, it can say whether a text that you gave stands in it | Deletes the value, or that one entry |
| Knowledge bases | The text and the name of each [document](knowledge-bases.md), in every version, and test questions with what somebody has marked as their answer. Of a document that nobody could read, or that waits to be read, its name and what came with it | Takes the document out of every version, and out of an outside index |
| Channels | [Accounts of people](channels.md) in Slack, Teams and others that wrote to an agent | Deletes what is known of the account. When they write again, they are new |
| Messages from other systems | What came to the [addresses for events](event-addresses.md#what-arrived) in the last days, as it came: a case takes only some fields of it, and of some messages no case came | Deletes the message, and what the other system called it. The list of what arrived still says that something came, and what became of it |
| Start lists | The lines of a [table for which runs begin](start-lists.md) that still wait for their run, and what a check of the area has said about one that was refused. A line whose run has begun is a case | Empties the line. Its run never begins. The list still says that there was a line with this number |

- **Give every way of writing it.** Capitals, accents, spaces and dashes do not count, `ß` is `ss`. Another spelling is another text: `Mueller` beside `Müller`, `0170…` beside `+49 170…`. Up to 10 texts, each with at least 3 letters or digits.
- **It looks once more after it has deleted**, and before "Done" can be said. A case that began meanwhile is found then.
- **What waits:** a case with an open run is deleted when the run is over. What has to stay for a [legal case](files.md#hold-a-case-for-a-legal-case) is deleted when the hold ends. A place that does not answer is tried again after 1, 5, 15 and 60 minutes and then
  every 6 hours. The page says for each thing what it waits for. You can tell the person "done in part" meanwhile, and the program goes on.
- **A document that comes from a source,** such as a folder of a document system, comes back with the next reading. Delete it there, too.
- **What it could not open,** because a key or bytes are lost, it counts and names. Nobody can read these.
- **[What they have said no to](said-no.md)** stays until somebody ends it. Else the next agent would write to them again. No page shows an address of it.
- **The record** of the area cannot be changed. The page says how many of its events name the person, such as a sentence that somebody wrote as a reason. Tell the person that they stay, and why.

**It does not look into:** the inside of files that no agent has read, the inside of a document that nobody could read, the names in the list of a folder that a source has read, names that somebody gave to a saved view of the runs or to a start list, questions that somebody asked about a run (they are kept for a day), tests in the settings of the area, the log of the server, exports that somebody saved, and copies of the database. For backups it
is enough to know when they end, and that nobody plays one back before. After [a restore](restore.md) look at the requests again.

People who work here have an account. The page says when one of them is called so. Accounts are ended where people sign in.

## What the record says

Each step is an event in the [record](record.md) of the area, with the number of the request and who did it, and without the name of the person who asked: `request.received`, `request.proven`, `request.looked` (how much was found in each place), `request.looked_again`, `request.decided`,
`request.place`, `request.longer`, `request.copied`, `request.answered` and `request.done`. The words that you write with an answer stand there for ever, so write no name.

The page [Evidence](rules-for-laws.md#the-evidence-of-an-area) counts the requests, and its archive has them in `requests.csv`.

## What Studio sees

For the [report for a time](rules-for-laws.md#the-report-for-a-time) a Runtime tells Studio of each request: its number, what was asked, by which laws, the day it came, the day it was due, the day it was answered, the answer, and the day it was done. **No name, no address, no word of the request and nothing
of what was found.** An administrator who has the word `proofs` in [`studio.keepsBack`](all-runtimes.md#what-a-runtime-tells-and-what-it-keeps-back) keeps that back too. A day with more than 500 changed requests names the first 500 and counts the others.

## For programs

The routes begin with `/api/v1/areas/<area>/person-requests`, those for what stands in the middle of a letter with `/api/v1/areas/<area>/person-asks`, and stand in the [description of the API](runtime-openapi.json). An access key can read them with the role `auditor` or `operator`. Only a person can note a request, decide and answer: a program that deletes on its own is not meant.

Each change carries the `version` of the request that the person had before them. When somebody else was faster, it is refused with the reason `changed`, and nothing is overwritten.

## Where it is in the code

| Part | Where |
| --- | --- |
| The days, the steps, the work of the program | `packages/agent-runtime/src/person-requests`: `times.ts`, `desk.ts`, `work.ts`, `copy.ts` |
| What stands in the middle of a letter | the words in `packages/agent-spec/src/own-data`, the rest in `packages/agent-runtime/src/person-requests`: `letters.ts`, `asks.ts`, `told.ts` |
| The tables | `person_requests`, `person_request_finds`, `person_asks` ([database](database.md)), read and written in `src/store/person-requests.ts` and `src/store/person-asks.ts` |
| The routes | `apps/agent-runtime/src/routes/person-requests.ts` |
| The page | `apps/agent-console/src/requests` |

A new place in which the Runtime keeps something of people needs a line in `FIND_PLACES`, a look and a deletion in `work.ts`, a line in `copy.ts`, and a line in the table above.
