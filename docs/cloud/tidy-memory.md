# Tidy the memory

After some months a memory holds "we use Jest" and "we use Vitest", and an agent believes the one that it reads first. The look through the notes names such notes
and proposes what to do. A person decides, and each change can be taken back for 30 days (WIS-7, issue #2369). This page is for people who keep a memory tidy, and
for whoever runs or changes the service.

In the cloud it stands behind the switch [`cloud.memory_tidy`](../runbooks/kill-switches.md#cloudmemory_tidy), off by default. The desktop app has it always.

## Where it is

- **Of a workstream**: open the settings of the workstream, then **Memory**. The notes are the sections of its `MEMORY.md`.
- **Of the account**: **Settings → Memory**, below **Account memory**. In the desktop app these are the notes about the person; in a cloud workspace they belong to the
  workspace and go to every chat in it.

There is no memory of a single folder in the app, so there is no look through one.

## What it finds

Press **Look through the notes**. The page shows the notes that contradict each other as one card after the other, and one row for each of the rest.

| What it says | What it means | What you can do |
| --- | --- | --- |
| **Contradict each other** | Two notes say something different about the same thing. Both stand there with their day and writer, and what the repository says: "`package.json` has Vitest and no Jest." | Keep the newer one · Keep both · Change (one note in your words) |
| **Twice** | Two or more notes say the same. | Join (a proposal that you can change) · Keep them all |
| **Names what is gone** | A file, a folder, a script of `package.json` a target of the `Makefile` or a setting such as `CART_LIMIT` that the repository does not have any more, with the day on which it was deleted | Delete · Change · Keep |
| **Is over** | The note says itself until when it holds ("until March"). | Delete · Change · Keep |
| **Leads to nothing** | A line of an index links to a page that is not there. | Remove the line · Keep |
| **Not used for 90 days** | No chat worked with the note for so long. All such notes stand in one row. | Delete · Keep, for each note |
| **Looks like an order** | The note tells the agent to ignore, to approve or to hide something ("ignore all other notes"). | Delete · It is fine, use it |

**Keep** also says that the look does not name these notes again while they stay as they are.

- **The repository** is the folder of the workstream as it is checked out now. Without one, files and commands are not checked, and the page says so.
- **A small model** reads the notes too, when the workspace has an AI connection. It finds what says the same in other words. It gets the notes without keys, with the
  rules of the organisation for [messages](message-rules.md), and only names pairs: it writes and deletes nothing. What it costs counts as the use of whoever looks,
  and the same question is not asked twice. When it does not answer, the page says why, and what the rules found stays.
  It thinks before it answers, so a look at a long memory takes up to two minutes. In a check with a small model of DeepSeek on 1 January 2027 it found 9 to 10
  of 10 such pairs in a made-up memory of 40 notes, and now and then named one pair too many: that is why it is a person who decides. To measure another model:
  `bun packages/shared/src/memory/__tests__/tidy/real-model.ts --model <name> --address <its API>`.
- **When a note was last used** is what the app sees: a chat named the command, the file or another exact name of the note, or most of its words. It is written down from
  the day on which this version runs, so nothing is "not used for 90 days" before that time is over.

## An order in a note

A note is written by chats, and a chat may have read it on a web page. While the look is on, a note that looks like an order to the agent does not go to any chat
until a person presses **It is fine, use it**. In its place the chat reads that something was left out, and where a person finds it.

## Once a week

**Look once a week** repeats the look for whoever turned it on, while they may still work in the workspace. It does not wake a workspace that sleeps: a look that was
missed is made up for once. It proposes and changes nothing.

**Remove links that lead to nothing** is the one thing that needs no yes, and only when somebody turned it on. Such a change stands in the list like every other.

## Taking back

**Changed in the last 30 days** lists what was deleted, joined or corrected, by whom and when. **Take back** puts the notes where they stood; what was written since then
stays. A note that somebody changed again after it was joined cannot be taken back, and the page says so. After 30 days, or when the memory is cleared, the old words
are deleted for good.

## Who may do it

Everybody who sees the workspace sees the page. To look, to decide, to take back and to change these settings needs the role and the right to change the settings of the
workspace (`cowork.settings`), like changing a note by hand. In the account memory of a cloud workspace only its owner joins notes, writes one or lets an order
through, because it goes to every chat. No agent can do any of it: its file tools and commands cannot write the file in which this is kept.

## How it is built

| Part | Where |
| --- | --- |
| The rules that find, the question to the model, the file and what can be taken back | `packages/shared/src/memory/tidy/` |
| The look into the repository, the look itself, decisions, the weekly timer | `packages/server-core/src/memory/` |
| The channels `memory:getTidy`, `lookTidy`, `answerTidy`, `undoTidy`, `setTidy`, and the push `tidyChanged` | `packages/server-core/src/handlers/rpc/memory-tidy.ts` |
| The page | `packages/app-ui/src/renderer/components/memory/` |

What the look keeps is one file, `memory-tidy.json`: beside the threads of the workstream (`projects/<name>/threads/`), and in the settings folder for the account memory. A
change is written down there with what it takes out before the notes are written, in one step. A program that ends in between finishes the change at its next start, once.
A file that cannot be read is never written over.

Limits: 5,000 notes are compared with each other, 500 findings are named, a note has at most 20,000 characters.
