# Rules and the code they come from

"Where in the code does this rule come from?" A rule of a feature document can have an **id**, and rest on **lines of
code**: the file, the lines and the commit, with the lines themselves beside it (RUL-1). The server has read the file
and compared the lines before it keeps them, so evidence that was made up never gets in. After each push the evidence
follows its lines, and a rule whose code was changed is named to the people who look after it.

"The limit is 5" stands in the code. "Because of the bank's rules" was guessed. In the text both look the same, so each
rule says how far it can be relied on: [read, concluded or confirmed](#read-concluded-or-confirmed) (RUL-2).

## Ids of rules

Every list item and paragraph under **Requirements** and under **Behaviour and rules** of a
[feature](features.md) is a rule. A rule may begin with an id:

```markdown
- REQ-BIL-014: A refund above 500 euros needs a second person.
```

`REQ-`, a prefix for the feature, a number. The prefix is the one the feature's rules have already; else it comes from
the feature's name, with a number behind it while another feature has the same letters.

**Number the rules** in the **Rules** tab gives an id to every rule without one, as one suggestion that a person
accepts or rejects. Everyone who may suggest sees the button while a rule has none. A feature nobody numbers stays as
it is: it is read, exported and updated as before.

An id is **never given twice in a project**, also when two people press at the same moment, when its rule was deleted,
or when the suggestion that brought it was rejected. The platform gives the numbers:

| What an agent does | What happens |
| --- | --- |
| proposes a new feature whose text has ids that were given before | the document gets the next numbers, in its text and its evidence; the answer names them |
| suggests a change that begins a line with an id of another rule, or leaves out the id of a rule that stays | the call is refused (`invalid_input`) and says which id is free, or which one is missing |
| answers with a feature's whole text (the update after a finished spec, a drift check) | a rule that stays keeps its id, whatever the answer made of it; an id it made up is taken out; a new rule gets the next number when the feature's rules have ids. A rule that the spec **replaces** makes room for another one, with an id of its own |

## Evidence

Evidence is a [source](sources.md) of the kind `code`. It names:

- the **repository** (`owner/name`, connected to the project; the project's first one when none is named), the **path**,
  the **first and last line** (at most 20 lines and 4,000 characters) and the **commit** (the newest of the default
  branch when none is named);
- the lines, copied from the file;
- optionally the **routine** they are in, and a **part**: a word for what they show, when a rule rests on several places
  ("the limit", "the exception").

A rule can have several pieces. As every source it stands beside the document, follows its rule when that is reworded,
moved or renumbered, waits with a suggestion until a person accepts it, and is kept with each version.

### Checked before it is kept

The server reads the file at the commit from GitHub or GitLab, or from an
[imported database](../cloud/database-export.md#import-it), and compares: spaces, tabs and line ends do not count,
every other sign does. What it keeps are the file's own lines, with credentials masked. Each file is read once a call,
whatever number of pieces name it.

| What the file says | `problem` |
| --- | --- |
| The project has no such repository, or this answer may not read it | `repository_not_connected` |
| The repository has no such commit, or no such file at it | `commit_not_found`, `file_not_found` |
| The file has fewer lines | `lines_outside` |
| The words stand at other lines (`details.places` says where) | `lines_wrong` |
| The words are not in the file | `quote_not_found` |
| More than 20 lines or 4,000 characters, or too few signs to tell a place | `too_many_lines`, `lines_too_long`, `quote_too_short` |
| The file is larger than 5 MB | `file_too_large` |

**The host does not answer** (an outage, a rate limit, 8 seconds gone): nothing is refused. The evidence is kept as
**not checked yet**, with what was copied, and the job `specs.evidence.check` compares it later, for about four hours.
If the words then stand at exactly one other place of the file, that place is taken; if they are not there, the
evidence says so and stays, so that a person sees what was claimed.

### Who gives it

- **Agents**, in a chat and through the MCP server: `evidence` of
  [`suggest_spec_change`](mcp.md#suggest_spec_change) and [`propose_document`](mcp.md#propose_document), up to 200
  pieces a call, each for the rule's id. One that is wrong refuses the whole call and is named with the reason and the
  right lines, so that the agent corrects it. The answer also counts the rules that have none.
  [Reverse engineering](reverse-engineering.md) names the lines of every rule it writes, and lists in its answer those
  that no lines say.
- **A person** who may edit the document, through the sources API (`target.kind` `code`).

### What is seen

The **Sources** tab shows each piece with its file, lines, repository, routine and commit, and the code; the file's name
opens it on the host at that commit. Lines of code are shown only to people with a role in the document's project,
checked at each read: a person the document is shared with sees that there is a source, and nothing of the code.

**Uses of** under the lines lists what else in the repository uses that routine or file, from the code graph
([code-uses.md](code-uses.md)): so whoever checks a rule sees what depends on it.

## After a push

Each push to the default branch of a connected repository, on GitHub and on GitLab, is compared with the evidence of
the project's documents (job `specs.evidence.push`, one per project and commit). Only evidence in files the push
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
- The changed lines of a file that was split into two are found where they went, piece by piece; what is found nowhere
  is marked.
- Evidence that is changed or gone is followed further: when a later push brings the old lines back, it is right again.
- **A forced push** that takes the commit of the evidence out of the branch: the stored lines stay, and the Sources tab
  says that the commit is gone. Evidence whose lines still stand in the branch gets the branch's newest commit.
- Evidence an agent read on a branch that is not merged yet is taken over once its lines arrive on the default branch.
- When the host does not answer, the job tries again for about four hours; the next push catches up with what was
  missed.

### Sources to check

A mark in the text whose code was changed or taken away has an exclamation mark, and says "1 to check" to a screen
reader. The **Sources** tab counts them, and **Show only these** leaves out the others. Each shows the lines **As it was
named** and **As it is now** beside each other (one above the other where there is little room), with the lines that
differ marked by `-` and `+` and by colour, and a link to each of the two on the host.

**Still right** says that the rule holds with the new lines: they become the evidence, and the mark goes away in every
open page. Everyone who may edit the document has the button; on an approved document, those who decide its suggestions. When a
push changed the lines again after the page was loaded, nothing is confirmed and the page shows the newest lines. When
the rule is no longer right, change its text, or remove the source and add the right one.

The agent of **Detect code drift** ([drift-checks.md](drift-checks.md#drift-on-push)) is given the rules whose code a
push touched by their ids, so it compares those first, and a feature whose evidence is in a changed file is checked also
when no link of the document covers the file ([mcp.md](mcp.md#list_linked_documents)).

### Files with evidence

Under the list, the Sources tab of a feature says how many of the files its links cover hold evidence, "7 of 8 linked
files hold code that a rule rests on", and names those without. It is for information only: a file without evidence may
hold a rule that nobody has written down. Pictures, lock files and the project's own documents are
left out, as in the [code coverage](design-documents.md).

## Read, concluded or confirmed

| | State | When |
| --- | --- | --- |
| ● | **read** | lines of code are named for the rule as it is worded now, and the server compared them with their file |
| ≈ | **concluded** | an agent followed it from several places or from names, and says in one sentence from what |
| ✓ | **confirmed** | a person said that it is right, in the words it has now |
| ○ | **no evidence** | none of these |

A confirmed rule is confirmed whatever the code says. A rule the agent calls concluded stays so also when it names lines
beside it, for they are what it concluded the rule from and do not say it. There is no percentage of confidence: models are not good at giving one, and
people trust it too much.

**Nobody can claim a state.** The server works it out, in one place, from what is stored: an agent that says "read" and
names no lines is refused; lines the host has not confirmed yet, lines that are wrong and lines named for other words
show nothing; and there is no way for an agent, an automation or an API token to say "confirmed". The tools refuse the
word, and the two routes take a person's browser session only.

### What people see

- **In the text**, after each rule, its symbol and its word. A press opens the rule in the **Rules** tab. Like the other
  marks they are not part of the text: they are in no export, version or copy.
- **Above the text**: "42 rules: 30 read, 9 concluded, 3 confirmed", and how many have no evidence when there are any.
- **In the Rules tab**, each rule's state in words, why it was concluded, who confirmed it and when, and what a reader
  should know of its code: lines that a push changed, or that are not compared yet. **Show what is not confirmed** leaves
  the rules of the text that no person has confirmed.
- **On the project's home**, the same numbers for all features, under **Rules of the features**.

A feature that people write by hand, of which nobody ever said anything, shows none of this. Its Rules tab has only the
button **Confirm**.

### Confirming a rule

**Confirm** in the Rules tab says that a rule is right, in the words on the screen. Who may edit the document has the
button; on an approved document, those who decide its suggestions. **Take back** undoes it. Confirming changes neither the
text nor a version, and needs no new approval.

A confirmation is of words. Spaces and capital letters do not count, everything else does:

- "the bank" becomes "the Bank": it stays confirmed.
- "at most 5" becomes "at most 7": it is not confirmed any more. The Rules tab says **Confirmed in an earlier wording**,
  with who, when and the words of then, until somebody confirms the new ones.
- The old words come back, by an undo or a restored version: it is confirmed again.

The same holds for lines of code and for a conclusion: they were named for words, and when these change the rule is no
longer read or concluded until somebody names them again. The Rules tab says how many places in the code were named for
an earlier wording.

When somebody changed the rule after the page was loaded, nothing is confirmed, and the page shows the new words.

Many rules at once are confirmed by sending them to the people who know them: [rule-checks.md](rule-checks.md).

### What agents do with it

- They name in `states` of [`suggest_spec_change`](mcp.md#suggest_spec_change) and
  [`propose_document`](mcp.md#propose_document) which rules they concluded, each with the reason (at most 300
  characters). A rule with evidence is read without being named there. The reason is stored as a source of the kind
  `conclusion`: it waits with its suggestion, stands in the **Sources** tab, and is not counted as a source.
- [Reverse engineering](reverse-engineering.md) does so for every rule that no line says, and its report has the numbers.
- [`read_spec_document`](mcp.md#read_spec_document) names the rules that were not read, and
  [`get_code_coverage`](mcp.md#get_code_coverage) counts all of the project.
- When the agent drafts or refines a spec, the rules of its features that were only concluded are given to it as
  uncertain, so that it asks instead of building on them.

## When a rule looks wrong

A rule that was read in the code can still be a mistake of the code. **It looks wrong** in the Rules tab, for everyone who
may comment, asks about it: somebody who may edit the project's documents then keeps the rule, has the code fixed or says that
nobody knows yet ([open-points.md](open-points.md#a-rule-that-looks-wrong)). A mark after the rule says where that is:
"In question: OP-4", "Stays so: customers rely on it", "Will change: BUG-31", "Needs new words: BUG-31". The rule's text and
its state stay what they are: the document says what the product does today.

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/documents/:documentId/rules` | the rules, each with its `certainty` (`state`, `reason`, `confirmation`, `evidence`), and the numbers of the document |
| `PUT /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation` | **Confirm**: `{ text }`, the words the person saw. 409 `conflict` with `details.reason` `reworded` when the rule has others by now, `not_in_text` when its line is gone |
| `DELETE /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation` | **Take back** |
| `POST /api/v1/orgs/:orgId/documents/:documentId/rule-ids` | **Number the rules**: a suggestion with the ids |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/confirm` | **Still right**: `{ changedAt }`, the `code.changedAt` of the lines the person saw. 409 `conflict` with `details.reason` `changed_again` when a push changed them since, `no_lines` when there are none to take over |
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
