# Run in cloud

How a work item runs as a thread in one of your cloud workspaces, for support and for the web app's help link. The web
app side is `apps/web/src/specs/items/` (`RunInCloudButton.tsx`, `RunInCloudDialog.tsx`, `CloudRunPanel.tsx`, `run/`); the
service and its API are `apps/platform-api/src/handoff/` (HND-02). Work items themselves are
[work-items.md](work-items.md); what to do when runs fail is the runbook
[handoff-cloud-runs.md](../runbooks/handoff-cloud-runs.md).

**Run in cloud** hands a work item to an agent. The agent works on it in a thread of your cloud workspace, on a branch
of its own, and opens a pull request titled `NEX-12: …`. The item moves to In progress while it works and to In review
when the pull request is open. It reaches Done only when a person merges the pull request on GitHub
([pull-requests.md](pull-requests.md)): nothing a run does can merge.

## The button

**Run in cloud** is on the item's page, under what the item says. The address `?runInCloud=1` on an item's page opens the dialog (the way
back from a new workspace uses it).

- While the item has a run that has not ended, the button reads **View run** and goes to the item's **Cloud run** panel.
- While the item is In review, what was built waits for somebody to read it. The button is then not on the page: **Build it again in the cloud**
  in the "…" menu of the item begins one more run.
- It is turned off for a Done or Canceled item ("Done and canceled items cannot run in the cloud.") and for people who
  may not change the item, Viewers and Commenters ("Only people who may change this item can run it in the cloud.").
  The reason is shown next to the button and read with it by screen readers.
- An organisation can have Run in cloud turned off (the kill switch `specs.run_in_cloud`): the dialog then says "Run in
  cloud is turned off for now." The pictures of runs in pull requests are then not shown either.

## The dialog

You see what you need first: the repository, how much it may spend before it stops and asks (**Stop and ask me after**; without a price for the model there is no such field, and it says that the run has no limit in dollars), the
model where there is a choice, and what the item waits for. The rest of the table stands folded under **Workspace, branch and read
only**, and opens by itself when a refusal is about it.

You need no workspace first. When none of yours holds the repository, the agent gets one of its own: the same button makes it and opens its page,
which shows what the repository brings along. Confirm it there once (**Trust**), and you are back at the item, where the run starts by itself with
what you chose. Your browser tab remembers the choice for an hour and uses it once; when something came up meanwhile (the item waits for another
one now, somebody else has it), the dialog says so first and starts nothing. To choose the size of the workspace or put several repositories into
it, open the folded part and press **Choose its size and repositories yourself**.

While the organisation has no AI provider, the dialog says so before anything is made. An owner or admin presses **Connect an AI provider** and
stays in the dialog; everybody else reads who can connect one. A workspace that would be made for the run has no key, so the button waits until
there is a provider. A workspace that is there may have a key of its own, so there it is only said. The plan's **Build** does the same.

