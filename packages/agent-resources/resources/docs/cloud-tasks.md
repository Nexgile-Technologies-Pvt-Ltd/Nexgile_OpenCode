# Tasks in Cloud

This page is for Nexgile Cloud. It says how to give the agent work in a workspace, follow it, answer it, stop it, and
get its pull requests.

**Screens on this page:** a workspace's **Workstreams**, a workstream's chat and its thread cards, a thread, **Review
changes**, the **Tasks board**, scheduled tasks, and the bell.

The screens are the desktop app's own, so what you know from the desktop app works here. What differs is that the work
happens in the cloud: it goes on while your tab is closed.

## Giving the agent work

- **In a workstream.** A workspace opens on the workstream of its main repository. Write what you want done in its
  chat and send it. Its coordinator plans the work and starts **threads**: each thread does one part, on a branch and a
  working copy of its own, and reports back.
- **In a chat.** A plain chat answers in place, as in the desktop app, for questions and small changes.
- **On the Tasks board.** A task on the board runs when you start it, and shows its runs.
- **On a schedule.** Ask for it ("every weekday at 9, check the open issues and summarise them"), or use `/schedule`.
  Scheduled tasks run in the cloud with nobody connected. The times are yours: nine o'clock is nine by the clock of the
  device on which you ask, and a task keeps its time zone when a colleague elsewhere changes it. The form that `/schedule` opens in a plain chat asks for an **Access Level**: a
  run in **Plan** only reads and reports, a run in **Auto** changes files.

## Following the work

Each thread has a card in its workstream, with its state:

| State | What it means |
|---|---|
| **Queued** | Waiting to start. |
| **Working** | Working. Its card shows the latest step. |
| **Needs you** | Waiting for you: a question, a request for more budget, or a failed setup. |
| **Finished** | It reported. Read the report on its card, or open the thread. |
| **Failed**, **Blocked** | Its card says why. |
| **Stopped** | Someone stopped it, it reached its budget, or the workstream was paused. The card says which. |

**Workstream status** shows every thread of a workstream in one table: its state, its pull request and what needs you.

You do not need to keep the tab open. The bell tells you when a thread needs you, fails or finishes, and by email for
the first two ([Notifications](./cloud-notifications.md)).

## A goal that is a number

Where your organisation has it, a workstream has the page **Goal** (the target in its header). There you say what should be reached, such as "the
build takes under 10 minutes", how it is measured (a command that prints a number, a check of the Git host, or a connected source), what must not
get worse, and what it may cost each week. Each day or week the app measures the number, and the coordinator chooses one or two threads that bring it
nearer. They start as the workstream's threads always do: by themselves, or after you said yes on their card.

- Only a person changes the goal, and only on that page. A message in the chat, an issue or a file does not.
- A value that changed what measures it, or that made something else worse, does not count. The page says so.
- The work ends when the goal is reached, when its last day is over, or after three rounds without a better number, with a report of what is needed.
  When the week's money is used, it goes on by itself on Monday.

## Answering a thread

Open the thread from its card and answer its question in its chat; it goes on from there. For a budget request, choose
**Approve** or **Deny** on its card.

## Stopping work

- **A thread:** **Stop** on its card. Its work so far stays on its branch.
- **A whole workstream:** pause it. Its coordinator and working threads stop, and nothing new starts until you press
  **Resume**.
- **A chat's answer:** the **Stop** button beside the message box.
- **A stopped thread:** **Resume** carries it on from where it stopped.

## Pull requests

A thread that changed code can open a pull request on GitHub; its card then links it with its state (draft, open,
merged or closed). Before that, **Review changes** shows what the thread changed, file by file. Review and merge the
pull request on GitHub as any other. The thread watches its pull request, so a review comment can wake the workspace
and reach the thread.

The thread's branch and pull request stay on GitHub even if the workspace is deleted.

**When it is green and still not merged**, its card says what it waits for: its turn in the merge queue of your main branch, or a rule of your
repository, such as conversations that have to be resolved or a check that never began. Where your branch has a merge queue, **Merge it** and
**Merge when ready** put the pull request into it. When the queue takes it out again, the workstream says why. Under **Merge when ready**
the thread then repairs what failed there.

