# Pending Release Notes

This file accumulates release notes for the next unreleased version. PRs that add user-visible behavior should append a bullet to the relevant section here. Versioned files (`X.Y.Z.md`) are owned by the release skill — never create them in feature commits. The in-app loader only reads `X.Y.Z.md` files, so this file is never shown to users.

## Features

- **Nexgile Assist (preview): ask about what you've selected, in any app** — Nexgile Assist is a helper for your whole Mac (from upstream v0.16.0). Select something in any app and double-tap the left ⌘ key, or press ⌃⌥Space: a pie of actions opens at your pointer. **Ask**, **Summarize**, **Explain** and **Reply** open a small panel that streams the answer from a session, with **Insert at cursor** to put it where you were typing. **Rewrite** and **Translate** show a preview, and ↵ puts the result in place of your selection. **Send to** hands the selection to a session, and **Screenshot** captures a region of the screen. Questions go to a new session labelled `nexgile-assist`, or to the session you chose with **Send Nexgile Assist Here** in its menu; with more than one workspace, the panel says which workspace a new session goes to. It is off by default: turn it on in Settings → App → Nexgile Assist (preview), where you can also choose the key to double-tap and whether it opens the pie or the panel. It needs Accessibility access (Screen Recording only for screenshots). The double-tap detection sees only modifier keys, never what you type. When an app doesn't share the selection, Nexgile Assist copies it with ⌘C and then restores your clipboard, so a clipboard manager may still record it. macOS only.

- **Switch Claude accounts in an existing chat** — When you're signed in with more than one Claude subscription, the model picker of a started chat offers Switch account. The conversation, the model and your draft stay, and the next message runs on the account you picked. Available while the chat is idle, for accounts that offer the chat's model.

- **Chats change projects together with the chats under them** — Moving a chat to another project also moves the sessions it started, its task's steps and the chats branched from it. A chat you moved on its own, or that an agent started in another project, stays where it is. You can also select several chats and choose **Move to Project**; every move says how many chats moved, with **Undo**. Working folders and transcripts are not touched.

- **Use your own Microsoft app for Outlook, Calendar, OneDrive, Teams and SharePoint** — A Microsoft source can sign in with an app registration of your own: add its client ID to the source's config (`microsoftOAuthClientId`), plus its tenant (`microsoftTenantId`) when the app accepts only your organization's accounts. Switching apps asks you to sign in again.

## Improvements

- **Agents can hand coding work to a session in its own worktree** — When an agent starts another session with `spawn_session`, it can choose whether that session runs in Coding mode, and can start it in an existing git worktree, where it opens in Coding mode. A folder that isn't a git worktree or checkout is refused, with a hint on how to create one.

- **Source setup follows your skills first** — When you ask for a new source, the agent checks your skills first and follows one that covers that service instead of the generic setup steps.

- **Pi SDK 1.6.1** — Updated from 1.1.0. Pi connections list newer models and drop retired ones, a connection whose default model is no longer listed gets the new default at the next start, and more temporary provider errors are retried automatically.

- **New chats show up in every window right away** — A chat created in one window appears at once in the other windows of the same workspace, with its title and labels.

## Bug Fixes

- **Pi sessions see images again** — The packaged app shipped without a file Pi needs to resize images, so Pi sessions replaced every image with "[Image omitted …]". It's now included.

- **Pi sessions no longer run code from the project folder when they handle an image** — The image-resize helper is always taken from the app, never looked up in the session's working folder.

- **Messages that arrive together no longer run two turns at once** — A second message reaching an idle session at nearly the same moment waits behind the first. Queued messages keep their place when a new message arrives just as a turn ends, and messages still queued when the app closed run before one sent after it reopens.

- **A message sent as a Pi turn starts is no longer lost** — It's queued and runs once the current turn ends.

- **A session no longer stays busy when its turn fails to start** — An error while setting up a turn now ends the turn, and queued messages run.

- **Messaging another session no longer waits for its whole turn** — `send_agent_message` returns as soon as the other session has the message, and says whether it started a turn for it, took it into its running turn, or queued it.

- **Each connection's credentials go only to its own sessions** — The API key or sign-in of a Claude connection is no longer put in the app's environment, where Pi sessions and the commands their agents ran could read it. A custom endpoint's API key only goes to that endpoint (web search, titles, summaries and `call_llm` included), and a Pi session only signs in to its own connection's provider.

- **OpenAI EU and US connections work on Pi** — They get OpenAI's models, and every request goes to the regional API.

- **Personal and work Claude sign-ins aren't flagged as duplicates** — Two Claude subscription connections with the same login but different organizations no longer show the duplicate-account warning.

- **Agents can start sessions from a chat whose project was deleted** — `spawn_session` no longer fails with "Project … not found"; the new session starts outside any project.

- **Microsoft sign-in no longer asks for consent every time** — It shows the account picker, and work accounts whose admin approved the app no longer get "Need admin approval".

- **Microsoft sources with custom scopes connect** — A source that sets only `microsoftScopes` can sign in, and an unknown `microsoftService` gets an error listing the valid ones.

- **Nexgile Assist's first question works with skill and source suggestions on** — It no longer fails with "Cannot read properties of null (reading 'hidden')".

## Breaking Changes
