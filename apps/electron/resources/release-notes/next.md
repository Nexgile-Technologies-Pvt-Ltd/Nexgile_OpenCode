# Pending Release Notes

This file accumulates release notes for the next unreleased version. PRs that add user-visible behavior should append a bullet to the relevant section here. Versioned files (`X.Y.Z.md`) are owned by the release skill — never create them in feature commits. The in-app loader only reads `X.Y.Z.md` files, so this file is never shown to users.

## Features

- **Claude Opus 5.6 and Sonnet 5.6** — Both are in the model lists for Claude sign-ins and API keys, Amazon Bedrock, Google Vertex AI, Microsoft Foundry and GitHub Copilot, with a 1M-token context window. New Claude connections start on Opus 5.6; connections you already have keep their model. Opus 5.6 needs 30-day data retention, so on Bedrock and Vertex AI the default stays Opus 5.5 until you pick it.

- **Current models for every provider** — GPT-6.3 Astra, 6.2 Sol, 6.1 Terra and 6 Luna, Gemini Carbon, Neon and Helium, Grok 4.7, GLM-5.4, Kimi K3.1 Pro, MiniMax M4, Mistral Large 4 and DeepSeek V4 Pro are in the lists and are the suggested choices. Retired models are no longer suggested.

- **Vertex AI: US and EU regions** — Next to `global`, a Vertex AI connection accepts the `us` and `eu` multi-regions. Claude models newer than Sonnet 4.6 only run on these three, so new connections start on `global`.

- **Nexgile Assist (preview): ask about what you've selected, in any app** — Nexgile Assist is a helper for your whole Mac (from upstream v0.16.0). Select something in any app and double-tap the left ⌘ key, or press ⌃⌥Space: a pie of actions opens at your pointer. **Ask**, **Summarize**, **Explain** and **Reply** open a small panel that streams the answer from a session, with **Insert at cursor** to put it where you were typing. **Rewrite** and **Translate** show a preview, and ↵ puts the result in place of your selection. **Send to** hands the selection to a session, and **Screenshot** captures a region of the screen. Questions go to a new session labelled `nexgile-assist`, or to the session you chose with **Send Nexgile Assist Here** in its menu; with more than one workspace, the panel says which workspace a new session goes to. It is off by default: turn it on in Settings → App → Nexgile Assist (preview), where you can also choose the key to double-tap and whether it opens the pie or the panel. It needs Accessibility access (Screen Recording only for screenshots). The double-tap detection sees only modifier keys, never what you type. When an app doesn't share the selection, Nexgile Assist copies it with ⌘C and then restores your clipboard, so a clipboard manager may still record it. macOS only.

- **Switch Claude accounts in an existing chat** — When you're signed in with more than one Claude subscription, the model picker of a started chat offers Switch account. The conversation, the model and your draft stay, and the next message runs on the account you picked. Available while the chat is idle, for accounts that offer the chat's model.

- **Chats change projects together with the chats under them** — Moving a chat to another project also moves the sessions it started, its task's steps and the chats branched from it. A chat you moved on its own, or that an agent started in another project, stays where it is. You can also select several chats and choose **Move to Project**; every move says how many chats moved, with **Undo**. Working folders and transcripts are not touched.

- **Use your own Microsoft app for Outlook, Calendar, OneDrive, Teams and SharePoint** — A Microsoft source can sign in with an app registration of your own: add its client ID to the source's config (`microsoftOAuthClientId`), plus its tenant (`microsoftTenantId`) when the app accepts only your organization's accounts. Switching apps asks you to sign in again.

- **Help > Get Help** opens a page that says how to report a problem (with **Help > Export Logs**), what the log zip holds, where the logs are if the app does not start, and where to report a security concern.
- **Settings > App > About** has an **Install and download** row: **Install guide** opens the guide to supported systems, installing, updates and removing the app, and **Download page** opens https://code.nexgile.com/download/.

- **Where an answer comes from** — In an answer from documents (PDF, Word, Excel, PowerPoint, text), a statement with a dotted line under it opens the document beside the chat, with the words it comes from marked. When the document does not have those words, the app says so.

## Improvements

- **Threads stop less often for a push** — A project thread in Auto mode that chains the push of its own branch to other commands (`git commit … && git push …`) is told to push on its own line, instead of waiting for you to allow it. Every other push still asks.

