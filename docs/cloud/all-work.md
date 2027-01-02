# All work: one list of every chat and thread

One list of the chats and threads of a person, on their computer and in every cloud workspace that they may open: what waits for them, what works, what finished. A question in words, a command and a call of a connected program are answered in the list. Nobody opens a workspace to see what happens in it.

Task CLI-8 (#2377). The switch is `cloud.handoff`, off by default ([kill switches](../runbooks/kill-switches.md#cloudhandoff)). Limits are in [limits.md](limits.md#the-list-of-all-work).

## What an entry is

One chat or one thread as it is now (`WorkEntry` in `packages/shared/src/all-work/types.ts`, `AllWorkEntry` in `packages/platform-client/src/schemas/all-work.ts`; a test holds them together): its title and workstream, its state, what it asks, what it does in this moment, its last words, repository, branch and pull request, what it cost, and since when it is as it is.

Whoever has the chat makes the entry, with the same code: the desktop app for the workspaces of its computer, the runner for its workspace (`packages/server-core/src/all-work`). It is read anew each time from the chats and the files of the threads, so nothing that was missed stays wrong.

| State | When |
| --- | --- |
| `waits` | It asks for something, in the middle of a turn or after one: an approval, a question, a plan, a sign-in, a budget, a thread that is blocked |
| `works` | A turn runs |
| `queued` | A thread that starts by itself, after another one or when there is room |
| `finished`, `failed`, `stopped` | Its last turn is over, and how it ended |

A thread that failed or stopped waits for a person too, until somebody runs it again, resolves it or snoozes it, as in the overview of its workstream. A chat of its own that failed only says so.

Not in the list: the chat of a thread or of a coordinator (the thread is there), a chat without a message, a part that another chat started (unless it asks something), workstreams that are archived, and the direct chats of the web app, which are in the browser only.

## What is answered in the list

What a person sees whole there: a question with up to four suggested answers or an answer in words, a command, and a call of a connected program with everything that it sends. The rest has **Open the thread**: an edit, a plan, a form with several questions, a sign-in, a folder, a budget, everything that is asked each time (deletions, protected paths), and whatever is too long to be shown whole.

Secrets are masked before an entry leaves the chat. A command that holds one is not shown as it is, so it can not be approved in the list.

What a chat or a thread had asked when its workspace stopped still waits in the list for seven days, and a thread's for as long as it waits. A question is answered there as ever: the answer wakes the workspace and is the next message of that
chat. Something to approve is opened in the chat, where the agent asks it again.

An answer counts once. It names the question that it answers: if somebody was first, or the chat asks for something else by now, it is `over` and changes nothing.

## From a workspace to the list

1. **The runner tells.** `WorkTeller` (`apps/cloud-runner/src/all-work.ts`) reads its entries a second after something happened and every 30 seconds in any case, compares them with what the platform took, and sends what differs to `POST /internal/v1/runner/work`, an entry always whole, at most 50 in a call.
2. **The platform keeps.** `work_entries` has one row for each entry, `work_lists` how far the runner told its list (`apps/platform-api/src/cowork/all-work/store.ts`).
3. **A person reads.** `GET /api/v1/orgs/:orgId/work` answers the entries of the workspaces that the person may open, at most 1,000, what waits and works first. With `after`, the `cursor` of the answer before, only what changed since. With `words` it searches, also what is too old for the list. `GET …/work/waiting` says how many wait for the person.

None of this wakes a workspace.

**Why not as runner events:** those are kept for 30 days and go to every program that follows them. A list needs the newest state only, and the words of a chat should not stay when the chat is gone.

### What happens when something breaks

- **A call is lost, or its answer is.** The runner does not know whether it arrived, so it tells the entries of that call again. Each call has a number (`n`) and names the last one that was answered (`after`). A call with a number that is not newer changes nothing.
- **The runner starts again.** It begins a new list. The entries of the old one stay until the new one is complete, so the list never flickers.
- **The platform's database is an older one.** It does not have the call that the runner names, answers `again`, and gets the whole list.
- **The workspace stops.** What was in the middle of a turn shows as stopped, also after the start until somebody writes to it, and waits for nobody, because the question goes with the turn. A thread that is blocked still waits, and the answer wakes its workspace. Until the runner told its new list after a start, the workspace counts as asleep.
- **A chat is deleted.** Its row loses its words at once and stays for an hour, so that open pages hear of it.
- **The mark of a reader is old** (50 minutes), or the person may open another set of workspaces than before: the answer is the whole list (`isWhole`).

`apps/platform-api/test/all-work.integration.ts` plays 30 minutes of work in three workspaces over a line that loses every fifth call or answer, with the runner's own code, and compares every entry at the end.

## An answer on its way

`POST /api/v1/orgs/:orgId/workspaces/:workspaceId/work/answer` checks the person's right in the workspace, then calls `allWork:answer` on its runner, which answers as the app does.

| What is asked | The right that it needs |
| --- | --- |
| In the middle of a turn: an approval, a question | Answer approvals (`cowork.approve`) |
| By a thread between two turns; the answer is its next message (`id` begins with `words:`) | Start threads (`cowork.threads.start`) |

What is over already is answered from the platform's own row, without waking the workspace. An answer that counts is in the audit log as `workspace.work_answered`: who, which chat or thread, and whether it was words, a yes or a no; never what was asked or said.

## The page

**All work** is at `/o/:orgSlug/agents/work` in the web app, with a way there and the number of what waits on Cowork's first page and in the side bar of a workspace. In the desktop app it is a row of the side bar, a page (`all-work`), two commands of the command palette and a link (`nexgilecode://all-work`). Both show the same component (`packages/app-ui/src/renderer/components/all-work/`).

- **Four groups:** what waits for me (the one that waited longest is first), what works, what finished today, and older. Whoever may only look at a workspace is asked for nothing: what waits there stands with what works.
- **A press** shows the entry beside the list, on a narrow screen instead of it. Enter, a double press or **Open the thread** opens it. The page comes back as it was left: the filter, the chosen entry, and what was typed for an answer.
- **`Ctrl+J`, on a Mac `⌘J`,** goes to the next one that waits, from every page, and into its first answer. In the desktop app it can be changed under Settings, Shortcuts.
- **The search** finds every word in what a row and its card say and in the name of the workspace, in the list at once and in the cloud also what is too old for it.
- **An answer that did not arrive** stays in its field with the reason and **Try again**. When somebody else was first, the person is told, and the typed words stay to be copied.

### Several organisations

The list has all of them, not only the one whose page is open. Each one is read by itself (`CloudWork` in `packages/shared/src/all-work/cloud.ts`): one that does not answer keeps what was read of it, its line says that this can be old, and the others go on. One that wants its people to sign in through its own provider says so and has a link to its page. Organisations without the switch are left out.

An open page asks every 5 seconds, of more than ten organisations each one less often, so that together they are asked at most twice a second; a page in the background, and every other page with the number, asks for that alone once a minute. An organisation that does not answer is asked less and less often, up to once a minute.

### On a computer

The main process of the desktop app has one list for all its windows (`AllWork` in `packages/server-core/src/all-work/service.ts`): the chats and threads of the workspaces of this computer, and those of the cloud account.

- It is there as soon as one organisation of the account has the switch on. Until then nothing reads the chats for it, and no menu names it.
- `<CONFIG_DIR>/all-work.json` has the names of those organisations and nothing else, so that the list is there after a start without a line. The entries of the cloud are in memory only.
- While no page shows the list, only the number is counted, for the side bar and the icon of the app.
- Opening an entry of the cloud adds its workspace to this computer when it is not there yet, as **Open a cloud workspace** does.
- Windows get the whole list once and then what changed (`allWork:changed`). One that missed a change reads the list again.

These channels are local (`packages/protocol/src/routing.ts`): a workspace in the cloud and its programs can not ask for the list of a computer.

## What is kept, and for how long

An entry stays for as long as its workspace has the chat. The last words go 30 days after the last change of the chat, on the runner and on the platform (`runner.control_cleanup`, daily). The rows of a deleted workspace go with the same job. No line of a log holds a word of an entry.

## Measured, and tested

On 31 December 2026, on the built web app with a database of the machine: 300 entries of 12 workspaces stood after 0.09 s in the median and 0.55 s at p95, 1,000 entries after 0.10 s and 0.17 s. A question of a workspace stood in the list of a desktop app 5.8 s after it was asked.

| Test | What it looks at |
|---|---|
| `apps/web/e2e/all-work.e2e.ts` | the page in all its states, with made-up entries; `@speed` measures it |
| `apps/web/e2e/all-work-runner.e2e.ts` | two real workspaces, one of them asleep (`NEXGILE_DEV_RUNNERS=provider`) |
| `apps/electron/e2e/all-work.e2e.ts`, `all-work-live.e2e.ts` | the desktop app with a made-up cloud, and with a real workspace |
| `apps/platform-api/test/all-work.integration.ts` | rights, tokens, lost calls, what is deleted and when |
