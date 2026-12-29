# Text that rests on restricted sources

An agent reads the files that you may read. When you may read a file that others of your project may not, its words could reach
them through what the agent writes for you. So Nexgile asks you first, and the document says from then on what it rests on (TRC-9).

A file is **restricted** for a project when one of these is true:

- not everybody of the project may read it: its source lets only some people in ([Who reads the copies](knowledge.md#who-reads-the-copies)), or
  it belongs to a list for named people;
- it has a [confidentiality label](confidentiality-labels.md) that people are asked about. Owners and Admins choose that for each label with **Ask
  before text from files with this label is shown to a project**. It is on for every label at first. Take it off for a label
  such as "Public".

Files that everybody may read, without such a label, behave as before: nobody is asked.

## The question

> This text rests on a file that 5 of the 23 people of this project may read. Strictest label: Confidential.

You choose:

| Choice | What happens |
| --- | --- |
| **Send anyway** | The text is written as the agent wrote it, and the document gets the mark. |
| **Leave out this source's content** | The text is dropped. The agent does not get the file any more in this chat, and writes again without it. |
| **Cancel** | The text is dropped. |

Until you choose, only you see the text. What the agent names by an id is shown by its name or its words: a document, a rule, a step, or what
[a copy](variants.md#bring-copies-together) says otherwise ("+ Studio Nord prints the article number."). The agent cannot send it another way: every tool that writes something for others waits
in the same way. The audit log keeps your choice with your name and the time, and says how many files there were, not which.
The agent is told the restricted files by their ids, never by name: so it keeps back what those files say and no more.

Where you are asked:

- **[Ask the agent](ask-the-agent.md).** Suggestions, comments and work items wait under the answer. A card asks when you press **Create**.
- **[Draft and Improve](agent-jobs.md).** The agent's text waits in the **Agent** tab of the document. **Leave out** starts the job again
  without the files.
- **[Automations](automations.md).** What an automation writes as you waits on the page **Texts that wait for your answer**. Nobody writes again there, so
  you can send or cancel.
- **[Connected programs](mcp.md)** such as Claude Code. A program is told that the text waits, with the address of the same page. What a
  program writes counts as resting on every restricted file that it got words of in the last 24 hours.

What the agent writes is tried before it waits, without keeping anything: when a passage is not in the document, or a question names a document
that is not there, the agent is told at once and corrects it. The project can still change until you send the text. A text that has no place
then is not written. You read why, with its words, so that you can copy them, until you leave the page.

If you may not open one of the files any more, its source is not [shared with this project](knowledge.md), or the source cannot say so just
now, the words are not shown and cannot be sent. You can still cancel. Once the source is shared with the project, or answers again, the
text can be sent.

The project's home page says under [**Waits for you**](getting-started.md#waits-for-you) how many texts wait for you. A text waits 30 days, then it is gone. It
also goes when the file is removed or gets a label with **Do not copy**. At most 50 texts of
one person wait in a project at the same time. An agent that wants to write more is told to stop.

The questions that the agent prepares for a [meeting with an expert](expert-interviews.md) never use restricted files, because the expert may be
somebody who cannot read them. Nobody is asked there.

## The mark on a document

**Rests on restricted sources: Confidential** stands above the document for everybody who opens it, with the number of files and the
number of people who may read them, never a file's name. A [guest](guests.md) reads that it is there, without the number of people. The strictest label is shown, in the order that Owners and Admins gave the labels. A
file that only some may read, without a label, counts as **Internal, restricted**.

A document gets the mark

- when a text from a restricted file was sent anyway: while the suggestion waits, and once somebody accepted it;
- when one of its requirements names a restricted file as its [source](sources.md), whoever wrote it.

The mark follows the files. If a file is opened to everybody and has no label that people are asked about, the mark goes. If a file gets a stricter label,
the mark shows it. A file that was deleted counts as it was. The copy of a project has the marks of its documents.

An Admin of the project can take the mark away with **Remove the mark** and has to say why, for example because nothing of the file is
left in the text. The reason is shown to Admins, and the audit log keeps who did it. A new restricted source brings the mark back.

## Before a document leaves the project

With the mark, these ask first, and count everybody of the organisation instead of the project:

- sharing the document with a person outside of the project;
- inviting a [guest](guests.md);
- [Export](repository.md) as a pull request;
- every download: Markdown, Word, PDF, the ZIP of a spec, a project or a [release](releases.md), and an earlier version;
- publishing a requirement or a skill for other projects.

Some more ask because others then read what came from the file itself:

- sharing a chat on a work item;
- reading the demands of a file into a [list of demands](demands.md), or opening such a list to more people. A list for people who may all
  read the file does not ask;
- having the agent read the [earlier approvals](past-versions.md) in a file.

You can go on or cancel. Your choice is in the audit log. When another restricted source or a stricter label came since, you are asked again.

**What runs by itself stops.** [Publishing](publishing.md) after an approval waits until somebody presses **Publish** and answers the question. A
repository that is made from a template gets no first pull request, and the page says why: **Export** asks then.

## What it does not do

- It does not notice text that a person copies from a file by hand.
- A design that an agent writes from requirements with the mark gets no mark of its own from them. It gets one when the agent also read the
  file.
- Comments and work items are asked about, but carry no mark.
- A guest who already has a document sees what is added later. The question comes when the guest is invited.
- The CSV exports of change requests, urgent fixes and demands do not ask.

## Turn it off

Nexgile's operators can turn it off for one organisation or for everybody (`specs.restricted_sources`,
[runbook](../runbooks/kill-switches.md#specsrestricted_sources)). Nobody is asked then. Texts that wait can still be decided on, and documents keep their marks.