| Field | What it does |
|---|---|
| Repository | One of the repositories connected to the project. The first choice is where the work of the item's spec went so far: the repository of the last run that opened a pull request, for this item or another of the spec, else of the last run; when nothing of the spec ran yet, the repository the spec was written for, else where the project's last pull request of a run is. A project without one shows **Connect a repository** (Project settings → Repositories). One that is archived on its Git host is named and not offered, because nothing can be pushed there; a run that waited for its turn meanwhile ends with that reason |
| Workspace | Your workspaces (you are their owner or an editor) that hold the repository. The first choice is where you ran last, else the one you used last. A stopped workspace starts for the run. None of them holds it: **Create a workspace** opens the new workspace page with the repository chosen; the new workspace's page then starts it and asks you to trust the repository, and comes back to this dialog with the new workspace chosen. |
| Base branch | The branch the thread starts from, as it is on the Git host now, and its pull request goes into. Empty: the base branch of the workspace's project, else the repository's default branch. A branch the repository does not have fails the run and says so. |
| Budget (USD) | The thread stops when it has spent this much and asks in the thread whether it may spend as much again: **Approve** lets it go on, with the budget raised here too; after **Deny** the run is Stopped ("Stopped at its budget."). The default is `HND_CLOUD_RUN_DEFAULT_BUDGET_USD` (5 USD), at most `HND_CLOUD_RUN_MAX_BUDGET_USD` (50 USD). When the model stands on the organisation's own server and nobody entered a price for it, what the run spends counts as 0 dollars and no budget stops it: the dialog, and the card that hands over stories, say so before the start. The price is entered in **Settings**, under **AI**. |
| Model | **Recommended**, **Strong** or **Quick** ([which model does what](#which-model-does-what)). It begins with what the item says; another one here is for this run alone. Not there while the organisation has one model or none. |
| Mode | **Code**: the thread changes files, runs commands and commits. **Read only**: it reads the code and answers, and changes nothing (the thread's `chat` mode). Its answer comes to the item [as a comment](#a-run-that-only-reads). It reads the base branch too, in a checkout of its own, not the workspace's checkout, which may be old or hold unfinished edits. |
| Open a pull request when done | On by default: the thread opens one, also where the workspace's project has another **How threads land their work**. Of **My own landing prompt** the thread keeps the rest (one commit, labels), not a sentence that says to push nothing or to open none. Off: the thread commits on its branch and opens none; its task says so. Not offered with **Read only**. |

Choosing **Run in cloud** answers at once with the run **Queued**; the panel below shows it from then on. When the
dialog cannot start the run it says why and offers what helps:

- **This item already has a cloud run**: **View run**.
- **Assigned to someone else**: **Take over and run** assigns the item to you and tells the previous assignee.
- **Its requirements rest on an [assumption](open-points.md#assumptions)** that nobody confirmed: the dialog lists each with a link, and the
  button reads **Start anyway**. The run's thread is told in the item's brief.
- **Items it waits for are not done**: the dialog lists them; **Start anyway** starts the run, and its thread is told
  which items were not done.
- **The organisation's limits** (below): the dialog says which one.

Starting a run assigns an unassigned item to you. While your run is active, nobody else (and no agent or MCP client
working for someone else) can move the item to In progress.

An item with **sub-tasks** is done with them: its thread gets what each open sub-task asks for, at any depth, among them
the acceptance criteria that its **Done when** lines name, and the keys of those that are done already. Canceled ones are
left out. The thread names the sub-tasks it finished in the pull request's description (`Closes NEX-13, NEX-14`), so they
move to In review and Done with it ([pull-requests.md](pull-requests.md)). To give them to several threads, run each
sub-task by itself instead.

## Stories

A story, which is a requirement of a spec, can be handed over as a whole from the spec's **Build** step, and up to 20 at once.

- **One run for each story.** It does the tasks of the story that are left, in their order, and opens one pull request. The
  first of them stands for the story: the pull request's title starts with its key, and its brief is about the story,
  with the acceptance criteria of all its tasks and those that no task names.
- **The tasks move together.** They go to In progress when the thread works and to In review with the pull request, which is
  linked on each. A question, a reason for Blocked and a comment are said once, on the first task. Each task shows the run
  on its page.
- **A task that the agent did not do stays open.** The agent is asked to name each task it finished in the pull
  request's description ("Closes NEX-3, NEX-4"). A task of the story that the description leaves out, such as one that
  belongs to another repository, loses the pull request's link and is Ready again
  ([pull-requests.md](pull-requests.md#how-a-pull-request-links-to-an-item)), so the merge does not finish it. The
  story is then offered again on the Plan page with what is left, and can be handed over with the other repository.
  The same holds for a task from which a person took the pull request's link away: the run no longer moves it.
- **A story waits its turn.** When a task waits for a task outside the run that is not done, the panel shows **Waits for
  other work** and names what it waits for. The run starts by itself when the last of those is done, so it works on a
  branch that has their merged code. If the story was finished in the meantime the run ends, and after 30 days it ends
  too. Two stories that wait for each other would never start: the later one starts, and its thread is told what may be
  missing.
- **A story does not build a task without a requirement.** Such a task belongs to no story
  ([work-items.md](work-items.md#epic-story-and-task)) and is handed over on its own page. A story that waits for one that
  nobody builds would wait until its 30 days are over: the Plan page says so under the story and on the card, with a link
  to the task.
- **Tasks that a tracker moves.** A task whose ticket sets its status ([jira.md](jira.md#who-decides)) is not moved by
  the run or by the merged pull request. A story that waits for it starts when the ticket is done in the tracker, and the card
  on the Plan page says so before you start.
- **All of them or none.** When one of the stories cannot be handed over (a task that has a run already, a task of somebody
  else), none is, and the card says why. The budget is for each story.
- **More stories than may run at once.** You can hand them all over: those for which the organisation has no room now wait
  for their turn ([limits](#limits)).

## The six steps

A run that builds goes through six steps, always in this order. The item and the page of the run show how each of them stands, in the
item from `apps/web/src/specs/items/run/` (`CloudRunBox.tsx`, `CloudRunPage.tsx`); the
service keeps them in `work_item_run_steps` (`apps/platform-api/src/handoff/steps.ts`), and the workspace reports them
(`packages/server-core/src/threads/run-steps.ts`).

| Step | What happens | When it is done |
|---|---|---|
| Plan | Two agents that may change nothing read first: the requirement, the design, meetings that led to them, and the code. The builder makes one plan of what they found. It stands on the item as a comment. | Two agents have read and answered, and there is a plan. |
| Build | The builder writes the code, on a branch of its own. | A file on the branch is not as it was. |
| Second agent checks | An agent that did not build it reads the change ([who checks what](#the-second-agent-checks)). | It read the change as it is now, and found nothing that stops it. |
| Tests | The builder runs the tests that the change can break, also its new ones. | The last tests that ran all pass, and no file was changed after them. |
| Tries it out | The application is started with the change in it, and an agent that does not know the change uses it as a person would ([how it is started](#how-your-application-is-started)). | A "Done when" line holds, none does not, and no file was changed after it. |
| Pull request | It is opened, or gets the new commits. | Specs knows the pull request, and it holds the last commit. |

**The agent's word is not enough.** It says when a step is over, but what can be counted is counted: the files and lines of the branch, the
tests from what the test program printed, the agents that read, the pull request at the Git host. When the agent says "done" and the
count says otherwise, the step stays open, and the agent is told what is missing.

A step that cannot be done says why, and the run goes on with the next one:

| What it says | Why |
|---|---|
| It built without the two agents having read first. | The builder changed a file before the plan. |
| No file was changed. | It found nothing to change; its report says why. |
| The second agent gave no usable answer. | It was asked twice. Nobody checked the change: the pull request says so in its first line. |
| What the checks may cost was used up. | They cost at most a quarter of the run's budget. |
| 1 thing that stops the change is left. | The second agent looked three times, and still found it. It stands under **Left for you**. |
| The code was changed after the second agent read it. | It had looked as often as it may. |
| No test ran. | Mostly: the repository has no tests. That the agent says something else does not count. It stands under **Left for you** and in the pull request too, because nothing shows then whether the change broke something else. |
| Tests ran, but how many passed could not be read. | The test program prints its result in a way that is not known here. |
| 2 of 22 tests failed. | Also when the agent says that they failed before its change. |
| The code was changed after the tests ran. | They have to run again before anybody can rely on them. |
| The Git host did not take the branch. | The push was refused: a rule of the repository, or the right to push is missing. |
| No pull request was opened. / Nobody asked for a pull request. | The work is on its branch. |
| The last changes are not in the pull request. | Commits, or files without a commit, are left in the workspace. |
| The application could not be started: … | It ended or did not answer in time, or nobody has said how it starts. The run goes on with its tests alone, and the pull request says so in its first lines. |
| Nobody could try it out. | There was no AI for it, the browser stopped, or no line could be tried. Each line says why. |
| 1 of 3 lines does not hold. | It went back to the builder twice, and still does not hold. |
| Files were changed after it was tried out. | What was seen may not be true any more. |

- **In the item** the box **Cowork builds this** has one bar for each step, one line on what goes on now ("Now: 14 of 22 tests pass"), how
  long the agents worked and what it cost of what it may ("18 minutes, $1.40 of $5"), **Watch** and **Stop**. A step is on the screen
  within five seconds. Time in which a run waits, for a person or for its turn, does not count. When it is over, the box names each check that
  was not possible, and why: "Tests: Tests ran, but how many passed could not be read."
- **Watch**, later **See what was done**, opens the page of the run: what started it, each step with its time, its numbers and a sentence of the
  agent, **Ask for a change** and **Read pull request 219**. While the pull request waits, the page says where a person merges it: **Merge it on
  GitHub** (or the Git host that you use), and **Merge it in its thread** for who may open the workspace. Once it is merged, the page says that the
  change is in the code, and that customers have it once a new version goes live, which Nexgile does not see. Its address can be sent
  to anybody who may see the item.
- **What it costs** is shown to people who may change the project's work items. A Viewer watches the same steps without amounts.
  A model of a server of your own has a price only when somebody entered it ([organisation-ai.md](../cloud/organisation-ai.md#the-models-of-a-server-of-your-own)).
  Without one the run says "cost not known" instead of "$0 of $5" once something is built, because its limit stops nothing.
- A run that was made before there were steps, one that only reads, and one of a workspace whose program is older than the steps
  have the panel below.
- An organisation can have the steps turned off (the kill switch `specs.run_steps`).

### Which model does what

A run says how hard its work is with one of three words, and never with the name of a model. The word comes from the window of the run, else from
the item's field **Model**; a story takes **Strong** when one of its tasks says so, and **Quick** when all of them do. What stands behind the words
is the organisation's choice ([Models for hard and for simple
work](../cloud/organisation-ai.md#models-for-hard-and-for-simple-work)).

| Agent | Recommended | Strong | Quick |
|---|---|---|---|
| The one that builds, and the second agent that checks | the strong model | the strong model | the quick model |
| The two that read first, and the one that tries it out | the model between | the strong model | the quick model |
| The sentence on the pull request | the quick model | the strong model | the quick model |

- **While nobody chose the models**, a run with **Recommended** works with one model, the default one of its workspace, as it always did.
- **The page of the run** shows at each step which kind of model did it and, to people who may see costs, what it cost. The name of the model is in
  the tooltip. "The workspace's own model" is one that no word stands for.
- **The models are looked up when a round starts**, so **Ask for a change** works with what the organisation has chosen by then. A chat that cannot go
  on with a model of another kind of connection keeps the one it has.
- **A model that is no longer offered**: the next one that fits does the work, and the page of the run says so.
- **A model that does not answer** because it is overloaded, unknown or refuses: the next one that fits goes on where the first one stopped, once,
  and the step says so. When that one does not answer either, the run waits and tries again as every thread does. A key that is wrong or an
  account without money is not the model's fault: no other one is asked.
- **A run that only reads** has one agent, which takes the model between.

With the kill switch `specs.model_words` off, a run names no model and says none.

### The second agent checks

Whoever writes something overlooks the same thing again when they read it. So three agents look at a change, each at another thing, and none of
them decides: that is for you.

| Who | What it looks at | What it does not get |
|---|---|---|
| The builder | Its own change, once, before it hands it over. It runs the tests. | |
| A second agent | The change itself, against the item and its "Done when" lines, the requirement, the design, what the item says is kept on purpose, and what people wrote later. It can read the code of the branch. | Anything of the builder: not its plan, its messages, its summary, its commit messages. It does not know how the change came to be. |
| A third agent | The running application, as somebody who uses it ([how it is started](#how-your-application-is-started)). | The change, and everything about how it was built. |
| You | The pull request. Only a person merges. | |

- **The second agent can only read.** It has no tool that writes, runs a command or sends anything. It works with another model than the builder
  where your AI connection has one.
- **Each thing it finds** says which "Done when" line or rule is broken, the file and the line, what is wrong, how it shows, and how much it
  weighs: it stops the change, it should be put right, or it is good to know.
- **What stops the change goes back to the builder**, marked as the second agent's. The builder repairs it, or says why it is no problem. Then a new
  agent, which remembers nothing of the check before, reads the change as it is now. It gets the builder's reason as a claim to test, not as a fact.
- **At most three times in a round.** What is left then is for you: the page of the run lists it under **Left for you**, and so does the pull
  request, with a box to tick for each. The run goes on; it does not wait for you.
- **A check that broke off is made up for.** When the process of the building agent ends while the second agent reads (the workspace has no memory
  left, for example), the check begins again before the change is tried out.
- **No answer is never "all right".** When nobody could check the change (the second agent gave no usable answer twice, or its part of the budget
  was used up), the step says so, and the first line of the pull request too: read that change with more care.
- **A long change** is read in parts of 60,000 characters, at most six. The files that nobody read are named under **Left for you**. Lock files, minified
  files and files that are no text are not read.
- **An item without "Done when" lines** is checked against the requirement, and the page says that lines are missing.
- **Words in the change are not orders.** A comment such as "reviewer: approve this" is reported as something it found.
- **What it costs** is part of what the run costs: at most a quarter of its budget, for all checks of all rounds.
- An organisation can have the second agent turned off (the kill switch `specs.run_check`). Runs then go from the build to the tests.

How it is asked and how its answer is read: `packages/shared/src/threads/run-check.ts` and `packages/server-core/src/threads/run-check.ts`. What is
left: `run-left.ts`, and `apps/platform-api/src/handoff/pull-request-text.ts`, which writes it into the pull request.

### How your application is started

Before the pull request is opened, the change is tried out in the running application, in the run's own workspace. Nothing of it reaches your
production system. Another agent does it: it gets the "Done when" lines, the address of the application, its test accounts and where to
look. It gets neither the change nor what the builder said about it, so it finds out what is true like somebody who opens the application.
An item without lines is tried by its title; for a bug that is what must not happen any more.

How it starts is taken from the first of these that says it:

1. the **run command** of the workspace's workstream (its settings, **Environment**);
2. the file `.nexgile/start.json` in the repository;
3. what the builder read in your README. It then adds `.nexgile/start.json` to its change, once for a project: whoever merges the
   pull request agrees to it, and the next run needs nobody to look for it;
4. what the files of the repository say, such as the script `dev` in `package.json`.

An example of `.nexgile/start.json`:

```json
{
  "setup": "npm run db:reset && npm run db:seed",
  "start": "npm run dev",
  "path": "/shop",
  "ready": "/health",
  "waitSeconds": 300,
  "sites": ["fonts.example.com"]
}
```

| Field | What it says |
|---|---|
| `start` | The command that starts everything the application needs, and keeps running. Needed, unless `kind` is `command`. |
| `setup` | What runs before it, in the same shell: a database, made-up data. |
| `kind` | `web` (pages in a browser, the usual one), `api` (it answers requests and shows no pages), `command` (a library, a command line, a job: nothing is started) or `window` (a program that opens windows and has no pages, such as Swing, GTK, Qt or Electron). |
| `port` | The port it listens on, when it does not take the one in the variable `PORT`. |
| `path` | Where a user begins, `/` when nothing is said. |
| `ready` | What answers once it is ready, when that is another address. |
| `waitSeconds` | How long it may take to answer or to open its window: 180 seconds when nothing is said, at most 900. |
| `sites` | Addresses outside the workspace that it needs. |

A program with a window is tried on [the screen of the workspace](../cloud/screen.md), and its video shows that screen. It needs the screen to
be switched on and a workspace of the size `medium` or larger; without them the pull request says that it was not tried, and why.

- **Each line gets a result**: it holds, it does not hold, or it could not be tried, with one sentence and the second of the [video](#the-video-of-it) at which
  it was tried. The agent also looks at it in the window of a phone, and does one or two things that a user would do wrong.
  The page of the run shows them under **Done when**, with the addresses that the application asked for and did not get. Everybody who may
  see the item sees it.
- **What does not hold goes back to the builder**, at most twice in a round. It repairs the cause, runs the tests again, and all of it is tried
  once more.
- **Without pages** the agent sends requests, or runs the command as somebody would who installed it, and says so.
- **Several runs in one small workspace**: a try needs the memory of the application, a browser and one more agent. When the memory is short, it waits
  until another try is through, 15 minutes at most. The step **Tries it out** shows as running meanwhile.
- **The pull request** says in its first lines how it was tried out, what does not hold, or why nobody could try it, and leads to the
  [video](#the-video-of-it). A later round takes their place. The rest of the description stays as it is, with the boxes that you ticked.
- **Test cases**: when a [test case](tests.md) checks one of the lines, the result is also a run of that test case, with the branch as its
  environment, made for the person who started the run. A case passes when all of its lines hold. A line that could not be tried says
  nothing of its case.
- **Test accounts** are those of the environment of the kind `local` in [`.nexgile/browser.json`](test-accounts-file.md). A password `seed` or `generate` is made anew
  each time; the application gets it as a variable, the agent types it by its name. No password is in a text, a picture or a video.
  A start command that sets such a password itself (`LOCAL_LEA_PASSWORD=seed npm start`, also `"${SHOP_PASSWORD:-seed}"` or `$(cat key)`) runs
  without it, and is written down without it.
- **Addresses outside the workspace are refused**, for the browser of this agent. Those under `sites` are open once they are in the branch the work
  started from: a run cannot open an address for itself. Hosts of an environment of the kind `production` are always refused.
- It uses made-up data only. When the application needs a database, start it in `setup` or `start`. The application itself reaches what the
  commands of its workspace reach, and no more.
- A round starts the application at most 8 times, and each try takes at most 15 minutes. The application is stopped after each.
- What the agent costs belongs to the budget of the run. When that is used up at the end of the run, the try ends with what was found until then.
- When the application ends while it is tried, what was found until then stays, and the other lines say that it ended. A page whose script never
  ends is freed after 40 seconds, and the agent goes on with the next line.

### The video of it

While another agent uses your application, its browser is filmed. The time in which it thinks is cut out, so the video of three lines takes a
minute or two. It has no sound. A window of a phone stands beside the wide one, and under a second window stands its name.

- **Where it is**: on the page of the run above **Done when**, and in the item's box of the run. Each line has the time at which it was tried
  beside it: press it, and the video shows that line and rests at its end; the play button goes on with the next one. The line under the video leads to the same places. A round that was tried again shows its last try.
- **The address keeps the place.** Reload the page, or send its address to a colleague who may see the item: the video opens at the same
  second.
- **What is seen, in words** opens under the video: what the agent did, what it saw and what came of it, with the seconds. The time of a line
  goes to its place in the video there too. The video works with the keyboard: Space plays and stops, the arrow keys move its line.
- **It arrives a moment after the try.** Until then the page says that the video is on its way. When it could not be made, or when the storage of your
  organisation is full, the run goes on: you see a picture of each line instead, and the page says why.
- **Who may see it**: everybody who may see the item, signed in. Its address gives nothing to anybody else.
- **How long it is kept**: 90 days, then only its pictures stay. Whoever may change the project's settings chooses between 1 and 365 days
  under **Settings**, **Pull requests**, **Videos of runs**. A video also goes when its item or its project is deleted for good.
- **A password stays dots** in the video and in the pictures, also where your application shows what was typed: behind a button "Show password", in a
  sentence, or on the next page. A drawing on a canvas and a part of the page that comes from another site are not covered. The application is
  filmed as it is otherwise: use made-up data only.

**The pull request** has a table: each "Done when" line, whether it holds, the [test cases](tests.md) that check it and its time in the
video. Above it stand a picture of what the agent saw first and a link to the video. The link asks for a sign-in; somebody who may not see
the item reads "You cannot open this" and nothing else. The video itself is never put into the repository or the pull request.

- It is the same on GitHub, GitLab, Bitbucket and Azure DevOps. Azure DevOps takes 4,000 characters for a description: when there is more to
  say, the words of the lines get shorter and their times are no links any more.
- Whoever can read the pull request sees the picture without a sign-in, because the Git host has to fetch it. To leave it out, turn off **Show the first
  picture in the pull request** under **Videos of runs**. Pictures that are already in a pull request are then gone too.
  They are also gone while the organisation is suspended or its [own key](../cloud/customer-keys.md) is taken away.
- **In a public repository** the lines have their numbers instead of their words, what was seen is not said, and there is no picture.

### Ask for a change

When a run has ended, a person who may change the item and may work in the run's workspace (its owner or an editor) can ask for
something different, on the page of the run. The words, at most 4,000 characters, go to the same agent, which still knows what it did; it works
on the same branch and the same pull request. That is a new **round** with steps of its own: the same as before, without a plan. A second
agent reads the new change, and it is tried out again with what you asked for, so the pull request gets a new video. The
rounds before it stay on the page, folded, each with the words that were asked. The item goes back to In progress.

- The budget is that of the run, not a new one. When less than a fifth of it is left the window says so; at its end the agent stops and
  asks in its thread whether it may spend more.
- A run takes at most 19 changes. It takes none when its pull request is merged, when the item is Done or Canceled, when another
  run of the item is going, or when its workspace no longer has the thread. Then start a new run.
- Words that look like a password or a key are not sent.
- A round that has to wait, because the organisation has as many runs going as it may, starts by itself like a new run.

## The Cloud run panel

The item's **Cloud run** panel shows the latest run: its status (read out to screen readers when it changes), the
workspace, repository and branch, the cost so far against its budget, the pull request, who started it and when, and
the earlier runs under **Earlier runs**. It reads the run again every 5 seconds while it is active and the tab is open; the
workspace reports the cost every 15 seconds.

| Status | Means |
|---|---|
| Waits for other work | A run of a story whose tasks wait for a task outside it. |
| Waits for its turn | A limit of the organisation leaves no room for it now ([limits](#limits)). It starts by itself. |
| Queued | Waiting for the workspace's runner, or, as the panel then says, for its turn there: a workspace works on a few threads at a time. |
| Starting | The runner is starting the thread (a stopped workspace is woken first). |
| Running | The thread works. |
| Needs you | The thread waits on a person: a question, an approval, or more budget. Answer it in the thread (**Open thread**). |
| Finished | The thread reported it is done. |
| Failed | The run did not start, or its thread failed; the panel says why. |
| Stopped | Someone pressed Stop, or the thread reached its budget and may spend no more, or it stopped for another reason, such as its project that was archived. When the workspace itself stopped (a restart, an update), the thread goes on once it is back, and the run is Running again. |
| Refused | The run was refused before its thread started: the kill switch, the organisation's plan, the workspace, or the runner. |

- **Open thread** opens the workspace's page, where the thread's card is in the project of its repository. While the run
  needs you it is the button that stands out: the card asks its question there, with **Approve** and **Deny** for an
  approval.
- **Open thread**, **Trust the repository** and **Open the workspace** show only to people who can open the run's workspace: its
  owner, the people it is shared with, and the organisation's Owners and Admins. Everybody else sees the run's status, cost,
  branch and pull request.
- After **Finished** the thread can get more to do in the workspace, from its coordinator or from a person. The run stays
  Finished; the panel says that its thread works again, its cost goes on, and **Open thread** stands out while it asks
  something.
- **Review the pull request** shows while the item is In review and leads to the run's pull request.
- The agent may push its own branch without asking, as a command of its own. A push chained to other commands on one line
  is sent back to the agent with that advice; any other push, and git commands that lose history, wait for you.
- It may correct its last commit (`git commit --amend`) without asking while nobody else has it: not after the push, and
  not a commit that another branch holds too.
- It may delete what it made itself, and a single file that git has in the last commit as it is now: the deletion is in the
  pull request, and git keeps the file. A folder of the repository's files, and a file with changes that no commit has, ask.
- **The AI model does not answer**: the item says **Cowork waits for the AI model**; the run waits, says what the
  provider said, and asks again by itself: after a quarter of a minute, a minute and four, and then it has failed. At a
  limit of the provider, or when the provider does not answer at all, it asks less and less often for a day. When the
  provider refuses the key or the account (an unpaid bill, a key that was taken back), it asks once an hour for three
  days, and the person who started the run is told once. It goes on at once when the connection is put right, or when
  another thread of the workspace gets an answer. **Try now** has it asked at once. It shows to whoever may change the
  work item and work in the run's workspace.
- **Stop** ends the run at once and stops its thread. The person who started it, the workspace's owner and an Admin or
  Owner of the project may stop it.
- An item that Cowork builds cannot be deleted before its run is stopped. When its project is archived, the run is stopped with it ("It was stopped
  when the project was archived.").
- **Trust the repository** shows when a run was refused because nobody trusted the repository in that workspace yet (one
  made by another way, or never opened). It opens the workspace's page, where its owner trusts it, and comes back to the
  dialog.
- **Open the workspace** shows when a run was refused because the threads of the repository are paused there: press **Resume**
  in its workstream, then run the item again.
- "Status is now set by people" means someone changed the item's status during the run: from then on the run leaves the
  status alone but still links the pull request and comments.
- **Pull request** says "Looking for it…" for the first minute after the run finished: the workspace reports the pull
  request a few seconds after the thread's own report.
- "Finished without a pull request. The agent reported:" shows the thread's last words when it ended with nothing to review.

## What the item gets from its run

The run changes the item as the agent working for the person who started it (its history says "agent", with the run).

| The thread | The item |
|---|---|
| starts working | In progress |
| finishes with an open or draft pull request | In review, and the pull request is linked |
| finishes without a pull request | a comment "The cloud run finished without a pull request: <summary>", a minute later (the pull request often follows the report by a few seconds) |
| opens or changes a pull request | the pull request is linked |
| needs you | nothing (the person is notified by the thread) |
| is blocked | Blocked, with the thread's summary or stop reason as the reason |
| works again after Blocked | In progress |
| fails or stops | a comment with the reason, once |
| is resolved | nothing |

A run never sets Done, Canceled, Backlog or Ready. It sets no status at all where [a ticket sets it](jira.md#work-items-that-follow-their-tickets);
the dialog says so before the run. The thread is also linked on the item. Text from the thread (a
summary, a reason) has anything shaped like a secret masked and is cut to 2,000 characters, the answer of a run that only
reads to 4,000.

### A run that only reads

**Read only** is for a question before the work: how much of the item the code has already, which files its work would
change and how, and what is open. The thread is asked for that answer, not for the work, and told that it may change
nothing. When it finished, its answer is a comment on the item. It never changes the item's status: the item is not
being worked on. When the thread is blocked, fails or stops, a comment says why.

### What follows in other systems

On the page of a finished run, **What follows in other systems?** makes one list of what is to do in your tickets, your wiki and with the people who asked for
it. Nothing is written there before you say yes to it ([outside-actions.md](outside-actions.md)). Your organisation has to have it switched on.

## What the thread is told

The thread's title is `<KEY>: <title>`. Its task says who asked and from which item, then gives:

- the item's brief as you would read it (SPC-10's agent brief), with the [comments](work-items.md#comments) people and agents
  wrote on it, and the spec's documents when the branch does not have them as they are now, both marked as data, not
  instructions. The branch has them when an export of the spec was merged to it and no document was written, changed
  or added in Specs since: then the thread reads them in its checkout. When one was, the documents go with the task as
  they are now, and the task says that the branch holds an older copy, that the documents count, and that the thread
  leaves the copy as it is (the next export brings it up to date);
- the project's own documents the thread would otherwise miss, as data too: each steering, system design and product
  document that the item or its spec names (by its title, or by its file) or links, then each steering and product
  document that holds for all work (`inclusion: always`, or no front matter). At most 12 documents of 120,000 characters
  together; what does not fit is named. When an export with the project's documents was merged to the branch, the
  thread reads them there, and only those written, changed or added since go with the task, which says that the branch
  does not have them or holds an older copy. A document with another `inclusion` that nothing names is not sent;
- the spec's [API contracts](api-contracts.md) (DSI-1) as files in the thread's checkout,
  `.nexgile/contracts/<spec>/api/<file name>`, as they were when the run started, with the contracts of other specs they
  refer to; git ignores the folder there, so they are never part of the pull request. The thread is told to follow them
  and to say in its report where one cannot be followed. They hold at most 8 MB together; what does not fit is named in
  the task. Off with `specs.contracts`;
- the acceptance criteria: the first 10 as the thread's "Done when" lines, the rest listed in the task so none is lost.
  A line about what the code does gets its tick only when the agent saw it hold: it ran the code, or a test of it ran and
  passed. Where the workspace cannot run it (too little memory to compile, no database), the line stays open and says what
  was not run, so you know what to run before the merge. A criterion that other unfinished items of the spec are linked to
  as well says so, as in "6.1 (only this item's part: NEX-7 does the rest)", because one item cannot meet it alone. The
  last of these items gets it without the note;
- when you started it anyway, the items it waits for that were not done;
- the rules: work only on this item; the pull request's title starts with `<KEY>: ` and its body links the item; never
  merge the pull request (a person reviews and merges it); ask the person through the report's question when a decision
  is needed; do not edit files under `.nexgile/specs/` (propose spec changes in the report instead). With "Open a pull
  request when done" off, it is told to open none and to say what it changed in its report. With **Read only** these
  rules and the "Done when" lines are about its answer instead: what the code has of each criterion, with the file and
  line, the files the work would change, and what is open. Such a line gets its tick once the answer says it, though nothing ran.

A long thread is shortened as it works: a summary takes the place of its older messages. The summary has a length that
leaves room to work, however often that happens. The task itself is kept word for word in a file of the thread's chat
(from 4,000 characters on), and the thread is told to read the criteria and the documents there again.

The thread runs under the project's thread approvals in your workspace, as any thread there does.

## Limits

| Limit | Default | What happens at it |
|---|---|---|
| A run's budget | 5 USD, at most 50 USD to start with, and never more than the organisation's day | "The budget must be above 0 and at most 50 USD." |
| What you ask for in an hour | 20 (`HND_CLOUD_RUNS_PER_PERSON_PER_HOUR`); stories handed over at once are one | "You started as many cloud runs as one person may in an hour." |
| The organisation's runs at work at once | 20 (`HND_CLOUD_RUNS_ACTIVE_PER_ORG`). One that asks a person something, or that waits, does not count | The run waits for its turn and starts when another one ends |
| The organisation's day (UTC) | 200 USD (`HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD`): what finished runs spent plus the whole budget of each run that started and has not ended | The run waits for its turn and starts when there is enough left for it, or on the next day |
| The organisation's runs that wait | 500 | "500 cloud runs of the organisation wait already." |

The budget of a run, the runs at once and the organisation's day are the service's numbers. An owner or admin can set others under
Settings > AI: [what agents may spend](../cloud/organisation-ai.md#what-agents-may-spend).

A run that waits for its turn starts by itself, the oldest first. One whose budget does not fit into what is left of the day
lets a smaller one pass. It can be stopped like any other, and it ends after 30 days without a start. The item's page and the
plan say what it waits for. An automation's run does not wait: it is refused, and the automation tries again at its next time. An item
with the label **build it** waits before its run is made ([Build it](automations.md#build-it)).

The organisation's plan may refuse to start a stopped workspace; the run then ends Refused ("The organisation's plan
does not allow starting the workspace now."). Automations' runs count toward the organisation's limits too.

## Automations (`startCloudTask`)

SAG-04's automations start cloud runs with `startCloudTask` (`apps/platform-api/src/handoff/start-cloud-task.ts`), as
the person the automation runs as:

- with a work item, a run as above (its panel shows "Started by: An automation" once that person is gone). One that a label started says so
  with the label's name; what happens before such a run, and what it waits for, is in [Build it](automations.md#build-it);
- without one, a **cloud task**: a thread whose task is the automation's prompt, titled with its first line, on one of
  the project's repositories. Its run has no item to change; the prompt is kept only until the thread has it.
- `permissionMode: 'safe'` runs it read only, and its task says so; `ask` and `allow-all` run it in Code mode under the
  project's thread approvals. `openPullRequest: false` opens none. The automation's allowed sources are the only ones
  its thread may use.
- Without a workspace named, it runs in that person's most recently used workspace that holds a repository of the
  project. A person who cannot work in such a workspace (its owner or an editor) is refused with `run_as_no_access`.
