# All agents

"Do we have an agent for invoices already?" On Studio's first page, press **All agents**. The page has every agent of every project that you may see: what it is
for, what it may do, and where it works.

## Find one

Type words in any order. They are looked for in the name of the agent, in what it is for, in its tools and in the title and description of its project. Capital
letters and accents make no difference. Agents with the words in their name come first.

Two filters take the list apart, and say how many are left:

| What it may do | |
| --- | --- |
| Can change something | Its mode is `act`, and it or a helper that it asks has at least one action |
| Only looks things up | It has tools, and none with which it can change something |
| Only answers | It has no tools, and works with what a step gives it |

| Where it is | |
| --- | --- |
| At work | A release that has it is active in an area with real work |
| In tests | A release that has it is active in areas for tests only |
| Released | The last published release has it, and it is active nowhere that Studio knows |
| Draft | No release has it |

The words and the filters stand in the address of the page, so you can send somebody the link.

## What a row says

- **The project** that the agent is part of. An agent has no life of its own: to use one in another place, make a project out of its project, or
  [put the project into the app store](app-store.md).
- **Its tools**, the helpers that it asks, and the name of its model in the project.
- **The last release** that has it, and each area of a connected Runtime where it is active, with the version. That is what each Runtime said
  [the last time](connect-studio.md). A Runtime whose key was taken back is not heard, so it is not in the list.

The row leads to the form of the agent, or to its file for whoever may not change it.

The list shows the newest version of each project. An agent that somebody took out of the project, and that an older release still has at work, stays in the
list and says so. A release that was taken back is no last release any more. When a Runtime goes on with it, the list still says that it is at work there.

## Who sees it

Everybody who may see the projects of the organisation. Nobody sees an agent of another organisation, or one of a
[project that is shut to them](project-members.md): its agents are in no line, no number, no choice of a filter and no file, and
whoever may only look at a project notes nothing about its agents. Projects that were deleted are not in it.

## Large organisations

An organisation can have 500 projects with 50 agents each. The list has the 10,000 agents of the projects that changed last, and says when there are more. Studio
stores nothing about agents apart from the projects, so the list can never say something else than they do. After a start of the service, the first person to open the
page sees the first agents at once and the rest a moment later.

## For programs

`GET /api/v1/orgs/:orgId/studio/agents` answers with 50 agents at a time (`studio.agents.list` in `packages/platform-client`). `search`, `does` and `stage` find some of
them, and `after` takes the `next` of the answer before. `waiting` says how many files were not read yet: ask again. Like the other routes of Studio it takes a
signed-in person, and no API token. The code is in `apps/platform-api/src/studio/agents` and `apps/web/src/studio/agents`.
