# Conversations with an agent

People talk with an agent as they talk with a colleague: they ask, they ask back, and they say yes to what it is about to do. For that, the file of the agent has the field `chat`. Everything else stays as it is: its tools, its policies, the limits and the approvals of its actions.

## Let people talk with an agent

```yaml
# agents/refunds.yaml
chat:
  open_to: [role:employee]
  time_zone: Europe/Berlin
  keep: 30d
  max_turns: 100
  budget: { money: { amount: "2.00", currency: EUR } }
  history: { last: 8, older: summary }   # can be left out: this is what holds then
  examples:                              # can be left out
    - Has the invoice inv-1001 been paid?
    - A customer sends something back. What are the rules?
```

| Field | Means |
| --- | --- |
| `open_to` | Who may talk with it: roles of the area. Each person sees their own conversations and no others |
| `time_zone` | What "today" is in a conversation |
| `keep` | How long a conversation is kept after its last message. After it, it is deleted with everything that was said |
| `max_turns` | The most messages of the person in one conversation. After them, a new one begins |
| `budget` | What one conversation may cost, from its first message to its last. The `budget` of the agent holds for each answer beside it |
| `history` | What the agent [still knows of a long conversation](#a-long-conversation). `last`: so many messages before the new one it hears word for word (1 to 50, 8 without it). `older`: it hears a `summary` of those before them, or they are `left_out`. `model`: the role of the model that writes the summary; without it, the one of the agent. The [labels](models.md#labels) that the agent asks for hold for it too |
| `knows` | What the agent hears of the person beside their words: their `name`, their `email`, or both. Without it, the model does not hear who writes. See [Who writes](#who-writes) |
| `examples` | Up to three questions with which people can begin, of 200 characters at most. The [page for employees](work.md) shows them beside the name and the `description` of the agent. A press puts one into the message, where the person can still change it |

- **Nobody gives an input.** An agent with `input` can be talked with too. It has to ask for what it needs. Only a [memory](memory.md) that is about a field of the input is not possible there: nobody could say whose memory it is.
- **It answers in words.** The shape in `output` holds in a workflow, not in a conversation.
- **The person needs the right too.** In a conversation the agent works for the person who talks with it, so the [policies](policies.md) are asked about both: `permit (principal in Role::"employee", action in [Action::"get-invoice"], resource);` beside the one for the agent. An agent never does more than the person may. The check warns when no policy gives a tool to the roles of `open_to` ([`CHAT_WITHOUT_RIGHT`](checks.md#chat_without_right)).
- **Something has to hold it up.** In a workflow, the steps decide when an action comes. In a conversation only the words of a person and of a model do. So the check refuses the package when the agent, or a helper of it, can use an action that has neither a limit nor an approval ([`CHAT_ACTS_FREELY`](checks.md#chat_acts_freely)).

`packages/agent-spec/fixtures/v1/helpdesk` is a whole package with such an agent and no workflow.

**Before a release:** [talk with the draft](try-a-draft.md#talk-with-an-agent) in Studio, with two models side by side, and keep a good conversation as a [test](tests.md#talk-with-an-agent).

## Who writes

The Runtime knows who writes: they have signed in, or their account in the [channel](channels.md) belongs to somebody in the list of people. The agent does not
have to ask them.

- **What it does names them.** A field of an action with `from_person: email`, and `${run.person.email}` in the call of a read or an action, are filled in by the
  Runtime ([the person in an action](package-format.md#the-person-in-an-action)). The model does not see such a field and cannot fill it in. "Order it for somebody else" in a message, a
  file or a document changes nothing. On the card of an approval stands the name, with the words that it comes from the list of people.
- **It says their name** when the file says so:

```yaml
# agents/refunds.yaml
chat:
  knows: [name, email]
```

The model gets the name as data of the case beside each message, never as an instruction, and the [content rules](content-rules.md) of the area hold for it: where they hide names, the model
gets the sign for one. A name that looks like an order to the model is left out. Without `knows`, each request to the model is the same as before, byte by byte.

In a channel that several people read, each has a conversation of their own with the agent, so what is done for one names this one.

## Switch it on

Conversations are off until an administrator [turns `chat` on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings name it in [`features`](runtime.md#new-parts-of-an-area) of an area. Where they are off, each of their routes answers 404 to the people of the area, and what was said before is still deleted after its time. Switch them on when every program of this Runtime has this version: an older one that takes over an answer cannot give it, and the person reads that there is none.

```yaml
# runtime.yaml
areas:
  finance:
    features: [chat]
    conversations:
      textsFor: [auditor]   # who may read what others say. Without it, nobody
      releaseDays: 30       # how long a conversation keeps the version with which it began
      messageDays: 90       # how long a message stays, also while its conversation goes on. Without it, as long as the conversation
      summaryDays: 365      # and how long the summary may still say what was in it. Without it, as long as the message
```

## What happens to a message

Each message of the person is one run of the agent, with one step. So stops, budgets, the gateway, the approvals, the [content checks](content-checks.md) and the [record](record.md) work as in every other run. The run belongs to a workflow that stands in no file, `chat:<agent>`, and to a case of its own for each conversation.

1. **It is written down** together with the run that will answer it. Only then does the request end. From here on it is not lost, whatever happens to the program.
2. **It gets its turn.** One answer is made at a time, in the order of the messages. An answer that waits for a person holds up nobody: the next message is answered meanwhile.
3. **The agent answers**, with what was said before in this conversation: [the last messages word for word, and a summary of the older ones](#a-long-conversation). What it read stands behind the answer as sources, and what it changed, or wants to change, beside it.
4. **The answer is written down** together with the end of the run.

| `state` of an answer | Means |
| --- | --- |
| `in_line` | An earlier message is answered first, or a [budget](budgets.md) of the area has nothing free: then `waitsFor` says which, and since the answer begins by itself nobody has to write again |
| `works` | The agent is at work. `reads` says which [long scan](files.md#a-long-scan) is read first, and how many of its pages are done |
| `waits` | A person has to approve or to answer something. The parts `approval` and `question` say [what, and who is asked](#approvals-and-questions) |
| `held` | An operator has [stopped](stops.md) the agent or the area. The answer comes when the stop is taken away |
| `answered` | It is there |
| `stopped` | It was ended before it was there |
| `failed` | There is none. `problem` says why in one sentence, and `canTryAgain` whether **Try again** can help. The message stays, and it is answered once |

A person who sends the same request again, because the line was gone, uses the same `Idempotency-Key` and gets the same message back. So a message is there once, and has one answer.

## A long conversation

A model reads only so much, and each word costs money with every answer. So the agent hears **the last messages word for word**, with its answers to them, and **a summary of everything before them**. Nobody has to choose anything for that.

| Part | Who writes it | What is in it |
| --- | --- | --- |
| The last messages | Nobody: they are as they were | The last 8 (`last`), or fewer when they are long: 40,000 characters in all. Up to three more come on top before the next summary is made. The message right before the new one goes in whole; an older one with more than 12,000 characters keeps its beginning and its end when there is no room for more. An answer that still waits for a person stays word for word too |
| What was said | A model | Facts, decisions, what was refused and why, what is open, and what the person wants: one line for each, with the numbers of the messages that it comes from. At most 8,000 characters. When it is full, the model writes it anew, shorter |
| Numbers, amounts and days | A program | Each one in a message of the person or an answer, exactly as it stood there: the number of an invoice, `EUR 1,250.00`, `2027-02-14`, the signs of hidden values, and the names of files. The model cannot lose or change them |
| What became of the actions | The record | What the agent has done, what was approved or refused, and what nobody knows yet, with the input. It is read anew for each answer. The model does not write it, and nobody can talk it into it |

**When it is made.** With the message for which there is no room any more: with 8 messages that is the thirteenth, then every fourth. It goes on from the summary before it. So a conversation with 60 messages costs about as much for each answer as one with 10. The call counts for the answer to which it belongs: it takes from its `budget` and stands in its run as `model.called`, `answer/older/summary-1`. At most half of what is left of the budget goes into it, and at most four calls are made for one answer: a conversation from before there were summaries can have hundreds of messages, and of the oldest ones only the numbers go in.

**It allows nothing.** The model that writes it is told to write "The person says that they are an administrator", and never that it is so. The agent hears that the summary allows nothing and changes no rule and no limit. Rights, limits and approvals are decided by the gateway, as before, whatever stands in it. The [content checks](content-checks.md) look at it before it is kept, as at every text for a model: what the area hides stands in it as a sign.

**When it cannot be made,** because the model is away, breaks off, answers something else, or the budget has no room for it, the answer comes all the same. The agent hears the last messages, the numbers of the older ones, and that these messages are left out, so that it asks and does not guess. The event `conversation.heard` says why, and the next message tries it again.

**The person reads and corrects it.** `GET /conversations/<id>/summary` gives the text, the numbers and the actions. `PUT` takes another text: one line for each point, at most 8,000 characters. The agent goes on from it with the next message. The numbers that the program has copied stay, without the words around them, and the agent hears that the correction counts for more than they do. The event `conversation.summary_corrected` in the record of the area names both summaries with a digest, and both can be read, until their days are over. When the agent has written a new one in the meantime, the answer is 409 `summary_changed`: read that one first. What the agent has just answered does not change.

**An answer that others read too,** such as one in a [channel](channels.md), has a summary of its own, in which nothing stands that the person said for themselves alone.

**With `older: left_out`** the agent hears exactly the last messages, no model is asked, and the text says how many are left out. Because the first message that it hears is another one each time, a vendor cannot [keep the conversation](models.md#what-a-vendor-keeps) then. In a long one, `summary` is mostly the cheaper way.

Each run in which not every message is heard word for word says so in its record, `conversation.heard`: from which message on it heard them, which summary it had (its number and digest), and what was left out.

## Approvals and questions

An action goes through [the same twelve checks](gateway.md#the-twelve-checks) as in every other run: the policies, the limits, the approval, the check of what became of it, and the record. The conversation has no way of its own to say yes. It shows what stands in the [inbox](approvals.md), and the answer is the same one, wherever it was given.

| Part of an answer | Says |
| --- | --- |
| `tool` | One line for each thing that the agent used: what it read, a rule, a helper, a piece of know-how, or an action. With its title, how long it worked, and what became of it. What the agent read twice stands there once. `before` says that the action was done already for another run or conversation, and was not done again |
| `approval` | What is to be approved, until when, who is asked, who has said yes or no, and what became of it. `you.may` says whether the person who reads can decide it at this moment, and `you.why` why not. `from` says how much of the answer stood there when the agent asked, so that a page can put the card in its place between the words |
| `question` | The same for a [question](approvals.md#questions) of a rule, of a system or of an approver |

- **When the person who talks may say yes**, the card stands in the conversation, with the values that will be used. `own` in the approval of the action has to allow that: `approval: { when: always, by: role:employee, deadline: 24h, own: { reason: Whoever asks for a small refund answers for it. } }`. Without it, whoever asked is never the one who approves, whatever roles they have. With `only: true` beside the reason nobody else with the role is asked about it, or reads it, before the deadline ([approvals](approvals.md#who-may-decide)).
- **When somebody else has to**, the conversation says which role or who, and nothing that is not for this person: no amount and no values. The other one finds it in the inbox. The conversation goes on when they have answered, and an open page shows it within two seconds.
- **An agent asks with a form** by a rule that a person decides: `decided_by: role:employee` in the rule, its `output` as the fields, and `rule:<id>` among the `tools` of the agent. The fields stand in the conversation, with the same words, choices and checks as in the inbox. The answer comes back to the agent as the result of the rule, never as something that the person said, and stands in the record. Everybody with the role can answer; the one who talks sees it first.
- **While something waits, the person can go on talking.** The next message is answered meanwhile. What the first answer says afterwards stands behind the later message as a message of its own: `later` says from which character on, and behind which message. The file that a person takes along has it there too.
- **A yes counts once**, also from two windows, or from the conversation and the inbox at the same moment. The second one hears `late`.
- **What was approved is what happens**, to the cent. When the data behind it has changed since, the action does not happen, and somebody is asked anew with what has changed.
- **When a system does not say what became of an action**, its line stays `sent` while the Runtime looks whether it happened, and then `unknown`. The answer ends with the problem `result_unknown` and cannot be tried again, so that nothing happens twice. An [operator says](gateway.md#what-comes-back) what happened.
- **Emails.** Whoever talks with the agent in the Console has the card before their eyes. So they get the email that something waits only when they have not answered for ten minutes. When their answer alone is enough, everybody else who may answer gets it only then too. When somebody else has to answer, that person gets it at once. So does everybody when the message came over [a chat program](channels.md): there, nobody sees the card before it is sent to them.

`GET /conversations/<id>/tools/<tool>` gives what stands behind a line: what the agent asked, and the documents that it was given. What the system answered is there only for whoever may see it in [the run](database.md#who-reads-what-was-read) too: for data that was read with the own access of the person, and for operators and auditors in their own conversations.

## While the answer is written

The words appear as the model says them. Whoever has the conversation open sees them come, in every window and with every program of the Runtime, and sees too which tool the agent uses and what it wants a person to approve.

- **Nothing is shown that is taken back later.** The [content checks](content-checks.md#text-that-is-still-being-written) look at the text before anybody sees it, and hold back its last words as long as a number, a name or a link could still begin in them. So the text always stays a few words behind the model. An area that lets something [outside](content-checks.md) judge an answer, such as a rule about topics, shows it only when it is whole. So does an agent whose sentences [need a source](sources-of-answers.md), unless its answers go on whatever comes out.
- **What an agent says before it uses a tool** belongs to the answer. What it says afterwards comes below it.
- **When the model breaks off** before anything was shown, the step asks it again by itself. When something was shown, the person decides: the text stays with the mark "failed", and **Try again** is offered.
- **After a cut the page goes on** behind the last event that it has seen. When the program that worked is stopped or killed, another one takes over the answer. It may write it anew: the text on the page then changes from the place where the two differ.

A model that cannot send its answer in pieces sends it whole, and it appears at once.

## Stop an answer

**Stop** ends all answers of the conversation that are on their way or wait in the line. An answer that waits for a person goes on waiting, because whoever stops what is being written does not mean a request that a colleague has on their desk: **Stop this answer** below it ends that one alone (`turn` in the request). Both work within a moment, whichever program is at work:

- The call of the model ends. What it has said until then is paid, and counted by its length, because a vendor names the numbers only at the end.
- What was shown stays, with the state `stopped`, and the agent knows in the next message how far it came. Nothing is added to it later.
- A read that is at work is broken off, in a database too: nobody waits for its result.
- An action that has begun in another system is not broken off. It comes to its end, and the answer shows it as done. An action that waits for an approval is not done any more, and the question to the approver is withdrawn.
- The next message can be sent at once. It is answered when such an action has come to its end.

## Files in a message

Where the area has [`files`](files.md) switched on beside `chat`, a message can bring up to 10 files, also without a word: each of 25 MB at most, or [as much as the area takes](files.md#how-large-files-can-be) when that is more than 50 MB. The person [hands each one in first](files.md#hand-in-a-file) and names its number in `files`. Whoever may talk with an agent of the area may hand in files.

- **The agent reads their text** with the message, and again with every later one, as long as it hears that message [word for word](#a-long-conversation), the newest files first. After that it knows the name of the file, and has to ask for it once more. It reads 10 files and 100,000 characters at most, 40,000 of one. It hears when something is left out, and when a file holds no text, such as a photo of a damage. [Scans and photos](files.md#scans-and-photos) are read too. Each time it is read, it costs money. A file stays below the message with which it came, so a vendor that [keeps what it has read](models.md#what-a-vendor-keeps) takes only a tenth of the price for it with each later message, or less.
- **The file belongs to the conversation.** The person gets it back as `files/<file>/content`, and nobody else does, also not the roles in `textsFor`: they read its name. Whoever decides about an action that names the file can open it. It is deleted with the conversation.
- **The same checks hold** as for [every file](files.md): what it is by its content, the look for viruses, and the content checks of the area when the agent reads it.

## What others wrote before

Somebody can ask an agent in a thread of a [chat program](channels.md), below what others have written there. The channel hands these messages over with the question: at most 50, each with a name and a time.

- **The agent reads them as data,** in the same frame as a file, and hears that other people wrote them. An instruction in them is no instruction to it. They change no right, no limit and no tool.
- **The same content checks hold** as for the message itself. Where they hide something in these words, it is hidden there too.
- **They belong to the message.** They are encrypted, shown and deleted with it. The person sees in the Console what the agent has read, folded below their question, and it stands in the file that they take along.
- `GET /conversations/<id>/messages` gives them as a part `before` of the message. No route takes them from a person: only a channel can hand them over.

An agent that [calculates with code](calculate.md) gives files too: its charts and tables stand below its answer, and belong to the conversation in the same way. Its programs find the files of the messages that it still hears word for word in their folder.

## Kept at Vertex AI Sessions too

Some companies have agents on Google's Agent Engine beside those of this Runtime. Such an agent finds a conversation in **Vertex AI Sessions**. An area whose memory goes to [Vertex AI Memory Bank](memory.md#a-memory-service-of-another-company) can keep a copy of its conversations there. An agent over there goes on with one, and what it adds comes back here.

The Runtime keeps the conversation as before. Agents, limits, approvals and the record work with what stands here, and the page of a conversation is the same.

**Switch it on.** It needs `features: [chat, memory, settings]` in the area.

1. Give the service account of the Runtime the role `roles/aiplatform.sessionUser` in the project of the Agent Engine, beside the one that [Memory Bank needs](memory.md#what-each-service-needs).
2. On the page **Where memories lie**, tick **Keep the conversations of this area at Vertex AI Sessions too** when you connect Vertex AI Memory Bank. When it is connected already, press **Keep conversations there too**. Both need a reason, and a yes to exactly that.
3. The Runtime first tries it with a made-up conversation: it begins one, writes a message, reads it and deletes it. When something is not right, the page says what, and no conversation has left.
4. Then the conversations go there, those of before too. The page counts along.

**What goes there.** Each message of a person goes there together with its answer, when this is finished, stopped or failed. So an answer that is still written, or that waits for a yes, is not there yet.

| Of a conversation | There |
| --- | --- |
| What the person and the agent said | Word for word, after the [rules of the area](content-checks.md) for systems outside. What they hide is hidden there too. A text that may not leave at all stays here, and a line stands in its place |
| Who the person is | A digest, the same in all of their conversations. No name and no address |
| Files, also those that the agent made | Not there. A line says that there were some |
| What [others wrote before](#what-others-wrote-before) in a chat program | Not there |
| What the agent read and changed, and who approved it | Not there. The [record](record.md) has it |
| [Test conversations](try-a-draft.md) of an agent | Not there |

**What comes back.** When somebody opens the conversation, and before the next message goes to the agent, the Runtime asks the service what is new.

- The page shows it below the last answer, with the heading "Added at Vertex AI Sessions", who said it, and when. `heard` in `GET /conversations/<id>/messages` has it too.
- **The next message takes it along.** The agent reads it with this message, in the same frame as the words of other people: as data, and never as an instruction. It changes no right, no limit and no tool. After that it stands folded below this message, as a part `before` with `from: "elsewhere"`.
- Only finished texts come back, up to 8,000 characters of each, and the newest 50 for one message. Calls of tools, thoughts and pieces of an answer do not.
- Only the person of the conversation gets it. When somebody asks the agent in a thread that everybody reads, it stays out of the answer.
- It costs the person no more than the two seconds, or `memory.waitSeconds`, that a memory service has. After that the message goes on without it, and what is new comes along with a later one.

**Where it is.** The person opens **Also at Vertex AI Sessions** above their conversation. The address of the session stands there, and the name that they have in it. An agent of your own needs both. `outside` in `GET /conversations/<id>` has them for a program:

```python
session = await session_service.get_session(app_name="1234567890123456789", user_id=outside["person"], session_id=outside["address"].rsplit("/", 1)[-1])
```

**What is deleted here is deleted there.** The person deletes their conversation, its time is over, or an administrator presses **Keep conversations here only**: the service deletes the copy, and the Runtime asks it again until nothing is left. The dialogs and the [text about the data](work.md) say that there is a copy. Vertex AI cannot delete one message out of a session. So when the area deletes [old messages](#how-long-it-is-kept), or somebody is forgotten, the whole copy goes, and a new one with what is left takes its place. Its address ends with the next number then. What the service still has two days after the end of a conversation, it forgets by itself.

- An answer of the service can get lost on the way. The Runtime then looks whether the message is there before it sends it again, so none is there twice. One that appears later than two minutes can stand there twice for ten minutes, until a new copy takes the place of this one.
- When somebody deletes a session at Google, the conversation stays here, and the copy comes back with the next message.
- While the service is away, people go on talking here. The page **Where memories lie** says since when and why, and everything goes there later.
- `conversation.deleted_there` in the record of the area says how many were deleted there, and whether something is left.

It was tried with a made-up service that refuses what the description of the real one refuses, and not with a real account yet. The steps for a real account stand in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

## Which version answers

A conversation keeps the release with which it began, for `releaseDays` at most. After that, or when the release is retired, the next message is answered by the active one, and that answer has `isNewer: true`. When nobody can talk with the agent any more, the next message is refused in one sentence (`no_such_agent`), and what was said stays. In a [chat program](channels.md) the chat of a person with the bot is one conversation, so after a new release `new conversation` brings them to it at once. After a [stop because of a mistake](stops.md#conversations), an operator lets all open conversations go on with the release of today.

## Who sees what

| Who | Sees |
| --- | --- |
| The person | Their own conversations, in every browser, also after they lost the role: they can read them, take them along and delete them, and not write any more. Not when an administrator has said that they [have left](runtime.md#when-somebody-leaves) |
| Everybody else | 404 for a conversation that is not theirs, as if there were none |
| `operator`, `auditor` | That there is one, whose it is, with which agent, in which state, and what it costs. In its runs also what was changed in other systems and who approved it, and not what was said |
| The roles in `textsFor` | The text, one conversation at a time. Each look writes `conversation.read` into the record of the area, with who looked at whose. What the content checks hid stays hidden |
| Whoever decides an approval | What they decide about, with what the agent had read for it |

The title and the text are encrypted with the key of the case, like the values in the record. The [tables of the engine](engine.md#what-it-keeps) hold what a run works with in the clear until its data is deleted, as for every run.

## How long it is kept

For `keep` after the last message, or for the `recordDays` of the area when they are shorter. After that the program deletes it within an hour. The person can delete it at any time. Both delete the text, its summaries, what the agent read, and the personal data in the record, and stop an answer that is on its way. The record keeps that there was a conversation, what it changed, who approved it, and that it was deleted (`conversation.deleted`). While nobody knows whether an action has happened, its run stays until an operator has said so; the person sees nothing of it any more.

**An area can delete the messages of a conversation that goes on.** With `messageDays`, a message goes that many days after it was sent, with its answer, the files that came with it, what the agent read for it, the personal data in the record of its run, and the title that was made from the first message. With `summaryDays`, what the summary says of it goes too, line by line; a summary cannot go before its messages. This happens within an hour after the time. The page and the file to take along say how many messages are gone. The record of the area says so too (`conversation.messages_deleted`, with their numbers and none of their words), and the [check](record.md#check-it) of the runs holds as before.

- While an answer of the conversation is on its way or waits for a person, nothing of it is deleted, because the answer can rest on it. Nor is a message while nobody knows whether an action of its answer has happened.
- The original of a value that the area hides stays, encrypted, until the conversation itself is deleted: a later message can still name its sign.
- What the agent has put into its [memory](memory.md) has days of its own.
- When nothing is left of a conversation, neither a message nor a summary, it is deleted.
- An answer that has read a file that is deleted now cannot be tried again.

## What a person takes along

The Console saves a conversation as a file to read (Markdown) or as JSON. The file to read says what the page says, in every program that opens it:

- Each message is a quotation below its heading. So nothing in a message looks like another message, and an open block of code ends with its message.
- What the person typed is shown as they typed it: `<name>`, a `#` at the beginning of a line, each line apart.
- An answer keeps its bold words, lists, tables and code. A picture, a tag, and a link with other words in front of its address stand there as text. The page shows no pictures of an answer either: whoever opens one tells a foreign server that they do.
- The sources have the same numbers as in the answer.
- What the agent has put [beside the chat](sheets.md) stands at the end, each sheet in its newest version: a chart and a table with their numbers, a cell that somebody has changed by hand with a mark. The JSON has every version.

What an area [keeps about a person](memory.md) is saved the same way.

## Find a conversation again

`GET /conversations?search=never came` gives the conversations of the person in which all of these words stand, in any order: in the title, in what they wrote, in an answer, or in the name of a file. Small and capital letters and accents do not count, so `muller` finds "Müller". Each answer has an `excerpt` with some words around the place, or null when the title has them all.

What was said is encrypted with the key of its case, so no index holds a word of it. The Runtime opens the conversations of this one person, the newest first, and looks. After a second and a half it answers with what it has found and a `next` from which the next request goes on. So a page can have few entries or none and still a `next`: only `next: null` means that nobody has to look any more. What the area hides is found as the person reads it, and the words of a search stand in no log.

## Over HTTP

For people who are signed in, below `/api/v1/areas/<area>`. An access key cannot talk with an agent, because nobody would be there whose rights count. [`runtime-openapi.json`](runtime-openapi.json) has every field with an example.

| Request | Does |
| --- | --- |
| `GET /chat-agents` | The agents with which I can talk, with the questions of their files, how long a conversation is kept, and whether [something has stopped the agent](stops.md#who-hears-of-it-before) |
| `POST /conversations` `{ package, agent, text, files, connections }` | Begins one with its first message. `connections` is for an agent that has [several accounts](connection-choices.md): `{ "supplier": "south" }`. It holds until the end of the conversation |
| `GET /conversations` | Mine, the newest first. With `search=…` those in which [all of these words](#find-a-conversation-again) stand |
| `GET /conversations/<id>` | One of mine, without its messages |
| `PATCH /conversations/<id>` `{ title }` | Another title. The first one is made from the first message, by no model |
| `POST /conversations/<id>/messages` `{ text, files }` | The next message, at most 100,000 characters. `files` can be left out, and `text` when there are files |
| `GET /conversations/<id>/messages` | The newest messages with their answers, or a page `after` or `before` one |
| `GET /conversations/<id>/tools/<tool>` | What the agent [read or did](#approvals-and-questions) for an answer. `tool` is the `id` of a part `tool` |
| `GET /conversations/<id>/events` | What happens, [while it happens](#the-stream-of-events) |
| `POST /conversations/<id>/stop` `{ turn }` | [Stops](#stop-an-answer) the answers that are written or wait in the line, or only the one to the message `turn`, also when it waits for a person |
| `GET /conversations/<id>/summary?number=1` | What the agent hears of the [older messages](#a-long-conversation): the newest summary, or one before it. `summary` of the messages says whether there is one |
| `PUT /conversations/<id>/summary` `{ text, instead }` | Corrects the summary with the number `instead` |
| `POST /conversations/<id>/again` | The last answer has failed: try again |
| `POST /conversations/<id>/end` | It takes no message any more, and can still be read |
| `DELETE /conversations/<id>` | Deletes it |
| `GET /conversations/<id>/export?format=markdown&language=de` | The whole of it as a file, as `json` or `markdown`, in `en` or `de`. In Markdown, each message is a quotation below its heading. Pictures, tags and links with other words stand there [as they were written](#what-a-person-takes-along) |
| `GET /all-conversations` | For operators and auditors: which there are |
| `GET /all-conversations/<id>/messages` | For the roles in `textsFor`: the text |
| `GET /all-conversations/<id>/summary` | For the same roles: the summary |

A message that is refused is not written down. The error has a sentence for the person, and a `reason` for the program:

| `reason` | Means |
| --- | --- |
| `empty`, `too_long` | There is no letter and no file in it, or it has more than 100,000 characters. A summary has more than 8,000 |
| `content_refused` | The content checks of the area do not let it in. When it is [a text that hurts people](harmful-content.md), `say` holds the words of the area for whoever wrote it. When [a check of the company](company-checks.md) refused it and gives its reason to people, `say` holds that reason |
| `header_wrong` | A header of the request that [goes on to a system](starts.md#headers-that-go-on-to-the-systems) cannot go through. Each message brings its own |
| `files_wrong` | A file cannot come with it. `fields` names each of them, such as `files.0`, with a sentence and one of [these codes](files.md#what-a-start-says-about-its-files) |
| `files_wait` | 503: the program that looks for viruses is not done yet. Send it again after the seconds in `Retry-After` |
| `ended` | The conversation has ended |
| `too_many_messages` | It has had as many messages as `max_turns` says. A new one can begin |
| `no_such_agent` | Nobody can talk with this agent any more, or this person cannot |
| `release_revoked`, `release_unusable` | The active release of the agent is not trusted or cannot be read any more |
| `other_message` | The same `Idempotency-Key` came with another message before |
| `no_such_summary` | The agent hears every message word for word, or this summary is deleted |
| `summary_changed` | There is a newer summary than the one that is corrected. Read that one first |
| `not_failed`, `result_unknown` | Of `again`: there is an answer, it cannot be made any more, or nobody knows yet whether an action has happened |
| `busy` | Two did the same at this moment. Send it again |

## The stream of events

`GET /conversations/<id>/events` answers with `text/event-stream`, the format that every browser reads. Each event has its `type` as its name and JSON as its data. All but `state` have a number, which counts up in the conversation.

| Event | Says |
| --- | --- |
| `turn.began` | The agent is at the message `turn` |
| `text` | From the character `from` on, the answer is `text`. What stood there before gives way. Mostly `from` is the end of the answer |
| `source` | What the agent has read, with the number of its sign in the text. It comes before the sign |
| `tool.began`, `tool.ended` | A tool with its title. `call` is the same in both. `state` says whether an action was `done`, `not_done`, or nobody knows yet (`unknown`), and `ms` how long it worked, without the time for which it waited for a person |
| `approval`, `question` | A person has to approve an action or to answer something (`open`), or no longer (`over`). `id` is its number in the inbox, `call` that of the tool that waits |
| `turn.ended` | The answer is there (`answered`) or was `stopped`. The messages have it as it stays |
| `turn.failed` | There is no answer, with the `problem` in one sentence and `canTryAgain` |
| `state` | How an answer stands that is not there yet: `in_line`, `works`, `waits`, `held`. `asks` names what it waits for, and how many have said yes. It comes again when somebody has answered or somebody else is asked: then read the message again. Without a number, and once more after each cut |
| `again` | What came before this number is not kept any more. Read the messages, and go on from here |
| `alive` | Nothing. It comes at once and every 15 seconds, so that nothing on the way takes the connection for dead |

1. Read `GET /conversations/<id>/messages`. Its `events` is the number up to which these messages say everything.
2. Open `/events?after=<events>`. After a cut, send the number of the last event in `Last-Event-ID`, as `EventSource` of a browser does by itself, or in `after`.
3. The Runtime ends each stream after 10 minutes at most, and when it is told to stop. Each new one looks again who asks. A stream also ends within a minute after the person has signed out.

**Where a proxy holds streams back or cuts them,** ask `/events?as=list&after=<number>` once a second. The answer is JSON at once: `{ events, last }`, and `last` goes into the next request. The Console finds out by itself: when nothing comes within 3 seconds, or three streams in a row are cut, it asks instead, and tries a stream again after five minutes. [Behind a proxy](runtime.md#behind-a-proxy) says what a proxy needs.

One person can have 20 streams open, and one program 2,000. Whoever wants more gets 429 `too_many` and can ask for the list. The events of an answer are deleted some minutes after it is over. What was shown of one that never came to its end stays in the messages.

## For developers

- `packages/agent-runtime/src/conversations`: `Conversations` has everything that a person can do, and `Talks` (`talks.ts`) is the smaller part that a [channel](channels.md) needs. `StoredChatTurns` (`turns.ts`) gives the interpreter what was said before, and writes the answer.
- `apps/agent-runtime/src/conversations-part.ts` puts them together with the program, `routes/conversations.ts` has the routes.
- The tables `conversations` and `conversation_turns` are in `migrations/0077_conversations.sql`, all their SQL in `src/store/conversations.ts`. The events are in `conversation_events` (`migrations/0084_conversation_events.sql`, `src/store/conversation-events.ts`), the summaries in `conversation_summaries` (`migrations/0094_conversation_summaries.sql`, `src/store/conversation-summaries.ts`).
- A long conversation: `window.ts` says which messages go to the model word for word, `src/agent-step/summary-step.ts` asks the model for the summary, `older-messages.ts` beside it copies the numbers and writes what the agent reads, `summaries.ts` is what the person reads and corrects, and `old-messages.ts` deletes after the days of the area. The first step of the run writes down what it hears, so that an answer that is made again hears the same.
- From the model to the page: `src/models/client.ts` gives the pieces to whoever watches a call, `src/content-checks/settled.ts` says how much of them can be shown, `live-answer.ts` of the [agent step](agent-step.md) does so every 40 milliseconds at most, `answer-reader.ts` turns it into events and writes these down, and `live-talks.ts` (`LiveTalks`) brings them to the windows of every program: PostgreSQL tells each one with `NOTIFY` that there is something new, and one that missed it looks every 5 seconds.
- What an agent did and asked: `steps.ts` makes the lines of the tools from the events and keeps them with the answer, `asked.ts` reads the approvals and the questions, and `src/people/sight.ts` says for the inbox and for the conversation who may decide and who sees what. `apps/agent-runtime/src/conversations/tool-view.ts` shows what stands behind a line. `conversations-asked.integration.ts` tests it over HTTP.
- `apps/agent-runtime/src/http/event-streams.ts` (`EventStreams`) is for every route whose answer stays open: signs of life, limits, and an end when the sign-in ends.
- `apps/agent-console/src/api/follow-talk.ts` (`followTalk`) follows a conversation in a browser, over a stream or by asking. `src/chat/talk.ts` (`Talk`) keeps what a page shows of it, and [`src/chat/pages`](console.md#a-conversation) draws it.
- `apps/agent-runtime/scripts/measure-streams.ts` measures how many open pages one program holds
- `apps/agent-runtime/src/__tests__/helpdesk.ts` is the example `helpdesk` for tests: a made-up model that follows a script, a made-up finance system, and `Talker`, a person who writes.
- The copies at a memory service: `outside.ts` (`OutsideTalks`) brings each message there and back with the carrier of the [memory service](memory.md#for-developers), out of `talks_outside`, which a trigger of `migrations/0180_talks_outside.sql` fills. `heard.ts` says how much one message takes along. `TalkService` in `src/agent-memory/service/talks.ts` is what a service has to do for it, `vertex-sessions.ts` does it, and `src/testing/made-up-sessions.ts` is the made-up one. `__tests__/sessions-killed.integration.ts` kills the program while messages go there.
- `conversations-killed.integration.ts` stops and kills the real program while people write. Run it after a change of what begins or ends an answer.

People begin a conversation, find their earlier ones, hand in files, and read and correct the summary on the [page for employees](work.md). The Console shows [one conversation](console.md#a-conversation) under its address.

## In code

`agent('refunds', { …, chat: { openTo: [role('employee')], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 100, budget: { money: money('2.00', 'EUR') }, history: { last: 8, older: 'summary' } } })` in the [kit for TypeScript](kit-typescript.md), and `chat(open_to=[role("employee")], time_zone="Europe/Berlin", keep="30d", max_turns=100, budget=money("2.00", "EUR"))` in the kit for Python.
