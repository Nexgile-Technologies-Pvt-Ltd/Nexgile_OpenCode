# Close the old system

The new system runs, and the old one is switched off. Its invoices must be kept for ten years, and two years later nobody can
open the archive. Or a forgotten job still sends a file every night, and a licence is paid for years. RPL-9 makes the list of what has to
be done, asks for a proof of each point, and reminds people of what comes later.

Open a [parity plan](parity.md) and choose **Close the old system** (`…/specs/<KEY>/parity?view=closing`).

**What it does not do:** it switches nothing off, deletes nothing and archives no data. People do that with their own tools, and write
down here that it was done.

## The list

**Start the list** makes a point for each of these: data to keep, data to delete, accounts and keys, jobs, interfaces, certificates and
addresses, licences and contracts, monitoring and backups, documents and links, test systems. Their names are in the language of the
project's documents.

What the old system's project already knows takes the place of the usual point: each of its
[integration sheets](design-documents.md#integrations) becomes an interface with the other side, the contract and its end. An interface whose sheet names no
contact says so. Each chain of an imported [plan of batch jobs](batch-jobs.md) becomes a point with its jobs, and the jobs that
stand alone share one; a plan with more than 50 chains is one point.

A point has a name, a note and somebody who looks after it. Data that is kept also says **for how many years, why, where and who can read
it**; an interface says who is on **the other side**. **What nobody knows yet** has a field of its own, so that a question is not lost in a note.

**Have the agent fill the list** opens Ask the agent with the request filled in. The agent reads the documents of both projects and proposes the
interfaces, jobs, data and so on that they name, each with the passage it found ([mcp.md](mcp.md#propose_closing)). What the documents do
not answer, such as how long something must be kept, it writes down as not known. **Nothing is on the list until a person accepts it**: all points, or the
ones that are ticked. Accepting fills in what a point does not say yet, and never writes over what a person wrote.
What a point names in its note, such as each job of a chain, is not proposed once more.
A point that has a proof already is not filled in: what the agent found becomes a point of its own, which needs its own proof.

**Make work items** makes one for each point that is not done, with what the point says, for the person who looks after it. A point has one
work item; closing the item does not prove the point.

## Proofs

A point is done when it has a proof: a sentence, a link that starts with `https://`, or a file. A file counts once it is uploaded and checked.

**Data to keep and data to delete need a second person**: somebody else looks at the proof and says **I checked it**. Whoever gave the proof cannot
do that. A new proof has to be checked again. A personal space has nobody else, so its owner's proof is enough.
While nobody else may edit the project yet, the list says so: such a point stays open until somebody can, and the system can be closed all
the same, with a reason.

## Close it

**Close the system** asks for the day on which it was switched off. While a point is open, it also asks why the system is closed all the same;
everyone who sees the list reads that reason. An owner or admin of **both** projects closes the system.

From then on

- the points stay as they are; only a proof that was missing can still be given;
- **the old system's project can only be read.** Each of its pages says "Switched off on 1 December 2026; replaced by New shop.", also above
  a document, the map of the designs and Knowledge, and so does the list of projects. Nobody changes anything in it, whatever their role is, and [guests](guests.md) only read too. What somebody [keeps for themselves](private-area.md) in its Knowledge can only be read as well. A page that was open at that moment follows within a second. Where a
  page otherwise names who can do something, such as an Editor or an Admin, it says there that the project can only be read. What took the system's
  place is named only for who may see that project, so a guest of the old one alone reads the day alone. Somebody with a role on a
  part of the new project reads its name, and the list of what was done only who can open it there. It can still be read,
  searched and exported. Whoever could edit its documents also still reads what only they could read before: the
  [questions for people](question-sets.md) with their answers, the [questions to experts](expert-interviews.md), the
  [progress of the checks](rule-checks.md) and who graded which rule of a sample. A viewer and a commenter see as little of that as before. Its owners can still manage who sees it, and people can still take back what is their own, such as a deputy or a running
  job of theirs;
- **nothing comes in from outside**: it takes no feedback and its public form answers like one that is off, tickets of [Jira](jira.md) are neither read nor
  written, and pull requests move no work item. A pull request with the label for [urgent fixes](urgent-fixes.md) is recorded in the next project that is
  connected to the same repository. No project of Jira or another tracker and no file of [Figma](connect-figma.md) can be added there. Those that are
  connected are not read any more, and they can be removed;
- **its specifications stay as they were on that day, also when its code goes on changing.** A push to its [repositories](repository.md), a
  release or a merge changes nothing there: the [evidence of the rules](rule-evidence.md), the differences between code and text, the links to code,
  the marks of an impact analysis and the lines that were recovered stay, and no draft is written for a fix that was merged. Its published pages are
  not changed any more, a [retirement](features.md#retiring-a-feature) that was planned for a later day waits, and it is not asked about a new
  version of a [shared requirement](shared-requirements.md);
- **its [knowledge](knowledge.md) stays as it was on that day**: the files of its connected folders are kept, and nothing is copied again. Where the source
  says [who reads the copies](knowledge.md#who-reads-the-copies), it is still asked every day, so a file that is deleted there opens for nobody any more. An
  Owner or Admin of the organisation who wants to keep such files chooses the people who read them before the folder is deleted. Sources that
  [the organisation shares](share-a-source.md) go on, as they are not the project's. [Meetings](meetings-arrive.md) that somebody chose for it do not come;
- **nobody is reminded of what waits there**, because nobody can do it there: no notice about an approval step, an open point, an urgent fix, new code,
  a fix on a release branch, an idea put off until a day or a request to another project. Rounds of questions stay open, and the regulations it was
  measured against are not looked at again. For the same reason **Waits for you** and the numbers in the menu are empty there, a page shows no
  alert, and the Home of the organisation leaves the project out. What waits is still in its own place, and all of this comes back when the
  system is opened again;
- **its [automations](automations.md#limits-and-switches) rest**: none starts, and what one was doing is canceled within a minute, as nobody could turn
  them off there. They go on when the system is opened again;
- **its agents stop**: one that is at work ends within seconds and writes nothing more, one that waits for its turn does not begin, and work that goes
  on by itself for hours, such as [recovering specs from code](recovery-runs.md), pauses. Work handed to an agent in the cloud stops too: what the agent did so far stays on its branch, and its work item stays as it was.
  The same is so for an agent that [got its work from a ticket](../cloud/agents-in-tickets.md): it says in the ticket why it stopped, and after that it writes nothing there.
  An agent that [runs test cases](tests.md#running-cases-with-the-agent) or goes through a [lost program](lost-programs.md) stops within seconds as well: what it recorded stays, and no picture comes afterwards.
  What they wrote before stays, and what an agent is asked in [Ask the agent](ask-the-agent.md) about the project is answered as before. An answer that
  waits until its person [lets it through](restricted-sources.md) waits on. When the system is opened again, whoever needs them starts them again;
- the later dates are planned.

**Open it again** gives everybody their rights back and takes away the later dates that were planned and that nobody has ticked off. It needs the same
people as closing.

Within a few minutes the project catches up: its repositories, the release branches that it watches and their pull requests are read once more, and it is asked about the newest version of each
shared requirement that it uses. Nobody has to push for that. No automation starts because of it.

Good to know:

- Decide what waits in the old project before you close it, such as approvals and suggestions. Nobody can answer them after that,
  also not the person who was asked by name.
- When the plan compares two states of **one** project, closing makes nothing read-only: the new system lives there.
- An old project that was archived before stays archived, and gets no note.
- When the new project is deleted for good, the old project can be changed again, and catches up as when it is opened again.

## Later dates

For each kind of data that is kept, closing plans two dates:

| Date | When |
| --- | --- |
| Read a sample from the archive | One year after the system was switched off, and then every year |
| Delete the data | When the years it is kept for are over. Without a number of years there is no such date |

**Add a date** makes others: once, or every 1 to 10 years.

A date asks **a role, not a person**: owners, owners and admins, or everyone who edits. Who has the role is looked up on that day, so the
reminder also comes when the person who closed the system left years ago. People with a role on the project itself come first, then those of the
organisation. When nobody is an owner or an editor any more, the project's admins are asked. The reminder comes in the app and by email, and again after 30
days until somebody ticks the date off.

**Tick it off** asks what came of it. "It worked" plans the next date when it repeats. "It did not work" keeps it due. Everything that was
written down stays with the date. When data was deleted, a second person says that it is gone.

Dates can be ticked off after the new system was closed itself. **An archived project sends no reminders**: do not archive the project of
the new system while it has later dates.

## Who may what

| | Reads | Changes points, proofs and dates | Closes and opens again |
| --- | --- | --- | --- |
| Viewer, commenter | Yes | No | No |
| Editor | Yes | Yes | No |
| Admin, owner | Yes | Yes | When they are that on the old project too |

A passage from a document is shown only to who may read that document. Each change is in the activity of the project and in the audit log
(`specs.closing.changed`, `specs.closing.closed`, `specs.closing.reopened`) with numbers, never with a name, a proof or a reason. The kill switch is
`specs.closing`: while it is off, everything can be read, nothing changed, and no reminder is sent. A closed project stays read-only, and can
still be opened again.

## Limits

| What | Limit |
| --- | --- |
| Points of a list | 200 |
| Later dates of a list | 500 |
| A proof | 2,000 characters, or one file as for [work items](work-items.md) |
| What the agent proposes at once | 100 points, each with up to 5 passages |
