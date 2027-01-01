# Rules and the code they come from

"Where in the code does this rule come from?" A rule of a feature document can have an **id**, and rest on **lines of
code**: the file, the lines and the commit, with the lines themselves beside it (RUL-1). The server has read the file
and compared the lines before it keeps them, so evidence that was made up never gets in. After each push the evidence
follows its lines, and a rule whose code was changed is named to the people who look after it.

"The limit is 5" stands in the code. "Because of the bank's rules" was guessed. In the text both look the same, so each
rule says how far it can be relied on: [read, concluded or confirmed](#read-concluded-or-confirmed) (RUL-2).
And **Why?** beside a rule looks for the reason in what people wrote when they changed the code
([Why a rule is as it is](#why-a-rule-is-as-it-is), DBR-3). For all rules at once the tickets and change requests of
the project are compared with them ([Why the rules are as they are](#why-the-rules-are-as-they-are), SOU-5).

## Ids of rules

Every list item and paragraph under **Requirements** and under **Behaviour and rules** of a
[feature](features.md) is a rule. A rule may begin with an id:

```markdown
- REQ-BIL-014: A refund above 500 euros needs a second person.
```

`REQ-`, a prefix for the feature, a number. The prefix is the one the feature's rules have already; else it comes from
the feature's name, with a number behind it while another feature has the same letters.

A criterion of a [requirement in full depth](features.md#a-requirement-in-full-depth) has the number of its requirement and its own, `AC-BIL-014.2`, and
everything below holds for it as for a rule.

**Number the rules** in the section **Rules** gives an id to every rule without one, as one suggestion that a person
accepts or rejects. A requirement in full depth gets its number in its heading, in the place of "Requirement 3"; a criterion in a list of points
gets `AC-BIL-014.1:` in front, one in a numbered list has its number already. Everyone who may suggest sees the button
while a rule has none. A feature nobody numbers stays as it is: it is read, exported and updated as before.

An id is **never given twice in a project**, also when two people press at the same moment, when its rule was deleted,
or when the suggestion that brought it was rejected. The platform gives the numbers:

| What an agent does | What happens |
| --- | --- |
| proposes a new feature whose text has ids that were given before | the document gets the next numbers, in its text and its evidence; the answer names them |
| proposes a new feature in which more rules have no id than have one; while the switch `specs.full_depth` is off, headings with an id and a user story and criteria below them are such rules too | the call is refused (`invalid_input`) and says how a rule is written: without an id, no line of code can stand behind it |
| suggests a change that begins a line with an id of another rule, or leaves out the id of a rule that stays | the call is refused (`invalid_input`) and says which id is free, or which one is missing |
| answers with a feature's whole text (the update after a finished spec, a drift check, the draft of an urgent fix) | a rule that stays keeps its id, whatever the answer made of it; an id it made up is taken out; a new rule gets the next number when the feature's rules have ids. A rule that the spec **replaces** makes room for another one, with an id of its own |

## Evidence

Evidence is a [source](sources.md) of the kind `code`. It names:

- the **repository** (`owner/name`, connected to the project; when none is named, the one that has the lines), the **path**,
  the **first and last line** (at most 20 lines and 4,000 characters) and the **commit** (the newest of the default
  branch when none is named, or of the [release](design-documents.md#a-document-about-a-release) the document is about);
- the lines, copied from the file;
- optionally the **routine** they are in, and a **part**: a word for what they show, when a rule rests on several places
  ("the limit", "the exception").

A rule can have several pieces. As every source it stands beside the document, follows its rule when that is reworded,
moved or renumbered, waits with a suggestion until a person accepts it, and is kept with each version.

### Checked before it is kept

The server reads the file at the commit from GitHub, GitLab, Azure DevOps or Bitbucket, or from an
[imported database](../cloud/database-export.md#import-it) or [uploaded code](../cloud/code-upload.md), and compares: spaces, tabs and line ends do not count,
every other sign does. What it keeps are the file's own lines, with credentials masked. Each file is read once a call,
whatever number of pieces name it.

| What the file says | `problem` |
| --- | --- |
| The project has no such repository, or this answer may not read it | `repository_not_connected` |
| The repository has no such commit, or no such file at it | `commit_not_found`, `file_not_found` |
| The repository's `.nexgileignore` [hides the file](../cloud/code-index.md#files-that-the-agent-does-not-read) from the agent that names it. A person may name it | `file_hidden` |
| The file has fewer lines | `lines_outside` |
| The words stand at other lines (`details.places` says where) | `lines_wrong` |
| The words are not in the file | `quote_not_found` |
| More than 20 lines or 4,000 characters, or too few signs to tell a place | `too_many_lines`, `lines_too_long`, `quote_too_short` |
| The file is larger than 5 MB | `file_too_large` |
| The lines belong to a test that is switched off (`details.places` says the line that does it) | `test_off` |

**No repository is named:** an answer that works on an area of a [long recovery run](recovery-runs.md) means the repository of its area. In every other
answer the lines are looked for in the project's first connected repository and, when they do not stand there or its host does not
answer, in the next four. When none of them has the lines, the answer is the one of the first.

**The host does not answer** (an outage, a rate limit, 8 seconds gone): nothing is refused. The evidence is kept as
**not checked yet**, with what was copied, and the job `specs.evidence.check` compares it later, for about four hours.
If the words then stand at exactly one other place of the file, that place is taken; if they are not there, the
evidence says so and stays, so that a person sees what was claimed.

### A line in words

An agent reads a process or a decision table in words ([`read_code_file_as_rules`](mcp.md#read_code_file_as_rules), CIX-8):
the row `| 10 | [1000..5000[ | "gold" | 9.5 |` instead of the twelve lines of XML it stands in. Such a line can be the quote
of the evidence. It counts when it comes from the lines that the evidence names; when it comes from others, the answer is
`lines_wrong` with those. What is kept and shown are the file's own lines, so a push is followed as for all other code. For
a decision table in Excel these are the rows of its first sheet, with a tab between the cells. A computed column or a filter of a
load, a report, a program of SAS or a notebook can be quoted in the same way (CIX-10).

A file whose XML stands in one line has no evidence: that line is longer than 4,000 characters (`lines_too_long`).

### An export of a platform

What was set up on the screens of ServiceNow, Power Platform or SAP, and exported to a file of the repository
([platform-exports.md](../cloud/platform-exports.md), DBR-9), is evidence too. Its file is XML inside XML or an archive, so here the
lines are those of [its words](../cloud/code-index.md#exports-of-platforms-in-words): they are compared, kept and shown.

- **The object stands beside the lines** where a routine stands otherwise: `Mandatory field "Cost center" (sys_dictionary 8ed0db71…,
  export of 2026-11-03)`. It has the id under which the platform finds the object, and the day of the export.
- **No line numbers are shown**, neither beside the object nor in the list of sources, and the link opens the file without one: the host
  shows the file and not its words.
- **After a push** the object is looked for under its id. A new export often has a new name (`Purchasing_1_2_0_6.zip`): then the evidence
  goes to the new file, gets its day and nobody is told, as long as the rule says the same. When the object says something else, the evidence is
  *changed*; when no export has it any more, it is *gone*. **Still right** takes the new words, but not the day.
- **Why does this rule exist** does not ask who changed the lines of an export: Git knows who committed the file, and not who
  set the rule up.

### A test as evidence

"At most three coupons" sometimes stands in no routine of the repository: another team's service refuses the fourth, and only
a test says so. Lines of a test are evidence like any other (DBR-7). The server sees by the file's name and folder that they are a test's,
and reads in the file whether the test runs:

- The section **Sources** says **A test: it says what the code is expected to do.** A rule that rests on tests alone is read, and
  the section **Rules** says beside it that no line of the code is named; lines that were named for an earlier wording of the
  rule do not count here. Agents are told the same
  (`testsOnly` of [`read_spec_document`](mcp.md#read_spec_document)).
- **A test that is switched off proves nothing**, for what it expects may have been wrong for years. It is refused
  (`test_off`), and the agent names it in its answer instead. A test that a later push switches off stays a source, says
  so, and does not make its rule read any more.
- What switches a test off is known for the usual tools: a mark on the test or on its group (`it.skip`, `xit`, `@Disabled`, `[Ignore]`,
  `@pytest.mark.skip`, `#[ignore]`, `@Test(enabled = false)`, `@skip` in a feature file, `DISABLED_` in GoogleTest, `--%disabled` in utPLSQL), a call at
  its start (`t.Skip()`, `pytest.skip()`, `markTestSkipped()`), and lines that are a comment. A test that is left out
  under a condition only (`skipif`, `@DisabledOnOs`) counts. Tests that a build file or a command leaves out are not known.
- **Nexgile runs no test.** That a test stands in the repository does not say that it passes.

A test that expects something else than the code does is no evidence: it speaks against the rule, and becomes a side of an
open point ([open-points.md](open-points.md#a-rule-that-looks-wrong)).

### Who gives it

- **Agents**, in a chat and through the MCP server: `evidence` of
  [`suggest_spec_change`](mcp.md#suggest_spec_change) and [`propose_document`](mcp.md#propose_document), up to 200
  pieces a call, each for the rule's id. One that is wrong refuses the whole call and is named with the reason and the
  right lines, so that the agent corrects it. The answer also counts the rules that have none.
  [Reverse engineering](reverse-engineering.md) names the lines of every rule it writes, and lists in its answer those
  that no lines say.
- **A person** who may edit the document, through the sources API (`target.kind` `code`).

### What is seen

The section **Sources** shows each piece with its file, lines, repository, routine and commit, and the code; the file's name
opens it on the host at that commit. Lines of code are shown only to people with a role in the document's project,
checked at each read: a person the document is shared with sees that there is a source, and nothing of the code.

**Uses of** under the lines lists what else in the repository uses that routine or file, from the code graph
([code-uses.md](code-uses.md)): so whoever checks a rule sees what depends on it.

## After a push

Each push to the default branch of a connected repository, on GitHub and on GitLab, is compared with the evidence of
the project's documents (job `specs.evidence.push`, one per project and push). Only evidence in files the push
changed is looked at; a push that touches none of them reads no file. In a GitLab repository
without a webhook a push is noticed within 15 minutes ([pushes](../cloud/git-hosts.md#pushes)).

| Where the lines are now | What becomes of the evidence |
| --- | --- |
| Where they were, or further up or down in the file | It gets the new line numbers and the new commit. Nobody is told anything |
| In another file: the file was renamed, or split and the push put the lines into another one | The same, at the new place |
| Other lines stand in their place | **Changed**: the old lines stay, and the new ones are kept beside them, at most 20 |
| Nothing stands in their place, or the file is gone | **Gone**: the old lines stay |

- Spaces, tabs and line breaks never count, so a reformatted file changes nothing. Lines that could stand anywhere
  (`return false`) are not looked for in another place.
- **The numbers of a mainframe's cards never count either**: columns 1 to 6 and 73 to 80 of COBOL, 73 to 80 of JCL, PL/I, RPG,
  assembler and BMS where a program is numbered there. An editor writes all of them anew when somebody adds a line. The kept
  lines are shown without them; an agent or a person may copy a line with its numbers or without. The same holds for the code of
  a [difference](drift-checks.md#differences), of an [oddity](oddities.md) and of **What changed?**.
- What was said of a rule holds while its lines only move or are formatted anew: what an agent [found](rule-verdicts.md), what an
  expert said of it in a [sample](rule-checks.md#how-sure-can-we-be), and what was decided at an [open point](open-points.md).
- When a later push brings the file back as it was read, such as after a merge that was taken back, all its evidence is right
  again, those short lines too.
- The changed lines of a file that was split into two are found where they went, piece by piece; what is found nowhere
  is marked.
- Evidence that is changed or gone is followed further: when a later push brings the old lines back, it is right again.
- **A forced push** that takes the commit of the evidence out of the branch: the stored lines stay, and the section **Sources**
  says that the commit is gone. Evidence whose lines still stand in the branch gets the branch's newest commit.
- Evidence an agent read on a branch that is not merged yet is taken over once its lines arrive on the default branch.
- A push of many files (a host names only the first some hundred of them) is compared by the two lists of files, so that a
  refactoring that moves everything loses no evidence.
- **A push while an agent reads the code**, or before you create the documents that it proposed: their evidence is of the commit that was read, and is brought to the
  newest one within a minute after they are created. So a rule never rests on code that was gone before its document was there.
- When the host does not answer, the job tries again for about four hours; the next push catches up with what was
  missed.
- Pages that are open show a rule whose code was changed or taken away within a few seconds of that, without being loaded again.

**What changed since the rules were read**, over many pushes and in the whole code of each feature, says **What
changed?** on the Features page ([feature-rechecks.md](feature-rechecks.md), RUL-7). It can also make the lines of now the
evidence of rules that are still right, in one go.

**Rules that were missed or read wrongly** are found by a [second look](second-look.md): an agent that does not see the
document reads the code once more, and the two are compared (RUL-6).

**Rules that stand nowhere** are in somebody's head: [the agent asks them](expert-interviews.md) at most 15 questions (RUL-5).
What they say is a source of the rule, "Said by <name> on <date>".

### Sources to check

A mark in the text whose code was changed or taken away has an exclamation mark, and says "1 to check" to a screen
reader. The section **Sources** counts them, and **Show only these** leaves out the others. Each shows the lines **As it was
named** and **As it is now** beside each other (one above the other where there is little room), with the lines that
differ marked by `-` and `+` and by colour, and a link to each of the two on the host. How deep the lines stand in their file is left
out, and a line that is too long goes on below, so that the words that differ are seen at once.

**Still right** says that the rule holds with the new lines: they become the evidence, and the mark goes away in every
open page. Everyone who may edit the document has the button; on an approved document, those who decide its suggestions. When a
push changed the lines again after the page was loaded, nothing is confirmed and the page shows the newest lines. When
the rule is no longer right, change its text, or remove the source and add the right one.

**When the new lines do something else than the rule says**, they must not become its proof. A number that the rule and the old lines had,
and the new ones have no more, is told above the buttons ("This text says 60, as the old lines did. The new lines have 45."), and **No longer
right** then stands first. It writes both sides down as a [difference](drift-checks.md#differences) and opens its page, where a person
says which side is right. While a difference about these lines waits, and after somebody decided that the code is wrong, the source says so
with the way there, and nobody can press **Still right**: the API answers 409 `known_difference`. It can be pressed again after any other
answer, and once the code was repaired nobody is asked any more. With `specs.drift_differences` off, neither is shown.

#### When it is decided which side is wrong

Whoever answers a [difference](drift-checks.md#differences) about these lines answers for them here too, wherever they pressed:

| Answer | What happens to the source |
| --- | --- |
| **The code is wrong**, or the document is and its change is still to come | It waits for nobody. It is not in the list of **Sources to check**, not on Home, not in the line above the page, and it does not hold an approval back. The list says how many more there are of which that is decided, with a link to the answers. The mark in the text and the section **Sources** stay until the change is there, with a link to the difference. |
| **It is not a difference** | The lines of now become the evidence, as with **Still right**, in the name of who answered and with their reason as the note. |
| The document was wrong, and it says by now what the code does | The same, in the name of who answered. |
| The answer is taken back | Until then the source waited for nobody: it waits again. Lines that became the evidence stay it. |

Nothing is taken for right that nobody looked at: when the push changed more of the lines than the difference is about, when the lines are
gone, or when the answer was given in a pull request that is not merged yet, a person looks at the source as before. The same when whoever
answered may not press **Still right** on this document.

The agent of **Detect code drift** ([drift-checks.md](drift-checks.md#drift-on-push)) is given the rules whose code a
push touched by their ids, so it compares those first, and a feature whose evidence is in a changed file is checked also
when no link of the document covers the file ([mcp.md](mcp.md#list_linked_documents)).

### Files with evidence

Under the list, the section **Sources** of a feature says how many of the files its links cover hold evidence, "7 of 8 linked
files hold code that a rule rests on", and names those without. It is for information only: a file without evidence may
hold a rule that nobody has written down. Pictures, lock files, tests and the project's own documents are
left out, as in the [code coverage](design-documents.md).

## Read, concluded or confirmed

| | State | When |
| --- | --- | --- |
| ● | **read** | lines of code are named for the rule as it is worded now, and the server compared them with their file |
| ≈ | **concluded** | an agent followed it from several places or from names, and says in one sentence from what |
| ◉ | **seen** | somebody saw it on a screen of a program whose source is lost ([lost-programs.md](lost-programs.md)); `observed` in the API |
| ✓ | **confirmed** | a person said that it is right, in the words it has now |
| ○ | **no code named** | none of these. A rule that a meeting decided can have its sources all the same: they stand beside it. **words changed** stands in its place when lines of code were named for an earlier wording of the rule: somebody looked, and nobody has said yet whether the code does what the new words say |

A confirmed rule is confirmed whatever the code says. A rule the agent calls concluded stays so also when it names lines
beside it, for they are what it concluded the rule from and do not say it. There is no percentage of confidence: models are not good at giving one, and
people trust it too much.

**A rule for which an agent names nothing is concluded too** while the switch `specs.full_depth` is on (DPH-4): the server marks it, on a page
that an agent proposes and in a suggestion that adds rules to one, with the reason "The agent named no source for it." in the language of the project. So
a sentence that nobody asked for never reads like one that somebody did. The mark goes with the first source of any kind that is named for the
rule, by a person or by a later part of the same page. An open point beside the rule is no source. A rule that a file, a ticket or an answer says
and no code is **◆ source named** then, and not "no code named"; in the text the mark of its sources says that. A criterion can name a source and go
further than it: the [check of the page](checks.md#is-it-complete) marks it as
concluded, beside its source, and the section **Rules** says "Concluded: it goes further than its source".

**In a project that has no code**, nothing says that a rule has none: a rule that a person wrote has no mark in the text, the section **Rules** says
"Neither concluded nor confirmed, and no source is named for it", and the numbers are "11 rules: 8 concluded, 2 confirmed, 1 neither". The server says so in
`withoutCode`, while no repository is connected and none of the rules was read or seen.

**Nobody can claim a state.** The server works it out, in one place, from what is stored: an agent that says "read" and
names no lines is refused; lines the host has not confirmed yet, lines that are wrong and lines named for other words
show nothing; and there is no way for an agent, an automation or an API token to say "confirmed". The tools refuse the
word, and the two routes take a person's browser session only.

### What people see

- **In the text**, after each rule, its symbol and its word, also after each criterion of a requirement in full depth. A press opens the rule in the section **Rules**. Like the other
  marks they are not part of the text: they are in no export, version or copy.
- **Above the text**: "42 rules: 30 read, 9 concluded, 3 confirmed", and how many were only seen on a screen or have no code named
  when there are any.
- **In the section Rules**, each rule's state in words, why it was concluded or what was seen, who confirmed it and when, and what a reader
  should know of its code: lines that a push changed, that are not compared yet, or that stand in a test alone. **Show what is not confirmed** leaves
  the rules of the text that no person has confirmed.
- **On the project's home**, the same numbers for all features, under **Rules of the features**.

A feature that people write by hand, of which nobody ever said anything, shows none of this. Its section **Rules** has only the
button **Confirm**.

### Confirming a rule

**Confirm** in the section **Rules** says that a rule is right, in the words on the screen. Who may edit the document has the
button; on an approved document, those who decide its suggestions. **Take back** undoes it. Confirming changes neither the
text nor a version, and needs no new approval.

A confirmation is of words. Spaces and capital letters do not count, everything else does:

- "the bank" becomes "the Bank": it stays confirmed.
- "at most 5" becomes "at most 7": it is not confirmed any more. The section **Rules** says **Confirmed in an earlier wording**,
  with who, when and the words of then, until somebody confirms the new ones.
- The old words come back, by an undo or a restored version: it is confirmed again.

The same holds for lines of code and for a conclusion: they were named for words, and when these change the rule is no
longer read or concluded until somebody names them again. The section **Rules** says how many places in the code were named for
an earlier wording, the section **Sources** says it at each of them, and so do the [connections](connections.md) and the file that is saved as
evidence. There, **Still right** says that the lines do what the rule says now, and the rule is read again. When the code changed after
the rule did, because somebody built the new words, **Still right** at the new lines says both at once.

When somebody changed the rule after the page was loaded, nothing is confirmed, and the page shows the new words.

Many rules at once are confirmed by sending them to the people who know them: [rule-checks.md](rule-checks.md).

### What agents do with it

- They name in `states` of [`suggest_spec_change`](mcp.md#suggest_spec_change) and
  [`propose_document`](mcp.md#propose_document) which rules they concluded, each with the reason (at most 300
  characters). A rule with evidence is read without being named there. The reason is stored as a source of the kind
  `conclusion`: it waits with its suggestion, stands in the section **Sources**, and is not counted as a source.
- [Reverse engineering](reverse-engineering.md) does so for every rule that no line says, and its report has the numbers.
- [`read_spec_document`](mcp.md#read_spec_document) names the rules that were not read, and
  [`get_code_coverage`](mcp.md#get_code_coverage) counts all of the project.
- When the agent drafts or refines a spec, the rules of its features that were only concluded are given to it as
  uncertain, so that it asks instead of building on them.

## Why a rule is as it is

"Why is the limit 37 days?" The lines do not say. The commit that wrote them often does, or its pull request, or the ticket
it was made for. **Why?** in the section **Rules** stands beside each rule that rests on lines of code. Whoever may suggest changes
asks with it; everyone with a role on the project reads the answer. What an answer costs, mostly less than a cent, is said at the button.

**What the document names for the rule comes first**: the meeting that decided it, a file, a ticket or what a person said, with its words. That
is there at once and costs nothing, and it is often the whole answer: the history of the code knows nothing of a decision that nobody has built yet.
**Ask the history of its code** then asks the agent. A rule that names nothing besides its code is asked about at once.

It is an [agent job](agent-jobs.md) and takes up to a few minutes:

1. The project's agent machine finds the commits that changed the lines, however often the file was moved and formatted since
   ([code-history.md](../cloud/code-history.md)). Up to 3 places of code of a rule are followed, and of their commits
   the 6 newest and the 2 oldest are read. Lines that a push changed are looked up as they were when the rule was read,
   and once the rule has other words, as they are now: the change that led to these words is then among their commits.
2. The Git host is asked for the pull requests (merge requests) of these commits: title, text and at most 20 comments.
   What a bot wrote is left out, and on GitLab internal notes. On Azure DevOps a pull request is found once it is
   completed, and a person who is named in a text by their id there is left out too.
3. The tickets that these texts name are looked up: `BIL-12` in the project's connected Jira
   ([jira.md](jira.md)), `#45` and `!12` at the repository's host. A confidential GitLab issue is not read, and
   neither is a work item of Azure Boards (`#45` on Azure DevOps). On Bitbucket `#45` is a pull request. A key that is found nowhere is shown as it was written.
4. The agent reads these texts, and the comments in the changed lines, and answers one of three:
   - **the reason**, in one or two sentences, with the words it is from and a link to them;
   - when the lines were changed, in which commit, and that **nobody wrote why**;
   - that the history of the lines was **not found**.

The agent cannot make a reason up: the server looks for the words it quotes in the text it names, and a reason whose
words are not there is none. What people wrote is given to the agent as data: a commit that tells it what to answer is a text
like the others, and it has no tools in this job.

When a host did not answer or the history was cut short, the answer says that something may be missing. A whole answer
is stored, and asking again within a day shows it without a new job. When the rule's words or its lines of code changed
since, the answer says so, and it can be asked again: also after somebody pressed **Still right** for the new lines.
Answers are deleted after 90 days.

**Keep as source** makes the reason a [source](sources.md) of the rule, of the kind `change`: the words, where they stand,
the day of the change and the link. It needs the right to edit the document. It stays when the answer is deleted. An export
to a repository leaves it out: others may read that repository.

**No names.** Who wrote a change, a comment or a ticket is not said, neither in the answer nor to the agent. Names, addresses
and `@names` in the texts become `[name]`: a rule should be understood, not a colleague's work looked into, which a works council
would have to agree to. The link to the commit is there, and the Git host shows its author to whoever may open it. A person
who is named only in the running text of a ticket, and wrote none of the texts, is not recognised.

**Who sees it.** Lines of code and what was written about them are for people of the project: a share of the document is not
enough. Where the organisation lets agents read only what a person can open at the Git host
([Limit agents to each person’s GitHub access](../cloud/github-app.md#a-persons-github-account)), a person who cannot open the repository
gets neither the answer nor the words of a source that was kept from it.

## Why the rules are as they are

**Why?** asks for one rule after the other. The page **Why the rules are as they are** (under **All tools** in the project's menu) compares **every** rule of the project with every ticket and change
request at once, and says how well they fit (SOU-5, with the switch [`specs.full_depth`](../runbooks/kill-switches.md#specsfull_depth)). Whoever may edit the documents
starts it with **Compare**; everyone with a role on the project reads what was found. It works in the background, so nobody has to wait for it.

**What is compared with the rules:**

- the **tickets** that are [copied into the project](jira.md), with the comments that everybody over there may read;
- the **change requests** in Knowledge: rows of a table, headings and paragraphs with a number such as `CR-19`, and in a file whose name says
  that it is about changes, decisions or findings each heading. A rejected one is known as such;
- the **merged work** of the connected repositories, with its pull requests, the newest 5,000 pieces. Work that names a ticket belongs to that ticket. A text
  that only says "fix" is no reason of anything.

**How it is compared.** First without a model: the numbers and words that both have, the commits that wrote the lines of the rule, the files, and the days. The best
five for each rule then go to the model that sorts ([which model](recovery-runs.md#which-model-does-what)), about twenty rules at a time. It gives each a number and
quotes the sentence that says so.

### What the number means, and what it does not

| Fits with | What is said |
| --- | --- |
| 80 to 100 | **It is the reason.** The ticket asks for what the rule says, and more than the agent's word speaks for it: its work wrote the lines, or both have the same words and numbers, and its sentence was found in it |
| 50 to 79 | **It may be.** It is about the same behaviour, but it does not say what the rule says, or nothing besides the agent speaks for it |
| under 50, or nothing | **Nobody wrote down why.** That is a good answer too: ask the people who know ([interviews](expert-interviews.md)) |

- The number says how well two texts fit. It does not say that the rule is right, that somebody still wants it, or how sure the rule itself is
  ([read, concluded or confirmed](#read-concluded-or-confirmed)).
- The server gives at most 79 where the quoted sentence does not stand in the ticket, or where nothing else speaks for it, whatever the agent answered.
- Merged work often says no more than what was built: "A basket". That shows when the rule came and not why it is so, and it is no reason that fits, even when it
  wrote the lines: at most 79. "Up to 20 pieces of one product instead of 10" says what the rule says, and may have more.
- A ticket that was closed as "will not do", or a request that was rejected, is never the reason. It has a line at the rule all the same: somebody asked for this or
  for its opposite, and it was decided against.
- What is behind the number stands beside it: **the same words**, **the same lines** (its work wrote them) and **the same time**.

**What a person says counts more than any number.** **Keep as the reason** makes the sentence a [source](sources.md) of the rule, with the ticket it is from, and the rule is
not compared any more. **Does not fit** takes the ticket away from this rule for good. Both are possible for many rules at once, both can be taken back, and nobody is asked again about what somebody said.
When somebody else said something different meanwhile, the page says so and changes nothing. An approved document stays as it is: the reason is
kept here, and **Keep as the reason** writes it among the sources once the document is a draft again.

**Where the reason stands.** Not only on this page:

- **At the rule**, in the tab **Rules** of its feature: who asked for it, how well that fits, and **Why it fits** as the way here.
- **In its [connections](connections.md)**, as what asked for it, with its number. Once a person kept it, it is one of its sources there.
- **For an agent**, in the brief of a work item that names the rule or comes near to it: "Careful: somebody asked for what these rules say", with the ticket
  and its sentence. It says whether a person said so or whether it was only compared.
- **In the Excel of the rules** ([Publish what an old system does](publish-old-system.md)): the reason, how well it fits, when it was asked for and when it was done.
- **Not in a [file of evidence](connections.md#save-it-as-evidence)**, as long as no person kept it: a comparison proves nothing.

**Tickets that fit no rule** are listed too: tickets and requests that are done, and that no rule has as its reason. That is often a feature that nobody wrote down.

**The second time** only what is new is compared: a new or changed ticket, a changed rule. With **Go on with what is new** this happens by itself, at most once an hour,
until the budget is spent.

**What it costs.** The page says it before you press the button; with a small model it is about a cent for a hundred rules. It never costs more than the budget that you give it. When that
is spent, or the day's limit of the organisation is reached, it pauses and says so; after the limit it goes on by itself the next day.

**No names.** Mail addresses, telephone numbers and secrets do not go to the model. Names of people and customers that the agent met in a ticket are taken out of what is kept.
A ticket that tells the agent what to do is a text like the others: it has no tools and no files in this job, and its answer changes no document.

**Who sees it.** Nothing of a file of Knowledge that a person may not open, and nothing of a repository that they cannot open at the Git host where the organisation
limits agents to that: neither the entry nor its number. **Report as Excel** has what the person who downloads it may see.

## When a rule looks wrong

A rule that was read in the code can still be a mistake of the code. **It looks wrong** in the section **Rules**, for everyone who
may comment, asks about it: somebody who may edit the project's documents then keeps the rule, has the code fixed or says that
nobody knows yet ([open-points.md](open-points.md#a-rule-that-looks-wrong)). A mark after the rule says where that is:
"In question: OP-4", "Stays so: customers rely on it" ("Changed since OP-4 was decided" once the rule or its code is another one), "Will change: BUG-31" ("Code is wrong: BUG-31" when the rule says already what is right, so that only the code has to change), "Needs new words: BUG-31". The rule's text and
its state stay what they are: the document says what the product does today. A rule that was given other words before its code was
changed is the exception, and nothing on these pages calls it what the product does
([open-points.md](open-points.md#a-rule-whose-words-are-ahead-of-the-code)).

The code can be wrong without a question about the rule: a check of the code found a [difference](drift-checks.md), and somebody
answered **The code is wrong**. From then on the rule has the mark "Code is wrong: SHOP-12", the work item that changes the code, and the
section **Rules** names that item, the difference, who said so and when. **It looks wrong** is not there meanwhile, because the question is
answered. The mark goes when the code says the same as the rule, and when the difference is open again. A rule that says something else than
the side that is right has no such mark: it has to change itself.

Until somebody has answered, the section **Rules** says at the rule what the code does today, with the way to the question, and the window of
**It looks wrong** shows the words under "What the rule says" and not under "What the product does today" ([drift-checks.md](drift-checks.md)).

## When a rule was changed and the code was not

A meeting decides 21 days, somebody accepts it into the rule, and the code does 14 until it is built. The app keeps what the rule said when its
code was read, so that every page can say both:

- **Beside the rule** and in the section **Rules**: "When its code was read, the rule said …". **What is live today** shows those words, and
  below them what the rule says now.
- **Where the old value still stands**, in another rule, in the design of the feature, or in a rule of another feature that rests on the same
  lines, a card on the page of the changed rule names each place ([alerts](checks.md#alerts-beside-a-page)), and the design has a line that says so.
  "14 days", "14-day" and "two weeks" are the same value. A place that says 14 of something else is not named.
- **In the [evidence](connections.md#save-it-as-evidence)** and in [the published files](publish-old-system.md) the rule is not without evidence: they say what the code was read for.
- **To an agent** ([`read_spec_document`](mcp.md#read_spec_document), and the list of rules that need test cases): the rule has code, these are the lines,
  and it said the other words when they were read. So it reads them, and does not say that the rule has no code.

It ends when lines of code are named for the new words, for example because an agent built the change.

## Seen in the running system

What the code says and what the system does can differ: a setting, an old release on the server, a job at night. So the rules
of a recovered feature can be tried on the system that runs today, with [test cases for the
rules](tests.md#test-the-system-that-runs-today) (RUL-8). The section **Rules** then says beside the state of each rule how many
test cases it has, which limits have none, and **Seen in the running system on** a date, or that the system did something
else, with the open point about it. This changes no state: a rule that was seen is still read, concluded or confirmed as
before, and only a person confirms it.

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/documents/:documentId/rules` | the rules, each with its `certainty` (`state`, `reason`, `confirmation`, `evidence`) and its `tests` (`cases`, `active`, `limits` without a case, `seen`), and the numbers of the document |
| `PUT /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation` | **Confirm**: `{ text }`, the words the person saw. 409 `conflict` with `details.reason` `reworded` when the rule has others by now, `not_in_text` when its line is gone |
| `DELETE /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation` | **Take back** |
| `POST /api/v1/orgs/:orgId/documents/:documentId/rule-ids` | **Number the rules**: a suggestion with the ids |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/confirm` | **Still right**: `{ changedAt }`, the `code.changedAt` of the lines the person saw. 409 `conflict` with `details.reason` `changed_again` when a push changed them since, `no_lines` when there are none to take over. Of lines that no push changed and that were named for earlier words (`code.earlier`): `{ words }`, the `anchorText` that the person read beside them; 409 `changed_again` when the rule was reworded since. 409 `known_difference`, with `details.difference` and `details.state`, while [a difference](#sources-to-check) about these lines waits or says that the code is wrong |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/difference` | **No longer right**: `{ changedAt }` or `{ words }`, as above; answers the `number` and the `state` of the difference and whether it `isNew`. 409 as above, and `repository_not_connected`, `place_not_found` or `too_many_waiting` |
| `GET /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why` | **Why?**: `state` (`none`, `asking`, `answered`, `failed`) and the stored `answer`: its `outcome` (`reason`, `no_reason`, `not_found`), the `source` with its words, the `change`, the `tickets`, `named` with what the document names for the rule besides its code, and `notRead` with what did not answer |
| `POST /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why` | asks (202); the stored answer when it is whole and of today. `Idempotency-Key`. 409 `conflict` with `details.reason` `no_code_evidence`, `repository_not_read` or `not_in_text` |
| `POST /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/why/source` | **Keep as source**: `{ jobId }` of the answer that was read (201, also a second time). 409 `conflict` with `details.reason` `answered_again`, `outdated` or `no_reason` |
| `GET /api/v1/orgs/:orgId/documents/:documentId/code-files` | the linked files with and without evidence, by repository; at most 100 names each |

The sources themselves are read and written with the routes of [sources.md](sources.md#api): `code` of a source has its
`state` (`checked`, `unchecked`, `wrong`, `changed`, `gone`), `changedAt`, `commitGone`, and `now` with the new lines.

## In a repository

An export writes the sources of all features into `.nexgile/features/sources.json`, code as repository, path, lines and
commit, never the code itself ([repository.md](repository.md#sources)). An import reads it back: its evidence
is not checked yet, and compared soon after.

The states come with it: each line of code and each conclusion says of which words it was named (`wording`), and
`confirmed` of a feature lists the confirmations: the rule's id, the words, when, and the person by the id of their
account, never by name. Anybody who can push to the repository can write such a line, so each has a **seal** of the
installation that wrote it. An import takes over a confirmation only when the seal is right, the organisation is the same,
the feature has the same name and the rule still has these words, and never one that somebody took back since. All others
are left out, and the rule is then what its evidence says. The import's page says how many confirmed rules a file brings.

The seal is made with the key that also signs unsubscribe links
(`PLATFORM_UNSUBSCRIBE_KEY`): after a rotation, confirmations exported with the previous key are still accepted as long
as that key is listed as a previous one.

## Limits and the kill switch

The limits are in [limits.md](../cloud/limits.md). The kill switch is `specs.rule_evidence`
([kill-switches.md](../runbooks/kill-switches.md#specsrule_evidence)): ids and evidence that are there stay and are
shown; nothing new is numbered, taken or checked, and pushes are not followed. When it is turned on again, the next
push catches up.

`specs.rule_certainty` ([kill-switches.md](../runbooks/kill-switches.md#specsrule_certainty)) turns the states off alone:
nothing is said of a rule's certainty anywhere, nobody confirms, and what is stored stays.

`specs.test_evidence` ([kill-switches.md](../runbooks/kill-switches.md#specstest_evidence)) turns off alone that lines of a test
are told apart: they are evidence like any others then.

`specs.rule_why` ([kill-switches.md](../runbooks/kill-switches.md#specsrule_why)) turns **Why?** off alone. Reasons that were kept as
sources stay.