- **Agents can hand coding work to a session in its own worktree** — When an agent starts another session with `spawn_session`, it can choose whether that session runs in Coding mode, and can start it in an existing git worktree, where it opens in Coding mode. A folder that isn't a git worktree or checkout is refused, with a hint on how to create one.

- **Source setup follows your skills first** — When you ask for a new source, the agent checks your skills first and follows one that covers that service instead of the generic setup steps.

- **Pi SDK 1.12.0** — Updated from 1.1.0. Pi connections list newer models and drop retired ones, a connection whose default model is no longer listed gets the new default at the next start, and more temporary provider errors are retried automatically. OpenCode Go answers again: it now needs a session id with each request, which this version sends.

- **The setup form suggests each provider's current models** — Best, Balanced and Fast now start with the models the provider recommends today, not the most expensive ones on its list.

- **New chats show up in every window right away** — A chat created in one window appears at once in the other windows of the same workspace, with its title and labels.

- New versions reach a share of installs first and then everyone, so a bad version can be stopped before it reaches you. Update checks send a random identifier that decides your place in that share (see the privacy policy's "Updates"), and with crash reports on, a failed update is reported so the team sees it.
- Nexgile Code now runs on Electron 45.8.2 (Chromium 156.0.8078.159, Node 24.24.0), up from Electron 39.2.7 (Chromium 142), which no longer gets security fixes.

- Updates are checked before they are installed: the app downloads the release's signed list of files and installs an update only when its signature is Nexgile's and the download matches it. On Linux, where the package manager installs updates as root, an update that fails the check is deleted and never installed; Settings > App > About says so. Update and site addresses set through environment variables are now used only over HTTPS.

- **Answers to review comments on GitLab, Azure DevOps and Bitbucket** — A thread now answers each comment of a reviewer where it was written, as it does on GitHub: what it changed and in which commit, or why nothing has to change. **Address comments** and **Fix** read the open comments there too. Every answer is signed, and an agent never resolves a conversation.

- **Comments in internal and public GitLab projects reach the thread** — Nexgile asks GitLab whether the author of a comment may push to the project. Before, only comments of people who had approved the merge request counted there.

- **A reply comes with what it answers** — When a reviewer writes "yes, please do" below another comment, the agent reads that comment too.

## Bug Fixes

- **Voice typing and web search use models that aren't being shut down** — Voice typing on an OpenAI key uses GPT-Transcribe. Web search on OpenAI and OpenRouter keys uses GPT-6 Luna, and on a Google key Gemini 3.5 Flash-Lite.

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

- The Session details panel, when it opens over the conversation (a narrow window, or the browser, an artifact or another pane open beside the chat), no longer covers the message box: Send, the permission level and attachments stay in reach.
- A new file in a working folder reached through a link (on macOS, any folder under `/tmp` or `/var`) no longer asks "Writes outside the connected folders", in every permission mode.
- Editor extensions installed in a folder reached through a link get their own API again: their completion, hover and formatting providers and their prompts work.
- **Run journeys** shows each journey's row when the project folder is reached through a link.
- Windows: MCP servers and other programs the app starts through a batch file (such as `npx`) get their arguments escaped for `cmd.exe` correctly, so an argument can no longer run another command (cross-spawn 7.1.2, CVE-2026-137199).
- macOS: the agent sandbox's rules now also name the real path of each folder (`/private/var/…` for `/var/…`), so a working folder under the temp folder stays writable and a hidden folder there stays hidden.
- Source control: the diff of a new file that is not in the last commit no longer shows that commit's message and changes as the file's earlier text (seen with Git 2.55, and with older Git for some names that hold `[`, `*` or `?`).
- A message sent right after **Stop**, while the agent was waiting on a tool (such as handing the browser to you), gets its answer. Before, the chat could end with no reply.
- A new chat on any provider other than Claude always starts with the app's own instructions. Its first message could go out without them, when the chat started its session twice at the same moment.
- A chat's **Session files** list keeps its files while the chat is being saved, instead of emptying with "Failed to get session files".
- Several scripts or agents writing a page's data at the same moment, when the page has no data yet, all get their writes in. One of them could fail with "database is locked".
- Words written to a thread while it is being resolved wait until its old worktree is removed, so the reopened thread's agent starts.
- macOS and Windows: an app or artifact opened right after one that hung opens at once, instead of staying blank for 20 seconds or more.
- Windows: a comment sent from an artifact is marked sent, and a new artifact version is saved, even while another part of the app is reading the artifact (Windows refused to replace a file that was open).
- Windows: Claude Code sync no longer fails with "EPERM, Permission denied" when it writes a skill or plugin back.
- Windows: a skill published from Windows keeps its scripts executable for the people who install it.
- Windows: a chat opened while its title or labels are being saved no longer opens empty.
- In a long piece of work, such as a thread that runs for hours, the agent keeps the rules of the folder (`AGENTS.md`, steering files), its skills and its whole task when its chat gets too long and is shortened. Until now it got them back only with your next message.
- A model that can hold less than 128,000 tokens has room to work again after its chat was shortened. Until now little was free afterwards, so an agent that read long files had its chat shortened with almost every one of them. The same counts where you set **Compact context at** to a small number.
- What the summaries of a long chat cost counts in the chat, in the budget of its thread and for the organisation. With long files that was up to a third of a thread's cost, and no limit knew of it.
- Keys of your own shell stay out of the chat. When a command of the agent prints `GITHUB_TOKEN`, `DB_PASSWORD` or another variable that is a secret by its name or its value, the chat and the model get `[secret GITHUB_TOKEN]` in its place. The command itself still has the value.
- A command of the agent no longer finds the key of a Claude connection in its environment.
- `nexgile -p` in a script: the key that it takes from the environment for the model is not given to the agent's commands, and its answer is the text that was asked for. Until now it could say around it how it was made, ask a question that nobody could answer, or link files of a computer that was gone.
- In a project whose people write in different languages, a thread reports in the language of whoever asked, and writes commit messages and pull requests in the language of the repository.
- A thread whose title is in Japanese, Arabic or another script without Latin letters gets a branch that says what it is for, no longer `task`. The hundredth thread of one title starts again.
- Arabic and Hebrew are laid out from the right in chats, reports and the fields that you write in. Code in them stays from left to right.
- A file whose name has letters of another language (`docs/übersicht.md`, `site/商品案内.html`) is a link in an answer and opens beside the chat.
- In a cloud workspace without Java, Go, Rust, .NET, PHP or Ruby, a thread repairs the code at once. Until now a small repair could wait for another thread that installs the language, and that one for your approval of `sudo apt-get install`, which does not work there. When the addresses of a language are not allowed, the thread names the one button in Settings > Network access that allows them.
- In a cloud workspace, Auto lets an agent install the language that a project needs. Until now its reviewer refused that almost every time, also after an owner had allowed the addresses. Clearing the place for it (`rm -rf ~/.local/jdk-21`) no longer waits for your approval there.
- PHP and Ruby can be installed in a cloud workspace: it has micromamba now, and the buttons **PHP** and **Ruby** in Settings > Network access allow conda-forge too. **PHP** also allows the address that Composer takes packages from; without it `composer install` failed for each of them.
- **Write it for me** in Settings > Environments no longer leaves out the step that installs the language which the repository needs.
- A thread in a cloud workspace may look at the packages that it has installed (`~/go`, `~/.m2`) without asking you for the folder.
- An agent no longer warns you of an instruction that the app itself had put under a skill ("this skill can switch on checks").
- A thread to which the coordinator writes after a restart of the app, or after its workspace was stopped and started, keeps what the project allows it. Until now it asked you before it deleted its own files and before each command that Thread approvals allows, the reviewer of Auto did not know what you had asked for, and **Verify threads** checked nothing.
- A thread in Auto no longer waits for you because a text speaks of a push or an install: the words of a pull request or a commit, a line in a guide, a search for `git push`. Its agent is told to say it another way, and asks you only when it has to be that command. A real push or install asks you as before.
- A thread that tries something in a folder of its own (`T=$(mktemp -d)`, a repository cloned into it) removes that folder again without waiting for you, also when it worked in a folder below it.
- In a cloud workspace run with Docker, an agent reads web pages again: the addresses that the organisation allows. For any other address it learns that an owner or admin can allow it in Settings > Network access, instead of a network error.
- "Write it for me" for an environment, the wiki of a repository, explanations of pull requests and the checks of scheduled tasks no longer stand still with a model that thinks until its answer is full and writes nothing. Such a model is asked once more, with more room. When that does not help either, the page says so at once. Before, the service asked the same question again and again, paid for each time, and said that the provider did not answer.

## Breaking Changes

- macOS 12 Monterey is no longer supported: Nexgile Code needs macOS 13 Ventura or later (Electron 44 and later). 32-bit Windows and 32-bit ARM Linux builds are not offered.
- On Linux the app no longer shows a count on its launcher icon (Electron removed the Unity launcher badge).
