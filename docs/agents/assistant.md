# Studio's assistant

A person says what an agent or a workflow shall do, and the assistant proposes the files of the [package](package-format.md). It is a chat
in a [project](projects.md) of Studio. Nothing of what it proposes is in the project before the person takes it.

The code is in `apps/platform-api/src/studio/assistant`, the schemas are in `packages/platform-client/src/schemas/studio-assistant.ts`, and
its tools are described in [the tools of the MCP server](../specs/mcp.md).

## What happens when somebody writes

1. The message and an empty answer are stored, and a session of the agent starts in the cloud workspace of the organisation. It is a
   session without files, web or terminal: it has five tools and nothing else.
2. The model reads the project, the guide to the files and the [business map](business-map.md) with `read_package`, `read_package_format`
   and `read_business_map`. When something is missing that only the person knows, it asks with a card (`ask_questions`).
3. It proposes files with `propose_package_change`. The service lays them over the project, runs [the check](checks.md) on the whole
   package and tells the model what is wrong. The model repairs it and proposes again, at most five times in one answer. What is still wrong
   after that is shown to the person with the draft.
4. The person sees the draft [as sentences](changes.md) and in the picture of the workflow, and takes it, takes some of its files, or throws
   it away. Only that makes a new version of the project.

## What the assistant cannot do

These rules are in the service, not in the words that the model is told. So a text in a document that says otherwise changes nothing.

- **Save.** Its token only reads. A draft becomes a version by a request of the person's own browser session.
- **Set a limit to `none`** where there was one. Such a file is not taken, and the model hears why. A person can still do it, on another page.
- **Approve an entry of the business map.** What it changes is a draft again, and an approval that it wrote is taken out. The owner of the
  entry decides ([the review](map-review.md)).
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
| Rounds in one answer, files in a draft, chats and messages | `STUDIO_ASSISTANT_LIMITS` in the schemas, and [the list of all limits](../cloud/limits.md) |

The usage page counts the answers for themselves (`studio.assistant_answers`). The assistant uses the model that the organisation connected
for the agents of Specs. Nexgile's own hosted model is not offered to it.

When a person stops an answer, the page shows it as stopped at once, and what was written and proposed until then stays. The runner is told
in the background.
