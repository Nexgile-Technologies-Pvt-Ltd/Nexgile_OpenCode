# Parity plans: does the new system do everything the old one did?

A parity plan compares an old system with the one that replaces it, feature by feature and rule by rule (RPL-1). Each
feature of the old system is an entry. People say what stands for it in the new one, and whether it is **kept**,
**changed** or **dropped**. The numbers always add up to all features of the old system, so "60 features: 41 kept, 9
changed, 4 dropped, 6 open" is true every day, not only on the day somebody made the list.

## The two sides

A plan belongs to the project of the **new** system. Its other side is the **old** one: another project you can read, or
another folder of the same project. A side is a whole feature tree, or one feature document with everything below it (a
folder). Two sides in one project need folders without a common feature. The old system's features and rules come from its
feature documents ([features.md](features.md)); the agent can write those from the code
([reverse-engineering.md](reverse-engineering.md)).

Both sides are read again whenever their documents change:

- A feature or rule that comes up on the old side after the start is **open**, with its date (**late**), because old
  systems keep changing.
- What is on the new side and stands for nothing old is **added**.
- A deleted feature stays in the plan with its last name, marked as gone, on either side. So does a rule that somebody
  decided on. A rule that nobody touched leaves the plan with its line, and so does a feature that is moved out of the
  folder.
- When a folder's document is deleted, its side is empty until somebody chooses another folder. An archived project
  leaves the plan as it was.

## The page

Open **Compare with an old system** on the **Features** page (`…/specs/<KEY>/parity`). **Start a parity plan** asks for a name,
the project of the old system, and a folder on each side (optional when they are two projects). A project may have several
plans, for example one for each part of a big system.

The page shows the numbers first. What waits for a second person, needs another look, came up later or is gone is a link to its
list. Below is the table of features, or of rules. It can be narrowed by state, by what the agent found and by words. The
address holds the plan, the filters and the open entry, so a view can be sent as a link.

Tick up to 100 entries to do one thing with all of them. The bar offers only what fits every ticked entry. After a change,
**Undo** takes all of it back in one step, while nobody changed one of the same entries since. An answer to a drop, a refused
proposal and a proof cannot be undone; decide again instead.

Open an entry to see both sides beside each other, with the numbers that differ marked, what the agent found, the decision with
the words of that day, the proof, a feature's rules, and the history.

## What the agent proposes

