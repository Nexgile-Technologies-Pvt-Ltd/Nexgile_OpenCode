# Talk with the agent

Ask aloud what your agents do, and tell them what comes next: on the way home, with the phone in your hand. EVR-4 (#2398), behind the switch
`cloud.voice_talk` ([kill-switches.md](../runbooks/kill-switches.md#cloudvoice_talk)), off by default. Tried with made-up speech services, not yet with
the real ones or on a real phone (#2294).

> "How far is the export, and tell it to leave the old format alone."

## How to use it

- Press **Talk** on **All work**, on the first page of Cowork, or in a chat of a workspace. The browser asks once for the microphone. Then just talk: it
  notices by itself when you have finished. From a chat of a workspace the page is loaded anew, so press **Start talking** there.
- **Interrupt it** whenever you like: speak, or press **Interrupt**. It stops and listens.
- Ask for the state of one thing ("how far is the export?") or of everything ("what waits for me?"). It knows all chats and threads of the workspaces that
  you may open, also of those that sleep.
- Tell it what to do: answer what an agent asks, give a chat or a thread a message, or start a task in a repository. It reads to you what it is about to do and
  asks **Shall I?** Nothing happens before you say a clear yes.
- **"Yes" is not always enough.** What cannot be undone, or where nobody can tell, needs a tap on the button: deleting, publishing, sending to production,
  paying, merging, a command that does more than look or test, and every use of a connected program. A voice from a video cannot do it for you. So does a
  message that cannot be read to you as a whole: one with code, an address or a table in it, or with more than 400 signs. Look at it first.
- "Hmm", "maybe" and "yes, but" are no yes. It asks once more.
- **Silence** (or the key **M**) turns the microphone off, **End** ends the talk, and so does "goodbye". After two quiet minutes it ends by itself.
- Everything that was said stands on the page as text, and stays in this browser under your chats without a workspace.

A short answer is spoken, and what is longer stands below it. Code, tables, pictures and addresses are not read out but named: "there is code in the text".

| | |
|---|---|
| In your pocket | The screen stays on while you talk. When it goes dark, or another app takes the microphone, the talk waits for you |
| A headset that is pulled out | It goes on with the microphone and the loudspeaker of the phone, and says so |
| A call that comes in | The talk holds, and goes on when you come back |
| No line | What you said stays on the page, with **Try again**. Nothing half is done |
| Another tab or another phone | You have one talk at a time: the one that you begin takes over |

## Who may do what

- Whoever may make a workspace may talk. A Viewer has no button: a talk costs the organisation money, and there is nothing that a Viewer could tell an agent.
- A talk can do what you can do, and nothing more. It hears of the workspaces that you may open; it answers and tells only where you may; a task that it
  starts is one [from outside](threads-from-outside.md) like any other, in the mode **Guarded**, with the same limits. It never merges, never changes a right and
  never raises a limit. When an agent asks whether it may merge, push to the main branch, push by force or end a branch, the talk shows you the place, and you answer there.
- The [rules for messages](message-rules.md) look at what you say, at what the chats say and at what is read aloud. A [set of rules](rule-sets.md) that keeps a
  repository from a model keeps its chats from the talk too, and the talk says so.
- The audit log has every answer (`workspace.work_answered`), every message (`workspace.work_told`), whether you agreed by voice or with a tap, and every thread
  (`cowork_thread.requested`, with the door `voice`). It never has what was said.

## For an Owner or Admin

**Settings, AI, Talk with the agent**:

| Choice | Who speaks |
|---|---|
| Whoever has a voice (without a choice) | An AI connection that every workspace shares and that has a voice, or the browser where there is none |
| One of your connections | This one, or the browser where it does not answer |
| Only in the browser | The voices of the phone or computer. They cost nothing, and no answer goes to a speech service |

- Connections with a voice are those of **OpenAI, Google, Mistral, xAI, MiniMax and Groq**, at the provider's own address. Claude and DeepSeek have none.
- A chosen connection that is gone leaves the browser. An answer never goes quietly to another provider.
- **Minutes a day for each person**: 60 without a choice, from 1 to 1,440, or no limit. A day is one in UTC. When they are used up the talk says so and ends;
  what waits for a tap can still be tapped.
- What you say is turned into text as [dictation](dictation.md) is, where you chose it there. That needs the switch `cloud.dictation_languages`.
- The answers come from the model that the chat without a workspace uses ([Cowork's home](home.md)).
- The list of all chats and threads needs the switch `cloud.handoff`, starting a task `cloud.start_outside`. Without them the talk says that it cannot.
- Each change is in the audit log (`ai_talk.updated`). The setting can also be made with the [settings API](settings-api.md) and Terraform (`talk`).

### What it costs

The answers and the voice count as **Talking with the agent** in **Settings, Usage and plan**, for the person who talks, and the [budgets](budgets.md) hold
both; what you say counts as transcription. A talk of ten minutes with short answers was about 20 questions to the model and 2,000 characters for the voice. At the
prices of 31 December 2026 the voice of such a talk costs between US$0.03 and US$0.10. A sentence that you interrupt costs what the service was given.

## What is kept

- **Nothing of the sound**, not here and not in a log. The sound of what you say and of the answers goes through and is gone.
- **The text** stays in your browser, as every chat without a workspace does. What you told an agent stands in its chat, as if you had typed it.
- **How long you talked** on each day, for 40 days (`talk_days`). It is in your own export and in that of the organisation.
- What the providers keep is in their own terms. Google is asked not to keep the talk (`store: false`).

## How it works

```mermaid
flowchart LR
  mic[Microphone] --> ear[Notices the end of a sentence] -->|sound| hear[ai.dictation.transcribe]
  hear --> turn[talk.turn: the model with the list of all work] --> page[The page]
  page -->|a sentence| voice[talk.speech] --> speaker[Loudspeaker]
  page -->|a clear yes, or a tap| do[talk.do] --> runner[The workspace of the chat]
```

| Part | Where |
|---|---|
| What counts as a yes, what needs a tap, what is read aloud, when somebody has finished, what is an echo | `packages/shared/src/talk/` |
| The routes: settings, minutes, answers, voice, deeds | `apps/platform-api/src/cowork/talk/`, `packages/platform-client/src/schemas/talk.ts` |
| Taking a message in the workspace | `packages/server-core/src/all-work/`, the channel `allWork:tell` |
| The page, the ear and the voice in the browser | `apps/web/src/talk/` |
| Made-up speech services and voices for development and tests | `infra/dev/made-up-voices.ts`, `infra/dev/made-up-speech.ts` |

- **The end of a sentence.** The page cuts at pauses and asks for the text at each of them. A sentence that is whole ends after half a second of silence, one
  that hangs in the air ("and tell it to …") after 2.2 seconds (`turn.ts`).
- **An answer** is one line of NDJSON for each piece. The page speaks the first sentence while the model still writes the second. The model gets what waits and what
  works now with the question, so that "what waits for me?" needs one question to it.
- **A short answer** (three seconds at most) to "Shall I?" is heard in the language of the question, unless the person chose one for dictation. Of "Ja, bitte" alone
  a small model makes a name.
- **The model only proposes.** What it proposes ends its answer. The page asks for the yes in its own words, looks at what was said with a program (`yes-no.ts`,
  ten languages) and calls `talk.do`. There everything is looked at once more: whether it still waits for this, whether you may, and whether a spoken yes is enough
  (409 `needs_tap`).
- **Nothing happens twice.** An answer goes to one question, by its id. A message and a task have the id of the proposal, and the workspace and the platform take the
  same id once.
- **Its own voice.** Browsers take the loudspeaker out of the microphone. What is left is compared with what was just read aloud (`echo.ts`), and a yes that is part
  of it is no yes.
- **The minutes** are counted by the platform, from call to call, a minute at most between two. The page calls every 15 seconds.
- An older workspace that does not know `allWork:tell` answers `workspace_outdated`: the talk says to open the chat. It takes messages after its next start.

### When it does not work

| What people see | What to look at |
|---|---|
| The answers come in the voice of the phone | `talk_voice_failed` in the log of platform-api: the provider and the status of its answer. The connection may have no voice for this language (Groq speaks English only) |
| "The model did not answer" | `talk_model_failed` in the same log, with the code and the status |
| It never notices that they have finished | Music or many voices: the page says that it is loud, and offers to press a button to send |
| It asks again after a short yes | The small model on the phone hears "Yes." as "Next." now and then. "Yes, please" is heard better, and a connection that turns speech into text hears short words best |
| It answers its own voice | A loudspeaker far from the microphone. A headset helps |
