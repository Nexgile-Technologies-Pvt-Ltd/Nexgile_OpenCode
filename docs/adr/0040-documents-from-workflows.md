# 0040. A workflow keeps documents in a knowledge base, and the base says which packages may

- Status: Accepted
- Date: 2026-12-30
- Decision: D40
- Decided by: dev172, in KNW-10, as the plan #2112 of the owner asks for this step; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2164

## Context

Until now only people, websites and document systems brought documents into a knowledge base. What a case has learned stayed in the case. KNW-10 (#2164) asks for a step that puts it where the next case finds it. That is a new way in: a text that a model has written, or that a customer has sent, can become something that many agents read later. The way that a person's file goes (`packages/agent-runtime/src/knowledge-bases/bases.ts`, [knowledge-bases.md](../agents/knowledge-bases.md)) already looks for viruses, orders in the text and what the rules for content refuse, and it asks the owner.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A tool with which an agent writes into a base | Little | An agent keeps what it finds useful | A letter from outside talks an agent into keeping something. Nobody can say before what comes in. The issue rules it out |
| B. A step with a way of its own into the base | A second way for files, checks, versions and approval | Quick | Two ways differ sooner or later, and one of them leaves a check out |
| C. A step that hands its document in like a person, with a right of its own | The step has to wait for something that ends later, and the base has to know who brought what | The same checks, limits, versions, approval and record | A step can wait for days for an owner |

Who may write was a question of its own: the right to search could have brought it along (`agents`), the package could have said it alone, or the base says it.

## Recommendation

C, and the base says who may write. One way in means that a check which is added later holds for people and workflows alike.

## Decision

Accepted on 2026-12-30.

- **The step `keep-in-knowledge`** (`packages/agent-runtime/src/interpreter/keeping.ts`) hands its documents in through the same classes as the page of a base (`knowledge-bases/from-runs.ts`). The run then waits for a signal, as it waits for a person, and holds no process meanwhile.
- **The right stands at the base** (`knowledge_bases.writers`), beside who may search. It names packages, nobody has it at the beginning, and there is no word for "every package". The right to search does not bring it, because a wrong document harms all who search, and a wrong search harms one case.
- **A document belongs to the package that has brought it** (`knowledge_items.kept`). A step replaces and takes out only those of its own package, under a key that the package chooses. Two runs with the same key make two versions, one after the other.
- **What was read with the access of a person is never kept**: a base has its own readers, who need not have that right.
- **Each run keeps the version of a base with which it began**, except that it finds what it has kept itself.
- **When a case is deleted**, whoever deletes it says what becomes of its documents (`knowledge_from_runs`). They stay without any way back to the case, or they go out of every version. Without an answer nothing is deleted.

## Consequences

- An owner can have a base that grows by itself, with every version read before it answers, or without a look for a base where that is enough.
- A release that is active can want to write where it may not. The page of the release and the page of the base both say so, and the step ends with the page on which the right is given.
- A package with this step needs a Runtime that knows it. An older one refuses the package when somebody installs it, and says which step it does not know.
- A base whose documents stand in an index of the company takes nothing from a step: it is changed there.

## Issues this unblocks

KNW-10. KNW-8 (#2162) and KNW-9 (#2163) find such documents like every other one.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When somebody wants a package to replace documents of another one, or to write into every base of an area. Both were left out because nobody asked for them.