**Ask the agent to pair** opens the agent chat with the skill **Parity** ([skills.md](skills.md#parity)) and a request that you
send. The agent goes through the old features folder by folder. For each it names the new features that do the same, with the
rules it compared and a sentence why, or says that it found none. Stop it whenever you like: what it proposed stays, and
**Let the agent go on** continues at the next folder, for you or for a colleague.

- **A proposal pairs and decides nothing.** You accept it, refuse it, or pair the feature yourself, which answers the proposal
  too. After **Refuse proposal** the agent leaves the feature alone, until you choose **Let the agent look again**.
- **Accept pairs** pairs the features and the rules that were compared. **Accept and decide** also decides on the rules that
  nobody decided on: the same ones are kept, the different ones changed, with the agent's sentence as the reason. The feature is
  decided with them when none of its rules stays open: kept, or changed when one of its rules is. When you decide on the
  last open rule later, by itself, the feature waits for a decision of its own, and says so.
- **A rule with another number is never the same.** Nexgile compares the numbers of both wordings itself, so a limit of 5 and
  one of 7, or one of -40 and one of 40, are shown as different even if the agent calls them the same. "18:00", "18" and "6 pm" are
  one number, and so are "30 days" and "thirty days", "1 million" and "1,000,000".
- Rules only on the old side stay open: pair, change or drop them. Rules only on the new side are listed with the feature.
- When a rule changes after the agent compared it, the proposal says that the words changed since.

## Pairs

One old feature may be paired with several new ones, and one new one may stand for several old ones; the same goes for
rules. A rule may be paired with a rule of any feature of the new side. When a feature loses a pair, its rules lose their
pairs in that new feature too.

## Decisions

| State | Means | Needs |
| --- | --- | --- |
| Kept | The same behaviour | A pair |
| Changed | It is there, and does something else | A pair, and a reason: what changed and why |
| Dropped | The new system does not do it | A reason, and a second person |
| Open | Nobody decided yet, or a decision needs another look | |

Only a person decides: an editor, admin or owner of the plan's project who can also read the old project. Nobody decides
on words they cannot see. The agent and other programs can read plans (`list_parity`, [mcp.md](mcp.md#list_parity)) and
decide nothing.

**Dropping needs two people.** What one person drops stays open and waits. An owner or admin of the project agrees, or the
person named for it, who may have any role that reads both projects and gets a notification. The person who asked cannot agree. Refusing needs a
reason, and opens the entry again. In a personal space there is nobody else, so one person is enough. While nobody else can read both
projects yet, the page says so before you ask and beside what waits: it stays open until somebody can. When you are the only
owner or admin who can, you choose the person who agrees. A drop takes the
entry's pairs apart. A dropped feature takes the rules with it that nobody decided on.

A feature cannot be kept while one of its rules was changed or dropped.

**Look again.** A decision is about the words it was made on. When the words change on either side, a feature or rule
goes, or the pairs change, the entry is open again and says why, with the old decision and its words beside it. The same
goes for a kept feature once one of its rules is changed or dropped. When the change is taken back, the decision holds
again. Upper and lower case, spaces, another title and another place are no change. A feature "says" what its rules say;
one without rules what its text says.

Every decision, answer, pair and proof is in the entry's history, with who and when. Taking a decision back keeps it
there.

## Proof

A kept rule is **proved** when its test case passed on both systems: name the case ([tests.md](tests.md)) and, for each
system, the run in which it passed. One run cannot count for both. A run that says which system it tests
([tests.md](tests.md#test-the-system-that-runs-today)) counts for that side only; one that says nothing, for either. When
somebody changes the system of a run later, the proof ends. A proof ends when a result is changed, or its run or
case is deleted. Otherwise the entry is "decided, not proved". A kept feature is proved by its own test, or when all of its
rules are proved.

## Who sees what

| | Names and states | Words of the old rules | Pair, decide, prove | Agree to a drop | Delete a plan |
| --- | --- | --- | --- | --- | --- |
| Reads both projects: viewer, commenter | Yes | Yes | No | When named | No |
| Editor | Yes | Yes | Yes | When named | No |
| Admin, owner | Yes | Yes | Yes | Yes | Yes |
| No role on the old project | Yes | No | No | No | As the role on the new one says |
| No role on the new project | No | No | No | No | No |

Starting a plan therefore shows the names of the old features to everyone who can read the new project. Reasons are part
of the plan, and everyone who sees the plan reads them.

## Old and new side by side

While both systems run, **Transition steps** beside the plan's list say where people use each feature and which system owns
each kind of record, step by step: [transition.md](transition.md). **Plan the switch-over** beside them opens the plan for the
hours in which the new system takes over: [switch-over.md](switch-over.md).

When the new system starts in some countries, at some customers or at some sites first, **Places** says where each feature is
live, and leads from a feature that is not live there to the old one that its pair names: [places.md](places.md).

**Compared results** beside the steps takes what both systems answered differently on the same input, night by night, sorts out what
is expected, and asks for one decision for each new kind of difference: [parallel-runs.md](parallel-runs.md).

When the old system goes, **Close the old system** lists what it leaves behind, asks for a proof of each point, and reminds people of the
archive years later: [close-old-system.md](close-old-system.md).

When two or three old products become one, **Features → Bring products together** makes a plan for each of them and fills it in from one choice
for each feature: [merge-products.md](merge-products.md). Such a plan cannot be deleted while the products are brought together.

## Export

**CSV** has one row for each feature, followed by its rules, and what was added at the end. Excel shows umlauts as they
are, the columns stand apart [in your spreadsheet](work-item-views.md#a-table-in-your-spreadsheet), and no cell can start a formula. The words of the old rules are left out for someone who may not read them.

**Download as Word or PDF** makes a [Word file or a PDF](word-and-pdf.md) for people without an account, such as the customer who agrees
to the list. It has the two systems with the day, the numbers, what is still open, each feature with what it is paired
with, its decision (who, when and why) and its proof, a table of its rules (the old wording, the new wording, the
decision), and what is on the new system only. It holds the plan as it is when it is made, and the whole of it: filters of the page do not
count. For someone without a role on the old project it names the old rules without their words. A file with the words
is refused to its maker once they lose the old project, and any file once the plan is deleted.

## Limits

20 plans a project, 60,000 features and rules a plan (the rest is left out, and the plan says so), 20 pairs an entry, 100
entries in one decision, 2,000 characters a reason. The kill switch is
[`specs.parity`](../runbooks/kill-switches.md#specsparity).
