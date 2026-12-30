# 0043. A long run draws the map of the system from rules, and what its agent adds needs a line of code

- Status: Accepted
- Date: 2026-12-30
- Decision: D43
- Decided by: dev172, in DGN-1, as the plan #2219 of the owner asks for this map; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2256

## Context

A long run writes hundreds of features, and nothing told them which system they are in. DGN-1 asks for the map first, without a person who presses something, and for parts that no build file shows. A wrong map does harm in every page that is written after it, and a page that somebody wrote may not change by itself. *Update from the code* (`apps/platform-api/src/specs/design-map/from-code/propose.ts`) already finds parts by rules, and suggests them to the person who presses it.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. The agent draws the map | One answer that reads all code | It sees what a rule cannot | Another map with each run. Nobody can say why a part is there |
| B. Rules alone, as *Update from the code* does | Nothing | The same code gives the same map | A function in a cloud or a job in a database is missing, and nobody knows |
| C. Rules first, and the agent only adds, each time with a file, a line and its words, which the program looks up | One answer | Both | An agent may still conclude something that is not so. It is marked until a person confirms it |

Where the map is kept while the run works was a question of its own: in documents alone, or in the run too.

## Recommendation

C, and the run keeps what was found (`recovery_runs.map`) beside the documents. The areas are told of it before any page exists, and a run can say what may be missing.

## Decision

Accepted on 2026-12-30, behind `specs.full_depth`.

- **One reader for both ways.** A run and *Update from the code* find parts with the same function (`design-map/from-code/find.ts`) and compare them with the map with the same function (`propose.ts`).
- **What the rules found, the agent does not change.** It may add a part, an arrow with words, or a line where there is none.
- **Evidence is looked up, not believed.** A part whose line does not stand in the file is dropped. One whose line does is in the document with `concluded_from`, and shown as concluded until somebody confirms it.
- **A project without an overview gets a page of its own** with the parts in it, as a run makes other pages: the person who started it has it as a draft. **In a page that exists, everything is a suggestion**, whoever made the page.
- **The rights are those of the person who started the run**, also for what an area is told: parts of a repository that they may not open are not there, and the map says only how many repositories that are.
- **A map that cannot be drawn does not hold up the run.**

## Consequences

- A second run on the same code adds nothing. A block that the agent concluded is known again by its name or by its evidence, also under another name.
- The state of the map (`found`, `answered`, `drawn`, `failed`) is one more thing that a run waits for before its first area.
- The first answer costs money that an area could have had. It counts in the budget and is tried twice at most.
- Whatever writes pages in a run asks `readRunMap` and `mapFor` for the parts, and does not look for them itself.

## Issues this unblocks

DGN-2 (#2257), DGN-3 (#2258), DGN-4 (#2259), and the branches of WHL-1 (#2244).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When runs show that people confirm nearly every concluded part, the mark can go. When they reject many, the answer of the agent can go, and the rules stay.
