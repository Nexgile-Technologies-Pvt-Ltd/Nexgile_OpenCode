# A part of a project

A supplier who builds the shipping of your shop should read and write what is about shipping, and never hear of the prices.
A role on a **part** of a project (SGN-7) gives exactly that: chosen features with everything under them, and what belongs
to those. For everybody else nothing changes.

This page is for people who use the app, for project Owners and Admins, and for developers. Why it is built the way it is is
in [ADR 0027](../adr/0027-project-areas.md).

## What belongs to a part

A part is one or more features of the feature tree, up to 20. It has:

- each chosen feature **with every feature under it**, also ones that are added there later;
- the **specs** that change one of those features, with their documents, comments, suggestions and history;
- the **work items** of those specs;
- the **test cases** that cover one of those specs or work items, or a rule of one of those features, with their last results;
- the **knowledge files** linked to one of those documents or work items, and the files attached to them.

A spec that changes features of two parts belongs to both, and people of either see all of it. **New spec** and the
**Features** of a spec say who will see it before you save.

What belongs to no part is only for people with a role on the whole project: specs and work items without a feature, product
and design documents, releases, open points, feedback, demands, reports, automations, skills, test runs, bugs and the settings.
A document that is [shared](roles.md#sharing-one-document) with somebody is theirs beside their part.

With the switch `specs.full_depth` (off for now) they also have the page **Designs**, as a [map of the system](design-documents.md#the-features-on-the-map)
on which only the parts that their own features live on have a name. Every other part is a grey box without a word, and no
answer of the server holds its name, its kind or what lives there. A press on a feature or on a named part shows its open flags, its work and its tests, as
far as those are theirs. The design of a feature of their part opens for them, and so does the place of one that nobody has written yet
([How a feature works inside](features.md#how-a-feature-works-inside)). The other documents of the design, the lines of code and saying where a feature
lives stay with people who have a role on the whole project.

## Giving a part

The project's Owners and Admins do it in **Settings > Access to parts**, with **Give access to a part**: a member of the organisation,
a role, and the features.

| | Viewer | Commenter | Editor |
| --- | --- | --- | --- |
| Read what belongs to the part, search it, download it, ask the agent about it | yes | yes | yes |
| Comment and suggest changes | | yes | yes |
| Edit the documents, decide suggestions, name versions | | | yes |
| Create and change work items of the part's specs | | | yes |

**New item** beside their work items asks for one of the part's specs: what has none belongs to no part. An Editor of a part moves their items on the board, changes several at once and links what explains them. They
do not make specs, move or delete features, change the roadmap's phases, check the links to the code, approve, or write test cases: that
needs a role on the whole project. The same goes for adding, renaming, replacing and deleting an [API contract](api-contracts.md), and for its **Changes** and
**Callers**. Its text is read, and written, like any other document.

- Somebody has a role on the whole project **or** on a part, never both. Adding a person to the project's members takes the
  part away.
- The project has to be private. In one that the whole organisation reads, a part would take nothing away. A project that is
  opened later keeps its list; the parts count again once it is private.
- A programme has no parts. A project has up to 200 people with one.
- Work items can be assigned to them, and people can mention them, for what they see.
- When another Owner or Admin changes the same person's part while your dialog is open, nothing is saved at first: what they gave or
  took comes into the dialog beside your changes, and you save again.
- They can be [asked questions](question-sets.md), like every member. They see their own questions and answers, nobody else's.

**Remove** takes the part away. What the person has open closes within a few seconds, and their open work items of the
project are unassigned. Finished and cancelled ones keep their name, as they do when a member of the project is removed.

## What they see

They find the project in the list, with the line "You work on a part of this project" under its name, and the pages Requirements,
Work, Tests, Features, Knowledge and Agent. Lists, counts, boards, search, activity, exports, notifications and their
home have their part only. Any other page of the project, and any address of something outside, is the page for what does not
exist: it says the same whether the thing exists or not.

- **A link to something outside** is shown as "a document you cannot open", without its title. The text itself is what its
  writers wrote: the address in a link and the words around it stay. Do not write in the documents of a part what its people
  should not read.
- **Numbers of work items have gaps** (SHOP-1, SHOP-3), because the project counts all of them.
- **The agent** answers from what the person sees, in the chat and in a coding tool over MCP. It is not
  offered the code: the project's repositories are for people with a role on the whole project.
- **The report of a long run** is that of the pages in their part: how much is in these and what is to be decided about them, without what
  the code says, what the run cost or any other page ([the report](recovery-runs.md#the-page)).
- **Tokens, MCP sign-ins and the API** of the person give the same as the app.

## What can this person see?

In **Settings > Access to parts**, beside each person and for anybody you name: their features, specs, single documents and knowledge
files by name, and the numbers of documents, work items and test cases. The list is worked out by the same rule that answers
their requests, so what is not in it is refused.

## Moving a feature

A feature moved to another place in the tree can change who sees it, with its specs and their work items. When it does, the
app asks first, and names who gains and who loses. **Cancel** moves nothing. The dialog for deleting a feature
and the one for a spec's features say it as well.

## Guests

A [guest](guests.md) can be given a feature **with everything under it**, as Viewer or Commenter, until a day you choose. They
read and comment on the documents of that part: the features, and the specs that change them. They get no work items and no search of
the project, like every guest; their own page lists the part as the project holds it. Give it in the feature's **Share** dialog, or in
the project's settings under **Guests**, **Invite a guest**, **A part of the project**.

## Not there yet

- Rights on single paragraphs. Put what differs into a document of its own.
- The code of a part. A repository is given to people with a role on the whole project, or not at all.

## For developers

- **The rule** is in the database: `area_projects_of`, `area_documents_of`, `area_specs_of`, `area_items_of`, `area_cases_of`,
  `area_files_of` (`packages/db/migrations/0293_project_areas.sql`). `src/specs/areas/` gives, changes and takes parts, and
  answers who gains and who loses; `sees.ts` is the list for Admins.
- **A new route or tool** is closed for these people. To open one, put it into `AREA_ROUTES` (`src/authz/area-routes.ts`) or
  `AREA_TOOLS` (`src/mcp/area-tools.ts`), whose comments say what it must not do, and run `test/area-routes.integration.ts` or
  `area-agent.integration.ts`.
- **A new table** with something of a project gets the policy `area_limit` in its migration, as `0294_project_area_policies.sql`
  writes it, or a reason in `src/specs/areas/__tests__/tables.integration.ts`, which fails until then.
- **A job that tells a person something** reads as that person (`asReader`) or asks `area_readers_of` first.
- **The switch** is `specs.areas` ([kill switches](../runbooks/kill-switches.md)).
