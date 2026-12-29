# Standards for designs

"We only use PostgreSQL." "Personal data stays in the EU." A company writes such rules down once, and then hopes that
each design keeps them. Standards (DSI-2) are those rules as the product knows them: the agent checks the designs of
every project against them, says which passage breaks which rule, and a team with a good reason gets an **exception**
from the person who owns the rule, until a day.

This page is for people who use the app and for developers. The checks cover designs: a spec's `design.md` and the
project's [system design documents](design-documents.md). They do not check code.

## Setting them up

Specs, **Standards** (every member reads the page; an Owner or Admin of the organisation changes it):

1. Add a file with numbered rules to the organisation's [knowledge](knowledge.md), or write a note there. Its rules
   start with their number: `3. Every service keeps its data in PostgreSQL.` A nested number (`2.4`), `Rule 3:` and
   numbered headings with their text work too, and so do `3、`, `3．` and the articles of a policy (`第三条`) in Chinese and Japanese. Where a file has numbered rules in its text, its numbered headings are
   taken for chapters and are no rules. Everything else in the file is left out.
2. **Mark a file as Standards**. Whoever marks it owns its rules until somebody else is named. An organisation has at
   most 10 such files with 200 rules each. The page says what was wrong with a file: no rule found, a number used twice
   (the first counts), rules that were cut at 2,000 characters, and numbered headings with words of their own beside rules in
   lists (the headings are chapters then, so a rule written as one is not used).
3. For each rule, **Change** sets whether it is a **Must** or a **Should** (read from its words until somebody chooses:
   "should", "prefer", "recommended", `建议`, `宜`, `【推荐】` and the like make it a Should), the **kinds of project** it is for, and an owner of
   its own.
4. Under **Checks**, turn on **Check designs against the standards**. It is off until then, because each check costs
   money from the organisation's own AI connection. **Most to spend on checks in a day** is 5 USD at first (from 0.1 to
   1,000).

**Kinds of project** are names of your own, such as "Web app" or "Data pipeline" (at most 20). A rule without a kind is
for every project; a rule with some is only for projects that are one of them. An Admin or Owner of a project ticks what
it is in **Project settings**, section **Standards**. A project that is of none of a rule's kinds is not checked for it, and
does not see it.

**A rule's words change with its file only.** Edit the note or upload a new version: a changed file is read again within
a minute, a note five minutes after its last edit. A rule keeps its level, kinds, owner and exceptions while its words are
in the file, whatever number they have there: delete rule 1 from a list, and the exception from rule 2 goes on for the same
words, now rule 1. New words at the same number are the same rule, checked again. A rule whose words left the file is not
checked any more; it has all it had when its words come back, and a new rule at its number has nothing of it. The Standards page
shows the numbers that stand in the file. A note's page counts a list through, so after a line was deleted it can show
another number for the same rule. A new version in which no rule is found changes nothing, and the page says so: a wrong upload never switches the standards off. Deleting the file, or
taking it off the standards, takes its rules along.

## When a design is checked

- **After an edit**: once nobody has changed the design for 10 minutes, at most once an hour. Designs edited since the
  checks were turned on are checked; older ones stay unchecked until they are edited or somebody asks.
- **When its review is requested**: at once, so that the people who approve see the result
  ([approvals.md](approvals.md)).
- **When a rule is new or its words change**: every design that was checked before is checked again for **that rule
  only**. The Standards page lists them with the rule under **Designs to look at again**.
- **Check now** in the design's section **Standards**, for everyone who may comment (30 times an hour).

One check asks about at most 60 rules; a longer list takes several. Two checks of an organisation run at a time.

