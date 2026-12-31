# Suggestions while somebody types

In the code editor grey text after the cursor shows how the line or the block could go on. The person takes it, takes one word of it, or types on. SHW-7 (#2345),
in the web app behind the switch `cloud.code_completion` ([kill-switches.md](../runbooks/kill-switches.md#cloudcode_completion)), and in the desktop app after
somebody turned it on in Settings, AI Provider.

## How to use it

- Open a file in the code editor and type. After a short pause the suggestion stands in grey behind the cursor.
- **Tab** takes it, as one step of Undo. **Ctrl+→** (Mac: **⌘→**) takes the next word. **Esc** drops it, and it does not come back with the next letter. The
  same three stand as buttons below the code. Who types what the suggestion says keeps the rest of it.
- Above the code stands the model that is asked, and what you used today. When nothing comes, the reason stands there: the model is slow or did not answer, the
  limit of the day is reached, a budget is at its end, or no model may read this file.
- The menu beside it turns suggestions off for you, everywhere or in one language, in this browser or app. In the desktop app `editor.inlineSuggest.enabled` in the
  settings of the editor (also for one language, as `"[python]": { … }`) does the same.
- The editor asks nothing while an input method composes (Japanese, Chinese, Korean), while there are several cursors, and in a file that only opens to be read.
  On a phone the editor only shows files, so there are no suggestions.

It never changes a file: the file is what you typed until you take a suggestion.

## What the owner of a workspace sets

Settings, AI Provider, **Suggestions while typing**. In the web app this holds for everybody in the workspace, and only its owner changes it. In the desktop app it is
yours.

| Setting | Without a choice |
| --- | --- |
| On or off | on in the web app while the switch is on, off in the desktop app |
| The model | the small, fast one of the workspace's AI connection |
| The most that one person may use in a day | 1 US dollar, at most 50 |
| Also in comments | yes |

A model that the organisation does not allow is never asked: where the chosen one is not allowed any more, the small one of the connection takes its place.

## What is sent, and what never is

The model gets the text around the cursor (6,000 characters before it, 2,000 after it), up to 60 names in sight from the language server, and the declarations of up
to four other open files (40 lines each). Nothing else of the project is read.

**Never sent**, also not when such a file is open beside the one you type in:

- files whose name or folder says that they hold secrets (`.env`, private keys, `secrets/`), the same list that holds for the agent;
- files that the agent's ignore files name (the workspace's list and those of the project), and files that Git ignores;
- files outside of the project's folder, also through a link;
- in what is sent, the values of the workspace's secrets, and everything that has the shape of a key of a known service: both become `***`.

The [rules of the organisation for messages](message-rules.md#in-the-code-editor) hold here too: what they hide goes with signs, and a file that they name goes nowhere.

There is no exception and no question here, other than for the agent. In such a file the line above the code says so. A comment in a file cannot give the model an
order: files are marked as data, the model has no tools, and its answer is text that a person reads before it is in the file.

## Who can use it, and what it costs

Who may change files of the workspace. A viewer gets no suggestions, and the channels refuse them: `workbench:completeCode` takes the rights of an editor,
`settings:setCodeCompletion` those of the owner.

The use counts for the person who types, in the [budgets](budgets.md) and on the page of their own use, as **Suggestions while typing**. When a budget is at its
end, the suggestions stop and the line above the code says so. The limit of a day is a brake of its own beside the budgets: it counts per person and workspace,
and begins again at midnight UTC. A model whose price is not known counts as 0; then 5,000 questions are a day.

## How it works

```mermaid
flowchart LR
  E[Code editor] -->|after a pause of 125 ms, 200 ms within a word: text around the cursor, open files by name| H[Runner, or the desktop app]
  H -->|is it hidden?| I[Lists of secrets, ignore files, Git]
  H -->|names, at most 120 ms| L[Language server]
  H -->|one question without tools| M[Small model]
  M --> F[Made to fit] --> E
```

- **In the editor** (`suggest-as-you-type.ts`) Monaco draws the grey text and has the keys. One question is on its way for a person at a time: the next letter
  ends it, up to the provider. An answer is kept for its place and for whoever types along it, so the same is not asked twice.
- **On the host** (`packages/server-core/src/services/code-completion`): `hidden.ts` decides what no model sees, `day.ts` keeps what each person used today,
  `models.ts` keeps an agent without tools, files and history for three minutes after its last question, so that the next answer does not wait for its start.
- **The answer is made to fit** (`packages/shared/src/code-completion/fit.ts`): what repeats the text before or after the cursor is cut, a bracket that is open is
  not closed twice, half a line of a model that was cut off goes, and at most 12 lines stay. The indentation is the file's.
- **A model that fails** three times in a row is left alone for 30 seconds. One that needs longer than 8 seconds is given up.
- The log line `code_completion` has the time, the language and the length, never a text.

## For the one who runs it

- Turn it on for one organisation first:
  `bun run admin flags set cloud.code_completion --enabled true --allow-org <slug> --reason "…" --operator you@example.com`.
- With the switch off nothing of it is in the editor or in Settings, and the three channels answer `FEATURE_DISABLED`.
- A runner image of before does not know the channels: the editor then shows nothing of it.
- Tests: `apps/web/e2e/code-completion.e2e.ts` in real containers, `apps/electron/e2e/code-completion.e2e.ts` in the desktop app.
