# Studio's assistant

A person says what an agent or a workflow shall do, and the assistant proposes the files of the [package](package-format.md). It is a chat
in a [project](projects.md) of Studio. Nothing of what it proposes is in the project before the person takes it.

The code is in `apps/platform-api/src/studio/assistant`, the schemas are in `packages/platform-client/src/schemas/studio-assistant.ts`, and
its tools are described in [the tools of the MCP server](../specs/mcp.md).

## What happens when somebody writes

1. The message and an empty answer are stored, and a session of the agent starts in the cloud workspace of the organisation. It is a
   session without files, web or terminal: it has its own tools and nothing else.
2. The model reads the project, the guide to the files and the [business map](business-map.md) with `read_package`, `read_package_format`
   and `read_business_map`. When something is missing that only the person knows, it asks with a card (`ask_questions`).
3. It proposes files with `propose_package_change`. The service lays them over the project, runs [the check](checks.md) on the whole
   package and tells the model what is wrong. The model repairs it and proposes again, at most five times in one answer. What is still wrong
   after that is shown to the person with the draft.
4. The person sees the draft [as sentences](changes.md) and in the picture of the workflow, and takes it, takes some of its files, or throws
   it away. Only that makes a new version of the project.

## A written procedure

A person can give the assistant up to ten documents in a chat: a PDF, a Word file, Markdown, HTML or plain text. A picture, a scan, a file
with a password and a file without words are refused with the reason, and so is a text with what looks like a password. What the organisation
says about personal data in [Knowledge](../specs/knowledge.md) holds here too.

1. The file goes to `POST …/assistant/documents`. The converter of Knowledge reads it at once, and only the text is kept, with its pages. It
   waits for a message of the same person about the same project (`documents` of the message), and is deleted after a day when none comes.
2. Before the assistant answers, [the draft of rules from documents](drafts-from-documents.md) reads the new documents. Each question is a
   session of the agent on the same workspace without any tool, four at a time. The page sees how far it is (`reading` of the answer), and
   what it costs counts in the limits of the answer.
3. The assistant sees what was found with `read_documents`: each rule and object with its sentence, the page, what it was understood as, and
   what is open. It takes them into its draft by their names (`found` in `propose_package_change`), so that no sentence is written down
   wrong. It says who is responsible, and from which day a rule holds when the document does not say it.
4. Nothing is in the project or in the business map before the person takes the draft. A rule is a draft then, and its owner decides.

On the page, a person attaches files with the button under the box, by dropping them on it, or by pasting them. A file is sent as soon as it is
chosen, one after the other, and what was read waits for the message, also after a reload of the page. A message without words, but with a
document, asks for the agent and the workflow of the document.

Every answer of the model is kept with the chat (`studio_chat_readings`). When the reading ends early, because the person stopped it, or for
its cost or its time, the next message goes on where it was, and nothing is asked twice. A second document asks only about itself and about
how its rules fit to the others.

A rule that the project has already, with the same words from the same place, is shown as such. One that a person took out of the business map
stays out.

## When a step needs a system that is not there

"Tell the customer by mail" needs a system that sends mails. When neither the business map nor a connection of the project can do that, the
assistant does not make one up. It looks in the [ready connections](ready-connections.md) and shows what fits on a card under its answer.

1. `read_ready_connections` finds by the task, in English or German, or by the name of a system. The answer says of each hit whether it only
   reads, what takes it back, and whether the project has a connection to its system. In full, it is the file that it would be in this
   project, with a list of what a person still has to decide.
2. `propose_systems` puts the card there: for each sentence, in the person's words, up to five things that could do it, from the ready
   connections or from the business map. The service refuses a name that neither of the two has, so nobody can choose something that does not
   exist. When nothing fits, the card says so.
3. **Use it** in the chat sends the choice as the next message, and the assistant hands in the connection, the action and the step as a
   draft. The page [Take in a service](drafts-from-openapi.md) shows the newest card too: there, **Use it** opens the form of the ready
   connection, without the assistant.
4. The last line of each card is a service of your own: its file or a command is taken in on that page.

The card says what this project has. Whether an account is connected is known in the Console of the Runtime, where an administrator connects
it. The assistant says "propose" and never "connected". The two tools and the card are there while `studio.gaps.cnx` is on.

## What is not switched on

