# Goals of a workstream

A workstream can have a **goal that is a number**: "the build of `main` takes under 10 minutes". The app measures it each day or week, shows it as a line on
the page **Goal**, and the coordinator chooses one or two pieces of work at a time that bring the number nearer, for at most so many US dollars a week (AUT-7,
issue #2354). This page is for the person who sets a goal, and for whoever runs or changes the service.

It stands behind the switch [`cloud.workstream_goal`](../runbooks/kill-switches.md#cloudworkstream_goal), off by default. Without it there is no page and no
round. The line **Goal** in the settings of a workstream, which says in words what it is for, is something else and stays as it was.

## Set a goal

Open a workstream and press **Goal** (the target in its header), then **Set a goal**. The address of the page is the workstream's with `&show=goal` behind it.

| What you say | |
| --- | --- |
| What should be reached | a sentence for people |
| How it is measured | a command, a check of the Git host, or a connected source (below) |
| How often each time | once, or 3 or 5 times: the middle one counts, because a clock is never the same twice |
| The number | under or over a target, with its unit, and the last day of the work if there is one |
| What must not get worse | up to five more measurements, such as the number of tests. What each of them is now is the limit, or a value that you type |
| When | each day or each week, on a day, at a time, in a time zone |
| US dollars a week | what the rounds and their threads may cost together, from 0.50 to 10,000 |

**Try the measurement** measures at once, before anything is stored, and says which files the measurement is made of.

- **A command** runs in a clean copy of the repository at the newest commit of the base branch, after the setup command of the workstream, in the sandbox that every
  command of the workspace has, for at most 15 minutes. The last line that it prints has to be the number (`18.4`, `18.4 min`).
- **A check** is one that stands on commits at the Git host (GitHub, GitLab, Bitbucket, Azure DevOps): how many minutes it took, or the number in its result.
- **A source** is asked with a tool that only reads, in the name of whoever set the goal. Of an MCP server only a tool that says itself that it only reads is
  called; of an API only `GET`, with the path as the tool. Where the answer is JSON, say where the number stands (`data.0.value`).

## What happens in a round

1. The app measures the base branch, and each merged piece of work alone: what a pull request brought is the difference between the commit before it and its own.
2. It writes the value down with the commit, the time and how it was measured.
3. It asks the coordinator, with the numbers, what comes next. The coordinator chooses at most two pieces of work, each a thread of its own with one pull request, and
   writes a short report. A report that claims a better number than the app measured loses that sentence, and the chat says so.

**A goal opens no right.** Whether threads start by themselves or are proposed on a card first, what the agent has to ask for, the rules, the limits and **Merge when
ready** are those of the workstream. It works on behalf of whoever set the goal; when they may not start work here any more, it stops until somebody else
changes or resumes it. A person merges.

**A round costs nothing and asks nobody** while the work of the last rounds waits to be merged or while the money of the week is used. A round whose time passed
while the workspace slept is made up for once. A workspace that sleeps is woken for a round, as for a [scheduled task](scheduled-tasks.md).

A workstream that [lives in a channel](workstreams-in-chat.md) says there each day or week how its goal stands.

**A model without a known price** costs 0 for Nexgile, so the money of the week does not hold it. The page says **Cost not known**, and the coordinator is told. What
still holds is the rhythm of the rounds and that each of them starts at most two pieces of work. Enter the price under **Settings**, **AI**.

## What does not count

The agents that work for the goal can change the files that measure it. So a value counts only while

- **what measures it is as the person left it**: the files that the command names, what these load (`source`, `import`), the script of `package.json` that it runs, the
  files of **More files that measure it**, and for a check the files that define the checks (`.github/workflows` and the like). What a command only runs is what is
  measured, and may change;
- **nothing that must stay got worse.**

A value that does not count stands beside the line with the reason, reaches no goal, and the coordinator is told. When a change of the measurement is right, a person
presses **Count from now on**. Work that changed nothing (less than 2 %, or less than what its own 3 or 5 measurements lie apart) or made the number worse can be taken back with a pull request of its own.

Only a person changes a goal, and only on this page. No message, issue, file or web page does. An agent can read the file it is kept in, but neither its commands nor its file tools can change it, in every permission mode and whoever asks.

## When the work ends

| | What happens |
| --- | --- |
| The goal is reached | a last report: what helped, and what to watch |
| Three rounds in a row bring no better number | a last report: what it needs from people |
| The last day is over | a last report: where it stands |
| Somebody presses **End** | nothing more is measured; threads that work go on |
| The money of the week is used | no end: threads stop at the end of a step, and all goes on by itself on Monday |
| Three rounds in a row could not measure | it is paused, and says why |

**Pause** stops the rounds until somebody presses **Resume**. A goal that is over does not begin again; the next one starts with what was typed for it, and the old
one stays on the page.

## Who may do what

Everybody who sees the workstream sees the page. Setting, changing, pausing and ending need the right to start work in the workspace; a goal that is measured by a
command needs the right to run commands there, too. What people did stands in the [audit log](audit-log.md) as `workspace.workstream_goal_changed`, without the
words that they typed.

## For whoever runs or changes it

- The rules (when a value counts, when the work is over, how the money is shared) are pure functions in `packages/shared/src/threads/goals.ts`. The round is
  `packages/server-core/src/threads/goal-rounds.ts`, the measurement `goal-measure.ts`, the file `goal-store.ts`, sources `goal-source.ts`.
- A goal is `threads/goal.json` in the folder of its workstream, on the volume of the workspace; one that is over is `goal-<id>.json` beside it. It goes with the workspace, and it is in its
  backups. At most 2,000 values, 500 rounds and 500 pieces of work are kept; the oldest go first.
- Each step is written down before the next one begins, so a runner that is killed goes on where it was: nothing is measured, asked or paid twice.
- The money: a thread for a goal gets a part of the week's money, and more while there is some. What it costs is what the
  [budgets](budgets.md) count, and those of the organisation hold as before.
- The page: `packages/app-ui/src/renderer/components/projects/goal/`. Its calls: `threads:getGoal`, `threads:setGoal`, `threads:actOnGoal`, `threads:tryGoal`.
- `round <n> of its goal` in the runner's log, and [what to do when it goes wrong](../runbooks/kill-switches.md#cloudworkstream_goal).
