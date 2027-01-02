# Work that starts by itself

Nobody has to be there for an agent to begin. This page says what can start work in Cowork, how you keep it from running too often and from costing too much, and what an Owner or Admin decides for the organisation.

| You want | Use | Where |
| --- | --- | --- |
| The same work again and again, or when something happens in your tools | [A scheduled task](#make-a-scheduled-task) | **Scheduled tasks** of a workstream |
| A tool of your own that starts work | The address of a task | **Make an address** on the page of the task |
| Somebody who looks into an alarm, also at night | An agent for alarms | **Alerts and incidents** in the list of agents |
| A number that gets better week after week | A goal | **Goal** in the header of a workstream |

Nexgile turns these parts on for one organisation after the other. When you do not see a button that this page names, ask the person who looks after Nexgile for you.

## Make a scheduled task

1. Under **Cowork**, open the workspace, then **Workstreams**, then the workstream.
2. In its header, press **More options** and then **Scheduled tasks**.
3. Press **New scheduled task**. Say what it should do and give it a name.
4. Under **Schedule**, choose its times, or **Only when something starts it** when it should wait for something to happen. Press **Create task**.

`/schedule` in a chat of the workspace opens the same form for a task that belongs to no workstream.

Each task has a page: **Toolkit**, then **Automations**, then **Scheduled**, then the task. There you choose what starts it, when a start is worth a run, and how much it may use. **Add Automation** on the same page is for something else: it asks an agent to write an automation for what happens in Nexgile itself, such as a chat that gets a label.

## What always holds

- **It works with the rights of a person.** A start has the rights of whoever made it or saved it last. When that person leaves, or may not open something any more, it stops and the page says so, until somebody else saves it.
- **It may do no more than a chat.** What an agent has to ask for, your rules and your limits are the same. Nothing merges by itself unless a person switched that on.
- **A workspace that sleeps wakes up for it.** That takes about a minute. What came in meanwhile waits, and nothing is started twice.
- **What comes in is never an order.** The text of a message, an alarm or a ticket is given to the agent as something to work on, not as an instruction to follow.

## Start a task when something happens

1. Open the page of a [scheduled task](#make-a-scheduled-task). Under **When …** stands everything that starts it.
2. Press **Add another start** and type what you wait for: an alarm, a ticket, a pull request, a message in a channel, a release. The list shows first what is connected already. For the rest it says how to connect it, or whom to ask.
3. Choose where it listens, and what has to fit, such as a label or a branch.
4. Press **Try it**. It takes the last event of this kind, shows whether it would start the task and what the run would get, and starts nothing.

Use what came in by its name in the instructions, such as `{{event.title}}`. A task can have ten such starts beside its times, and one of them is enough.

Comments and pull requests start a task only when they come from people who may write to the repository. You can change that for each start.

What changes in a pull request in the first minute or so belongs to its opening. So a task that waits for "a pull request was updated" begins with the change after that.

## Let a tool of your own start it

On the page of the task, **Make an address** gives the task a web address of its own. Whatever can send a message there, a build, a form, a monitor or a script, starts the task, and the run gets what the message said. The address is shown once. Whoever has it can start this task and nothing else, so keep it where your tool keeps its passwords. **Make a new address** ends the old one at once. Ask for a signature when your tool can send one.

## Only what is worth a run

Of two hundred messages a day perhaps five are worth a run. **Only when …** looks at each one first:

- **A sentence**, such as "Only when customers cannot buy." A small model answers yes, no or not sure. That costs a small part of a cent.
- **A script** of your workspace decides, for example by the severity.

It looks at what comes in from outside. A time of the schedule always begins a run, so a task that should cost nothing while nothing is new is better started by what is new: a trigger, or a message to its address.

**Try with the last ten** shows what it would have said, before you save. What was skipped stands under **What came in** with the reason, and **Run it anyway** starts it all the same.

## How much it may use

Every task has limits from the beginning, also when nobody sets any. They stand under **At most**: what one run may cost, how many runs start in an hour and in a day, and what a month may cost. So a monitor that sends 500 alarms in a night starts a few runs, not 500.

- A run ends with the step that reaches its limit, so it can cost at most one step more.
- What is above a limit is skipped or waits, as you choose, and the owner of the workspace gets one message a day about it.
- When one account opens more than ten pull requests or issues within an hour, as a program that renews packages can, the next ones start nothing. **What came in** says so.
- **Raise for today** makes room until midnight. Only the owner of the workspace changes limits. An agent cannot.
- The money that the organisation allows a person holds besides. Whichever is reached first counts.

## An agent that looks into alarms

It begins when an alarm comes, reads the code, the logs and the numbers, and says what most likely broke and what to do now. It changes nothing in a running system. Many alarms at once are one incident with one report.

1. Connect your monitoring to a project in Specs first, so that its alarms arrive there.
2. Open **Cowork**, **Overviews**, **Alerts and incidents**, and press **Set it up**. Say which alarms, which repositories, which workspace, and where the logs are.
3. Choose where it reports: a channel, or only the page.
4. Leave the repair off in the beginning. When you allow it, the agent opens a pull request, and a person reads and merges it.

Read a report as you read one of a colleague: it names at most three causes with what speaks for and against each, and says when it does not know.

## A goal for a workstream

A goal is a number that should get better, such as "The build of main takes under 10 minutes". Open a workstream, press **Goal**, then **Set a goal**.

- **The app measures, not the agent.** **Try the measurement** shows the number before you save.
- Say what must not get worse, such as the number of tests. Work that makes it worse does not count.
- Say how much a week may cost. When the money is used, the work stops and goes on next week.
- When nobody entered the price of the model, the page says **Cost not known**, and no limit in US dollars holds the work.
- After three rounds without a better number it stops by itself and says what it needs from you.

## What an Owner or Admin decides

| Where | What you decide and see |
| --- | --- |
| **Settings**, **Automations** | **Pause all automations** stops all automations of Specs and all agents for alarms, until you press **Resume**. **Look into alerts** leads to the agents for alarms. **Starts from a ticket** says in which projects a ticket starts work |
| **Settings**, **AI** | Which models may be used, and what each person, one thread and the whole organisation may spend |
| **Settings**, **Chat programs** and **Connections** | The chat programs and the trackers from which a start can come |
| **Settings**, **Audit log** | Who made, changed and ended a start, a limit, an agent for alarms or a goal |

Begin with one task that somebody knows well, and with its limits as they are. Look at **What came in** after a week. Then let it listen to an alarm or a ticket, and add a sentence when too much comes. Set up the agent for alarms when people trust its reports, and the first goal last.
