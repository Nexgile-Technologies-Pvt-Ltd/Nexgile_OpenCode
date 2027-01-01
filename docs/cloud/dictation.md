# Dictation

Say what you want instead of typing it, in your own language, wherever you write. EVR-3 (#2397), behind the switch
`cloud.dictation_languages` ([kill-switches.md](../runbooks/kill-switches.md#clouddictation_languages)). While it is off, the
microphone of the chat works as before, in English.

## How to use it

- Press the microphone in the message box of a chat, or the one at a long field: a comment, a document in Specs, a description. Or
  press **Ctrl+Shift+Space** (**⌘⇧Space** on a Mac) while you write, and again to stop.
- The words appear while you speak; faint ones may still change. A pause does not end it. After five minutes without a word it ends by itself.
- **Enter** or **Stop** ends it, **Send** sends what you said, **Esc** drops what is not written yet. What is written stays.
- The language is found by itself. Choose yours at the left of the bar when it is not.
- In a workspace, names of files, functions and packages of the project are written as they are in the code, and stand out in bold until you stop.
- Firefox turns speech into text only on a computer with a loudspeaker or headphones. Without them the bar says so after ten seconds.
- When the speech service does not answer, go on talking: what you said is kept, and **Try again** writes it. Or turn it into text on this computer.

### On this computer

Where no connection listens, or your organisation wants it so, a model in the browser turns speech into text. It is fetched once, after you chose
it:

| Model | Size | Good for |
|---|---|---|
| Small | 80 MB | English, German, French, Spanish and other languages with Latin letters, on any computer |
| Middle | 252 MB (413 MB for a graphics card) | the same with fewer mistakes, and Hindi, Japanese and other scripts |
| Large | 566 MB | the fewest mistakes; needs a graphics card |

It stays in this browser until you remove it under **Settings, AI, Dictation**.

Twenty short requests in five languages, read by made-up voices, had 11 wrong words in 100: German 9, French 14 and Spanish 13 with the small model,
Hindi 22 and Japanese 6 (counted in signs) with the middle one; 8 of the 10 names of files in them were right. On a server with 4 slow cores and no
graphics card the words of a sentence stood there after 2 to 4 seconds with the small model and after 7 to 11 with the middle one, and `…` shows meanwhile
that they are on their way. A graphics card makes it several times faster. `apps/web/e2e/dictation-voices.nightly.e2e.ts` measures it again.

## For an Owner or Admin: where speech is turned into text

**Settings, AI, Dictation** has three choices:

| Choice | Where the sound goes |
|---|---|
| Wherever it works best (without a choice) | To each AI connection that can listen, or it stays in the browser |
| One of your connections | To this one, or it stays in the browser |
| Only in the browser | Nowhere: a model on the computer of who speaks turns it into text |

- Connections that can listen are those of OpenAI, Groq, OpenRouter, Mistral, xAI, Z.ai, MiniMax, DeepSeek and Google, and a server of your own
  that has `POST …/audio/transcriptions`, as Whisper servers do. Claude has no speech service.
  This way was tried with a made-up speech service, not yet with the real ones (#2294).
- The choice counts everywhere at once: in every workspace from its next heartbeat, also for its own connections, and for the microphone of
  before. It counts even while the switch is off.
- A chosen connection that is deleted, or cannot listen any more, leaves the browser. Speech never goes quietly to another provider.
- Each change is in the audit log (`ai_dictation.updated`).

What speech costs is in **Settings, Usage and plan** as transcription, for the person who spoke, and counts in the [budgets](budgets.md). In the browser it
costs nothing. Who may only read (a Viewer) sends nothing to a connection and has the browser.

## In the desktop app

The same, in every chat and long field, at the AI connections of the workspace that the window shows or with a model on the computer. It is off until
`NEXGILE_FEATURE_DICTATION_LANGUAGES=1` stands in the app's environment; without it, the microphone of before stays. There the model comes straight
from its publisher (`huggingface.co`), and what the organisation chose counts in its workspaces in the cloud.

## What is kept

Nothing of the sound: not in the workspace, not at Nexgile, not in a log. A piece of speech is in memory while it is turned into text. What the
provider keeps is in its own terms.

## How it works

```mermaid
flowchart LR
  mic[Microphone] --> cut[Cut at pauses]
  cut -->|chat, in a workspace| runner[Workspace] --> provider[Speech service]
  cut -->|comment, Specs, quick chat| api[platform-api] --> provider
  cut -->|browser way| model[Model in the browser]
  provider --> names[Names of the project written right]
  model --> names --> field[Your text]
```

- **In a workspace** the runner asks the speech service with the key that it has (`input:transcribeVoice`,
  `packages/server-core/src/services/voice-transcription.ts`). Names of files, functions and packages of the project go along as a hint, where
  the service takes one: `keywords[]` at OpenAI, `context_bias` at Mistral, `keyterm` at xAI, `prompt` for Whisper. Names of files that the
  [agent ignore files](../../packages/shared/src/ignore/index.ts) keep from models are not among them.
- **Without a workspace** platform-api asks it (`POST /api/v1/orgs/:orgId/dictation`), only at the provider's own address and only for a
  connection that is shared with every workspace.
- **Names** that were still heard as words are repaired in the browser, for both ways: "total Punkt TS" becomes `total.ts`
  (`packages/shared/src/dictation/names.ts`). An ordinary word stays one.

## An installation without the internet

The models that run in the browser come from this installation's own address, never from the publisher. The first person who chooses one has it
copied from `huggingface.co` to the object storage, at a fixed revision and with its SHA-256 checked. Without the internet, bring them once:

```sh
bun run apps/platform-api/scripts/fetch-dictation-models.ts /srv/dictation-models          # all three, about 1.3 GB
bun run apps/platform-api/scripts/fetch-dictation-models.ts /srv/dictation-models small    # one of them
```

and start platform-api with `DICTATION_MODEL_DIR=/srv/dictation-models`.

## Routes

| Route | Who | What |
|---|---|---|
| `GET /api/v1/orgs/:orgId/ai-dictation` | every member | the choice, and the connections that can listen |
| `PUT /api/v1/orgs/:orgId/ai-dictation` | Owners and Admins | the choice, with the `version` that was read |
| `POST /api/v1/orgs/:orgId/dictation` | who may create a workspace | at most 60 seconds of 16-bit WAV with 16,000 values a second, to text |
| `GET /api/v1/orgs/:orgId/dictation/models/:model` | every member | whether a model for the browser is ready; the first question copies it |
| `GET /api/v1/orgs/:orgId/dictation/models/:model/file` | every member | a part of 16 MB of one of its files |

They take a person who is signed in, no API token. With the switch off each answers 403 `feature_disabled`.
