# Suggestions

How people, the spec agent and other programs propose changes to a spec document that its owners accept or reject,
for support and for the web app's help link. The editor side is `apps/web/src/specs/suggestions/`; the service and
its API are the "Suggestions" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#suggestions)
(SPC-04).

## Suggesting a change

- Choose **Suggesting** in the mode picker (Ctrl+Alt+S, Cmd+Option+S on macOS). Commenters open a document in
  Suggesting; on an approved document Editors get Suggesting and Viewing only ([editing.md](editing.md#modes)).
- Type, delete or select text and type over it. New text is underlined and deleted text struck through, in your
  colour, with a marker in the margin of the paragraph; everyone who has the document open sees it within a moment.
  Screen readers read each piece as "Suggested insertion by <name>" or "Suggested deletion by <name>".
- Keystrokes in one place within 30 seconds are one suggestion. Deleting text you suggested yourself removes it
  instead of striking it through. Enter inside a paragraph suggests a line break.
- Formatting (bold, headings, lists), moving blocks and code blocks cannot be suggested: the page says so. Switch to
  Editing to change those, or replace the text.
- People who may only suggest (Commenters, and everyone on an approved document) see their change as a draft first,
  marked "Sending…", until the server has added it to the document; a draft the server refused stays visible with
  the reason and **Retry**.
- A pending suggestion is not part of the document's text yet: the Markdown that export, agents and search read holds
  the text as if every pending suggestion were rejected.

## The Suggestions panel

The **Suggestions** tab beside the document lists the pending suggestions in document order. Each shows who it is from,
a badge for its source, when it was made, the text it deletes and inserts, and the note it came with:

| Badge | Made by |
|---|---|
| Person | a person in Suggesting mode |
| Spec agent | the spec agent, for the person who asked it |
| Automation "<name>" | an automation |
| MCP "<client>" | a coding agent connected over MCP (its client name and version) |
| API "<token name>" | a program using an API token |

- A suggestion your own agent made in an [Ask the agent](ask-the-agent.md) chat shows **Open the chat**, which opens
  that chat on the Agent page (only you see it: chats are yours alone).
- Choosing a suggestion's text selects it in the document and scrolls to it.
- **Accept** makes the change part of the document; **Reject** removes it. Both are for project Editors and above.
- Filter by **Author** and **Source**, then **Accept all from…** or **Reject all from…** decides every suggestion
  the filters show at once (at most 500), after you confirm. Without a filter they decide all of the document's
  pending suggestions.
- A bulk accept leaves out a suggestion of the spec agent, an automation or another program that someone typed in after
  it was proposed: it shows "Changed after it was proposed". Read it and accept it on its own.
- **Decided** lists the latest accepted, rejected, withdrawn and outdated suggestions with who decided and when.
- A suggestion becomes **Outdated** when the text it changed was deleted or rewritten by someone else; it can no longer
  be applied.
- If a decision could not be applied, the panel says "This change could not be applied. Try again." with **Retry**.
  Nothing was changed: all the suggestions of that decision are still pending.

## From an agent chat

The suggestions and comments an **Ask the agent** chat makes in the project's documents carry the chat on their badge.
The chat's **Agent changes** box, above its question box, lists every document it changed with its counts, links to
each with this panel showing only the chat's suggestions, and has **Accept all** and **Reject all** across the
documents after a confirmation naming how many suggestions and documents ([Ask the agent](ask-the-agent.md#the-agent-changes-box)).
Two routes of the chat (EDT-1; its owner only, like the chat) do the work:

- `GET /api/v1/orgs/:orgId/agent-chats/:chatId/changes` lists every document the chat changed, the first changed
  first: its title and spec, whether it is approved, the chat's suggestions by status (pending, accepted, rejected,
  withdrawn, outdated) and the comments its agent wrote; and whether your role may accept and reject (`canDecide`).
- `POST /api/v1/orgs/:orgId/agent-chats/:chatId/changes/decide` with `{ "decision": "accept" }` or `"reject"`, and
  optionally `documentIds`, decides the chat's pending suggestions document by document, with the same rules as the
  panel's **Accept all**: Editors and above, all or nothing in each document, and a suggestion someone typed in after
  the agent proposed it is left pending and reported as changed. Each document answers on its own: decided, refused
  (your role cannot decide there, the document is approved, or it is gone) or failed (try again; nothing changed in it).

A document's link from the chat opens it with the Suggestions panel showing only that chat's suggestions
(`?chat=<chat id>`): "Showing the suggestions of one agent chat only." **Accept all from this agent chat** and
**Reject all from this agent chat** decide those; **Show all** shows every pending suggestion again.

## Notifications

- When someone accepts or rejects your suggestion, you get a notification (in the inbox, and by email unless you turned
  it off). A bulk decision is one notification with the number of your suggestions it decided. Deciding your own
  suggestion tells nobody.
- When the spec agent or an automation suggests changes, the people who may accept them are told, at most once per
  document every 10 minutes.
- Notifications and emails name the document and who decided, never the suggested text.

## Limits

- At most 500 pending suggestions per document (fewer if the operators set `SPECS_MAX_PENDING_SUGGESTIONS`): accept or
  reject some before suggesting more.
- A suggestion adds at most 64 KB of text, and its note is at most 2,000 characters.
- A person can suggest 60 changes a minute through the API; an API token or MCP client 30 a minute.
- A program source (one agent run, automation, MCP client, API token, or one Ask the agent chat, all its answers
  together) that makes 200 suggestions in a document within an hour is paused for that document until the hour is
  over, and the people who may decide are told once. One Ask the agent answer also makes at most 200 suggestions in
  all ([ask-the-agent.md](ask-the-agent.md#what-the-agent-may-change)).
- Operators can stop the agent's suggestions with the kill switch `specs.agent_drafting`, and all of Specs with
  `specs.enabled` ([kill-switches.md](../runbooks/kill-switches.md)).
