# All agents

"Do we have an agent for invoices already? And who answers for it?" On Studio's first page, press **All agents**. The page has every agent of every project
that you may see: what it is for, what it may do, who answers for it, where it works, and how it is. Agents that run on other platforms can stand in the
same list.

Folders, tags, who answers, the state, the page of one agent and the agents of other platforms came with the [switch](new-parts.md) `studio.gaps.lib`. While it is
off, the page is a list with a search, and with two filters: what an agent may do, and where it is.

## Find one

Type words in any order. They are looked for in the name of the agent, in what it is for, in its tools, in the title and description of its project, in its
tags and its folder, and in who answers for it. Capital letters and accents make no difference. When the list is sorted by name, agents with the words in
their name come first.

The filters take the list apart, and say how many are left:

| Filter | |
| --- | --- |
| Folder, tag | In the panel beside the list. "Not in a folder" is a folder too |
| Answers for it | A person, a role, or Nobody |
| Model | The name of the model in the project, such as `main` |
| Tool | One tool: what it looks up, can do, or decides by |
| State | [How it is](#how-an-agent-is) |
| Kind | Of Studio, or [of another platform](#agents-of-other-platforms) |
| What it may do | **Changes something**: its mode is `act`, and it or a helper that it asks has at least one action. **Only looks up**: it has tools, and none with which it can change something. **Only answers**: it has no tools, and works with what a step gives it |
| Runtime, project | Where it is active, and what it is part of |

Sort by name, by when they were last used, by runs, by how many failed, by cost, or by who answers. Those of which nobody told a number come last.

The words, the filters and the order stand in the address of the page, so you can send somebody the link. **Keep this list** puts them under a name in
**My lists**; only you see yours, and you can have 50. **Save as CSV** saves all agents that the filters leave, and not only those on the screen.

## Folders, tags, and who answers

Tick one agent or many, then press **Put into a folder**, **Add a tag** or **Name who answers** below the list. The first box ticks all that are shown, and
"Choose all" those that are not shown yet, up to 1,000 at a time. The page of an agent has the same three for that agent alone.

- **A folder** holds agents of any project. An agent is in one folder or in none. There can be 200. When you delete a folder, its agents stay as they are.
- **A tag** is a word or a few, such as `pilot` or `customer data`. An agent can have 20. Capital and small letters are the same: `EU only` and `eu only` are one
  tag, written as it was written first.
- **Who answers** is a person of the organisation, or a role that you name yourself, such as `it-lead`. When a person leaves the organisation, their agents
  say **Nobody** from that moment, and the Owners and Admins get one [message](../cloud/notifications.md) about it, however many agents it is.

What you note here belongs to the organisation, not to the package. It needs no new version and no release, and it does not travel with an export.

When two people note something about the same agent at the same time, the second one is told who was faster. Nothing of theirs is written, and nothing
of the first one is lost. A second press is then about what is there now.

### Named by the page

Above the list stand two lines with their numbers, as long as there is something to say: the agents for which **nobody answers**, and those that work and that
**nobody has used for 90 days**. Both lead to those agents.

### Before a release

An Owner or Admin can ask that **a release needs somebody who answers for each agent**. It is a box in the panel beside the list. From then on the page
[Releases](studio-releases.md) of a project names the agents without one, and nobody can ask for a release before each has one. A release that is only for tests does
not need it.

## How an agent is

| State | |
| --- | --- |
| Answers, 0.8 s | Its Runtime asked it the harmless question of its file, and it answered in that time |
| No answer since 08:10 | It did not answer the question the last time. The reason stands below |
| Nothing heard since 08:10 | Its Runtime has said nothing for a while. What the page shows is as old as that |
| At work | A release that has it is active in an area with real work, and its file has no question, or nobody asked it yet |
| In tests | A release that has it is active in areas for tests only |
| Released | The last published release has it, and it is active nowhere that Studio knows |
| Draft | No release has it |
| Not asked | An agent of another platform without the address of a card |

Where an agent works in more than one place, the list shows the one that needs a person most, in the order of this table. Its page shows each place.

**The harmless question** is a part of the agent's file, [`sign_of_life`](package-format.md). The Runtime asks it once an hour, for at most one cent a day and agent. It has no
tools while it answers, so it cannot do anything. Whoever runs the Runtime switches this on for each area: [Whether an agent answers](connect-studio.md).

**30 days** says how often it worked, how many of these runs failed, what its models cost and when it worked last. A connected Runtime sends these numbers once an
hour. Runs in areas for tests are not counted. A line (–) means that no Runtime told anything about it: it is not at work, or its Runtime is older than this page.

## The page of one agent

Press the name of an agent. The page says:

- what it may do, with its tools, its [skills](skills.md) and the [texts that it always reads](shared-texts.md), its helpers and its model;
- where it works: each area of each Runtime with the version, how it is there, and how much it did;
- the last 30 days: runs, what failed, the cost, the cost of a run, and a bar for each day;
- who answers for it, its folder and its tags, and who changed them last;
- what uses it: the workflows with a step for it, and the agents that ask it;
- the last test report of its package, and of which version it is;
- its releases, and in which of them its file changed.

**Open it in the project** leads to its form, or to its file for whoever may not change it.

The list shows the newest version of each project. An agent that somebody took out of the project, and that an older release still has at work, stays in the
list and says so. A release that was taken back is no last release any more. When a Runtime goes on with it, the list still says that it is at work there.

## Agents of other platforms

Press **Add an agent of another platform**. Say what it is called and where it runs, what it is for, what it may do, which data it sees, who answers for it,
and until when the contract runs. It then stands in the list, with the mark **Other platform**, and every filter finds it. There can be 1,000.

An agent that speaks the [A2A protocol](https://a2a-protocol.org) has a card that says what it can do. Give the address of the agent or of its card and press **Read the card**: what the
card says is filled in, and what you typed stays. Studio looks at that address, and then at `/.well-known/agent-card.json` and `/.well-known/agent.json` of the same
host. When the card is not open to everybody, put in its text instead.

With the address of a card, Studio asks for the card once an hour. When it comes, the agent **answers**; when not, the page says since when and why. Studio asks only
addresses that begin with `https://`, and none in a private network. It sends nothing but the request for the card, and it never gives the agent any work. That does the Runtime, for a package that names a skill of it: [Ask agents of other platforms](other-agents.md).

Studio does not run these agents, so it knows no runs and no cost of them. Do not write a password or a key into the fields: Studio refuses what looks like one.

## Who sees it, and who changes it

Everybody who may see the projects of the organisation sees the list. The agents of a [project that is shut to somebody](project-members.md) are for them in no
line, no number, no choice of a filter and no file. Nobody sees an agent of another organisation. Projects that were deleted are not in it, and what was noted
about their agents goes with them.

Whoever may change packages (Editors, Admins and Owners) changes folders, tags, who answers, and the agents of other platforms. Owners and Admins decide whether a release
needs somebody who answers. Whoever may only look at a project notes nothing about its agents. Each change stands in the [audit log](../cloud/audit-log.md).

## Large organisations

An organisation can have 500 projects with 50 agents each. The list has the 10,000 agents of the projects that changed last, and says when there are more. What an
agent is and may do is read from the projects, so the list can never say something else than they do. After a start of the service, the first person to open the
page sees the first agents at once and the rest a moment later.

## For programs

The routes are in `packages/platform-client/src/schemas/studio-registry.ts`, under `/api/v1/orgs/:orgId/studio/registry`. The list answers with 50 agents at a time: `after` takes the
`next` of the answer before, and `waiting` says how many files were not read yet, so ask again. A note about agents carries the `revision` that you saw of each; 409 `conflict` with the
reason `changed` names those that somebody else changed meanwhile. The list of the page before, `GET /api/v1/orgs/:orgId/studio/agents`, goes on working. Programs reach
them with an API token too ([Studio for programs](studio-for-programs.md)). The code is in `apps/platform-api/src/studio/registry`, `apps/platform-api/src/studio/agents` and `apps/web/src/studio/agents`.
