# Share one chat, to read or to work in

A person who works in a workspace shares one chat of it with people or groups of the organisation. They read along on a page of its own, or write in it, and see nothing else of the workspace.

Task SHW-4 (#2342). The switch is `cloud.shared_chats`, off by default ([kill switches](../runbooks/kill-switches.md#cloudshared_chats)). Limits are in [limits.md](limits.md#shared-chats).

**How far it is:** the platform's part, which this page describes, is in the code. The workspace's part and the pages follow; until then no chat can be shared.

## Who may do what

| Who | What |
| --- | --- |
| Whoever may start work in the workspace (`cowork.threads.start`) | Shares its chats, looks at what would leave the workspace, leaves out what they want, ends it |
| A person or a group for which it is shared **to read** | Reads the copy of the one chat, live |
| The same, **to write** | Also sends messages and answers its agent's questions, in their own name. Who may not start work anywhere because of their role only reads, whatever was shared |
| An owner or admin of the organisation | Sees everything that is shared, ends it, and says how far people may share: not at all, to read, or to write too |

Nobody gets a place in the workspace by it. Each look at the copy asks anew whether the person may (`placeOf` in `apps/platform-api/src/cowork/shares/store.ts`), so it is over in the same moment when

- the day comes that was named, or somebody ends it;
- the person leaves the group, or the organisation;
- whoever shared it may not work in the workspace any more. What others shared of the same chat stays;
- the organisation does not allow it any more, by its rule or by a [set of rules](rule-sets.md) with **Sharing** below **People**;
- the chat or its workspace is deleted.

A page that is open closes within five seconds. The copy is deleted at the end of the last share, or within a minute.

For everybody who may not read it, a shared chat is not there: 404 without a word about it, whether it never was, is over, or belongs to somebody else.

## The copy

A reader never reads from the workspace. Its runner sends a copy of the shared chats to the platform, and nothing wakes when somebody looks.

1. **The runner asks what is shared** (`runner.sharedChats.list`) when it starts, every 30 seconds, and when the platform says that something changed (`sharedChats:follow`).
2. **It compares** each message and step of the chat with what the platform has (`runner.sharedChats.copy`: the ids and a digest of each), and sends what differs (`runner.sharedChats.tell`), at most 100 in a call. Each call names the state of the copy that it goes on from. Another state than the platform's is answered with `again`, and the runner compares once more. So nothing is missing and nothing is there twice, wherever one of the two dies.
3. **Files** (pictures, attachments, films, creations) go before the message that shows them, by their SHA-256 (`runner.sharedChats.file`).
4. **A page follows** with `GET …/shared-chats/:id/entries?after=<n>&mark=<mark>&waitFor=change`: the answer comes with the next change, or after 25 seconds. It has the last 200 messages at first, and older ones with `before`.

`apps/platform-api/test/shared-chats.integration.ts` loses thirty answers in the middle of a copy and compares every message at the end.

### What never leaves the workspace

Values of secrets are masked, and what is left out is taken out, by the runner, before anything is sent. The platform keeps the messages sealed with the organisation's key; no log line and no row of the audit log says what a chat says or what it is called.

What somebody leaves out later is gone from the copy in the same moment, also while the workspace sleeps: in its place stands that something was left out.

A file of the copy is given out as something to save, with a content security policy that runs nothing, whatever is in it. Only the page of the chat shows it.

## A message of a reader

`sharedChats.say` keeps the message, sealed, and calls the runner. The call acts for its writer, and its token names the one chat (`actingFor.oneChat`). Two lists that are closed by default say what such a call may do: `packages/protocol/src/one-chat.ts` is asked by the platform before it calls (`checkPlatformCall`) and by the runner before it does anything (`apps/cloud-runner/src/channel-guard.ts`). There are two calls on it: a message to this chat, and an answer to its question. Everything else is refused on both sides.

A workspace that sleeps is started by the message. When it cannot start now, the message waits, the page says who can start it, and the runner takes it when it runs. The page gives each message its number, so that one that is sent twice comes into the chat once.

## The rule of the organisation

Owners and admins set it under **Settings, Shared chats**, or with a token as the kind `shared-chats` of the [settings API](settings-api.md). `PUT /api/v1/orgs/:orgId/shared-chat-rules` with `most`: `write` (as long as nobody chose), `read` or `nobody`. With `read` whoever could write reads from then on, and what they wrote and still waits does not reach a chat. With `nobody` everything that is shared ends.

## In the audit log

`shared_chat.given`, `.changed`, `.taken`, `.ended` (with the reason), `.hidden` (how many steps), `.opened`, `.said` (how long the message is), `.answered` and `.rules_changed`: who, which chat, with whom and until when ([audit log](audit-log.md)).
