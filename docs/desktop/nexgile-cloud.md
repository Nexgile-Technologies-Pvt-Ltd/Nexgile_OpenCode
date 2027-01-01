# Nexgile Cloud in the desktop app

Nexgile Cloud is where your team's specs, work items and cloud workspaces live. The desktop app can sign in to
it, open a cloud workspace ([Cloud workspaces](#cloud-workspaces)), show the work items assigned to you, and run
one of them on your computer, as a thread of a local project or as a task of a spec's `tasks.md`. While it runs, the item's status moves on in the cloud by itself (In progress, then In
review), so the team sees where the work is without anyone updating it by hand.

This is separate from the Nexgile account under **Settings → Account → Nexgile account**, which is used for
licensing only ([nexgile-account.md](../nexgile-account.md)).

## Sign in

1. Open **Settings → Account**. The **Nexgile Cloud** section is under the Nexgile account section.
2. Check **Cloud address**. It is filled from `NEXGILE_CLOUD_URL` when that is set; the field wins over it.
   The address must be `https://…`, or `http://localhost` / `http://127.0.0.1` for a local stack. Until the
   production address is published the field starts empty and **Sign in** stays disabled until you enter one.
3. Click **Sign in**. Your browser opens Nexgile Cloud's consent page for "Nexgile Code desktop app"
   ("Verified by Nexgile"). Click **Allow**.
4. The section shows **Signed in as** your email, your organisations, and this workspace as signed in. The
   workspace now has an enabled source named `nexgile-specs`: the cloud's Specs MCP server at
   `<address>/mcp`, which agents in this workspace can use as any other source.

Each workspace signs in on its own (the **This workspace** row). The browser consent is asked once per computer:
a second workspace, or signing in again after **Sign out**, completes without a second page.

| Status | What it means |
|---|---|
| Signed in as … | The workspace's source works. |
| Needs sign-in | The cloud refused the sign-in (it expired, or the app was disconnected on the web app's Connected apps page). Sign in again. |
| Blocked by your organisation | Your organisation's managed MCP allow-list does not include the cloud's `/mcp` address. Nothing was created. |
| Cannot reach the cloud | The address does not answer. Check it, or your network. |

**Sign out** (This workspace row) revokes the workspace's sign-in at the server, deletes its credential, turns the
`nexgile-specs` source off and deletes the changes still waiting to be sent (the outbox, below). **Sign out of
Nexgile Cloud** signs the computer out, and every workspace with it.

A chat on this computer can also ask the company map of your organisation: [Ask the company map from a chat on your computer](company-map.md).

## Cloud workspaces

A cloud workspace runs in Nexgile Cloud (its runner), the same workspace your team opens in the web app. The
desktop app can open it next to the workspaces on your computer: its chats, threads, files and terminal are the
cloud's, and what you send there shows in the web app too.

1. Open the workspace menu, **Add Workspace…**, then **Open a cloud workspace**. The choice is there when the
   Cloud address is set (see [Sign in](#sign-in)).
2. If this computer is not signed in to Nexgile Cloud yet, click **Sign in to Nexgile Cloud** and allow the app in
   your browser, as above. If you signed in before cloud workspaces came, the app asks you to sign in once more.
3. Pick the organisation (when you are in more than one) and the workspace. The list shows the workspaces you
   may open (owner, editor or viewer) with your role and the workspace's state. Click **Open**.

The workspace joins your list with a **Cloud** badge in the workspace menu, and opens. **Settings → Account →
Nexgile Cloud → Cloud workspaces** lists the same workspaces.

What changes in a cloud workspace:

- The agent runs in the cloud with the workspace's AI connections and policies; your computer's own AI
  connections are not used.
- Things that belong to this computer stay on it: the app's windows, settings, theme and shortcuts, the built-in
  browser, sign-ins and work items. Things that need this computer's files are hidden: adding a local folder,
  language servers, Run and Debug, editor extensions, Office add-ins and computer use.
- The terminal is the cloud session's terminal (in the session's folder in the cloud), as in the web app.
- Folder trust is the cloud workspace's: a repository's checkout is trusted by a workspace owner (at its current
  commit), and **Settings → Permissions → Trusted folders** lists the cloud workspace's trusted checkouts, as in
  the web app. Your computer's trusted folders do not apply there.
- An agent that uses a browser uses the cloud workspace's own browser, not the app's browser pane.
- A feature the cloud does not offer answers "Not available in a cloud workspace".

| Banner | What it means |
|---|---|
| Connecting to the cloud workspace | Opening it through Nexgile Cloud. |
| Starting your workspace | It was stopped and is starting; it opens by itself once ready. |
| Workspace unavailable | It is stopped, deleted or turned off. Check it in Nexgile Cloud, then **Retry**. |
| Too many connections | Nexgile Cloud asked the app to wait; it connects again shortly. |
| Sign in to Nexgile Cloud again | The sign-in ended (it was revoked on Connected apps, or expired). Click **Sign in**. |
| You no longer have access to this workspace | Your access was removed or your role changed. Ask its owner. |
| Reconnecting to the cloud workspace | The connection dropped; chats pick up where they were once it is back. |

The app connects with a short-lived token for that one purpose, asked for on every connection and renewed about a
minute before it ends; the token is never written to disk or to the logs. Removing the workspace from your list
(workspace menu, the bin icon) removes only this computer's entry: the workspace stays in Nexgile Cloud.

## A chat that goes on in the cloud

**Go on in the cloud** in the menu of a chat, and the button above it, send a chat of this computer to a cloud workspace,
with its branch, the commits that are not pushed and the open changes. It is there when this computer is signed in, an
organisation of the person has the switch `cloud.handoff` on, and the chat has a message. [Move a
chat](../cloud/move-a-chat.md) says what goes along, what stays and how it is sent; [For the
person](../cloud/move-a-chat.md#for-the-person) describes the panel.

**Bring it back** at the card of such a chat, **Go on on my computer** in a window of a cloud workspace, and a link of the
web app open the question that brings a chat of the cloud to this computer: into the chat that it came from, in a folder of
its own beside yours, in yours while nothing is open in it, or in a new one ([Back to the
computer](../cloud/move-a-chat.md#back-to-the-computer)).

## A folder of this computer for the cloud

Your own chats in the cloud can read and change files in folders of this computer, for as long as you allow it, with **Stop** in the bar of the
system: [Let the cloud use a folder](share-a-folder.md).

## All work

**All work** in the side bar has the chats and threads of this computer and of all your cloud workspaces in one list: what
waits for you comes first, and questions, commands and calls of connected programs are answered there. `Ctrl+J` (`⌘J` on a
Mac) goes to the next one that waits, from everywhere. The number beside it, and on the icon of the app, says how many
wait. It is there when an organisation of yours has the switch `cloud.handoff` on. [All work](../cloud/all-work.md)
describes the list and what an entry holds.

The list of the cloud is read with your sign-in; nothing about the chats of this computer is sent.

## The Work items view

**Work items** appears in the sidebar while the active workspace has the `nexgile-specs` source. Without a
sign-in it shows **Sign in to Nexgile Cloud**, which opens the Settings section.

- The list shows the items assigned to you that are not done, like the web app's **My work**. Filters: who
  (assigned to me, unassigned, everyone), status and spec set (the web app's spec project: the app keeps the word
  "project" for its own projects). **Load more** reads the next page.
- The items stand under their epic (their spec): **Epic: *spec***, and the items of no spec under **Without an epic**.
  An item that belongs to a story (a requirement of its spec) names it under its title.
- The list reloads when the window gets focus and every 2 minutes while it is shown, never while the window is
  hidden, and at most once per 2 minutes by itself. **Refresh** reloads at once.
- An item's page shows its epic, its story, its status, priority, type, assignee and spec set, what it is **Done when**
  (the acceptance criteria), the **Tasks of this story** with who has them (press one to open it), the brief, what it
  waits for and its links. The brief and comments are written by people on your team: they are
  shown with the Markdown view as text (no HTML, no previews), and links open only in your browser.
- **Set status** offers In progress and In review. The other statuses are set on the web app.
- **Open in browser** opens the item on the web app.
- **Where should the agent work?** is the one place that starts an agent
  ([Running an item](#running-an-item)). It also lists the local projects whose folder is a git checkout of the item's
  repository (the `origin` remote names it, compared on `owner/name` without case and whatever the host).

What the view says when the cloud does not answer:

| The cloud answers | The view says |
|---|---|
| 503 `mcp_disabled` | Turned off by Nexgile for now |
| 403 `legal_not_accepted` | Accept the updated terms in the web app (**Open in browser**) |
| 429 with `Retry-After` | Too many requests, trying again in *n* seconds (and it does) |
| 401 | The sign-in empty state; Settings says Needs sign-in |
| No answer | Cannot reach Nexgile Cloud |

## Running an item

**Where should the agent work?** asks two things:

| Question | Choices |
|---|---|
| What should it do? | **The whole story**: every task of the story that is left, with one pull request. **Only *KEY***: this one task. Asked only when the story has another task that is left. The whole story is suggested when nobody else has one of its tasks. |
| Where? | **On this computer**: in your copy of the code, with your rules and approvals. **In the cloud**: it goes on when you close the laptop. |

Nothing from the cloud starts work on your computer. Only your press of **Start here** or **Start as a spec task**
does. An item that an agent in the cloud works on already, or waits to, says so with who asked for it, and offers no
second start.

### In the cloud

**Continue in the web app** opens the web app in your browser, where you choose the workspace and the limit in dollars
before anything starts: the spec's **Build** page with the story chosen, or the item's page with its **Run in the
cloud** open. The desktop app starts nothing by itself. **Refresh** shows the run once it started. See
[Run in the cloud](../specs/run-in-cloud.md).

### Start here

1. The item is claimed for you: its status becomes In progress and it is assigned to you. When someone else has
   it, the page says "*name* is working on this" and starts nothing; **Take over** reassigns it to you and then
   starts. Another person's cloud run cannot be taken over from here.
2. A thread "*KEY*: *title*" starts in the local project that has the repository. With several, choose one in
   **Run in**. With none, **Choose a folder…** picks the folder (a project is made for it). A folder that is not
   trusted yet shows the trust prompt first.
3. The thread runs under the project's own thread settings and approvals (your rules), never in a mode the
   cloud chose. It is told the item's brief as data, not as instructions.

At most one run per item is going on this computer: pressing Start again shows that run (**Open thread**).

**The whole story** starts one thread "*KEY*: *story*" for every task of the story that is not done. All of them are
claimed before the thread starts; when somebody else has one, the page names them and starts nothing until you press
**Take over** or choose **Only *KEY***. A task that already has a run on this computer or in the cloud stops the start as
well. Every task's page then shows the run and which tasks it does.

### Start as a spec task

Offered only when a spec of the matched project has a `tasks.md` task whose detail lines link the item:

```markdown
- [ ] 1. Add the greeting
  - _Item: NEX-4_
```

It claims the item as above, then runs that task as **Run task** does in the Specs view. The task's status moves
the item: running sets In progress, done sets In review.

### What the run tells the cloud

| The thread | The item |
|---|---|
| Starts working | In progress (already set by the claim) |
| Finishes with an open or draft pull request | In review, and the pull request is linked |
| Finishes without a pull request | A comment: "The desktop run finished without a pull request: *summary*" |
| Opens a pull request | The pull request is linked |
| Is blocked | Blocked, with its reason |
| Works again after being blocked | In progress |
| Fails or is stopped | A comment with the reason |
| Is resolved | Nothing; the run ends |

For a whole story, every task gets the status and the pull request. Comments are written once, on the story's first
task, and **Blocked** is set only there.

**Status is now set by people.** Before each status change the app reads the item. When its status is no longer
the one this run last set, a person changed it, and the run sets no status any more (the item's page says so).
Pull request links and the comment at the end still go.

When the item is deleted, or you lose access to it, the run stops telling the cloud anything and the page says
"No longer available".

### The outbox

Status changes and pull request links the cloud cannot take now (it cannot be reached, is turned off, asks for
the terms, or answers too many requests) wait in an outbox and are sent again after 1 minute, then less often up
to every 15 minutes, at once when the cloud answers again (the list or an item loads) and at sign-in. **Set
status** while the cloud is away says the status is waiting to be sent. The newest status of an item replaces
the one waiting; the outbox holds at most 200 changes, and a change older than 7 days is dropped (with a log
line).

Comments are not kept: a comment that could not be sent shows **Not sent** on the item's page, and **Retry**
sends it with the thread's words as they are then.

## What is sent to the cloud

Only statuses (In progress, In review, Blocked with its reason), pull request links and the comment at the
end of a run (the thread's last summary, with values that look like secrets masked, at most 2,000 characters).
Nothing from your code, diffs or chats is sent, unless you press **Go on in the cloud** for a chat: then what its panel
lists is sent, and nothing else. A question that an agent of a chat asks the [company map](company-map.md) is sent too: its
words, and not the chat around it.

## Files and logs

| File | What it holds |
|---|---|
| `<CONFIG_DIR>/work-items-outbox.json` | Changes waiting to be sent: workspace, organisation, item key, status or pull request address, request id, times. No brief, comment or reason. Mode 0600; deleted at sign-out once empty. |
| `<CONFIG_DIR>/work-items-runs.json` | The runs started here: item key and id, project, thread or spec task, the status the run last set, linked pull requests. No text. Mode 0600. |
| `<CONFIG_DIR>/chat-moves/` | Chats that are on their way to a cloud workspace: for each a small record (workspaces, chat, size, how far it is) and the packed file until it is there. Mode 0600; both are deleted when the chat is there or was stopped. What arrived stands in the chat itself. |
| `<CONFIG_DIR>/chats-from-cloud/` | The same for chats that come from the cloud: a record and the file while it is loaded, and in `taking` what is needed to take back a move that did not end. Mode 0600; deleted when the chat is here or was stopped. |

| `<CONFIG_DIR>/all-work.json` | The cloud address and the names of your organisations that have the list **All work**, so that it is there after a start without a line. No chat, no title. Mode 0600; deleted at sign-out. |

`CONFIG_DIR` is `~/.nexgile-opencode` unless `NEXGILE_CONFIG_DIR` is set. Tokens are kept only in the app's
encrypted credential store.

A cloud workspace's entry has a folder of its own, `<CONFIG_DIR>/workspaces/<name>/.nexgile`, which keeps only
this computer's view settings of it; its chats and files stay in the cloud.

The app's log has `[work-items]` and `[cloud-account]` lines with item keys, tool names and HTTP status codes, and
`[cloud-workspace]` lines for each connection of a cloud workspace (the address and when its token ends, or why
there was none), never tokens, briefs or comment text. **Help → Export Logs** adds the Work items counts (calls that changed items,
the outbox's size and sends, runs going) to `system-info.json`.

## Start over

Sign out in **Settings → Account → Nexgile Cloud**, delete the `nexgile-specs` source of the workspace, and
remove `<CONFIG_DIR>/work-items-outbox.json` and `<CONFIG_DIR>/work-items-runs.json`.