A check costs at most 0.50 USD, or what is left of the day's limit when that is less (with less than 0.10 USD left none
starts), and counts as one agent job, so the organisation's own limits for agent jobs hold too
([agent-jobs.md](agent-jobs.md#limits-and-what-you-see)). When the day's limit for checks is reached the Standards page
says so, and the rest follows after midnight UTC. Where nobody entered a price for the model of a server of your own, the
settings say that what a check costs is not known and that the day's limit stops none
([organisation-ai.md](../cloud/organisation-ai.md#the-models-of-a-server-of-your-own)). A check that fails is tried again after six hours, or when the design
changes.

It is on top of what a project set up itself: its automation
[Architecture standards](automations.md#architecture-standards-sync-5) goes on as before.

## What a design shows

The side panel of a design has the section **Standards** when the organisation checks its designs and a rule is for the
project. It lists each rule with what the design does with it:

| Group | Meaning |
|---|---|
| **Broken** | A passage goes against the rule. The passage is quoted, with one sentence that says why. Musts come first. |
| **Not clear** | The agent could not tell, and says what is missing. Also when it gave no answer for the rule, or quoted words that are not in the design: such an answer never counts as broken. |
| **Exceptions** | Broken, and allowed until a day. |
| **Not checked yet** | A rule nobody asked about yet. |
| **Kept**, **Does not apply** | The design agrees with the rule, or has nothing the rule is about. |

**Show in the design** goes to the passage. A result stays when the design or the rule changes, and says that it is from
before the change.

Each broken rule also has **one comment** on its passage. It starts with "Conflict:", quotes the rule and says why. It is
resolved with a note when the design keeps the rule, or when an exception is approved. A comment that a person resolves
is not written again for the same passage. The agent never changes the design.

**Approving a design** never waits for a check. The Approve dialog says how many rules the design breaks, for how many
the agent could not tell, or that it was not checked since it changed, and the person decides. It says "breaks none of
your standards" only when the agent could tell for every rule.

The agent is a model, and it can be wrong. Read the passage before you change a design for it.

## Exceptions

1. **Ask**: anyone who may edit the project's documents, in the design's section **Standards** (**Ask for an exception**) or in
   the project's Standards settings. Say for **this design only** or **every design of the project**, why, and the last
   day (two years away at most).
2. **Decide**: the **owner of the rule**, and nobody else. An Owner of the project who does not own the rule cannot
   approve it. A rule whose owner left the organisation, or that never had one, is decided by the organisation's Owners
   and Admins. The owner needs no role on the project: the request shows them the project's name, the design's title with its spec, and
   the reason, and nothing else of it. They are notified, and find it on the Standards page.
3. **While it counts**, through its last day in UTC, the rule is under **Exceptions** with that day, its comments are
   resolved and it is in no count of broken rules.
4. **30 days before its end** (halfway, for a shorter one), the person who asked and the project's Owners are asked whether it is still needed.
   **Ask for more time** asks for a new one; once approved, it replaces the one before.
5. **The day after**, the rule is broken again, without a new check, and its comment is open again.

The project's **History** says who asked, who decided and who ended one, without the rule and the reason. Who asked can take the request back while it waits. An Admin or Owner of the project and the rule's owner can do that
too, and end an exception early. The list of exceptions in the project's settings keeps the ones that are over, with who decided and the note.

## The owner's overview

The top of the Standards page shows a rule's owner what is about their rules, and an Owner or Admin of the organisation
everything:

- **Exceptions to decide about**, and **Exceptions that end soon** (within 30 days);
- **Rules broken most**, by how many designs, without the ones an exception covers;
- **Designs to look at again** since a rule is new or changed, with the rules it is about.

A design of a project the owner has no role on is named by its title and project, as in a request; opening it needs a
role there.

## For developers

- **Tables** (`0173_design_standards.sql`, `0371_standards_rule_numbers.sql`, `0372_standards_rule_words.sql`, [database.md](../cloud/database.md)): `design_standard_settings`,
  `design_standards` (a marked file), `design_standard_rules` (a row for each rule, found again by its words, then by its number
  (`matchRules`), with a `revision` that goes up with new words), `design_standard_checks`, `design_standard_results` (one for a design and a rule), `design_standard_exceptions`;
  and `spec_projects.standards_kinds`.
- **Code**: `packages/spec-model/src/standards.ts` reads the rules of a file, writes the agent's message and reads its
  answer. `apps/platform-api/src/standards/`: `rules.ts` (the stored rules and who owns one), `checks.ts` (which rules
  are due, the agent job `standards_check`, the comments), `exceptions.ts`, `sweep.ts` (what happens by itself, every
  minute, and the check at a review), `routes.ts`. In the web app `apps/web/src/specs/standards/`.
- **An exception is never applied to a result.** The verdict stays `breaks`, and every read asks whether an exception
  counts today (`COVERS`), so an end needs no job to run. The sweep only opens the comments again.
- **The agent's answer is not trusted**: a rule nobody asked about is dropped, and `breaks` without a passage that the
  design holds becomes `unclear`.
- **Routes** `specs.standards.*`: a browser session only, no API token and no MCP tool.
- **Kill switch** `specs.company_standards` ([kill-switches.md](../runbooks/kill-switches.md#specscompany_standards)).
  Limits: [limits.md](../cloud/limits.md).
- **Tests**: `packages/spec-model/src/__tests__/standards.test.ts`, `apps/platform-api/test/skill-harness/standards.test.ts`
  (ten rules, two broken, one in doubt), `apps/platform-api/src/standards/__tests__/standards.integration.ts` (with a
  clock of its own), `apps/web/src/specs/standards/__tests__/`, `apps/web/e2e/specs/specs-standards.e2e.ts`.