**When your repository has checks of its own** before a commit or a push (Git hooks, such as husky or pre-commit), they run for the commits
of a thread too, and a thread does not go around them. The same checks run when you press **Commit** or **Push** under Source Control, where you can
stop them and read what they wrote. When a check says no to **Update from base**, nothing is merged, and the thread is asked to repair what
the check names.

**When your Git host has a rule for the names of branches**, say under **Workstream settings**, **Environment**, **Names of branches** how new
threads call theirs: `feature/{ticket}-{title}` gives `feature/ABC-123-take-the-voucher-off`, with the ticket that the thread is about.
Without it the host refuses the first push of each thread. The thread then reads the rule in what the host says, gives its branch another
name and pushes again, and a line in the workstream's chat says so. Its pull request stays its own under every name. What else your
host refuses, such as the message of a commit or a file that is too large, the thread reads in the same way and repairs in its commits.

**After the merge** the thread is resolved. Write to it again when you want more: it is open again, brings the newest main branch into its
own, and its new work goes into a second pull request. A pull request that is merged takes no more commits. The same happens when
somebody merges while the thread still works: it stays open until its turn is over, and what came after the merge gets a pull request of
its own. When you **closed** a pull request without merging it, the thread opens no other one by itself. Ask it for one, or press
**Create PR** on its card.

**Push to its branch yourself** when a small change is quicker by hand, or take over a suggestion on the page of the pull request. The next
turn of the thread starts with your commits in its folder, and the thread hears what they are. The same holds when you rebase the
branch and push it by force: the thread goes on from the new state, and its own state from before is kept in the repository of its
workspace. When it has work that it did not push yet, nothing is moved: it is told to bring your commits in first.

## What is different in Cloud

- **The work goes on without you.** Closing the tab stops nothing. A workspace with work in progress does not stop for
  being idle.
- **A workspace that stopped resumes its threads.** When a workspace stops while a thread works (for example after a
  restart), the thread carries on by itself when the workspace starts again, at most 3 times a day. After that it
  waits for you to press **Resume**, so a thread that keeps being cut off does not run up costs.
- **One turn of the agent runs at most 4 hours.** A longer one is stopped with "This task was stopped at the 240-minute
  limit for one task in Nexgile Cloud." Send a message to continue from there.
- **A scheduled time that passed up to an hour ago still runs, once,** when the workspace starts too late for it. Older
  times are left out, so a workspace that was off for a day does not run a burst of old tasks. The runs of the task say
  how many times were left out.
- **Copy wake link** (which starts a thread from a script on your computer) and **Open trace** (which opens a recording
  in a viewer on your computer) belong to the desktop app. **Apply to my folder** applies a thread's work to the
  workspace's own checkout in the cloud.

## When something goes wrong

| What you see | What to do |
|---|---|
| A thread stays **Needs you** | Open it and answer its question, or approve or deny its budget. |
| "Stopped at its budget" | Raise the budget, or tell it how to go on. |
| "Daily cap reached: no new thread starts until midnight", or until the time at which the day of the workspace ends by your clock | Wait, or raise the cap in **Settings → Workstreams → Daily cap**. |
| "The workstream has reached its cost limit" | Raise or remove the limit in the workstream's settings. |
| "Waiting for the provider limit to reset" | Your AI provider's rate limit was reached; the thread goes on by itself. |
| Errors from the AI provider | [AI connections](./cloud-ai-connections.md#when-something-goes-wrong) |
| A thread stopped and does not go on by itself | Press **Resume** on its card. If it keeps stopping, write to support with the workspace's name and the time. |
| A scheduled task did not run | Check its time and time zone in **Scheduled tasks**. Its runs say when a time was left out, and why. If that happens again, write to support. |
| Nothing new starts, and the chat takes no message | The workstream is paused. Press **Resume**. |
| "This feature is turned off for now." | We turned it off for a while, usually during an incident. The status page in the Help menu says more. |

For anything else, [Get help with Cloud](./cloud-help.md).
