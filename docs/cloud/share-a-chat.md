# Share one chat, to read or to work in

A person who works in a workspace shares one chat of it with people or groups of the organisation. They read along on a page of its own, or write in it, and see nothing else of the workspace.

Task SHW-4 (#2342). The switch is `cloud.shared_chats`, off by default ([kill switches](../runbooks/kill-switches.md#cloudshared_chats)). Limits are in [limits.md](limits.md#shared-chats).

## Share a chat

1. Open the chat, or a thread, and press **Share** at its top (in a thread: **Share this chat** in the menu of its pane). A panel opens beside the chat.
2. Look at **Look before you share**. It says what leaves the workspace: how many messages and steps, changed files, pictures and films.
   - **One by one** has a switch for each message and step, and **From here on**, which leaves out everything before it.
   - What may hold personal data, such as a list of customers, is off until you looked at it and turn it on. Nobody looks into pictures and films, and the panel says so.
   - Values of secrets are always hidden. A set of rules of the organisation can keep back more, and that has no switch.
   - With **changed files** off, readers see which files changed and not how. It covers the agent's own tools for writing files. A command that writes a file is a step like any other: leave it out by itself.
3. Type a name, a group or a whole email address, choose **Can read** or **Can write** and until when, and press **Add**. The person gets a notification with the link; **Copy the link** gives it to you too. It opens only for those on the list.
4. Below the chat stands who reads along. **End** takes somebody off the list, and their page closes. The pencil changes what they can do.

A later choice counts at once for everybody who reads. Two things to know:

- **The name of the chat goes with it.** A chat is often called by the words of its first message. When that message is left out, readers see "Chat without a name". A name that the app or you made of other words is shown, so give the chat another one if it says too much.
- **Whoever can write can ask the agent**, and the agent knows the whole chat. Let people only read when they must not know what you left out. The panel warns of it.

## Read along, or write

The chats that are shared with you are in Cowork under **Shared chats**, with those you share yourself under **By me**. The page of a chat shows its messages, steps, pictures and creations as they come, also while the workspace sleeps, and where something was left out. Whoever works in the chat sees that you have it open.

With **Can write** there is a box for your message. It goes into the chat in your own name. When the agent asks something, you answer it on the page. A step that needs an approval is decided by whoever works in the workspace. While the workspace sleeps your message waits, starts it when it can be started, and else the page says who can.

## Who may do what

| Who | What |
| --- | --- |
| Whoever may start work in the workspace (`cowork.threads.start`) | Shares its chats, looks at what would leave the workspace, leaves out what they want, ends it |
| A person or a group for which it is shared **to read** | Reads the copy of the one chat, live |
| The same, **to write** | Also sends messages and answers its agent's questions, in their own name. Who may not start work anywhere because of their role only reads, whatever was shared |
| An owner or admin of the organisation | Sees everything that is shared, ends it, and says how far people may share: not at all, to read, or to write too |

Nobody gets a place in the workspace by it. Each look at the copy asks anew whether the person may (`placeOf` in `apps/platform-api/src/cowork/shares/store.ts`), so it is over in the same moment when

- the day comes that was named, or somebody ends it;
- the person leaves the [group](groups.md), or the organisation;
- whoever shared it may not work in the workspace any more. What others shared of the same chat stays;
- the organisation does not allow it any more, by its rule or by a [set of rules](rule-sets.md) with **Sharing** below **People**;
- the chat or its workspace is deleted.

A page that is open closes within five seconds. The copy is deleted at the end of the last share, or within a minute.

For everybody who may not read it, a shared chat is not there: 404 without a word about it, whether it never was, is over, or belongs to somebody else.

## The copy

A reader never reads from the workspace. Its runner sends a copy of the shared chats to the platform, and nothing wakes when somebody looks.

1. **The runner asks what is shared** (`runner.sharedChats.list`) when it starts, every 30 seconds, and when the platform says that something changed (`sharedChats:follow`).
2. **It compares** each message and step of the chat with what the platform has (`runner.sharedChats.copy`: the ids and a digest of each), and sends what differs (`runner.sharedChats.tell`), at most 100 in a call. Each call names the state of the copy that it goes on from. Another state than the platform's is answered with `again`, and the runner compares once more. So nothing is missing and nothing is there twice, wherever one of the two dies.
3. **Files** (pictures, attachments, films, creations, what came along with words from outside) go after the message that shows them, by their SHA-256 (`runner.sharedChats.file`), so that a large one keeps no words back. Until it is there the message says that it is on its way.
4. **A page follows** with `GET …/shared-chats/:id/entries?after=<n>&mark=<mark>&waitFor=change`: the answer comes with the next change, or after 25 seconds. It has the last 200 messages at first, and older ones with `before`.

`apps/platform-api/test/shared-chats.integration.ts` loses thirty answers in the middle of a copy and compares every message at the end.

### What never leaves the workspace

Values of secrets are masked, and what is left out is taken out, by the runner, before anything is sent (`packages/server-core/src/shared-chats/entries.ts`). The name of the chat stays there when it holds personal data, words of something that is left out, or what a rule keeps back; what the agent does now is not named while that step is left out. The platform keeps the messages sealed with the organisation's key; no log line and no row of the audit log says what a chat says or what it is called.

What somebody leaves out later is gone from the copy in the same moment, also while the workspace sleeps: in its place stands that something was left out.

A file of the copy is given out as something to save, with a content security policy that runs nothing, whatever is in it. Only the page of the chat shows it.

## A message of a reader

`sharedChats.say` keeps the message, sealed, and calls the runner. The call acts for its writer, and its token names the one chat (`actingFor.oneChat`). Two lists that are closed by default say what such a call may do: `packages/protocol/src/one-chat.ts` is asked by the platform before it calls (`checkPlatformCall`) and by the runner before it does anything (`apps/cloud-runner/src/channel-guard.ts`). There are two calls on it: a message to this chat, and an answer to its question. Everything else is refused on both sides.

Whoever writes pays: what they ask counts in their own [budget](budgets.md), and not in that of the owner of the workspace. At the end of their budget the message stays in the chat, and the chat says that the budget is used and when it goes on. This is the one notice of the app that readers get too, without an amount.

A workspace that sleeps is started by the message. When it cannot start now, the message waits, the page says who can start it, and the runner takes it when it runs. The page gives each message its number, so that one that is sent twice comes into the chat once.

## The rule of the organisation

Owners and admins set it under **Settings, Shared chats**, or with a token as the kind `shared-chats` of the [settings API](settings-api.md). `PUT /api/v1/orgs/:orgId/shared-chat-rules` with `most`: `write` (as long as nobody chose), `read` or `nobody`. With `read` whoever could write reads from then on, and what they wrote and still waits does not reach a chat. With `nobody` everything that is shared ends.

## In the code

| Part | Where |
| --- | --- |
| The routes, who may do what, the copy | `apps/platform-api/src/cowork/shares/` |
| The runner's side: what is told, a message, an answer | `apps/cloud-runner/src/shared-chats/`, `packages/server-core/src/shared-chats/` |
| The page of a reader, the list, the panel | `apps/web/src/cloud/shared/` |
| Where the panel stands in the app | `packages/app-ui/src/renderer/components/chat-share/`, by `AppHost.chatShares`. The desktop app has none, so it shows no **Share** |
| The tests in a browser | `apps/web/e2e/shared-chats.e2e.ts` |

## In the audit log

`shared_chat.given`, `.changed`, `.taken`, `.ended` (with the reason), `.hidden` (how many steps), `.opened`, `.said` (how long the message is), `.answered` and `.rules_changed`: who, which chat, with whom and until when ([audit log](audit-log.md)).
