# Security findings

While the Specs agent reads the code of a product, it comes across weaknesses: a price anyone can change, a query built
from what a visitor typed. Written into a comment, a document or an answer, everyone on the project would read it, and
it could leave the product with the next export. A security finding (IMP-10) goes to a few named people instead. Nobody
else sees that it exists.

This page is for people who use the app and for developers. It does not scan code for weaknesses: it covers what the
agent comes across while it does something else.

## Security contacts

New findings go to the project's **security contacts**: **Project settings**, tab **Security contacts**. Until somebody
is named there, they are the project's Owners. Only an Owner of the project, or of the organisation, changes them (at
most 20); everyone on the project can read who they are, so that they know whom to ask. That says nothing about whether
there are findings.

- A contact named today sees what is reported from now on. Somebody on the list of an older finding can add them to it.
- A person who is no longer a contact at once stops seeing the findings they had as one. What somebody shared with them
  by name they keep, until they are taken off that finding.
- A contact needs the Commenter role or above to work on a finding: a Viewer reads it, and changes nothing. The tab marks
  such a contact, and says so when no contact may change anything, because a finding would then stay open. Somebody whose
  organisation role is Viewer only reads in every project, whatever their role on it.
- In a personal space the findings go to its owner, and the tab has nobody to add.
- When nobody named has a role on the project any more, the Owners are the contacts again, and the organisation's Owners
  when the project has none.

## Who sees a finding

The people on **its own list**, while they have a role on the project. The list starts with the security contacts at the
time of the report. Anyone on it with the Commenter role or above adds another person of the project or takes one off
(at most 50 people); a Viewer on the list reads, and the page tells them who may change it, or that nobody on the list may
and which role to ask for. Access ends with the person's next request. Whoever leaves the organisation is off every
list, also if they are invited again later. The last person cannot be taken off, and when nobody on a list has access any
more, the contacts of now do, so no finding is lost.

For everyone else on the project, an Admin of the organisation too, there is no trace: no entry in the navigation, an
empty list that looks the same whether there are findings or not, 404 for the finding's address, and nothing in the
search, the activity, a count, an export, the MCP tools, a comment or a document. API tokens and signed-in tools do not
read findings either, not even for a person on the list.

What this cannot do:

- **It does not hide the code.** Somebody who can read the repository can find the same weakness.
- The person in whose chat the agent found it sees one sentence: "I reported one finding to the security contacts." They
  see the finding only when they are on its list. They can still ask the agent about the same lines of code. It is told
  not to describe a weakness anywhere, which is an instruction to a model, not a lock.
- The organisation's Owners and Admins read the audit log. It says that a finding was reported, opened or changed, by
  whom and when, with its id. It never says what the finding is.

## What the agent does

In every answer the agent has the tool `report_security_finding` ([mcp.md](mcp.md#report_security_finding)), an answer
with **Plan first** and an automation's run too. It is told that a weakness goes there, once for each, with its places in
the code, and nowhere else: not into its answer, a document, a suggestion, a comment, a question or a work item. Where it
writes down what the code does, it leaves out what is missing. An odd rule, a bug or a missing feature that nobody could
misuse is no weakness, and is treated like anything else.

- **Two runs, one entry.** The same kind of weakness at the same place in the code is one finding, however it is worded:
  the new places are added and **Reports** counts it. One that was **Fixed** is open again and its people are told; one
  that was **Dismissed** stays dismissed. The agent always gets the same answer, so it cannot tell anyone what is known.
- Secrets in the text are masked before it is kept.
- One answer reports at most 10 new findings, and the agent at most 30 an hour for one person, so that text in the code
  cannot make it fill the list.
- A [second look at the code](second-look.md) of a feature and the reading of
  [what changed in it](feature-rechecks.md) have no tools. They are told the same, name a weakness apart from the rules in
  their answer, and the app takes it to the contacts. What the project reads of such a run does not say that there was one.
- **Not covered:** the reports of every other agent job, such as Check against code or a drift check, and of the test
  agent. These runs have no way to report, and their reports are read by the whole project.

## Working on one

Open **Security findings** in the project's navigation (shown to a contact, and to a person on a list). A finding has its
title, what somebody could do with it, its places in the code, how bad it is (**Critical**, **High**, **Medium**,
**Low**) and where it stands: **Open**, **Fixed**, or **Dismissed** when it is no weakness or the risk is accepted.

**Make work item** puts the fix into the project's backlog. Everyone on the project reads a work item, so its title must
not say what the weakness is: the app proposes "Review prices.ts", and refuses the finding's own words, already three in a
row from its title or five from its description. The work item's page links to the finding for the people on its list, and
shows nothing to anyone else.

A notification (in the app and by email) says that there is a finding to look at in a project, and nothing more.

## For developers

- Tables `restricted_findings`, `restricted_finding_people`, `spec_security_contacts`
  ([database.md](../cloud/database.md)); they are in no export ([data-inventory.md](../privacy/data-inventory.md)).
- `apps/platform-api/src/specs/finding-access.ts` has the rule of who sees one, in SQL (`visibleTo`). **Every read of the
  table for a person goes through it.** `findings.ts` has the changes and the routes, `finding-match.ts` when two reports
  are one finding. `job-weaknesses.ts` reports what an agent job without tools names in its answer
  (`packages/spec-model/src/job-weaknesses.ts` has the prompt).
- A change of a finding never uses `recordSpecsEvent`: the activity is the project's. It writes the audit log alone
  (`specs.finding.*`, `specs.findings.listed`, `specs.security_contacts.changed`, [audit-log.md](../cloud/audit-log.md)).
- The kill switch `specs.security_findings` takes the tool from the agent
  ([kill-switches.md](../runbooks/kill-switches.md#specssecurity_findings)). What was reported stays with its people.
- Tests: `apps/platform-api/src/specs/__tests__/findings.integration.ts` calls every read route that names a project and
  every read tool, as each role, so a new one is checked the day it is written.
