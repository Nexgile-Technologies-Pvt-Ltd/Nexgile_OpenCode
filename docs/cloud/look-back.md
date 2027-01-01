# Look back at a chat

When a chat or a thread is over, **Look back** says where its time and its money went, what went well, what it did again and again for nothing, and what a person had to
correct. It then proposes up to three things to take over, so that the next chat does not make the same detour (WIS-6, issue #2368). This page is for people who want
their agents to get better, and for whoever runs or changes the service.

In the cloud it stands behind the switch [`cloud.look_back`](../runbooks/kill-switches.md#cloudlook_back), off by default. The desktop app has it always. An
organisation can switch it off for all of its workspaces under **Settings → AI** (**Chats can be looked back at**).

## Where it is

- **A chat**: the menu in its title row, or its menu in the list, then **Look back**. It opens beside the chat.
- **A thread**: the menu of its panel, then **Look back**.
- **A workstream**: its settings, then **Memory**, part **What the chats teach**. There stand the proposals of all chats of the workstream that somebody looked back at.
  The same proposal from three chats is one row that says "From 3 chats", and the most frequent one comes first.

A chat of two messages has nothing to look back at, and says so. A chat that still works shows its numbers until now.

## What it shows

| Part | What it means |
| --- | --- |
| The line of time | How long the agent read, wrote, ran commands, and thought and answered; how long it tried **the same failed command** again; how long it waited for a person. A command that only looks at files counts as reading, one that writes them as writing. A break of more than 10 minutes in which nobody worked or answered is not counted, and the page says so. |
| **What went well** | A failing test that was written first, all tests passed in the end, a small change, a merged pull request, or a chat that nobody had to correct. |
| **Detour** | A command or a call that failed twice or more in the same way, how often, what it said, how long that took, and its step. |
| **What a person corrected** | "No, that is wrong", a stopped turn, a command that was not allowed, a plan that was sent back. |
| **What each step cost** | The 100 dearest steps with their time and cost, and one sum for the others. Together they are exactly the cost of the chat. |

**Step 12** opens the chat at that step.

- **The numbers are counted from the record of the chat, never by a model.** The cost is the one that the chat, the card of the thread and the **Usage** of the
  workstream show, with its sub-tasks and, for a thread, the checks of its result. Side questions stand below the sum. What the organisation pays besides the chats, such as
  their titles and the checks of commands in the mode Auto, is in the organisation's own Usage only.
- **A chat from before** the look back was switched on has its times from its messages and its cost as one sum: nobody wrote down what each step cost.
- **It is about the chat, never about a person.** Nothing is ranked, no sum has a name, and the audit log is the only place that knows who decided what.

## The words

A small model writes what went well and the detour in one or two sentences, and may add proposals. It gets the numbers and a shortened record of the chat: without
keys and tokens, without the contents of files, and with the rules of the organisation for [messages](message-rules.md). A number in its answer that nobody counted is left
out, with its sentence.

- **What it costs**: at most 3% of what the chat cost, and at most 10 cents, for all looks at a chat together. A chat that cost less than such a question is not asked about.
  It counts as the use of whoever looks back, and the same question is not asked twice.
- **When it does not answer**, the page says why, and the numbers and the proposals that a program found stay. **Ask for the words again** tries it once more.
- **A model that thinks before it answers** gets what the limit leaves for its thoughts. In a cheap chat that may be too little: the page then says that the model used up
  its limit by thinking. The model that is asked is the small one of the connection; one that does not think, or can answer without it, is the better choice there.
- **A chat that went straight on** needs no words: no model is asked.

## What to take over

| Proposal | Where it goes |
| --- | --- |
| **A line for the instructions** | into the instructions of the workstream; for a chat without one, into `AGENTS.md` of the folder |
| **A note for the memory** | into the memory of the workstream; without one, into the memory of the account, which only the owner of the workspace can do |
| **A rule for some files** | into `.nexgile/steering/` of the folder, for the files that it names |
| **A skill** | a new skill of the workspace, with its steps |
| **The environment** | PostgreSQL, MySQL or Redis starts with the workspace from now on, or a package joins the [file of the environment](environments.md) |
| **A better way to ask** | beside the box of this person's next first message; nobody else sees it, and the cross takes it away |

Some come from the record alone: a command that failed until another one ran first ("Before `npm test`, run `npm run db`."), a database that did not answer, a program that was not
installed, a sentence such as "always use pnpm" in a correction, and what the first message left out.

- **Take it over** writes it, and **Undo** takes it back for 30 days. When somebody changed the line since then, it stays, and the page says so.
- **No** says that it is not wanted. What was taken over, refused or taken back is not proposed again in this workstream, also not in other words.
- **What stands there already** is not proposed: the instructions, the memory, the rules and the skills are read first.
- **How much an agent may do is never a proposal.** Approvals, permission modes and limits are set in the settings only, and a line that speaks of them is left out.
- **An agent cannot do any of it.** It has no tool for it, and its file tools and commands cannot write the files in which it is kept.

## At every chat

**Look back at every chat when it ended**, below **What the chats teach**, does it for each chat of the workspace that is quiet for five minutes. It holds for chats that end from then on, not for
sub-tasks, and it does not wake a workspace that sleeps. It proposes, and takes nothing over.

## Who may do it

Everybody who can open the chat sees its look back. To have the words written, to take over, to say no and to take back needs the role and the right that writing the same by
hand needs; the table is `LOOK_BACK_NEEDS` in `packages/protocol/src/cloud-rights.ts`. A viewer reads it and has nothing to press. The audit log says who took over what, as
`workspace.look_back_changed`.

## How it is built

| Part | Where |
| --- | --- |
| The numbers, the proposals of the program, the question to the model, taking over and taking back, the files | `packages/shared/src/look-back/` |
| What a step took, kept with its message (`took`) while the chat runs | `packages/server-core/src/look-back/recorder.ts` |
| The look back itself, a workstream's, the one at every chat | `packages/server-core/src/look-back/` |
| The channels `lookBack:get`, `make`, `answer`, `undo`, `getWorkstream`, `getState`, `set`, and the push `changed` | `packages/server-core/src/handlers/rpc/look-back.ts` |
| Switch, setting and audit log in the cloud | `apps/cloud-runner/src/look-back.ts`, `apps/platform-api/src/cowork/look-back.ts` |
| The panel | `packages/app-ui/src/renderer/components/look-back/` |

It keeps two files named `look-back.json`: one beside the chat with its words and proposals, which goes when the chat is deleted, and one in the settings folder of the workspace with the last 2,000
decisions. A decision is written down with what it changes before anything is changed. A program that ends in between finishes it at its next start, once. A file
that cannot be read is never written over.
