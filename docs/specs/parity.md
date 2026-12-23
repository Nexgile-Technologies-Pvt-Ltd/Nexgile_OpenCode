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
person named for it, who may have any role that reads both projects. The person who asked cannot agree. Refusing needs a
reason, and opens the entry again. In a personal space there is nobody else, so one person is enough. A drop takes the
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
system, the run in which it passed. One run cannot count for both. A proof ends when a result is changed, or its run or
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

## Export

**CSV** has one row for each feature, followed by its rules, and what was added at the end. Excel shows umlauts as they
are, and no cell can start a formula. The words of the old rules are left out for someone who may not read them.

## Limits

20 plans a project, 20,000 features and rules a plan (the rest is left out, and the plan says so), 20 pairs an entry, 100
entries in one decision, 2,000 characters a reason. The kill switch is
[`specs.parity`](../runbooks/kill-switches.md#specsparity).