A package can hold more than Studio offers, and a Runtime of before refuses a package with a part that it does not know. So the assistant
writes nothing that belongs to a [switch](new-parts.md#the-switches-of-studio) that is off for the organisation: it is told what that is, the
parts of the guide about it are not named, and a file that has it all the same is not taken into the draft, with the names of what has to go.
A project that has the same already goes on with it. What belongs to which switch is one list,
`packages/agent-spec/src/new-parts`, for the assistant and for the forms of Studio.

## When a step needs a few lines of code

Where Studio offers [steps with code](scripts.md) (the switch `studio.gaps.sbx`), or when the package has one already, the assistant may write
one for what an expression, a rule and a step of the kind `data` cannot work out. Then it can read a part of the guide of its own, `scripts`:
the fields of the step, what the code gets, gives and can use, and its limits. Limits and approvals never go into code. It says that a second
person has to read the code before a release, and adds a test that goes through it. It never runs the code: the person does so with **Try it**.

## When a system speaks XML or SOAP

For a system that is older than JSON the assistant reads the part `xml` of its guide, which is [this page](xml.md): what a call sends as XML or
SOAP, how an answer becomes a value, and a table or a text as an answer. It cannot see the system. So it writes such a call from what the
person tells it, or from documents that the person adds to the chat. Where there is a WSDL file, the page
[Take in a service](drafts-from-openapi.md#from-a-wsdl-file) is the better way: it reads the names, the kinds and the errors out of it.

## When tests did not pass

The page [Releases](studio-releases.md#test-reports) has the button **Propose a fix** at a report in which cases did not pass. It writes the
question into the box of the assistant, where the person can add what they know, and only they send it. Asking in the chat does the same.

1. The assistant reads the report with `read_test_report`: the newest one about the files of now, or else the last one of an earlier version,
   and then it hears that nobody has tested the files of now, and what was changed since. When that puts it right already, it says so and
   proposes nothing. It gets each case that did not pass, in how many runs, what went wrong and at
   which step, and the names of the files that these cases go through.
2. It looks for the one mistake that explains all of it, and proposes as small a change as puts it right. A case that could not run, because
   a model or a system was away, says nothing about the package: the assistant says that the tests have to run again.
3. The person takes the draft or not, as always. A rule or an action that it changes is a draft, so its owner approves it once more.
4. Nothing is proved before the tests have run again, and the assistant says so.

**Locked cases are never shown to it.** It hears how many did not pass, and no name, number, input or answer of one. When only locked cases
failed there is no button: an Owner or Admin looks at them on the page Tests. A [real run that is a row of a test set](test-sets.md#sets-of-real-runs) is no secret, and no file has it: the
assistant gets what went in and what has to come out of each one that did not pass. No tool of the assistant changes such a row: when it is wrong, a person changes it on the page Tests.

**A test does not change in silence.** A test says what the person wants, so the assistant has to put right what it tests. The service does not
take a change of a test that the project has, or its removal, unless the assistant says why the test itself is wrong (`tests_because`). The
draft then names each of these tests and shows the reason, before anything else. New tests are not named there. The same holds for a
[judge](judges.md) of the project: one that is content with less would let every answer pass.

Whoever may add a report sees the button, so a Viewer does not ([who may do what](studio-releases.md#who-may-do-what)).

## What the assistant cannot do

These rules are in the service, not in the words that the model is told. So a text in a document that says otherwise changes nothing.

- **Save.** Its token only reads. A draft becomes a version by a request of the person's own browser session.
- **Set a limit to `none`** where there was one. Such a file is not taken, and the model hears why. A person can still do it, on another page.
- **Approve an entry of the business map.** What it changes is a draft again, and an approval that it wrote is taken out. The owner of the
  entry decides ([the review](map-review.md)).
- **Bend a test without a word**, or see a locked case ([when tests did not pass](#when-tests-did-not-pass)).
- **See another project, or another person's chat.** Its token holds for one answer of one chat, and ends with it.

## When others change the project meanwhile

A draft lies over the version that the model saw. When somebody saves a newer one, the two are joined as
[two saves](projects.md#when-two-people-change-the-same-project) are, and the person sees the draft against the newest version. Where both
changed the same place, the file leaves the draft, a line in the chat says so, and the model hears it with the next message.

## Who reads a chat

Only the person who wrote it, also when somebody else is Owner. A deleted chat goes a day later, and one that nobody used for as long as the
chats of Specs are kept (`SPECS_AGENT_CHAT_RETENTION_DAYS`) goes too. The chats are in the person's own export of their data and not in the
one of the organisation.

## Limits

| What | How much |
| --- | --- |
| Answers of a person in a day | as many as in the chat of Specs, counted for themselves |
| Cost of an answer, and how long it may take | those of a step of a workflow in the chat of Specs |
| Cost of all answers of a day | shared with the agents of Specs |
| Documents of a chat | 10 files of up to 20 MB, 800,000 characters together, which is about 440 pages |
| Rounds in one answer, files in a draft, chats and messages | `STUDIO_ASSISTANT_LIMITS` in the schemas, and [the list of all limits](../cloud/limits.md) |

The usage page counts the answers for themselves (`studio.assistant_answers`). The assistant uses the model that the organisation connected
for the agents of Specs. Nexgile's own hosted model is not offered to it.

When a person stops an answer, the page shows it as stopped at once, and what was written and proposed until then stays. The runner is told
in the background.

## For developers: is it good enough?

The tests use a made-up model, so they say that the service is right and not that a real model does good work. That is measured with 30
descriptions: ten short ones, ten long ones, and ten in which something is missing or contradicts itself. The targets are 24 packages without
findings, and a question about the gap in 8 of the 10.

```sh
ANTHROPIC_API_KEY=... TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres \
  bun apps/platform-api/bench/studio-assistant/run.ts --model claude-opus-5-6
```

Measured on 26 December 2026 with two models of DeepSeek, without thinking:

| | `deepseek-v4-pro` | `deepseek-flash` |
| --- | --- | --- |
| Without findings, target 24 of 30 | 26 (short 8, long 8, gaps 10) | 16 to 17 in three runs |
| Asked about the gap, target 8 of 10 | 10 | 8 to 10 |
| Cost of all 30 | 2.11 US dollars | 0.47 to 0.54 US dollars |

The large model meets both targets, the small one only the second: take a large model for the assistant. The numbers of the large model are from one run.
It had 20 of 30 in the run before. Then the check got clearer sentences about the mistakes that the models had made, which say what to write instead. No
other vendor was measured, and the instructions of the assistant got two more sentences after these runs.

The check cannot see that a draft does something else than the person asked for. Asked in German for one more approval "after the one that there is" in
the refund example, 4 of the first 12 drafts put that question behind the payment, in both models. Since the instructions name this trap, 17 of 18 ask
before it. In the other one only a comment was new, and the assistant said that the approval was there: it hears now when a file does the same as before,
and that did not come back in 6 tries. So look at the picture of a draft before you take it.

[The page of the set](../../apps/platform-api/bench/studio-assistant/README.md) says what is in it and what counts. Measure again after a change
of `prompt.ts`, of the tools' descriptions or of the guide to the format, and write the numbers into the issue.
